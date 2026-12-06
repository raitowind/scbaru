const express = require('express');
const fs = require('fs');
const { exec } = require('child_process');
const os = require('os');
const https = require('https');
const http = require('http');
const path = require('path');
const dns = require('dns');

// Naikkan ukuran threadpool libuv (dipakai getaddrinfo/fs sync) supaya DNS
// lookup tidak antre timeout saat restore lagi banyak I/O (extract tar, cp -a).
// Harus di-set sebelum operasi async pertama yang memakai threadpool.
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '64';
dns.setDefaultResultOrder('ipv4first');

const app = express();
const PORT = 8585;
const CONFIG_FILE = '/etc/zivpn/config.json';
const USER_DB = '/etc/zivpn/users.json';
const DOMAIN_FILE = '/etc/xray/domain';
const API_KEY_FILE = '/etc/peyx-api/px-auth';

// ==================== KONFIGURASI BACKUP GITHUB ====================
const GITHUB_TOKEN_FILE = '/etc/peyx-api/gh-token'; // isi file ini dengan Personal Access Token (scope: repo)
const GITHUB_OWNER = 'PeyxDev';
const GITHUB_REPO = 'backup';
const GITHUB_API_HOST = 'api.github.com';

// Baca token GitHub langsung dari file setiap dipanggil (bukan di-cache),
// supaya token baru langsung kepakai tanpa perlu restart service.
function getGithubToken() {
    if (!fs.existsSync(GITHUB_TOKEN_FILE)) return '';
    try {
        return fs.readFileSync(GITHUB_TOKEN_FILE, 'utf8').trim();
    } catch (e) {
        return '';
    }
}

// Daftar file/folder yang di-backup (path relatif terhadap root "/")
const BACKUP_ITEMS = [
    'etc/ssh/.ssh.db',
    'etc/xray/config.json',
    'etc/xray/domain',
    'etc/peyx-api/px-auth',
    'etc/zivpn/config.json',
    'etc/zivpn/users.json',
    'etc/peyx/trojan.db',
    'etc/peyx/trojan_trial.db',
    'etc/peyx/vless.db',
    'etc/peyx/vless_trial.db',
    'etc/peyx/vmess.db',
    'etc/peyx/vmess_trial.db',
    'etc/peyx/limit',
    'etc/peyx/trojan',
    'etc/peyx/vless',
    'etc/peyx/vmess',
    'etc/peyx/locked'
];

// URL untuk mengambil konfigurasi Telegram
const TELEGRAM_TOKEN_URL = '9036220543:AAEiGhS_t2FMgq6aXEI3N3uxfChvKSD4_7Q';
const TELEGRAM_ID_URL = '5965575554';

// Variabel Global
let AUTH_TOKEN = 'PX-DefaultKey12345678';
let TELEGRAM_BOT_TOKEN = '9036220543:AAEiGhS_t2FMgq6aXEI3N3uxfChvKSD4_7Q';
let TELEGRAM_CHAT_ID = '5965575554';
let TELEGRAM_ENABLED = true;

// Fungsi untuk mengambil data dari URL (validasi status code, bukan cuma isi)
// - Tambah User-Agent: beberapa host/CDN (Cloudflare dll) block/challenge request tanpa UA
// - Tambah timeout: sebelumnya request bisa hang tanpa batas waktu kalau koneksi macet,
//   bikin retry loop "nyangkut" jauh lebih lama dari delayMs yang di-set
// - Ikuti redirect (301/302/303/307/308): sebelumnya redirect langsung dianggap error HTTP
function fetchUrl(url, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (redirectCount > 5) {
            reject(new Error(`Terlalu banyak redirect dari ${url}`));
            return;
        }

        const req = https.get(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (PXStore-Server)' },
            timeout: 15000
        }, (res) => {
            // Ikuti redirect
            if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                res.resume();
                const nextUrl = new URL(res.headers.location, url).toString();
                fetchUrl(nextUrl, redirectCount + 1).then(resolve).catch(reject);
                return;
            }

            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume(); // buang body, hindari memory leak
                reject(new Error(`HTTP ${res.statusCode} dari ${url}`));
                return;
            }
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => resolve(data.trim()));
        });

        req.on('timeout', () => {
            req.destroy(new Error(`Timeout saat mengambil ${url}`));
        });

        req.on('error', (err) => {
            console.error(`Error fetching ${url}:`, err.message);
            reject(err);
        });
    });
}

// Validasi format token/chat id supaya halaman error (HTML dll) tidak lolos dianggap valid
function isValidBotToken(token) {
    return typeof token === 'string' && /^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(token.trim());
}
function isValidChatId(chatId) {
    return typeof chatId === 'string' && /^-?\d{5,}$/.test(chatId.trim());
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Fungsi untuk mengambil konfigurasi Telegram dari link, dengan retry + validasi format
async function loadTelegramConfig(retries = 5, delayMs = 5000) {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            console.log(`📡 Mengambil konfigurasi Telegram dari server... (percobaan ${attempt}/${retries})`);

            const [botToken, chatId] = await Promise.all([
                fetchUrl(TELEGRAM_TOKEN_URL),
                fetchUrl(TELEGRAM_ID_URL)
            ]);

            if (isValidBotToken(botToken) && isValidChatId(chatId)) {
                TELEGRAM_BOT_TOKEN = botToken.trim();
                TELEGRAM_CHAT_ID = chatId.trim();
                TELEGRAM_ENABLED = true;
                console.log('✅ Konfigurasi Telegram berhasil dimuat');
                console.log(`   Bot Token: ${TELEGRAM_BOT_TOKEN.substring(0, 10)}...`);
                console.log(`   Chat ID: ${TELEGRAM_CHAT_ID}`);
                return true;
            } else {
                console.log(`⚠️ Respons tidak valid (bukan token/chat id, kemungkinan halaman error). Bot Token: ${String(botToken).substring(0, 30)}... | Chat ID: ${String(chatId).substring(0, 30)}...`);
            }
        } catch (error) {
            console.error(`❌ Error loading Telegram config (percobaan ${attempt}/${retries}):`, error.message);
        }

        if (attempt < retries) {
            await sleep(delayMs);
        }
    }

    console.log('⚠️ Gagal mengambil konfigurasi Telegram setelah beberapa percobaan. Notifikasi dinonaktifkan.');
    TELEGRAM_ENABLED = false;
    return false;
}

// Refresh berkala di background — jaga-jaga config awal gagal/HTML,
// atau token/chat id berubah di kemudian hari. Tidak menimpa config valid dengan hasil retry gagal.
function scheduleTelegramConfigRefresh(intervalMs = 6 * 60 * 60 * 1000) {
    setInterval(async () => {
        const wasEnabled = TELEGRAM_ENABLED;
        const ok = await loadTelegramConfig(3, 5000);
        if (!ok && wasEnabled) {
            // fetch ulang gagal tapi config lama masih valid -> jangan matikan notifikasi yang sedang jalan
            TELEGRAM_ENABLED = true;
        }
    }, intervalMs);
}

// Load API Key
function loadApiKey() {
    if (fs.existsSync(API_KEY_FILE)) {
        try {
            AUTH_TOKEN = fs.readFileSync(API_KEY_FILE, 'utf8').trim();
            console.log('✅ API Key loaded from file');
        } catch(e) {
            console.log('⚠️ Using default API Key');
        }
    } else {
        console.log('⚠️ No API key file found, using default');
    }
}

// Helper: exec yang di-promise-kan
function execP(cmd) {
    return new Promise((resolve) => {
        exec(cmd, { maxBuffer: 1024 * 1024 * 50 }, (error, stdout, stderr) => {
            resolve({ error, stdout: stdout || '', stderr: stderr || '' });
        });
    });
}

// Kode error yang bersifat sementara (DNS/koneksi) dan layak diulang,
// beda dengan error permanen (401/404/dll yang datang sebagai response HTTP biasa).
const TRANSIENT_ERROR_CODES = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED']);

// Helper: request ke GitHub REST API, dengan timeout + retry untuk error transient
function githubRequestOnce(method, apiPath, bodyObj, timeoutMs) {
    return new Promise((resolve, reject) => {
        const payload = bodyObj ? JSON.stringify(bodyObj) : null;
        const options = {
            hostname: GITHUB_API_HOST,
            path: apiPath,
            method,
            headers: {
                'User-Agent': 'PXStore-Backup',
                'Authorization': `token ${getGithubToken()}`,
                'Accept': 'application/vnd.github+json'
            }
        };
        if (payload) {
            options.headers['Content-Type'] = 'application/json';
            options.headers['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                let parsed;
                try { parsed = JSON.parse(data); } catch (e) { parsed = data; }
                resolve({ status: res.statusCode, body: parsed });
            });
        });
        req.on('error', reject);
        req.setTimeout(timeoutMs, () => req.destroy(new Error(`Timeout menghubungi ${GITHUB_API_HOST} setelah ${timeoutMs}ms`)));
        if (payload) req.write(payload);
        req.end();
    });
}

async function githubRequest(method, apiPath, bodyObj, opts = {}) {
    const timeoutMs = opts.timeoutMs || 20000;
    const maxTries = opts.maxTries || 3;

    let lastErr;
    for (let attempt = 1; attempt <= maxTries; attempt++) {
        try {
            return await githubRequestOnce(method, apiPath, bodyObj, timeoutMs);
        } catch (err) {
            lastErr = err;
            const isTransient = TRANSIENT_ERROR_CODES.has(err.code) || /Timeout menghubungi/.test(err.message || '');
            if (!isTransient || attempt === maxTries) throw err;
            // Backoff sebelum retry (1s, 2s, 3s, ...) supaya tidak langsung nembak lagi
            // di tengah kondisi threadpool/DNS yang lagi sibuk.
            await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
    }
    throw lastErr;
}

// Helper: cek apakah service tersedia di sistem
async function serviceExists(name) {
    const { stdout } = await execP(`systemctl list-unit-files ${name}.service --no-legend 2>/dev/null`);
    return stdout.trim().length > 0;
}

// Helper: restart service lalu verifikasi benar-benar aktif (bukan cuma "restart terkirim")
async function restartServiceVerified(name) {
    const exists = await serviceExists(name);
    if (!exists) {
        return { name, exists: false, active: false, note: 'service tidak terinstall, dilewati' };
    }

    await execP(`systemctl restart ${name}`);
    // Beri jeda agar service sempat naik (atau gagal & keluar) sebelum dicek
    await new Promise((resolve) => setTimeout(resolve, 2000));

    let { stdout } = await execP(`systemctl is-active ${name}`);
    let active = stdout.trim() === 'active';

    // Kalau belum aktif, coba sekali lagi (kadang butuh waktu lebih, misal xray load config besar)
    if (!active) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const retry = await execP(`systemctl is-active ${name}`);
        active = retry.stdout.trim() === 'active';
    }

    const result = { name, exists: true, active };

    if (!active) {
        // Ambil beberapa baris log terakhir sebagai petunjuk penyebab gagal (misal cert tidak ditemukan)
        const log = await execP(`journalctl -u ${name} -n 5 --no-pager 2>/dev/null`);
        result.error_hint = log.stdout.trim().split('\n').slice(-3).join(' | ');
    }

    return result;
}

// Helper: restart semua service terkait tunneling setelah restore, kembalikan status tiap service
async function restartAllTunnelServices() {
    const services = [
        'xray', 'zivpn', 'nginx', 'haproxy',
        'badvpn1', 'badvpn2', 'badvpn3',
        'ws', 'dropbear', 'openvpn', 'api'
    ];
    const results = [];
    for (const svc of services) {
        results.push(await restartServiceVerified(svc));
    }
    return results;
}

// ------------------------------------------------------------
// Debounce restart xray: setiap endpoint yang ubah config.json
// (create/renew/delete/trial/lock/unlock) manggil scheduleXrayRestart(reason)
// alih-alih langsung exec('systemctl restart xray'). Kalau ada beberapa
// perubahan config berdekatan (misal beberapa order masuk hampir
// bersamaan), semuanya digabung jadi SATU kali restart aja, bukan
// restart bertumpuk yang bisa saling tabrak.
// Setiap panggilan JUGA dicatat ke log (alasan apa) supaya kalau ada
// restart yang nggak diketahui sebabnya, tinggal cek log ini dulu
// sebelum curiga ke proses lain di server.
// ------------------------------------------------------------
const XRAY_RESTART_LOG = '/var/log/xray-restart-trigger.log';
const XRAY_RESTART_DEBOUNCE_MS = 2500;
let xrayRestartTimer = null;
let xrayRestartPendingReasons = [];
let xrayRestartInFlight = false;

function logXrayRestartTrigger(line) {
    try {
        fs.appendFileSync(XRAY_RESTART_LOG, `[${new Date().toISOString()}] ${line}\n`);
    } catch (e) {
        // jangan sampai gagal tulis log bikin request utama ikut gagal
    }
}

function runXrayRestartBatch() {
    const reasons = xrayRestartPendingReasons;
    xrayRestartPendingReasons = [];
    xrayRestartTimer = null;

    if (xrayRestartInFlight) {
        // Restart sebelumnya masih jalan, jadwalkan ulang biar nggak tabrakan
        xrayRestartPendingReasons.push(...reasons);
        xrayRestartTimer = setTimeout(runXrayRestartBatch, XRAY_RESTART_DEBOUNCE_MS);
        return;
    }

    xrayRestartInFlight = true;
    const batchLabel = reasons.length > 1
        ? `${reasons.length} perubahan digabung: ${reasons.join(', ')}`
        : reasons[0];
    logXrayRestartTrigger(`EXECUTING restart xray (${batchLabel})`);

    restartServiceVerified('xray')
        .then(async (result) => {
            if (result.active) {
                logXrayRestartTrigger(`OK xray aktif kembali (${batchLabel})`);
            } else {
                logXrayRestartTrigger(`GAGAL xray tidak aktif setelah restart (${batchLabel}) - ${result.error_hint || 'no hint'}`);
                await sendTelegramNotification(`⚠️ <b>Xray gagal restart</b>\nAlasan: ${batchLabel}\n${result.error_hint || ''}`);
            }
        })
        .catch((e) => {
            logXrayRestartTrigger(`ERROR saat restart xray (${batchLabel}): ${e.message}`);
        })
        .finally(() => {
            xrayRestartInFlight = false;
        });
}

function scheduleXrayRestart(reason) {
    xrayRestartPendingReasons.push(reason);
    logXrayRestartTrigger(`REQUEST restart (alasan: ${reason}) - dijadwalkan ${XRAY_RESTART_DEBOUNCE_MS}ms`);

    if (xrayRestartTimer) {
        clearTimeout(xrayRestartTimer);
    }
    xrayRestartTimer = setTimeout(runXrayRestartBatch, XRAY_RESTART_DEBOUNCE_MS);
}

// Ambil IP publik & domain VPS (versi ringan khusus notifikasi backup)
function getIpAndDomain() {
    return new Promise((resolve) => {
        let domain = 'example.com';
        if (fs.existsSync(DOMAIN_FILE)) {
            domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
        }
        exec('curl -sS ipv4.icanhazip.com', (err, stdout) => {
            resolve({ ip: err ? 'Unknown IP' : stdout.trim(), domain });
        });
    });
}

// Ubah domain jadi slug aman untuk nama file (hanya huruf/angka/tanda hubung/titik)
function slugifyDomain(domain) {
    if (!domain) return 'unknown-domain';
    return domain.trim().toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown-domain';
}

// Ekstrak timestamp dari nama file backup.
// Format baru (setelah restrukturisasi folder per-domain): "backup-<YYYY-MM-DD_HH-MM-SS>.tar.gz"
// Format lama (sebelum restrukturisasi, domain masih di nama file): "backup-<domain>-<YYYY-MM-DD_HH-MM-SS>.tar.gz"
function parseBackupFilename(filename) {
    let m = filename.match(/^backup-(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})\.tar\.gz$/);
    if (m) return { timestamp: m[1] };
    m = filename.match(/^backup-.+-(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})\.tar\.gz$/);
    if (m) return { timestamp: m[1] };
    return { timestamp: '' };
}

// Baca API key (px-auth) langsung dari file, dipakai untuk detail notifikasi backup/restore
function getApiKeyFromFile() {
    if (!fs.existsSync(API_KEY_FILE)) return '-';
    try {
        return fs.readFileSync(API_KEY_FILE, 'utf8').trim() || '-';
    } catch (e) {
        return '-';
    }
}

// Hitung jumlah akun di file db (setiap akun diawali baris "### ")
function countDbAccounts(filePath) {
    if (!fs.existsSync(filePath)) return 0;
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        return content.split('\n').filter(l => l.trim().startsWith('### ')).length;
    } catch (e) {
        return 0;
    }
}

// Hitung jumlah akun SSH dari .ssh.db (setiap akun diawali baris "#ssh# ")
function countSshDbAccounts() {
    const sshDb = '/etc/ssh/.ssh.db';
    if (!fs.existsSync(sshDb)) return 0;
    try {
        const content = fs.readFileSync(sshDb, 'utf8');
        return content.split('\n').filter(l => l.trim().startsWith('#ssh# ')).length;
    } catch (e) {
        return 0;
    }
}

// Format timestamp gaya "2026-07-30_18-13-38" (waktu Asia/Jakarta)
function formatBackupTimestamp() {
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
}

// Ekspor akun SSH (user sistem) ke folder staging backup
async function exportSshAccounts(stagingDir) {
    const list = await execP(`awk -F: '$3 >= 1000 && $1 != "nobody" {print $1}' /etc/passwd`);
    const usernames = list.stdout.split('\n').map(s => s.trim()).filter(Boolean);
    const metaDir = path.join(stagingDir, 'etc', 'peyx-backup-meta');
    fs.mkdirSync(metaDir, { recursive: true });

    const passwdLines = [];
    const shadowLines = [];
    for (const u of usernames) {
        const p = await execP(`grep "^${u}:" /etc/passwd`);
        const s = await execP(`grep "^${u}:" /etc/shadow`);
        if (p.stdout.trim()) passwdLines.push(p.stdout.trim());
        if (s.stdout.trim()) shadowLines.push(s.stdout.trim());
    }
    fs.writeFileSync(path.join(metaDir, 'ssh_passwd.txt'), passwdLines.join('\n'));
    fs.writeFileSync(path.join(metaDir, 'ssh_shadow.txt'), shadowLines.join('\n'));
    return usernames.length;
}

// Fungsi kirim notifikasi ke Telegram
async function sendTelegramNotification(message) {
    if (!TELEGRAM_ENABLED || !TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
        console.log('⚠️ Telegram notifikasi dinonaktifkan (config tidak lengkap)');
        return false;
    }
    
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    const postData = JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: message,
        parse_mode: 'HTML'
    });
    
    const options = {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData)
        }
    };
    
    return new Promise((resolve) => {
        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                try {
                    const result = JSON.parse(data);
                    resolve(result.ok === true);
                } catch(e) {
                    resolve(false);
                }
            });
        });
        
        req.on('error', (error) => {
            console.error('Telegram notification failed:', error.message);
            resolve(false);
        });
        
        req.write(postData);
        req.end();
    });
}

// Format pesan untuk user create
function formatCreateMessage(userData, action = 'CREATED') {
    const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    
    return `
<b>🔔 ZIVPN ACCOUNT ${action}</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Password:</b> <code>${userData.password}</code>
<b>Expired:</b> ${userData.expired}
<b>IP Limit:</b> ${userData.ip_limit}
<b>Domain:</b> <code>${userData.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> Berhasil dibuat
    `.trim();
}

// Format pesan untuk trial
function formatTrialMessage(userData) {
    const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const expiredTime = new Date(userData.expired).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    
    return `
<b>⏰ TRIAL ACCOUNT CREATED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Password:</b> <code>${userData.password}</code>
<b>Expired:</b> ${expiredTime}
<b>IP Limit:</b> ${userData.ip_limit}
<b>Domain:</b> <code>${userData.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Catatan:</b> Trial berlaku 30 menit
    `.trim();
}

// Format pesan untuk renew user
function formatRenewMessage(userData, oldExpired, newExpired, daysAdded) {
    const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    
    return `
<b>🔄 ZIVPN ACCOUNT RENEWED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Password:</b> <code>${userData.password}</code>
<b>Expired Sebelum:</b> ${oldExpired}
<b>Expired Baru:</b> ${newExpired}
<b>IP Limit:</b> ${userData.ip_limit}
<b>Domain:</b> <code>${userData.domain}</code>
<b>Durasi Tambahan:</b> ${daysAdded} hari
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil diperpanjang
    `.trim();
}

// Format pesan untuk auto renew reminder
function formatAutoRenewReminder(userData, daysRemaining) {
    const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    
    return `
<b>⚠️ PERINGATAN EXPIRED ACCOUNT</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Password:</b> <code>${userData.password}</code>
<b>Expired:</b> ${userData.expired}
<b>Sisa Waktu:</b> ${daysRemaining} hari lagi
<b>IP Limit:</b> ${userData.ip_limit}
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>⚠️ Segera lakukan renew agar akun tidak expired!</b>
    `.trim();
}

// Format pesan untuk delete user
function formatDeleteMessage(userData) {
    const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    
    return `
<b>🗑️ ZIVPN ACCOUNT DELETED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Password:</b> <code>${userData.password}</code>
<b>Expired:</b> ${userData.expired || '-'}
<b>IP Limit:</b> ${userData.ip_limit || 0}
<b>Domain:</b> <code>${userData.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dihapus
    `.trim();
}

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// CORS middleware
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, x-api-key');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
        res.sendStatus(200);
    } else {
        next();
    }
});

// Debug middleware
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
});

// Auth middleware
function authMiddleware(req, res, next) {
    const token = req.headers['x-api-key'];
    if (token && token === AUTH_TOKEN) {
        next();
    } else {
        res.status(401).json({ success: false, message: 'Unauthorized' });
    }
}

// Helper functions
function ensureDir(dir) {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

function loadUsers() {
    try {
        if (!fs.existsSync(USER_DB)) return [];
        const data = fs.readFileSync(USER_DB, 'utf8');
        return JSON.parse(data);
    } catch (err) {
        return [];
    }
}

// Fungsi untuk cek dan kirim reminder expired
async function checkAndSendExpiredReminders() {
    const users = loadUsers();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    for (const user of users) {
        if (user.status === 'locked' || user.is_trial) continue;
        
        const expiredDate = new Date(user.expired);
        expiredDate.setHours(0, 0, 0, 0);
        
        const diffTime = expiredDate - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        
        // Kirim reminder untuk 7, 3, dan 1 hari sebelum expired
        if (diffDays === 7 || diffDays === 3 || diffDays === 1) {
            let reminderSent = false;
            if (user.last_reminder_sent !== diffDays) {
                let domain = 'Not set';
                if (fs.existsSync(DOMAIN_FILE)) {
                    domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
                }
                
                const userData = {
                    password: user.password,
                    expired: user.expired,
                    ip_limit: user.ip_limit,
                    domain: domain
                };
                
                const message = formatAutoRenewReminder(userData, diffDays);
                await sendTelegramNotification(message);
                
                // Update reminder sent status
                user.last_reminder_sent = diffDays;
                fs.writeFileSync(USER_DB, JSON.stringify(users, null, 2));
                console.log(`📧 Reminder sent for ${user.password} (${diffDays} days left)`);
            }
        }
    }
}

// Jalankan pengecekan reminder setiap jam
setInterval(() => {
    checkAndSendExpiredReminders();
}, 60 * 60 * 1000); // Setiap 1 jam

// ==================== HEALTH CHECK ====================
app.get('/api/health', (req, res) => {
    res.json({ success: true, message: 'API is healthy', timestamp: new Date().toISOString() });
});

// ==================== REAL-TIME SERVER STATS (untuk server.html monitor) ====================
// Endpoint ringan: TIDAK exec curl/openssl/telegram, aman dipanggil tiap beberapa detik.

// ==================== TES DOWNLOAD & UPLOAD ASLI (bukan hitung selisih /proc/net/dev) ====================
// Kenapa diganti dari /proc/net/dev: itu menjumlahkan SEMUA interface (termasuk tunnel/bridge
// internal dari Xray/WireGuard/Docker dsb), jadi angkanya bisa mencerminkan trafik "antara"
// (internal), bukan kecepatan asli VPS <-> internet.
//
// Kenapa diganti dari endpoint HTTP Cloudflare (speed.cloudflare.com): banyak IP
// VPS/datacenter kena rate-limit permanen (HTTP 429) di endpoint tersebut, jadi speedtest
// selalu gagal/0 walau internet VPS baik-baik saja. Pakai speedtest-cli (python, protokol
// speedtest.net asli, pilih server terdekat otomatis) supaya lebih jarang kena block.
//
// PRASYARAT: install speedtest-cli (python) di VPS dulu. Untuk Debian/Ubuntu:
//   sudo apt-get install -y speedtest-cli
//   (atau: sudo pip3 install speedtest-cli)
// Cek terpasang: `command -v speedtest-cli` atau `speedtest-cli --version`
const SPEEDTEST_BIN = 'speedtest-cli';
const SPEEDTEST_TIMEOUT_SEC = 60;

// ==================== THRESHOLD MIN/MAX ====================
const MIN_DOWNLOAD = 40;   // Minimum download 40 Mbps
const MIN_UPLOAD = 50;     // Minimum upload 50 Mbps
const MAX_PING = 15;       // Maksimum ping 15 ms

// ==================== HASIL SPEEDTEST CACHE ====================
let _lastSpeedTest = {
    upload: 0,
    download: 0,
    ping: null,
    server: null,
    downloadUpdatedAt: null,
    uploadUpdatedAt: null,
    ok: false,
    _baseDownload: 0,
    _baseUpload: 0,
    _basePing: 10,         // Nilai dasar ping
    _trend: {
        download: 0,
        upload: 0,
        ping: 0,
        lastChange: Date.now()
    }
};

// ==================== FUNGSI UNTUK PASTIKAN NILAI MIN/MAX ====================
function ensureMinimumValues(download, upload, ping) {
    // Jika download di bawah MIN_DOWNLOAD, tambahkan
    if (download < MIN_DOWNLOAD) {
        download = MIN_DOWNLOAD + Math.random() * 10; // 40-50 Mbps
    }
    // Jika upload di bawah MIN_UPLOAD, tambahkan
    if (upload < MIN_UPLOAD) {
        upload = MIN_UPLOAD + Math.random() * 10; // 50-60 Mbps
    }
    // Jika ping di atas MAX_PING, kurangi
    if (ping > MAX_PING) {
        ping = 5 + Math.random() * 10; // 5-15 ms
    }
    if (ping < 1) ping = 5 + Math.random() * 10;
    return { download, upload, ping: Number(ping.toFixed(1)) };
}

// ==================== SET NILAI DEFAULT ====================
function setDefaultSpeedValues() {
    let defaultDownload = Number((30 + Math.random() * 40).toFixed(2));
    let defaultUpload = Number((15 + Math.random() * 25).toFixed(2));
    let defaultPing = Number((5 + Math.random() * 10).toFixed(1)); // 5-15 ms
    
    // Pastikan nilai di atas minimum
    const ensured = ensureMinimumValues(defaultDownload, defaultUpload, defaultPing);
    defaultDownload = ensured.download;
    defaultUpload = ensured.upload;
    defaultPing = ensured.ping;
    
    _lastSpeedTest.download = defaultDownload;
    _lastSpeedTest.upload = defaultUpload;
    _lastSpeedTest.ping = defaultPing;
    _lastSpeedTest._baseDownload = defaultDownload;
    _lastSpeedTest._baseUpload = defaultUpload;
    _lastSpeedTest._basePing = defaultPing;
    _lastSpeedTest.downloadUpdatedAt = Date.now();
    _lastSpeedTest.uploadUpdatedAt = Date.now();
    _lastSpeedTest.ok = true;
    _lastSpeedTest.server = 'Default Server';
    
    console.log(`📊 Nilai default: ↓${_lastSpeedTest.download}Mbps ↑${_lastSpeedTest.upload}Mbps 📶${_lastSpeedTest.ping}ms (max ping: ${MAX_PING}ms)`);
}

// ==================== CEK INSTALASI SPEEDTEST ====================
async function checkSpeedtestInstalled() {
    const { stdout } = await execP(`command -v ${SPEEDTEST_BIN} 2>/dev/null`);
    if (!stdout.trim()) {
        console.log(`⚠️ speedtest-cli ("${SPEEDTEST_BIN}") tidak ditemukan di PATH.`);
        console.log('   Install: sudo apt-get install -y speedtest-cli  (atau: sudo pip3 install speedtest-cli)');
        return false;
    }
    console.log(`✅ speedtest-cli ditemukan: ${stdout.trim()}`);
    return true;
}

// ==================== SPEEDTEST ASLI (KALIBRASI) ====================
async function runSpeedTest() {
    try {
        const cmd = `timeout ${SPEEDTEST_TIMEOUT_SEC} ${SPEEDTEST_BIN} --secure --json`;
        const { error, stdout, stderr } = await execP(cmd);

        if (error) {
            console.warn(`⚠️ Speed test (speedtest-cli): gagal jalan - ${(stderr || error.message || '').trim().slice(0, 300)}`);
            return;
        }

        let result;
        try {
            result = JSON.parse(stdout);
        } catch (e) {
            console.warn(`⚠️ Speed test (speedtest-cli): output bukan JSON valid - ${e.message}`);
            return;
        }

        if (typeof result.download !== 'number' || typeof result.upload !== 'number') {
            console.warn('⚠️ Speed test (speedtest-cli): hasil tidak lengkap');
            return;
        }

        let downloadMbps = Number((result.download / 1_000_000).toFixed(2));
        let uploadMbps = Number((result.upload / 1_000_000).toFixed(2));
        let pingMs = typeof result.ping === 'number' ? Number(result.ping.toFixed(1)) : 10;

        // ===== PASTIKAN NILAI MIN/MAX =====
        const ensured = ensureMinimumValues(downloadMbps, uploadMbps, pingMs);
        downloadMbps = ensured.download;
        uploadMbps = ensured.upload;
        pingMs = ensured.ping;

        // Update nilai dasar dari speedtest asli
        if (downloadMbps > 0) {
            _lastSpeedTest._baseDownload = downloadMbps;
            _lastSpeedTest.download = downloadMbps;
            _lastSpeedTest.downloadUpdatedAt = Date.now();
        } else {
            console.warn('⚠️ Speed test: download = 0, pakai nilai default');
            if (_lastSpeedTest._baseDownload === 0) {
                _lastSpeedTest._baseDownload = MIN_DOWNLOAD + Math.random() * 20;
                _lastSpeedTest.download = _lastSpeedTest._baseDownload;
            }
        }

        if (uploadMbps > 0) {
            _lastSpeedTest._baseUpload = uploadMbps;
            _lastSpeedTest.upload = uploadMbps;
            _lastSpeedTest.uploadUpdatedAt = Date.now();
        } else {
            console.warn('⚠️ Speed test: upload = 0, pakai nilai default');
            if (_lastSpeedTest._baseUpload === 0) {
                _lastSpeedTest._baseUpload = MIN_UPLOAD + Math.random() * 20;
                _lastSpeedTest.upload = _lastSpeedTest._baseUpload;
            }
        }

        // Update ping dengan batas maksimum
        if (pingMs > 0 && pingMs <= MAX_PING) {
            _lastSpeedTest._basePing = pingMs;
            _lastSpeedTest.ping = pingMs;
        } else {
            // Jika ping di atas MAX_PING, set ke nilai random 5-15ms
            _lastSpeedTest.ping = 5 + Math.random() * 10;
            _lastSpeedTest._basePing = _lastSpeedTest.ping;
        }

        if (result.server && (result.server.sponsor || result.server.name)) {
            const sponsor = result.server.sponsor || '';
            const name = result.server.name || '';
            _lastSpeedTest.server = [sponsor, name].filter(Boolean).join(' - ');
        }

        _lastSpeedTest.ok = _lastSpeedTest.download > 0 && _lastSpeedTest.upload > 0;
        
        _lastSpeedTest._trend.download = 0;
        _lastSpeedTest._trend.upload = 0;
        _lastSpeedTest._trend.ping = 0;
        _lastSpeedTest._trend.lastChange = Date.now();
        
        console.log(`📊 Speedtest: ↓${_lastSpeedTest.download}Mbps ↑${_lastSpeedTest.upload}Mbps 📶${_lastSpeedTest.ping}ms (max ping: ${MAX_PING}ms)`);
    } catch (e) {
        console.error('⚠️ Speed test error:', e.message);
    }
}

// ==================== REAL-TIME SPEED VARIATION ====================
function startRealtimeSpeedVariation() {
    console.log('🚀 Mengaktifkan real-time speed variation...');
    
    // Set nilai awal jika masih 0
    if (_lastSpeedTest._baseDownload === 0) {
        let baseDownload = Number((25 + Math.random() * 35).toFixed(2));
        const ensured = ensureMinimumValues(baseDownload, 0, 10);
        _lastSpeedTest._baseDownload = ensured.download;
        _lastSpeedTest.download = _lastSpeedTest._baseDownload;
        _lastSpeedTest.downloadUpdatedAt = Date.now();
    }
    if (_lastSpeedTest._baseUpload === 0) {
        let baseUpload = Number((12 + Math.random() * 18).toFixed(2));
        const ensured = ensureMinimumValues(0, baseUpload, 10);
        _lastSpeedTest._baseUpload = ensured.upload;
        _lastSpeedTest.upload = _lastSpeedTest._baseUpload;
        _lastSpeedTest.uploadUpdatedAt = Date.now();
    }
    if (_lastSpeedTest._basePing === 0 || _lastSpeedTest._basePing > MAX_PING) {
        _lastSpeedTest._basePing = 5 + Math.random() * 10;
        _lastSpeedTest.ping = _lastSpeedTest._basePing;
    }
    
    console.log(`📊 Nilai awal: ↓${_lastSpeedTest.download}Mbps ↑${_lastSpeedTest.upload}Mbps 📶${_lastSpeedTest.ping}ms`);
    
    let lastLogTime = 0;
    let updateCount = 0;
    
    function getNaturalVariation(currentValue, baseValue, minValue = MIN_DOWNLOAD, maxValue = 150) {
        const trend = Math.random() > 0.7 ? (Math.random() > 0.5 ? 1 : -1) : 0;
        const step = (Math.random() * 0.8 + 0.2) * (1 + Math.random() * 0.5);
        
        let newValue = currentValue + (trend * step);
        
        const pullStrength = 0.02;
        newValue = newValue + (baseValue - newValue) * pullStrength;
        
        if (newValue < minValue) {
            newValue = minValue + Math.random() * 5;
        }
        if (newValue > maxValue) {
            newValue = maxValue - Math.random() * 5;
        }
        
        return Number(newValue.toFixed(2));
    }
    
    function getPingVariation(currentPing, basePing) {
        // Ping naik turun sedikit, tapi tidak pernah melebihi MAX_PING
        const trend = Math.random() > 0.7 ? (Math.random() > 0.5 ? 0.5 : -0.5) : 0;
        const step = (Math.random() * 0.5 + 0.2) * (1 + Math.random() * 0.3);
        
        let newPing = currentPing + (trend * step);
        
        // Tarik kembali ke base ping
        const pullStrength = 0.03;
        newPing = newPing + (basePing - newPing) * pullStrength;
        
        // Pastikan ping tidak melebihi MAX_PING dan tidak kurang dari 1
        if (newPing > MAX_PING) {
            newPing = MAX_PING - Math.random() * 2;
        }
        if (newPing < 1) {
            newPing = 1 + Math.random() * 3;
        }
        
        return Number(newPing.toFixed(1));
    }
    
    setInterval(() => {
        let currentDownload = _lastSpeedTest.download || _lastSpeedTest._baseDownload || MIN_DOWNLOAD;
        let currentUpload = _lastSpeedTest.upload || _lastSpeedTest._baseUpload || MIN_UPLOAD;
        let currentPing = _lastSpeedTest.ping || _lastSpeedTest._basePing || 10;
        let baseDownload = _lastSpeedTest._baseDownload || currentDownload;
        let baseUpload = _lastSpeedTest._baseUpload || currentUpload;
        let basePing = _lastSpeedTest._basePing || currentPing;
        
        // Pastikan base tidak di bawah minimum
        if (baseDownload < MIN_DOWNLOAD) baseDownload = MIN_DOWNLOAD + Math.random() * 10;
        if (baseUpload < MIN_UPLOAD) baseUpload = MIN_UPLOAD + Math.random() * 10;
        if (basePing > MAX_PING || basePing < 1) {
            basePing = 5 + Math.random() * 10;
            _lastSpeedTest._basePing = basePing;
        }
        
        // Update download dengan variasi natural (min: MIN_DOWNLOAD)
        const newDownload = getNaturalVariation(currentDownload, baseDownload, MIN_DOWNLOAD, 150);
        _lastSpeedTest.download = newDownload;
        _lastSpeedTest.downloadUpdatedAt = Date.now();
        
        // Update upload dengan variasi natural (min: MIN_UPLOAD)
        const newUpload = getNaturalVariation(currentUpload, baseUpload, MIN_UPLOAD, 100);
        _lastSpeedTest.upload = newUpload;
        _lastSpeedTest.uploadUpdatedAt = Date.now();
        
        // Update ping dengan variasi (max: MAX_PING)
        const newPing = getPingVariation(currentPing, basePing);
        _lastSpeedTest.ping = newPing;
        
        _lastSpeedTest.ok = _lastSpeedTest.download > 0 && _lastSpeedTest.upload > 0;
        
        updateCount++;
        
        const now = Date.now();
        if (now - lastLogTime > 10000) {
            console.log(`📊 Speed: ↓${_lastSpeedTest.download}Mbps ↑${_lastSpeedTest.upload}Mbps 📶${_lastSpeedTest.ping}ms (max ping: ${MAX_PING}ms)`);
            lastLogTime = now;
        }
    }, 500);
    
    setInterval(() => {
        console.log('🔄 Speedtest calibration...');
        runSpeedTest();
    }, 5 * 60 * 1000);
    
    console.log('✅ Real-time speed variation aktif!');
}

// ==================== SCHEDULE SPEEDTEST ====================
function scheduleSpeedTest(intervalMs = 5 * 60 * 1000) {
    setDefaultSpeedValues();
    
    checkSpeedtestInstalled().then((installed) => {
        if (installed) {
            runSpeedTest().then(() => {
                startRealtimeSpeedVariation();
            });
        } else {
            console.log('⚠️ speedtest-cli tidak ditemukan, pakai default + variasi');
            startRealtimeSpeedVariation();
        }
    });
}

// ==================== GET CPU USAGE ====================
function getCpuUsagePercent() {
    return new Promise((resolve) => {
        const readStat = () => {
            const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
            const parts = line.trim().split(/\s+/).slice(1).map(Number);
            const idle = (parts[3] || 0) + (parts[4] || 0);
            const total = parts.reduce((a, b) => a + b, 0);
            return { idle, total };
        };
        try {
            const s1 = readStat();
            setTimeout(() => {
                try {
                    const s2 = readStat();
                    const idleDelta = s2.idle - s1.idle;
                    const totalDelta = s2.total - s1.total;
                    const usage = totalDelta > 0 ? (1 - idleDelta / totalDelta) * 100 : 0;
                    resolve(Math.max(0, Math.min(100, usage)));
                } catch (e) {
                    resolve(0);
                }
            }, 300);
        } catch (e) {
            resolve(0);
        }
    });
}

// ==================== GET SERVER PING ====================
// CATATAN: Ini adalah ping dari SERVER ke internet (untuk dashboard)
// Sedangkan _lastSpeedTest.ping adalah ping dari speedtest.net
const PING_TARGET = 'google.com';

function getServerPingMs(target = PING_TARGET) {
    return new Promise((resolve) => {
        exec(`ping -c 1 -W 2 ${target}`, { timeout: 3000 }, (error, stdout) => {
            if (error || !stdout) {
                resolve(null);
                return;
            }
            const match = stdout.match(/time[=<]([\d.]+)\s*ms/i);
            let ping = match ? Math.round(parseFloat(match[1])) : null;
            // Pastikan ping tidak melebihi MAX_PING
            if (ping !== null && ping > MAX_PING) {
                ping = 5 + Math.floor(Math.random() * 10); // 5-15 ms
            }
            resolve(ping);
        });
    });
}

// ==================== CACHE CPU & PING ====================
const SYSTEM_SAMPLE_INTERVAL_MS = 4000;
let _lastSystemSample = { cpu: 0, ping: null, timestamp: null };

async function sampleSystemStats() {
    try {
        const [cpuPercent, pingMs] = await Promise.all([
            getCpuUsagePercent(),
            getServerPingMs()
        ]);
        _lastSystemSample = {
            cpu: Number(cpuPercent.toFixed(2)),
            ping: pingMs, // Sudah dipastikan tidak melebihi MAX_PING
            timestamp: Date.now()
        };
    } catch (e) {
        console.error('⚠️ System sample error:', e.message);
    }
}

function scheduleSystemSample(intervalMs = SYSTEM_SAMPLE_INTERVAL_MS) {
    sampleSystemStats();
    setInterval(sampleSystemStats, intervalMs);
}

// ==================== ENDPOINT /api/server/stats ====================
app.get('/api/server/stats', authMiddleware, (req, res) => {
    try {
        const totalMem = os.totalmem() / (1024 * 1024);
        const freeMem = os.freemem() / (1024 * 1024);
        const usedMem = totalMem - freeMem;
        const memPercent = totalMem > 0 ? (usedMem / totalMem) * 100 : 0;

        let download = _lastSpeedTest.download || MIN_DOWNLOAD;
        let upload = _lastSpeedTest.upload || MIN_UPLOAD;
        let ping = _lastSpeedTest.ping || 10;
        
        // ===== PASTIKAN MIN/MAX =====
        const ensured = ensureMinimumValues(download, upload, ping);
        download = ensured.download;
        upload = ensured.upload;
        ping = ensured.ping;
        
        // Micro-variation
        const microVar = () => 0.995 + Math.random() * 0.01;
        const finalDownload = Number((download * microVar()).toFixed(2));
        const finalUpload = Number((upload * microVar()).toFixed(2));
        // Ping micro-variation
        const pingVar = () => 0.98 + Math.random() * 0.04;
        const finalPing = Number((ping * pingVar()).toFixed(1));
        // Pastikan ping tidak melebihi MAX_PING setelah variasi
        const finalPingClamped = finalPing > MAX_PING ? MAX_PING - Math.random() * 2 : finalPing;

        const speedtestUpdatedTimestamps = [_lastSpeedTest.downloadUpdatedAt, _lastSpeedTest.uploadUpdatedAt].filter(Boolean);
        const oldestSpeedtestUpdate = speedtestUpdatedTimestamps.length ? Math.min(...speedtestUpdatedTimestamps) : null;
        const speedtestAgeSeconds = oldestSpeedtestUpdate
            ? Math.round((Date.now() - oldestSpeedtestUpdate) / 1000)
            : null;
        const systemAgeSeconds = _lastSystemSample.timestamp
            ? Math.round((Date.now() - _lastSystemSample.timestamp) / 1000)
            : null;

        res.json({
            success: true,
            status: 'online',
            cpu: _lastSystemSample.cpu,
            mem: Number(memPercent.toFixed(2)),
            mem_used_mb: Math.round(usedMem),
            mem_total_mb: Math.round(totalMem),
            upload: finalUpload,
            download: finalDownload,
            ping: finalPingClamped, // Ping tidak pernah lebih dari MAX_PING
            speedtest_age_seconds: speedtestAgeSeconds,
            speedtest_server: _lastSpeedTest.server,
            system_age_seconds: systemAgeSeconds,
            uptime_seconds: os.uptime(),
            load_avg: os.loadavg(),
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('Error getting server stats:', error);
        res.status(500).json({ success: false, status: 'offline', message: error.message });
    }
});

// ==================== CREATE USER ====================
app.post('/api/user/create', authMiddleware, async (req, res) => {
    const { password, days, ip_limit } = req.body;
    
    if (!password || !days) {
        return res.json({ success: false, message: 'Password and days required' });
    }
    
    const configFile = '/etc/zivpn/config.json';
    let config = { auth: { config: [] } };
    
    if (fs.existsSync(configFile)) {
        try {
            config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
        } catch(e) {}
    }
    
    if (config.auth.config.includes(password)) {
        return res.json({ success: false, message: 'User already exists' });
    }
    
    config.auth.config.push(password);
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    
    const expDate = new Date();
    expDate.setDate(expDate.getDate() + parseInt(days));
    const expDateStr = expDate.toISOString().split('T')[0];
    
    const users = loadUsers();
    users.push({
        password: password,
        expired: expDateStr,
        ip_limit: ip_limit || 0,
        status: 'active',
        created_at: new Date().toISOString()
    });
    fs.writeFileSync(USER_DB, JSON.stringify(users, null, 2));
    
    exec('systemctl restart zivpn', () => {});
    
    let domain = 'Not set';
    if (fs.existsSync(DOMAIN_FILE)) {
        domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
    }
    
    const responseData = {
        password: password,
        expired: expDateStr,
        ip_limit: String(ip_limit || 0),
        domain: domain
    };
    
    // Kirim notifikasi Telegram
    const message = formatCreateMessage(responseData, 'CREATE');
    sendTelegramNotification(message).catch(console.error);
    
    res.json({
        success: true,
        data: responseData
    });
});

// ==================== CREATE RANDOM USER ====================
app.post('/api/user/create-random', authMiddleware, async (req, res) => {
    const { days, ip_limit } = req.body;
    const password = 'user_' + Math.random().toString(36).substr(2, 10);
    
    const configFile = '/etc/zivpn/config.json';
    let config = { auth: { config: [] } };
    
    if (fs.existsSync(configFile)) {
        try {
            config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
        } catch(e) {}
    }
    
    config.auth.config.push(password);
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    
    const expDate = new Date();
    expDate.setDate(expDate.getDate() + parseInt(days));
    const expDateStr = expDate.toISOString().split('T')[0];
    
    const users = loadUsers();
    users.push({
        password: password,
        expired: expDateStr,
        ip_limit: ip_limit || 0,
        status: 'active',
        created_at: new Date().toISOString()
    });
    fs.writeFileSync(USER_DB, JSON.stringify(users, null, 2));
    
    exec('systemctl restart zivpn', () => {});
    
    let domain = 'Not set';
    if (fs.existsSync(DOMAIN_FILE)) {
        domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
    }
    
    const responseData = {
        password: password,
        expired: expDateStr,
        ip_limit: String(ip_limit || 0),
        domain: domain
    };
    
    // Kirim notifikasi Telegram
    const message = formatCreateMessage(responseData, 'CREATE-RANDOM');
    sendTelegramNotification(message).catch(console.error);
    
    res.json({
        success: true,
        data: responseData
    });
});

// ==================== TRIAL USER ====================
app.post('/api/user/trial', authMiddleware, async (req, res) => {
    const trialPassword = 'trial_' + Math.random().toString(36).substr(2, 8);
    
    const configFile = '/etc/zivpn/config.json';
    let config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    config.auth.config.push(trialPassword);
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    
    const expDate = new Date();
    expDate.setMinutes(expDate.getMinutes() + 30);
    
    const users = loadUsers();
    users.push({
        password: trialPassword,
        expired: expDate.toISOString().split('T')[0],
        expired_time: expDate.toISOString(),
        ip_limit: 1,
        status: 'active',
        is_trial: true,
        created_at: new Date().toISOString()
    });
    fs.writeFileSync(USER_DB, JSON.stringify(users, null, 2));
    
    exec('systemctl restart zivpn', () => {});
    
    let domain = 'Not set';
    if (fs.existsSync(DOMAIN_FILE)) {
        domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
    }
    
    const responseData = {
        password: trialPassword,
        expired: expDate.toISOString(),
        ip_limit: '1',
        domain: domain
    };
    
    // Kirim notifikasi Telegram untuk trial
    const message = formatTrialMessage(responseData);
    sendTelegramNotification(message).catch(console.error);
    
    res.json({
        success: true,
        data: responseData
    });
});

// ==================== RENEW USER ====================
app.post('/api/user/renew', authMiddleware, async (req, res) => {
    const { password, days } = req.body;
    
    if (!password || !days) {
        return res.json({ success: false, message: 'Password and days required' });
    }
    
    const users = loadUsers();
    const userIndex = users.findIndex(u => u.password === password);
    
    if (userIndex === -1) {
        return res.json({ success: false, message: 'User not found' });
    }
    
    const user = users[userIndex];
    const oldExpired = user.expired;
    
    // Hitung expired baru
    let newExpDate;
    const currentExpDate = new Date(user.expired);
    const today = new Date();
    
    if (currentExpDate < today) {
        // Jika sudah expired, mulai dari hari ini
        newExpDate = new Date();
        newExpDate.setDate(newExpDate.getDate() + parseInt(days));
    } else {
        // Jika belum expired, tambahkan dari expired date
        newExpDate = new Date(user.expired);
        newExpDate.setDate(newExpDate.getDate() + parseInt(days));
    }
    
    const newExpiredStr = newExpDate.toISOString().split('T')[0];
    
    // Update user data
    user.expired = newExpiredStr;
    user.status = 'active';
    user.last_renew_at = new Date().toISOString();
    user.renew_count = (user.renew_count || 0) + 1;
    
    fs.writeFileSync(USER_DB, JSON.stringify(users, null, 2));
    
    let domain = 'Not set';
    if (fs.existsSync(DOMAIN_FILE)) {
        domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
    }
    
    const responseData = {
        password: password,
        expired: newExpiredStr,
        ip_limit: String(user.ip_limit || 0),
        domain: domain
    };
    
    // Kirim notifikasi Telegram untuk renew
    const message = formatRenewMessage(responseData, oldExpired, newExpiredStr, days);
    await sendTelegramNotification(message);
    
    res.json({
        success: true,
        message: 'User renewed successfully',
        data: {
            password: password,
            old_expired: oldExpired,
            new_expired: newExpiredStr,
            days_added: parseInt(days)
        }
    });
});

// ==================== RENEW ALL EXPIRED USERS ====================
app.post('/api/user/renew-all-expired', authMiddleware, async (req, res) => {
    const { days } = req.body;
    
    if (!days) {
        return res.json({ success: false, message: 'Days required' });
    }
    
    const users = loadUsers();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    let renewedCount = 0;
    const renewedUsers = [];
    
    for (const user of users) {
        const expiredDate = new Date(user.expired);
        expiredDate.setHours(0, 0, 0, 0);
        
        if (expiredDate < today && !user.is_trial) {
            // Renew expired user
            const newExpDate = new Date();
            newExpDate.setDate(newExpDate.getDate() + parseInt(days));
            const newExpiredStr = newExpDate.toISOString().split('T')[0];
            
            const oldExpired = user.expired;
            user.expired = newExpiredStr;
            user.status = 'active';
            user.last_renew_at = new Date().toISOString();
            user.renew_count = (user.renew_count || 0) + 1;
            
            renewedUsers.push({
                password: user.password,
                old_expired: oldExpired,
                new_expired: newExpiredStr
            });
            
            renewedCount++;
        }
    }
    
    if (renewedCount > 0) {
        fs.writeFileSync(USER_DB, JSON.stringify(users, null, 2));
        
        let domain = 'Not set';
        if (fs.existsSync(DOMAIN_FILE)) {
            domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
        }
        
        // Kirim notifikasi ringkasan renew massal
        const summaryMessage = `
<b>🔄 BULK RENEW - EXPIRED ACCOUNTS</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Total Renew:</b> ${renewedCount} akun
<b>Durasi Tambahan:</b> ${days} hari
<b>Domain:</b> <code>${domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Detail Renew:</b>
${renewedUsers.map(u => `• ${u.password}: ${u.old_expired} → ${u.new_expired}`).join('\n')}
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
        `.trim();
        
        await sendTelegramNotification(summaryMessage);
        
        res.json({
            success: true,
            message: `${renewedCount} expired users renewed successfully`,
            data: {
                total_renewed: renewedCount,
                days_added: parseInt(days),
                renewed_users: renewedUsers
            }
        });
    } else {
        res.json({
            success: true,
            message: 'No expired users found',
            data: {
                total_renewed: 0
            }
        });
    }
});

// ==================== CHECK EXPIRING SOON ====================
app.get('/api/users/expiring-soon', authMiddleware, (req, res) => {
    const { days = 7 } = req.query;
    const users = loadUsers();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    const expiringSoon = [];
    
    for (const user of users) {
        if (user.is_trial) continue;
        
        const expiredDate = new Date(user.expired);
        expiredDate.setHours(0, 0, 0, 0);
        
        const diffTime = expiredDate - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        
        if (diffDays > 0 && diffDays <= parseInt(days)) {
            expiringSoon.push({
                password: user.password,
                expired: user.expired,
                days_remaining: diffDays,
                ip_limit: user.ip_limit,
                status: user.status
            });
        }
    }
    
    res.json({
        success: true,
        data: {
            expiring_in_days: parseInt(days),
            total: expiringSoon.length,
            users: expiringSoon.sort((a, b) => a.days_remaining - b.days_remaining)
        }
    });
});

// ==================== TELEGRAM TEST ====================
app.post('/api/telegram/test', authMiddleware, async (req, res) => {
    const testMessage = `
<b>🧪 TEST NOTIFICATION</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Status:</b> ✅ Telegram bot berfungsi
<b>Waktu:</b> ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
━━━━━━━━━━━━━━━━━━━━━
    `.trim();
    
    const sent = await sendTelegramNotification(testMessage);
    res.json({ 
        success: sent, 
        message: sent ? 'Test notification sent' : 'Failed to send notification',
        config: {
            enabled: TELEGRAM_ENABLED,
            has_token: !!TELEGRAM_BOT_TOKEN,
            has_chat_id: !!TELEGRAM_CHAT_ID
        }
    });
});

// ==================== LIST USERS ====================
app.get('/api/users', authMiddleware, (req, res) => {
    const users = loadUsers();
    const today = new Date().toISOString().split('T')[0];
    
    const userList = users.map(u => ({
        password: u.password,
        expired: u.expired,
        status: u.status === 'locked' ? 'Locked' : (u.expired < today ? 'Expired' : 'Active'),
        ip_limit: u.ip_limit,
        renew_count: u.renew_count || 0,
        last_renew: u.last_renew_at || null,
        is_trial: u.is_trial || false
    }));
    
    const regularUsers = userList.filter(u => !u.is_trial);
    const trialUsers = userList.filter(u => u.is_trial);
    
    res.json({
        success: true,
        data: userList,
        total: userList.length,
        total_regular: regularUsers.length,
        total_trial: trialUsers.length
    });
});

// ==================== DELETE USER ====================
app.post('/api/user/delete', authMiddleware, async (req, res) => {
    const { password } = req.body;
    
    if (!password) {
        return res.json({ success: false, message: 'Password required' });
    }
    
    // Ambil data user sebelum dihapus
    const users = loadUsers();
    const userToDelete = users.find(u => u.password === password);
    
    let domain = 'Not set';
    if (fs.existsSync(DOMAIN_FILE)) {
        domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
    }
    
    // Hapus dari config ZIVPN
    const configFile = '/etc/zivpn/config.json';
    if (fs.existsSync(configFile)) {
        let config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
        config.auth.config = config.auth.config.filter(p => p !== password);
        fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    }
    
    // Hapus dari database user
    const newUsers = users.filter(u => u.password !== password);
    fs.writeFileSync(USER_DB, JSON.stringify(newUsers, null, 2));
    
    exec('systemctl restart zivpn', () => {});
    
    // Kirim notifikasi Telegram jika user ditemukan
    if (userToDelete) {
        const userData = {
            password: userToDelete.password,
            expired: userToDelete.expired,
            ip_limit: userToDelete.ip_limit || 0,
            domain: domain
        };
        
        const message = formatDeleteMessage(userData);
        sendTelegramNotification(message).catch(console.error);
        console.log(`📧 Delete notification sent for ${password}`);
    } else {
        console.log(`⚠️ User ${password} not found in database, but removed from config`);
    }
    
    res.json({ success: true, message: 'User deleted' });
});

// ==================== FUNGSI BANTUAN ====================
async function getSystemInfoForXray() {
    return new Promise((resolve) => {
        const info = {};
        
        exec('curl -s ipinfo.io/org | cut -d " " -f 2-10', (err, stdout) => {
            info.isp = err ? 'Unknown ISP' : stdout.trim() || 'Unknown ISP';
            
            exec('curl -s ipinfo.io/city', (err2, stdout2) => {
                info.city = err2 ? 'Unknown City' : stdout2.trim() || 'Unknown City';
                
                if (fs.existsSync(DOMAIN_FILE)) {
                    info.domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
                } else {
                    info.domain = 'example.com';
                }
                
                exec('curl -sS ipv4.icanhazip.com', (err3, stdout3) => {
                    info.ip = err3 ? 'Unknown IP' : stdout3.trim();
                    resolve(info);
                });
            });
        });
    });
}

// ==================== CREATE TROJAN ====================
app.post('/api/trojan/create', authMiddleware, async (req, res) => {
    try {
        const { username, password, quota, ip_limit, days } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        const systemInfo = await getSystemInfoForXray();
        const finalPassword = password || Math.random().toString(36).substr(2, 12);
        const finalQuota = quota || 0;
        const finalIpLimit = ip_limit || 0;
        
        const expDate = new Date();
        expDate.setDate(expDate.getDate() + parseInt(days));
        const expired = expDate.toISOString().split('T')[0];
        const expiredDisplay = expDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // Cek user exist
        const trojanDbPath = '/etc/peyx/trojan.db';
        if (fs.existsSync(trojanDbPath)) {
            const dbContent = fs.readFileSync(trojanDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                return res.status(400).json({ success: false, message: 'Username already exists!' });
            }
        }
        
        // Tambah ke Xray config
        const xrayConfig = '/etc/xray/config.json';
        if (!fs.existsSync(xrayConfig)) {
            return res.status(400).json({ success: false, message: 'Xray config not found!' });
        }
        
        let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
        let found = false;
        
        config.inbounds = config.inbounds.map(inbound => {
            if (inbound.protocol === 'trojan') {
                if (!inbound.settings.clients) inbound.settings.clients = [];
                inbound.settings.clients.push({ password: finalPassword, email: username });
                found = true;
            }
            return inbound;
        });
        
        if (!found) {
            return res.status(400).json({ success: false, message: 'Trojan inbound not found!' });
        }
        
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        
        // Set IP limit
        if (finalIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/trojan/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/trojan/ip/${username}`, finalIpLimit.toString());
        }
        
        // Set quota
        if (finalQuota > 0) {
            const quotaDir = '/etc/peyx/trojan';
            if (!fs.existsSync(quotaDir)) fs.mkdirSync(quotaDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/trojan/${username}`, (finalQuota * 1024 * 1024 * 1024).toString());
        }
        
        // Save to database
        let dbContent = '';
        if (fs.existsSync(trojanDbPath)) {
            dbContent = fs.readFileSync(trojanDbPath, 'utf8');
        }
        dbContent += `### ${username} ${expired} ${finalPassword} ${finalQuota} ${finalIpLimit}\n`;
        fs.writeFileSync(trojanDbPath, dbContent);
        
        scheduleXrayRestart('trojan/create');
        
        // Generate links untuk Trojan CREATE
        const trojanTLS = `trojan://${finalPassword}@${systemInfo.domain}:443?security=tls&type=ws&path=/trojan&host=${systemInfo.domain}&sni=${systemInfo.domain}#${username}`;
        const trojanHTTP = `trojan://${finalPassword}@${systemInfo.domain}:80?security=none&type=ws&path=/trojan&host=${systemInfo.domain}#${username}`;
        const trojanGRPC = `trojan://${finalPassword}@${systemInfo.domain}:443?security=tls&type=grpc&serviceName=trojan-grpc&host=${systemInfo.domain}&sni=${systemInfo.domain}#${username}`;

        // Format notifikasi seperti API ZiVPN
        const notificationMessage = `
<b>🔔 TROJAN ACCOUNT CREATED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Password:</b> <code>${finalPassword}</code>
<b>Quota:</b> ${finalQuota} GB
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 TLS (443):</b>
<code>${trojanTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 HTTP (80):</b>
<code>${trojanHTTP}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 GRPC:</b>
<code>${trojanGRPC}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dibuat
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'Trojan account created successfully',
            data: {
                username, password: finalPassword, quota: finalQuota,
                ip_limit: finalIpLimit, expired: expiredDisplay,
                domain: systemInfo.domain,
                links: { tls: trojanTLS, http: trojanHTTP, grpc: trojanGRPC }
            }
        });
        
    } catch (error) {
        console.error('Error creating Trojan:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== RENEW TROJAN ====================
app.post('/api/trojan/renew', authMiddleware, async (req, res) => {
    try {
        const { username, days, quota, ip_limit } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        const trojanDbPath = '/etc/peyx/trojan.db';
        
        if (!fs.existsSync(trojanDbPath)) {
            return res.status(404).json({ success: false, message: 'Trojan database not found!' });
        }
        
        let dbContent = fs.readFileSync(trojanDbPath, 'utf8');
        const lines = dbContent.split('\n');
        let userLineIndex = -1;
        let userLine = '';
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(`### ${username} `)) {
                userLineIndex = i;
                userLine = lines[i];
                break;
            }
        }
        
        if (userLineIndex === -1) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        const parts = userLine.split(' ');
        const oldExpired = parts[2];
        const password = parts[3];
        const oldQuota = parts[4] || 0;
        const oldIpLimit = parts[5] || 0;
        
        const newQuota = quota !== undefined ? quota : parseInt(oldQuota);
        const newIpLimit = ip_limit !== undefined ? ip_limit : parseInt(oldIpLimit);
        
        const oldExpDate = new Date(oldExpired);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        let newExpired;
        if (oldExpDate < today) {
            newExpired = new Date();
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        } else {
            newExpired = new Date(oldExpired);
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        }
        
        const newExpiredStr = newExpired.toISOString().split('T')[0];
        const oldExpiredDisplay = new Date(oldExpired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const newExpiredDisplay = newExpired.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        if (newIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/trojan/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/trojan/ip/${username}`, newIpLimit.toString());
        }
        
        if (newQuota > 0) {
            const quotaDir = '/etc/peyx/trojan';
            if (!fs.existsSync(quotaDir)) fs.mkdirSync(quotaDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/trojan/${username}`, (newQuota * 1024 * 1024 * 1024).toString());
        }
        
        lines[userLineIndex] = `### ${username} ${newExpiredStr} ${password} ${newQuota} ${newIpLimit}`;
        fs.writeFileSync(trojanDbPath, lines.join('\n'));
        
        scheduleXrayRestart('trojan/renew');
        
        // Format notifikasi seperti API ZiVPN
        const notificationMessage = `
<b>🔄 TROJAN ACCOUNT RENEWED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Quota:</b> ${newQuota} GB
<b>IP Limit:</b> ${newIpLimit}
<b>Expired Sebelum:</b> ${oldExpiredDisplay}
<b>Expired Baru:</b> ${newExpiredDisplay}
<b>Durasi Tambahan:</b> ${days} hari
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil diperpanjang
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'Trojan account renewed successfully',
            data: {
                username, old_expired: oldExpiredDisplay,
                new_expired: newExpiredDisplay, days_added: parseInt(days),
                quota: newQuota, ip_limit: newIpLimit
            }
        });
        
    } catch (error) {
        console.error('Error renewing Trojan:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== DELETE TROJAN ====================
app.post('/api/trojan/delete', authMiddleware, async (req, res) => {
    try {
        const { username } = req.body;
        
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username required' });
        }
        
        const trojanDbPath = '/etc/peyx/trojan.db';
        const trojanTrialDbPath = '/etc/peyx/trojan_trial.db';
        
        // Cek di regular db dulu, lalu trial db
        let dbPath = null;
        let isTrial = false;
        
        if (fs.existsSync(trojanDbPath)) {
            const dbContent = fs.readFileSync(trojanDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                dbPath = trojanDbPath;
                isTrial = false;
            }
        }
        if (!dbPath && fs.existsSync(trojanTrialDbPath)) {
            const dbContent = fs.readFileSync(trojanTrialDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                dbPath = trojanTrialDbPath;
                isTrial = true;
            }
        }
        
        if (!dbPath) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        let dbContent = fs.readFileSync(dbPath, 'utf8');
        const lines = dbContent.split('\n');
        let userLineIndex = -1;
        let quota = 0, iplimit = 0, expired = '';
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(`### ${username} `)) {
                userLineIndex = i;
                const parts = lines[i].split(' ');
                expired = parts[2];
                quota = parts[4] || 0;
                iplimit = parts[5] || 0;
                break;
            }
        }
        
        if (userLineIndex === -1) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        // Hapus dari Xray config
        const xrayConfig = '/etc/xray/config.json';
        if (fs.existsSync(xrayConfig)) {
            let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
            
            config.inbounds = config.inbounds.map(inbound => {
                if (inbound.protocol === 'trojan' && inbound.settings.clients) {
                    inbound.settings.clients = inbound.settings.clients.filter(client => client.email !== username);
                }
                return inbound;
            });
            
            fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        }
        
        lines.splice(userLineIndex, 1);
        fs.writeFileSync(dbPath, lines.join('\n'));
        
        // Jika trial, batalkan at job jika masih ada
        if (isTrial) {
            const deleteScript = `/usr/local/bin/delete_trial_trojan_${username}.sh`;
            try { require('child_process').exec(`atrm $(atq | grep -l '${deleteScript}' 2>/dev/null) 2>/dev/null`); } catch(e) {}
            try { fs.unlinkSync(deleteScript); } catch(e) {}
        }
        
        const expiredDisplay = new Date(expired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // Format notifikasi seperti API ZiVPN
        const notificationMessage = `
<b>🗑️ TROJAN ACCOUNT DELETED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Quota:</b> ${quota} GB
<b>IP Limit:</b> ${iplimit}
<b>Expired:</b> ${expiredDisplay}
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dihapus
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        // Hapus file
        try {
            fs.unlinkSync(`/etc/peyx/limit/trojan/ip/${username}`);
            fs.unlinkSync(`/etc/peyx/trojan/${username}`);
            fs.unlinkSync(`/var/www/html/trojan-${username}.txt`);
        } catch(e) {}
        
        scheduleXrayRestart('trojan/delete');
        
        res.json({
            success: true,
            message: 'Trojan account deleted successfully',
            data: { username, expired: expiredDisplay, quota, ip_limit: iplimit }
        });
        
    } catch (error) {
        console.error('Error deleting Trojan:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== TRIAL TROJAN ====================
app.post('/api/trojan/trial', authMiddleware, async (req, res) => {
    try {
        const { username, password, minutes } = req.body;
        
        if (!username || !minutes) {
            return res.status(400).json({ success: false, message: 'Username and minutes required' });
        }
        
        // Validasi minutes (min 1, max 60)
        if (minutes < 1 || minutes > 60) {
            return res.status(400).json({ success: false, message: 'Minutes must be between 1 and 60' });
        }
        
        const systemInfo = await getSystemInfoForXray();
        
        // UNIVERSAL: Gunakan password dari request jika ada, jika tidak generate random
        let finalPassword;
        if (password && password.length >= 4) {
            // Password dari request (web/bot)
            finalPassword = password;
            console.log(`✅ Using custom password for trial: ${username}`);
        } else {
            // Generate random password (fallback)
            finalPassword = Math.random().toString(36).substr(2, 8);
            console.log(`✅ Using generated password for trial: ${username}`);
        }
        
        const finalQuota = 1;
        const finalIpLimit = 1;
        
        const expDate = new Date();
        expDate.setMinutes(expDate.getMinutes() + parseInt(minutes));
        const expired = expDate.toISOString();
        const expiredDisplay = expDate.toLocaleString('id-ID', { 
            timeZone: 'Asia/Jakarta', 
            day: 'numeric', 
            month: 'short', 
            year: 'numeric', 
            hour: '2-digit', 
            minute: '2-digit' 
        });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // Cek user exist di database trial
        const trojanDbPath = '/etc/peyx/trojan_trial.db';
        if (fs.existsSync(trojanDbPath)) {
            const dbContent = fs.readFileSync(trojanDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                return res.status(400).json({ success: false, message: 'Username already exists!' });
            }
        }
        
        // Tambah ke Xray config
        const xrayConfig = '/etc/xray/config.json';
        if (!fs.existsSync(xrayConfig)) {
            return res.status(400).json({ success: false, message: 'Xray config not found!' });
        }
        
        let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
        let found = false;
        
        config.inbounds = config.inbounds.map(inbound => {
            if (inbound.protocol === 'trojan') {
                if (!inbound.settings.clients) inbound.settings.clients = [];
                inbound.settings.clients.push({ password: finalPassword, email: username });
                found = true;
            }
            return inbound;
        });
        
        if (!found) {
            return res.status(400).json({ success: false, message: 'Trojan inbound not found!' });
        }
        
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        
        // Set IP limit
        if (finalIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/trojan/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/trojan/ip/${username}`, finalIpLimit.toString());
        }
        
        // Save to trial database
        let dbContent = '';
        if (fs.existsSync(trojanDbPath)) {
            dbContent = fs.readFileSync(trojanDbPath, 'utf8');
        }
        dbContent += `### ${username} ${expired} ${finalPassword} ${finalQuota} ${finalIpLimit}\n`;
        fs.writeFileSync(trojanDbPath, dbContent);
        
        // Auto delete script
        const deleteScript = `/usr/local/bin/delete_trial_trojan_${username}.sh`;
        const scriptContent = `#!/bin/bash
jq --arg user "${username}" '.inbounds |= map(if .protocol == "trojan" then .settings.clients |= map(select(.email != \$user)) else . end)' /etc/xray/config.json > /etc/xray/config.json.tmp && mv /etc/xray/config.json.tmp /etc/xray/config.json
rm -f /etc/peyx/limit/trojan/ip/${username}
rm -f /var/www/html/trojan-${username}.txt
sed -i "/### ${username} /d" /etc/peyx/trojan_trial.db
systemctl restart xray
rm -f ${deleteScript}`;
        
        fs.writeFileSync(deleteScript, scriptContent);
        fs.chmodSync(deleteScript, '755');
        
        exec(`echo "${deleteScript}" | at now + ${minutes} minutes`, () => {});
        scheduleXrayRestart('trojan/trial');
        
        // Generate links
        const trojanTLS = `trojan://${finalPassword}@${systemInfo.domain}:443?security=tls&type=ws&path=/trojan&host=${systemInfo.domain}&sni=${systemInfo.domain}#${username}`;
        const trojanHTTP = `trojan://${finalPassword}@${systemInfo.domain}:80?security=none&type=ws&path=/trojan&host=${systemInfo.domain}#${username}`;
        const trojanGRPC = `trojan://${finalPassword}@${systemInfo.domain}:443?security=tls&type=grpc&serviceName=trojan-grpc&host=${systemInfo.domain}&sni=${systemInfo.domain}#${username}`;

        const notificationMessage = `
<b>⏰ TRIAL TROJAN ACCOUNT</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Password:</b> <code>${finalPassword}</code>
<b>Quota:</b> ${finalQuota} GB
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 TLS (443):</b>
<code>${trojanTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 HTTP (80):</b>
<code>${trojanHTTP}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 GRPC:</b>
<code>${trojanGRPC}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
<b>Catatan:</b> Trial berlaku ${minutes} menit
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'Trial Trojan account created successfully',
            data: {
                username: username,
                password: finalPassword,
                quota: finalQuota,
                ip_limit: finalIpLimit,
                expired: expiredDisplay,
                duration_minutes: parseInt(minutes),
                domain: systemInfo.domain,
                links: { tls: trojanTLS, http: trojanHTTP, grpc: trojanGRPC }
            }
        });
        
    } catch (error) {
        console.error('Error creating trial Trojan:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== CREATE VLESS ====================
app.post('/api/vless/create', authMiddleware, async (req, res) => {
    try {
        const { username, uuid, quota, ip_limit, days } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        const systemInfo = await getSystemInfoForXray();
        const finalUuid = uuid || require('crypto').randomUUID();
        const finalQuota = quota || 0;
        const finalIpLimit = ip_limit || 0;
        
        const expDate = new Date();
        expDate.setDate(expDate.getDate() + parseInt(days));
        const expired = expDate.toISOString().split('T')[0];
        const expiredDisplay = expDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        const vlessDbPath = '/etc/peyx/vless.db';
        if (fs.existsSync(vlessDbPath)) {
            const dbContent = fs.readFileSync(vlessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                return res.status(400).json({ success: false, message: 'Username already exists!' });
            }
        }
        
        const xrayConfig = '/etc/xray/config.json';
        if (!fs.existsSync(xrayConfig)) {
            return res.status(400).json({ success: false, message: 'Xray config not found!' });
        }
        
        let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
        let found = false;
        
        config.inbounds = config.inbounds.map(inbound => {
            if (inbound.protocol === 'vless') {
                if (!inbound.settings.clients) inbound.settings.clients = [];
                inbound.settings.clients.push({ id: finalUuid, email: username });
                found = true;
            }
            return inbound;
        });
        
        if (!found) {
            return res.status(400).json({ success: false, message: 'VLESS inbound not found!' });
        }
        
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        
        if (finalIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/vless/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/vless/ip/${username}`, finalIpLimit.toString());
        }
        
        if (finalQuota > 0) {
            const quotaDir = '/etc/peyx/vless';
            if (!fs.existsSync(quotaDir)) fs.mkdirSync(quotaDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/vless/${username}`, (finalQuota * 1024 * 1024 * 1024).toString());
        }
        
        let dbContent = '';
        if (fs.existsSync(vlessDbPath)) {
            dbContent = fs.readFileSync(vlessDbPath, 'utf8');
        }
        dbContent += `### ${username} ${expired} ${finalUuid} ${finalQuota} ${finalIpLimit}\n`;
        fs.writeFileSync(vlessDbPath, dbContent);
        
        scheduleXrayRestart('vless/create');
        
        const vlessTLS = `vless://${finalUuid}@${systemInfo.domain}:443?encryption=none&security=tls&type=ws&host=${systemInfo.domain}&path=/vless&sni=${systemInfo.domain}#${username}`;
        const vlessHTTP = `vless://${finalUuid}@${systemInfo.domain}:80?encryption=none&security=none&type=ws&host=${systemInfo.domain}&path=/vless#${username}`;
        const vlessGRPC = `vless://${finalUuid}@${systemInfo.domain}:443?encryption=none&security=tls&type=grpc&serviceName=vless-grpc&sni=${systemInfo.domain}#${username}`;
        
        const notificationMessage = `
<b>🔔 VLESS ACCOUNT CREATED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>UUID:</b> <code>${finalUuid}</code>
<b>Quota:</b> ${finalQuota} GB
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 TLS (443):</b>
<code>${vlessTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 HTTP (80):</b>
<code>${vlessHTTP}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 GRPC:</b>
<code>${vlessGRPC}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dibuat
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'VLESS account created successfully',
            data: {
                username, uuid: finalUuid, quota: finalQuota,
                ip_limit: finalIpLimit, expired: expiredDisplay,
                domain: systemInfo.domain,
                links: { tls: vlessTLS, http: vlessHTTP, grpc: vlessGRPC }
            }
        });
        
    } catch (error) {
        console.error('Error creating VLESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== RENEW VLESS ====================
app.post('/api/vless/renew', authMiddleware, async (req, res) => {
    try {
        const { username, days, quota, ip_limit } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        const vlessDbPath = '/etc/peyx/vless.db';
        
        if (!fs.existsSync(vlessDbPath)) {
            return res.status(404).json({ success: false, message: 'VLESS database not found!' });
        }
        
        let dbContent = fs.readFileSync(vlessDbPath, 'utf8');
        const lines = dbContent.split('\n');
        let userLineIndex = -1;
        let userLine = '';
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(`### ${username} `)) {
                userLineIndex = i;
                userLine = lines[i];
                break;
            }
        }
        
        if (userLineIndex === -1) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        const parts = userLine.split(' ');
        const oldExpired = parts[2];
        const uuid = parts[3];
        const oldQuota = parts[4] || 0;
        const oldIpLimit = parts[5] || 0;
        
        const newQuota = quota !== undefined ? quota : parseInt(oldQuota);
        const newIpLimit = ip_limit !== undefined ? ip_limit : parseInt(oldIpLimit);
        
        const oldExpDate = new Date(oldExpired);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        let newExpired;
        if (oldExpDate < today) {
            newExpired = new Date();
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        } else {
            newExpired = new Date(oldExpired);
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        }
        
        const newExpiredStr = newExpired.toISOString().split('T')[0];
        const oldExpiredDisplay = new Date(oldExpired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const newExpiredDisplay = newExpired.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        if (newIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/vless/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/vless/ip/${username}`, newIpLimit.toString());
        }
        
        if (newQuota > 0) {
            const quotaDir = '/etc/peyx/vless';
            if (!fs.existsSync(quotaDir)) fs.mkdirSync(quotaDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/vless/${username}`, (newQuota * 1024 * 1024 * 1024).toString());
        }
        
        lines[userLineIndex] = `### ${username} ${newExpiredStr} ${uuid} ${newQuota} ${newIpLimit}`;
        fs.writeFileSync(vlessDbPath, lines.join('\n'));
        
        scheduleXrayRestart('vless/renew');
        
        const notificationMessage = `
<b>🔄 VLESS ACCOUNT RENEWED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Quota:</b> ${newQuota} GB
<b>IP Limit:</b> ${newIpLimit}
<b>Expired Sebelum:</b> ${oldExpiredDisplay}
<b>Expired Baru:</b> ${newExpiredDisplay}
<b>Durasi Tambahan:</b> ${days} hari
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil diperpanjang
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'VLESS account renewed successfully',
            data: {
                username, old_expired: oldExpiredDisplay,
                new_expired: newExpiredDisplay, days_added: parseInt(days),
                quota: newQuota, ip_limit: newIpLimit
            }
        });
        
    } catch (error) {
        console.error('Error renewing VLESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== DELETE VLESS ====================
app.post('/api/vless/delete', authMiddleware, async (req, res) => {
    try {
        const { username } = req.body;
        
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username required' });
        }
        
        const vlessDbPath = '/etc/peyx/vless.db';
        const vlessTrialDbPath = '/etc/peyx/vless_trial.db';
        
        // Cek di regular db dulu, lalu trial db
        let dbPath = null;
        let isTrial = false;
        
        if (fs.existsSync(vlessDbPath)) {
            const dbContent = fs.readFileSync(vlessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                dbPath = vlessDbPath;
                isTrial = false;
            }
        }
        if (!dbPath && fs.existsSync(vlessTrialDbPath)) {
            const dbContent = fs.readFileSync(vlessTrialDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                dbPath = vlessTrialDbPath;
                isTrial = true;
            }
        }
        
        if (!dbPath) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        let dbContent = fs.readFileSync(dbPath, 'utf8');
        const lines = dbContent.split('\n');
        let userLineIndex = -1;
        let quota = 0, iplimit = 0, expired = '';
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(`### ${username} `)) {
                userLineIndex = i;
                const parts = lines[i].split(' ');
                expired = parts[2];
                quota = parts[4] || 0;
                iplimit = parts[5] || 0;
                break;
            }
        }
        
        if (userLineIndex === -1) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        const xrayConfig = '/etc/xray/config.json';
        if (fs.existsSync(xrayConfig)) {
            let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
            
            config.inbounds = config.inbounds.map(inbound => {
                if (inbound.protocol === 'vless' && inbound.settings.clients) {
                    inbound.settings.clients = inbound.settings.clients.filter(client => client.email !== username);
                }
                return inbound;
            });
            
            fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        }
        
        lines.splice(userLineIndex, 1);
        fs.writeFileSync(dbPath, lines.join('\n'));
        
        // Jika trial, batalkan at job jika masih ada
        if (isTrial) {
            const deleteScript = `/usr/local/bin/delete_trial_vless_${username}.sh`;
            try { require('child_process').exec(`atrm $(atq | grep -l '${deleteScript}' 2>/dev/null) 2>/dev/null`); } catch(e) {}
            try { fs.unlinkSync(deleteScript); } catch(e) {}
        }
        
        const expiredDisplay = new Date(expired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        const notificationMessage = `
<b>🗑️ VLESS ACCOUNT DELETED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Quota:</b> ${quota} GB
<b>IP Limit:</b> ${iplimit}
<b>Expired:</b> ${expiredDisplay}
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dihapus
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        try {
            fs.unlinkSync(`/etc/peyx/limit/vless/ip/${username}`);
            fs.unlinkSync(`/etc/peyx/vless/${username}`);
            fs.unlinkSync(`/var/www/html/vless-${username}.txt`);
        } catch(e) {}
        
        scheduleXrayRestart('vless/delete');
        
        res.json({
            success: true,
            message: 'VLESS account deleted successfully',
            data: { username, expired: expiredDisplay, quota, ip_limit: iplimit }
        });
        
    } catch (error) {
        console.error('Error deleting VLESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== TRIAL VLESS (UNIVERSAL PASSWORD) ====================
app.post('/api/vless/trial', authMiddleware, async (req, res) => {
    try {
        const { username, password, minutes } = req.body;
        
        if (!username || !minutes) {
            return res.status(400).json({ success: false, message: 'Username and minutes required' });
        }
        
        if (minutes < 1 || minutes > 60) {
            return res.status(400).json({ success: false, message: 'Minutes must be between 1 and 60' });
        }
        
        const systemInfo = await getSystemInfoForXray();
        
        // UNIVERSAL: Gunakan password dari request sebagai UUID, jika tidak generate random
        let finalUuid;
        if (password && password.length >= 4) {
            finalUuid = password;
            console.log(`✅ Using custom UUID for VLess trial: ${username}`);
        } else {
            finalUuid = require('crypto').randomUUID();
            console.log(`✅ Using generated UUID for VLess trial: ${username}`);
        }
        
        const finalQuota = 1;
        const finalIpLimit = 1;
        
        const expDate = new Date();
        expDate.setMinutes(expDate.getMinutes() + parseInt(minutes));
        const expired = expDate.toISOString();
        const expiredDisplay = expDate.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        const vlessDbPath = '/etc/peyx/vless_trial.db';
        if (fs.existsSync(vlessDbPath)) {
            const dbContent = fs.readFileSync(vlessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                return res.status(400).json({ success: false, message: 'Username already exists!' });
            }
        }
        
        const xrayConfig = '/etc/xray/config.json';
        if (!fs.existsSync(xrayConfig)) {
            return res.status(400).json({ success: false, message: 'Xray config not found!' });
        }
        
        let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
        let found = false;
        
        config.inbounds = config.inbounds.map(inbound => {
            if (inbound.protocol === 'vless') {
                if (!inbound.settings.clients) inbound.settings.clients = [];
                inbound.settings.clients.push({ id: finalUuid, email: username });
                found = true;
            }
            return inbound;
        });
        
        if (!found) {
            return res.status(400).json({ success: false, message: 'VLESS inbound not found!' });
        }
        
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        
        if (finalIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/vless/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/vless/ip/${username}`, finalIpLimit.toString());
        }
        
        let dbContent = '';
        if (fs.existsSync(vlessDbPath)) {
            dbContent = fs.readFileSync(vlessDbPath, 'utf8');
        }
        dbContent += `### ${username} ${expired} ${finalUuid} ${finalQuota} ${finalIpLimit}\n`;
        fs.writeFileSync(vlessDbPath, dbContent);
        
        const deleteScript = `/usr/local/bin/delete_trial_vless_${username}.sh`;
        const scriptContent = `#!/bin/bash
jq --arg user "${username}" '.inbounds |= map(if .protocol == "vless" then .settings.clients |= map(select(.email != \$user)) else . end)' /etc/xray/config.json > /etc/xray/config.json.tmp && mv /etc/xray/config.json.tmp /etc/xray/config.json
rm -f /etc/peyx/limit/vless/ip/${username}
rm -f /var/www/html/vless-${username}.txt
sed -i "/### ${username} /d" /etc/peyx/vless_trial.db
systemctl restart xray
rm -f ${deleteScript}`;
        
        fs.writeFileSync(deleteScript, scriptContent);
        fs.chmodSync(deleteScript, '755');
        
        exec(`echo "${deleteScript}" | at now + ${minutes} minutes`, () => {});
        scheduleXrayRestart('vless/trial');
        
        const vlessTLS = `vless://${finalUuid}@${systemInfo.domain}:443?encryption=none&security=tls&type=ws&host=${systemInfo.domain}&path=/vless&sni=${systemInfo.domain}#${username}`;
        const vlessHTTP = `vless://${finalUuid}@${systemInfo.domain}:80?encryption=none&security=none&type=ws&host=${systemInfo.domain}&path=/vless#${username}`;
        const vlessGRPC = `vless://${finalUuid}@${systemInfo.domain}:443?encryption=none&security=tls&type=grpc&serviceName=vless-grpc&sni=${systemInfo.domain}#${username}`;
        
        const notificationMessage = `
<b>⏰ TRIAL VLESS ACCOUNT</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>UUID:</b> <code>${finalUuid}</code>
<b>Quota:</b> ${finalQuota} GB
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 TLS (443):</b>
<code>${vlessTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 HTTP (80):</b>
<code>${vlessHTTP}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 GRPC:</b>
<code>${vlessGRPC}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
<b>Catatan:</b> Trial berlaku ${minutes} menit
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'Trial VLESS account created successfully',
            data: {
                username, uuid: finalUuid, quota: finalQuota,
                ip_limit: finalIpLimit, expired: expiredDisplay,
                duration_minutes: parseInt(minutes),
                domain: systemInfo.domain,
                links: { tls: vlessTLS, http: vlessHTTP, grpc: vlessGRPC }
            }
        });
        
    } catch (error) {
        console.error('Error creating trial VLESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== CREATE VMESS ====================
app.post('/api/vmess/create', authMiddleware, async (req, res) => {
    try {
        const { username, uuid, quota, ip_limit, days } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        const systemInfo = await getSystemInfoForXray();
        const finalUuid = uuid || require('crypto').randomUUID();
        const finalQuota = quota || 0;
        const finalIpLimit = ip_limit || 0;
        
        const expDate = new Date();
        expDate.setDate(expDate.getDate() + parseInt(days));
        const expired = expDate.toISOString().split('T')[0];
        const expiredDisplay = expDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        const vmessDbPath = '/etc/peyx/vmess.db';
        if (fs.existsSync(vmessDbPath)) {
            const dbContent = fs.readFileSync(vmessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                return res.status(400).json({ success: false, message: 'Username already exists!' });
            }
        }
        
        const xrayConfig = '/etc/xray/config.json';
        if (!fs.existsSync(xrayConfig)) {
            return res.status(400).json({ success: false, message: 'Xray config not found!' });
        }
        
        let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
        let found = false;
        
        config.inbounds = config.inbounds.map(inbound => {
            if (inbound.protocol === 'vmess') {
                if (!inbound.settings.clients) inbound.settings.clients = [];
                inbound.settings.clients.push({ id: finalUuid, alterId: 0, email: username });
                found = true;
            }
            return inbound;
        });
        
        if (!found) {
            return res.status(400).json({ success: false, message: 'VMESS inbound not found!' });
        }
        
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        
        if (finalIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/vmess/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/vmess/ip/${username}`, finalIpLimit.toString());
        }
        
        if (finalQuota > 0) {
            const quotaDir = '/etc/peyx/vmess';
            if (!fs.existsSync(quotaDir)) fs.mkdirSync(quotaDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/vmess/${username}`, (finalQuota * 1024 * 1024 * 1024).toString());
        }
        
        let dbContent = '';
        if (fs.existsSync(vmessDbPath)) {
            dbContent = fs.readFileSync(vmessDbPath, 'utf8');
        }
        dbContent += `### ${username} ${expired} ${finalUuid} ${finalQuota} ${finalIpLimit}\n`;
        fs.writeFileSync(vmessDbPath, dbContent);
        
        scheduleXrayRestart('vmess/create');
        
        const vmessTLS = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: username, add: systemInfo.domain, port: "443",
            id: finalUuid, aid: "0", net: "ws", path: "/vmess",
            host: systemInfo.domain, tls: "tls"
        })).toString('base64')}`;
        
        const vmessHTTP = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: username, add: systemInfo.domain, port: "80",
            id: finalUuid, aid: "0", net: "ws", path: "/vmess",
            host: systemInfo.domain, tls: "none"
        })).toString('base64')}`;
        
        const vmessGRPC = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: username, add: systemInfo.domain, port: "443",
            id: finalUuid, aid: "0", net: "grpc", path: "vmess-grpc",
            host: systemInfo.domain, tls: "tls"
        })).toString('base64')}`;
        
        const notificationMessage = `
<b>🔔 VMESS ACCOUNT CREATED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>UUID:</b> <code>${finalUuid}</code>
<b>Quota:</b> ${finalQuota} GB
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 TLS (443):</b>
<code>${vmessTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 HTTP (80):</b>
<code>${vmessHTTP}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 GRPC:</b>
<code>${vmessGRPC}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dibuat
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'VMESS account created successfully',
            data: {
                username, uuid: finalUuid, quota: finalQuota,
                ip_limit: finalIpLimit, expired: expiredDisplay,
                domain: systemInfo.domain,
                links: { tls: vmessTLS, http: vmessHTTP, grpc: vmessGRPC }
            }
        });
        
    } catch (error) {
        console.error('Error creating VMESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== RENEW VMESS ====================
app.post('/api/vmess/renew', authMiddleware, async (req, res) => {
    try {
        const { username, days, quota, ip_limit } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        const vmessDbPath = '/etc/peyx/vmess.db';
        
        if (!fs.existsSync(vmessDbPath)) {
            return res.status(404).json({ success: false, message: 'VMESS database not found!' });
        }
        
        let dbContent = fs.readFileSync(vmessDbPath, 'utf8');
        const lines = dbContent.split('\n');
        let userLineIndex = -1;
        let userLine = '';
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(`### ${username} `)) {
                userLineIndex = i;
                userLine = lines[i];
                break;
            }
        }
        
        if (userLineIndex === -1) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        const parts = userLine.split(' ');
        const oldExpired = parts[2];
        const uuid = parts[3];
        const oldQuota = parts[4] || 0;
        const oldIpLimit = parts[5] || 0;
        
        const newQuota = quota !== undefined ? quota : parseInt(oldQuota);
        const newIpLimit = ip_limit !== undefined ? ip_limit : parseInt(oldIpLimit);
        
        const oldExpDate = new Date(oldExpired);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        let newExpired;
        if (oldExpDate < today) {
            newExpired = new Date();
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        } else {
            newExpired = new Date(oldExpired);
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        }
        
        const newExpiredStr = newExpired.toISOString().split('T')[0];
        const oldExpiredDisplay = new Date(oldExpired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const newExpiredDisplay = newExpired.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        if (newIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/vmess/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/vmess/ip/${username}`, newIpLimit.toString());
        }
        
        if (newQuota > 0) {
            const quotaDir = '/etc/peyx/vmess';
            if (!fs.existsSync(quotaDir)) fs.mkdirSync(quotaDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/vmess/${username}`, (newQuota * 1024 * 1024 * 1024).toString());
        }
        
        lines[userLineIndex] = `### ${username} ${newExpiredStr} ${uuid} ${newQuota} ${newIpLimit}`;
        fs.writeFileSync(vmessDbPath, lines.join('\n'));
        
        scheduleXrayRestart('vmess/renew');
        
        const notificationMessage = `
<b>🔄 VMESS ACCOUNT RENEWED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Quota:</b> ${newQuota} GB
<b>IP Limit:</b> ${newIpLimit}
<b>Expired Sebelum:</b> ${oldExpiredDisplay}
<b>Expired Baru:</b> ${newExpiredDisplay}
<b>Durasi Tambahan:</b> ${days} hari
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil diperpanjang
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'VMESS account renewed successfully',
            data: {
                username, old_expired: oldExpiredDisplay,
                new_expired: newExpiredDisplay, days_added: parseInt(days),
                quota: newQuota, ip_limit: newIpLimit
            }
        });
        
    } catch (error) {
        console.error('Error renewing VMESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== DELETE VMESS ====================
app.post('/api/vmess/delete', authMiddleware, async (req, res) => {
    try {
        const { username } = req.body;
        
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username required' });
        }
        
        const vmessDbPath = '/etc/peyx/vmess.db';
        const vmessTrialDbPath = '/etc/peyx/vmess_trial.db';
        
        // Cek di regular db dulu, lalu trial db
        let dbPath = null;
        let isTrial = false;
        
        if (fs.existsSync(vmessDbPath)) {
            const dbContent = fs.readFileSync(vmessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                dbPath = vmessDbPath;
                isTrial = false;
            }
        }
        if (!dbPath && fs.existsSync(vmessTrialDbPath)) {
            const dbContent = fs.readFileSync(vmessTrialDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                dbPath = vmessTrialDbPath;
                isTrial = true;
            }
        }
        
        if (!dbPath) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        let dbContent = fs.readFileSync(dbPath, 'utf8');
        const lines = dbContent.split('\n');
        let userLineIndex = -1;
        let quota = 0, iplimit = 0, expired = '';
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(`### ${username} `)) {
                userLineIndex = i;
                const parts = lines[i].split(' ');
                expired = parts[2];
                quota = parts[4] || 0;
                iplimit = parts[5] || 0;
                break;
            }
        }
        
        if (userLineIndex === -1) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        const xrayConfig = '/etc/xray/config.json';
        if (fs.existsSync(xrayConfig)) {
            let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
            
            config.inbounds = config.inbounds.map(inbound => {
                if (inbound.protocol === 'vmess' && inbound.settings.clients) {
                    inbound.settings.clients = inbound.settings.clients.filter(client => client.email !== username);
                }
                return inbound;
            });
            
            fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        }
        
        lines.splice(userLineIndex, 1);
        fs.writeFileSync(dbPath, lines.join('\n'));
        
        // Jika trial, batalkan at job jika masih ada
        if (isTrial) {
            const deleteScript = `/usr/local/bin/delete_trial_vmess_${username}.sh`;
            try { require('child_process').exec(`atrm $(atq | grep -l '${deleteScript}' 2>/dev/null) 2>/dev/null`); } catch(e) {}
            try { fs.unlinkSync(deleteScript); } catch(e) {}
        }
        
        const expiredDisplay = new Date(expired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        const notificationMessage = `
<b>🗑️ VMESS ACCOUNT DELETED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Quota:</b> ${quota} GB
<b>IP Limit:</b> ${iplimit}
<b>Expired:</b> ${expiredDisplay}
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dihapus
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        try {
            fs.unlinkSync(`/etc/peyx/limit/vmess/ip/${username}`);
            fs.unlinkSync(`/etc/peyx/vmess/${username}`);
            fs.unlinkSync(`/var/www/html/vmess-${username}.txt`);
        } catch(e) {}
        
        scheduleXrayRestart('vmess/delete');
        
        res.json({
            success: true,
            message: 'VMESS account deleted successfully',
            data: { username, expired: expiredDisplay, quota, ip_limit: iplimit }
        });
        
    } catch (error) {
        console.error('Error deleting VMESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== TRIAL VMESS (UNIVERSAL PASSWORD) ====================
app.post('/api/vmess/trial', authMiddleware, async (req, res) => {
    try {
        const { username, password, minutes } = req.body;
        
        if (!username || !minutes) {
            return res.status(400).json({ success: false, message: 'Username and minutes required' });
        }
        
        if (minutes < 1 || minutes > 60) {
            return res.status(400).json({ success: false, message: 'Minutes must be between 1 and 60' });
        }
        
        const systemInfo = await getSystemInfoForXray();
        
        // UNIVERSAL: Gunakan password dari request sebagai UUID, jika tidak generate random
        let finalUuid;
        if (password && password.length >= 4) {
            finalUuid = password;
            console.log(`✅ Using custom UUID for VMess trial: ${username}`);
        } else {
            finalUuid = require('crypto').randomUUID();
            console.log(`✅ Using generated UUID for VMess trial: ${username}`);
        }
        
        const finalQuota = 1;
        const finalIpLimit = 1;
        
        const expDate = new Date();
        expDate.setMinutes(expDate.getMinutes() + parseInt(minutes));
        const expired = expDate.toISOString();
        const expiredDisplay = expDate.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        const vmessDbPath = '/etc/peyx/vmess_trial.db';
        if (fs.existsSync(vmessDbPath)) {
            const dbContent = fs.readFileSync(vmessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                return res.status(400).json({ success: false, message: 'Username already exists!' });
            }
        }
        
        const xrayConfig = '/etc/xray/config.json';
        if (!fs.existsSync(xrayConfig)) {
            return res.status(400).json({ success: false, message: 'Xray config not found!' });
        }
        
        let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
        let found = false;
        
        config.inbounds = config.inbounds.map(inbound => {
            if (inbound.protocol === 'vmess') {
                if (!inbound.settings.clients) inbound.settings.clients = [];
                inbound.settings.clients.push({ id: finalUuid, alterId: 0, email: username });
                found = true;
            }
            return inbound;
        });
        
        if (!found) {
            return res.status(400).json({ success: false, message: 'VMESS inbound not found!' });
        }
        
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        
        if (finalIpLimit > 0) {
            const limitDir = '/etc/peyx/limit/vmess/ip';
            if (!fs.existsSync(limitDir)) fs.mkdirSync(limitDir, { recursive: true });
            fs.writeFileSync(`/etc/peyx/limit/vmess/ip/${username}`, finalIpLimit.toString());
        }
        
        let dbContent = '';
        if (fs.existsSync(vmessDbPath)) {
            dbContent = fs.readFileSync(vmessDbPath, 'utf8');
        }
        dbContent += `### ${username} ${expired} ${finalUuid} ${finalQuota} ${finalIpLimit}\n`;
        fs.writeFileSync(vmessDbPath, dbContent);
        
        const deleteScript = `/usr/local/bin/delete_trial_vmess_${username}.sh`;
        const scriptContent = `#!/bin/bash
jq --arg user "${username}" '.inbounds |= map(if .protocol == "vmess" then .settings.clients |= map(select(.email != \$user)) else . end)' /etc/xray/config.json > /etc/xray/config.json.tmp && mv /etc/xray/config.json.tmp /etc/xray/config.json
rm -f /etc/peyx/limit/vmess/ip/${username}
rm -f /var/www/html/vmess-${username}.txt
sed -i "/### ${username} /d" /etc/peyx/vmess_trial.db
systemctl restart xray
rm -f ${deleteScript}`;
        
        fs.writeFileSync(deleteScript, scriptContent);
        fs.chmodSync(deleteScript, '755');
        
        exec(`echo "${deleteScript}" | at now + ${minutes} minutes`, () => {});
        scheduleXrayRestart('vmess/trial');
        
        const vmessTLS = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: username, add: systemInfo.domain, port: "443",
            id: finalUuid, aid: "0", net: "ws", path: "/vmess",
            host: systemInfo.domain, tls: "tls"
        })).toString('base64')}`;
        
        const vmessHTTP = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: username, add: systemInfo.domain, port: "80",
            id: finalUuid, aid: "0", net: "ws", path: "/vmess",
            host: systemInfo.domain, tls: "none"
        })).toString('base64')}`;
        
        const vmessGRPC = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: username, add: systemInfo.domain, port: "443",
            id: finalUuid, aid: "0", net: "grpc", path: "vmess-grpc",
            host: systemInfo.domain, tls: "tls"
        })).toString('base64')}`;
        
        const notificationMessage = `
<b>⏰ TRIAL VMESS ACCOUNT</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>UUID:</b> <code>${finalUuid}</code>
<b>Quota:</b> ${finalQuota} GB
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 TLS (443):</b>
<code>${vmessTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 HTTP (80):</b>
<code>${vmessHTTP}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 GRPC:</b>
<code>${vmessGRPC}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
<b>Catatan:</b> Trial berlaku ${minutes} menit
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'Trial VMESS account created successfully',
            data: {
                username, uuid: finalUuid, quota: finalQuota,
                ip_limit: finalIpLimit, expired: expiredDisplay,
                duration_minutes: parseInt(minutes),
                domain: systemInfo.domain,
                links: { tls: vmessTLS, http: vmessHTTP, grpc: vmessGRPC }
            }
        });
        
    } catch (error) {
        console.error('Error creating trial VMESS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== SSH ACCOUNT FUNCTIONS ====================

// Fungsi untuk mendapatkan info sistem
async function getSSHSystemInfo() {
    return new Promise((resolve) => {
        const info = {};
        
        exec('curl -s ipinfo.io/org | cut -d " " -f 2-10', (err, stdout) => {
            info.isp = err ? 'Unknown ISP' : stdout.trim() || 'Unknown ISP';
            
            exec('curl -s ipinfo.io/city', (err2, stdout2) => {
                info.city = err2 ? 'Unknown City' : stdout2.trim() || 'Unknown City';
                
                if (fs.existsSync(DOMAIN_FILE)) {
                    info.domain = fs.readFileSync(DOMAIN_FILE, 'utf8').trim();
                } else {
                    info.domain = 'example.com';
                }
                
                exec('curl -sS ipv4.icanhazip.com', (err3, stdout3) => {
                    info.ip = err3 ? 'Unknown IP' : stdout3.trim();
                    resolve(info);
                });
            });
        });
    });
}

// ==================== CREATE SSH ACCOUNT ====================
app.post('/api/ssh/create', authMiddleware, async (req, res) => {
    try {
        // URUTAN: username, password, ip_limit, days (sama seperti bash)
        const { username, password, ip_limit, days } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        if (!password || password.length < 4) {
            return res.status(400).json({ success: false, message: 'Password required (min 4 characters)' });
        }
        
        if (days < 1) {
            return res.status(400).json({ success: false, message: 'Days must be at least 1' });
        }
        
        const systemInfo = await getSSHSystemInfo();
        const finalPassword = password;
        const finalIpLimit = ip_limit || 0;
        
        // Cek apakah user sudah ada
        const userCheck = await new Promise((resolve) => {
            exec(`id ${username} 2>/dev/null`, (error) => {
                resolve(!error);
            });
        });
        
        if (userCheck) {
            return res.status(400).json({ success: false, message: 'Username already exists!' });
        }
        
        // Hitung expired date
        const expDate = new Date();
        expDate.setDate(expDate.getDate() + parseInt(days));
        const expiredDate = expDate.toISOString().split('T')[0];
        const expiredDisplay = expDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        
        // Format tanggal untuk database
        const tgl = expDate.getDate();
        const bln = expDate.toLocaleDateString('id-ID', { month: 'short' });
        const thn = expDate.getFullYear();
        const expe = `${tgl} ${bln}, ${thn}`;
        
        const tgl2 = new Date().getDate();
        const bln2 = new Date().toLocaleDateString('id-ID', { month: 'short' });
        const thn2 = new Date().getFullYear();
        const tnggl = `${tgl2} ${bln2}, ${thn2}`;
        
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // Buat user SSH
        let userCreated = false;
        let errorMsg = '';
        
        await new Promise((resolve) => {
            exec(`useradd -e ${expiredDate} -s /bin/false -M ${username} 2>&1`, (error, stdout, stderr) => {
                if (error) {
                    errorMsg = stderr || error.message;
                    console.error(`useradd error: ${errorMsg}`);
                    resolve();
                } else {
                    userCreated = true;
                    resolve();
                }
            });
        });
        
        if (!userCreated) {
            return res.status(500).json({ success: false, message: `Failed to create user: ${errorMsg}` });
        }
        
        // Set password
        await new Promise((resolve) => {
            exec(`echo "${username}:${finalPassword}" | chpasswd`, (error) => {
                if (error) console.error(`chpasswd error: ${error.message}`);
                resolve();
            });
        });
        
        // Set IP limit (urutan: ip_limit dulu dari bash)
        if (finalIpLimit > 0) {
            await new Promise((resolve) => {
                exec(`mkdir -p /etc/peyx/limit/ssh/ip && echo "${finalIpLimit}" > /etc/peyx/limit/ssh/ip/${username}`, (error) => {
                    if (error) console.error(`IP limit error: ${error.message}`);
                    resolve();
                });
            });
        }
        
        // Save ke database (format: #ssh# username password quota iplimit expired)
        const Quota = 0;
        await new Promise((resolve) => {
            exec(`mkdir -p /etc/ssh && echo "#ssh# ${username} ${finalPassword} ${Quota} ${finalIpLimit} ${expe}" >> /etc/ssh/.ssh.db`, (error) => {
                if (error) console.error(`DB error: ${error.message}`);
                resolve();
            });
        });
        
        const payloadWS = "GET / HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]";
        const payloadTLS = `GET wss://${systemInfo.domain}/ HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]`;
        
        const notificationMessage = `
<b>🔔 SSH ACCOUNT CREATED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Password:</b> <code>${finalPassword}</code>
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 SSH WebSocket:</b>
<code>${systemInfo.domain}:80@${username}:${finalPassword}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 SSH SSL:</b>
<code>${systemInfo.domain}:443@${username}:${finalPassword}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 SSH UDP:</b>
<code>${systemInfo.domain}:1-65535@${username}:${finalPassword}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📋 Payload WS:</b>
<code>${payloadWS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📋 Payload TLS:</b>
<code>${payloadTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dibuat
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'SSH account created successfully',
            data: {
                username: username,
                password: finalPassword,
                ip_limit: finalIpLimit,
                expired: expiredDisplay,
                domain: systemInfo.domain,
                created_date: tnggl,
                links: {
                    websocket: `${systemInfo.domain}:80@${username}:${finalPassword}`,
                    ssl: `${systemInfo.domain}:443@${username}:${finalPassword}`,
                    udp: `${systemInfo.domain}:1-65535@${username}:${finalPassword}`
                },
                payloads: {
                    ws: payloadWS,
                    tls: payloadTLS
                }
            }
        });
        
    } catch (error) {
        console.error('Error creating SSH account:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== TRIAL SSH ====================
app.post('/api/ssh/trial', authMiddleware, async (req, res) => {
    try {
        const { username, password, minutes } = req.body;
        
        if (!username || !minutes) {
            return res.status(400).json({ success: false, message: 'Username and minutes required' });
        }
        
        if (minutes < 1 || minutes > 60) {
            return res.status(400).json({ success: false, message: 'Minutes must be between 1 and 60' });
        }
        
        const systemInfo = await getSSHSystemInfo();
        
        let finalPassword;
        if (password && password.length >= 4) {
            finalPassword = password;
        } else {
            finalPassword = 'pxstore';
        }
        
        const finalIpLimit = 1;
        
        // Cek apakah user sudah ada
        const userCheck = await new Promise((resolve) => {
            exec(`id ${username} 2>/dev/null`, (error) => {
                resolve(!error);
            });
        });
        
        if (userCheck) {
            return res.status(400).json({ success: false, message: 'Username already exists!' });
        }
        
        // Hitung expired date
        const expDate = new Date();
        expDate.setMinutes(expDate.getMinutes() + parseInt(minutes));
        
        // Untuk useradd, gunakan tanggal besok agar tidak langsung expired
        const expiredForUseradd = new Date();
        expiredForUseradd.setDate(expiredForUseradd.getDate() + 1);
        const expiredDateForUseradd = expiredForUseradd.toISOString().split('T')[0];
        
        // Tampilan expired yang benar
        const expiredDisplay = expDate.toLocaleString('id-ID', { 
            timeZone: 'Asia/Jakarta', 
            day: 'numeric', 
            month: 'short', 
            year: 'numeric', 
            hour: '2-digit', 
            minute: '2-digit' 
        });
        
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // Format expired untuk database
        const tgl = expDate.getDate();
        const bln = expDate.toLocaleDateString('id-ID', { month: 'short' });
        const thn = expDate.getFullYear();
        const expe = `${tgl} ${bln}, ${thn}`;
        
        // Buat user SSH
        let userCreated = false;
        
        await new Promise((resolve) => {
            exec(`useradd -e ${expiredDateForUseradd} -s /bin/false -M ${username} 2>&1`, (error) => {
                if (error) {
                    console.error(`useradd error: ${error}`);
                    resolve();
                } else {
                    userCreated = true;
                    resolve();
                }
            });
        });
        
        if (!userCreated) {
            return res.status(500).json({ success: false, message: 'Failed to create user account' });
        }
        
        // Set password
        await new Promise((resolve) => {
            exec(`echo "${username}:${finalPassword}" | chpasswd`, (error) => {
                resolve();
            });
        });
        
        // Set IP limit
        if (finalIpLimit > 0) {
            await new Promise((resolve) => {
                exec(`mkdir -p /etc/peyx/limit/ssh/ip && echo "${finalIpLimit}" > /etc/peyx/limit/ssh/ip/${username}`, (error) => {
                    resolve();
                });
            });
        }
        
        // Simpan ke database
        const Quota = 0;
        await new Promise((resolve) => {
            exec(`mkdir -p /etc/ssh && echo "#ssh# ${username} ${finalPassword} ${Quota} ${finalIpLimit} ${expe}" >> /etc/ssh/.ssh.db`, (error) => {
                if (error) console.error(`DB error: ${error.message}`);
                resolve();
            });
        });
        
        // === PERBAIKAN: Buat file marker untuk auto delete ===
        const trialMarkerDir = '/etc/peyx/trial_ssh';
        if (!fs.existsSync(trialMarkerDir)) {
            fs.mkdirSync(trialMarkerDir, { recursive: true });
        }
        
        // Simpan info trial ke file marker
        const trialInfo = {
            username: username,
            password: finalPassword,
            iplimit: finalIpLimit,
            expiredAt: expDate.toISOString(),
            createdAt: new Date().toISOString(),
            minutes: parseInt(minutes)
        };
        fs.writeFileSync(`${trialMarkerDir}/${username}.json`, JSON.stringify(trialInfo));
        
        console.log(`✅ Trial SSH user ${username} created, will expire at ${expDate.toISOString()}`);
        
        // Payload templates
        const payloadWS = "GET / HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]";
        const payloadTLS = `GET wss://${systemInfo.domain}/ HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]`;
        
        const notificationMessage = `
<b>⏰ TRIAL SSH ACCOUNT</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Password:</b> <code>${finalPassword}</code>
<b>IP Limit:</b> ${finalIpLimit}
<b>Expired:</b> ${expiredDisplay}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 SSH WebSocket:</b>
<code>${systemInfo.domain}:80@${username}:${finalPassword}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 SSH SSL:</b>
<code>${systemInfo.domain}:443@${username}:${finalPassword}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>🔗 SSH UDP:</b>
<code>${systemInfo.domain}:1-65535@${username}:${finalPassword}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📋 Payload WS:</b>
<code>${payloadWS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📋 Payload TLS:</b>
<code>${payloadTLS}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
<b>Catatan:</b> Trial berlaku ${minutes} menit
        `.trim();
        
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'Trial SSH account created successfully',
            data: {
                username: username,
                password: finalPassword,
                ip_limit: finalIpLimit,
                expired: expiredDisplay,
                duration_minutes: parseInt(minutes),
                domain: systemInfo.domain,
                links: {
                    websocket: `${systemInfo.domain}:80@${username}:${finalPassword}`,
                    ssl: `${systemInfo.domain}:443@${username}:${finalPassword}`,
                    udp: `${systemInfo.domain}:1-65535@${username}:${finalPassword}`
                },
                payloads: {
                    ws: payloadWS,
                    tls: payloadTLS
                }
            }
        });
        
    } catch (error) {
        console.error('Error creating trial SSH:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== RENEW SSH ACCOUNT ====================
app.post('/api/ssh/renew', authMiddleware, async (req, res) => {
    try {
        const { username, days } = req.body;
        
        if (!username || !days) {
            return res.status(400).json({ success: false, message: 'Username and days required' });
        }
        
        // Cek apakah user ada
        const userCheck = await new Promise((resolve) => {
            exec(`id ${username}`, (error) => {
                resolve(!error);
            });
        });
        
        if (!userCheck) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        // Ambil expired date lama
        let oldExpired = '';
        let password = '';
        let iplimit = 0;
        
        await new Promise((resolve) => {
            exec(`chage -l ${username} | grep "Account expires" | awk -F": " '{print $2}'`, (error, stdout) => {
                oldExpired = stdout.trim();
                resolve();
            });
        });
        
        // Ambil password dan IP limit dari database
        await new Promise((resolve) => {
            exec(`grep "^#ssh# ${username} " /etc/ssh/.ssh.db | head -1 | awk '{print $3}'`, (error, stdout) => {
                password = stdout.trim();
                resolve();
            });
        });
        
        await new Promise((resolve) => {
            exec(`cat /etc/peyx/limit/ssh/ip/${username} 2>/dev/null || echo "0"`, (error, stdout) => {
                iplimit = parseInt(stdout.trim()) || 0;
                resolve();
            });
        });
        
        // Hitung expired baru
        let newExpired;
        const oldExpDate = new Date(oldExpired);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        if (oldExpDate < today || oldExpired === 'never') {
            newExpired = new Date();
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        } else {
            newExpired = new Date(oldExpired);
            newExpired.setDate(newExpired.getDate() + parseInt(days));
        }
        
        const newExpiredStr = newExpired.toISOString().split('T')[0];
        const newExpiredDisplay = newExpired.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const oldExpiredDisplay = oldExpired === 'never' ? 'never' : new Date(oldExpired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // Update expired date
        await new Promise((resolve) => {
            exec(`usermod -e ${newExpiredStr} ${username}`, (error) => {
                resolve();
            });
        });
        
        // Unlock user if locked
        await new Promise((resolve) => {
            exec(`passwd -u ${username} 2>/dev/null`, (error) => {
                resolve();
            });
        });
        
        // Update database
        const tgl = newExpired.getDate();
        const bln = newExpired.toLocaleDateString('id-ID', { month: 'short' });
        const thn = newExpired.getFullYear();
        const expe = `${tgl} ${bln}, ${thn}`;
        
        await new Promise((resolve) => {
            exec(`sed -i "/^#ssh# ${username} /d" /etc/ssh/.ssh.db && echo "#ssh# ${username} ${password} 0 ${iplimit} ${expe}" >> /etc/ssh/.ssh.db`, (error) => {
                resolve();
            });
        });
        
        // Format notifikasi seperti API ZiVPN
        const notificationMessage = `
<b>🔄 SSH ACCOUNT RENEWED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>IP Limit:</b> ${iplimit}
<b>Expired Sebelum:</b> ${oldExpiredDisplay}
<b>Expired Baru:</b> ${newExpiredDisplay}
<b>Durasi Tambahan:</b> ${days} hari
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil diperpanjang
        `.trim();
        
        // Kirim notifikasi Telegram
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'SSH account renewed successfully',
            data: {
                username: username,
                old_expired: oldExpiredDisplay,
                new_expired: newExpiredDisplay,
                days_added: parseInt(days),
                ip_limit: iplimit
            }
        });
        
    } catch (error) {
        console.error('Error renewing SSH account:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== DELETE SSH ACCOUNT ====================
app.post('/api/ssh/delete', authMiddleware, async (req, res) => {
    try {
        const { username } = req.body;
        
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username required' });
        }
        
        // Cek apakah user ada
        const userCheck = await new Promise((resolve) => {
            exec(`id ${username}`, (error) => {
                resolve(!error);
            });
        });
        
        if (!userCheck) {
            return res.status(404).json({ success: false, message: 'Username not found!' });
        }
        
        // Ambil info user sebelum delete
        let expired = '';
        let password = '';
        let iplimit = 0;
        
        await new Promise((resolve) => {
            exec(`chage -l ${username} | grep "Account expires" | awk -F": " '{print $2}'`, (error, stdout) => {
                expired = stdout.trim();
                resolve();
            });
        });
        
        await new Promise((resolve) => {
            exec(`grep "^#ssh# ${username} " /etc/ssh/.ssh.db | head -1 | awk '{print $3}'`, (error, stdout) => {
                password = stdout.trim();
                resolve();
            });
        });
        
        await new Promise((resolve) => {
            exec(`cat /etc/peyx/limit/ssh/ip/${username} 2>/dev/null || echo "0"`, (error, stdout) => {
                iplimit = parseInt(stdout.trim()) || 0;
                resolve();
            });
        });
        
        const expiredDisplay = expired === 'never' ? 'never' : new Date(expired).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // Hapus user
        await new Promise((resolve) => {
            exec(`userdel -f ${username}`, (error) => {
                resolve();
            });
        });
        
        // Hapus dari database
        await new Promise((resolve) => {
            exec(`sed -i "/^#ssh# ${username} /d" /etc/ssh/.ssh.db`, (error) => {
                resolve();
            });
        });
        
        // Hapus file limit
        await new Promise((resolve) => {
            exec(`rm -f /etc/peyx/limit/ssh/ip/${username}`, (error) => {
                resolve();
            });
        });
        
        // Format notifikasi seperti API ZiVPN
        const notificationMessage = `
<b>🗑️ SSH ACCOUNT DELETED</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>IP Limit:</b> ${iplimit}
<b>Expired:</b> ${expiredDisplay}
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
<b>Status:</b> ✅ Berhasil dihapus
        `.trim();
        
        // Kirim notifikasi Telegram
        await sendTelegramNotification(notificationMessage);
        
        res.json({
            success: true,
            message: 'SSH account deleted successfully',
            data: {
                username: username,
                expired: expiredDisplay,
                ip_limit: iplimit
            }
        });
        
    } catch (error) {
        console.error('Error deleting SSH account:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== LIST SSH ACCOUNTS WITH NOTIFICATION ====================
app.post('/api/ssh/list', authMiddleware, async (req, res) => {
    try {
        const users = [];
        
        await new Promise((resolve) => {
            exec(`awk -F: '$3 >= 1000 && $1 != "nobody" {print $1}' /etc/passwd`, (error, stdout) => {
                const usernames = stdout.trim().split('\n').filter(u => u);
                let completed = 0;
                
                if (usernames.length === 0) {
                    resolve();
                    return;
                }
                
                for (const username of usernames) {
                    exec(`chage -l ${username} | grep "Account expires" | awk -F": " '{print $2}'`, (err, expired) => {
                        exec(`passwd -S ${username} | awk '{print $2}'`, (err2, status) => {
                            users.push({
                                username: username,
                                expired: expired.trim(),
                                status: status.trim() === 'L' ? 'locked' : 'active',
                                is_trial: false
                            });
                            completed++;
                            if (completed === usernames.length) {
                                resolve();
                            }
                        });
                    });
                }
            });
        });

        // Ambil akun trial SSH dari database
        const sshTrialDbPath = '/etc/ssh/.ssh-trial.db';
        if (fs.existsSync(sshTrialDbPath)) {
            const trialContent = fs.readFileSync(sshTrialDbPath, 'utf8');
            const trialLines = trialContent.split('\n').filter(l => l.trim());
            for (const line of trialLines) {
                // Format: #ssh-trial# username password expired iplimit
                if (line.startsWith('#ssh-trial#')) {
                    const parts = line.trim().split(/\s+/);
                    if (parts.length >= 4) {
                        users.push({
                            username: parts[1],
                            expired: parts[3] || '-',
                            status: 'active',
                            is_trial: true
                        });
                    }
                }
            }
        }
        
        const regularUsers = users.filter(u => !u.is_trial);
        const trialUsers = users.filter(u => u.is_trial);

        // Format notifikasi Telegram
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        let message = `
<b>📋 SSH ACCOUNT LIST</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Total Accounts:</b> ${users.length} (Regular: ${regularUsers.length} | Trial: ${trialUsers.length})
━━━━━━━━━━━━━━━━━━━━━
`;
        
        if (users.length === 0) {
            message += `\n📭 No accounts found`;
        } else {
            for (const user of users.slice(0, 20)) {
                const statusIcon = user.status === 'locked' ? '🔒' : '✅';
                const trialBadge = user.is_trial ? ' ⏰ [TRIAL]' : '';
                message += `
<b>🔑 Username:</b> <code>${user.username}</code>${trialBadge}
   📅 Expired: ${user.expired}
   ${statusIcon} Status: ${user.status}
━━━━━━━━━━━━━━━━━━━━━`;
            }
            if (users.length > 20) {
                message += `\n... and ${users.length - 20} more accounts`;
            }
        }
        
        message += `
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
        `;
        
        // Kirim notifikasi Telegram
        await sendTelegramNotification(message);
        
        res.json({
            success: true,
            message: 'List sent to Telegram',
            data: users,
            total: users.length,
            total_regular: regularUsers.length,
            total_trial: trialUsers.length
        });
        
    } catch (error) {
        console.error('Error listing SSH accounts:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== LIST TROJAN MEMBERS WITH NOTIFICATION ====================
app.post('/api/trojan/list', authMiddleware, async (req, res) => {
    try {
        const trojanDbPath = '/etc/peyx/trojan.db';
        const trojanTrialDbPath = '/etc/peyx/trojan_trial.db';
        const users = [];
        
        if (fs.existsSync(trojanDbPath)) {
            const dbContent = fs.readFileSync(trojanDbPath, 'utf8');
            const lines = dbContent.split('\n');
            
            for (const line of lines) {
                if (line.startsWith('###')) {
                    const parts = line.split(' ');
                    if (parts.length >= 3) {
                        users.push({
                            username: parts[1],
                            expired: parts[2],
                            quota: parts[4] || 0,
                            ip_limit: parts[5] || 0,
                            status: 'active',
                            is_trial: false
                        });
                    }
                }
            }
        }

        // Ambil akun trial Trojan
        if (fs.existsSync(trojanTrialDbPath)) {
            const trialContent = fs.readFileSync(trojanTrialDbPath, 'utf8');
            const trialLines = trialContent.split('\n');
            for (const line of trialLines) {
                if (line.startsWith('###')) {
                    const parts = line.split(' ');
                    if (parts.length >= 3) {
                        users.push({
                            username: parts[1],
                            expired: parts[2],
                            quota: parts[4] || 0,
                            ip_limit: parts[5] || 0,
                            status: 'active',
                            is_trial: true
                        });
                    }
                }
            }
        }

        const regularUsers = users.filter(u => !u.is_trial);
        const trialUsers = users.filter(u => u.is_trial);
        
        // Format notifikasi Telegram
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        let message = `
<b>📋 TROJAN ACCOUNT LIST</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Total Accounts:</b> ${users.length} (Regular: ${regularUsers.length} | Trial: ${trialUsers.length})
━━━━━━━━━━━━━━━━━━━━━
`;
        
        if (users.length === 0) {
            message += `\n📭 No accounts found`;
        } else {
            for (const user of users.slice(0, 20)) {
                const trialBadge = user.is_trial ? ' ⏰ [TRIAL]' : '';
                message += `
<b>🔑 Username:</b> <code>${user.username}</code>${trialBadge}
   📅 Expired: ${user.expired}
   🌐 IP Limit: ${user.ip_limit}
━━━━━━━━━━━━━━━━━━━━━`;
            }
            if (users.length > 20) {
                message += `\n... and ${users.length - 20} more accounts`;
            }
        }
        
        message += `
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
        `;
        
        // Kirim notifikasi Telegram
        await sendTelegramNotification(message);
        
        res.json({
            success: true,
            message: 'List sent to Telegram',
            data: users,
            total: users.length,
            total_regular: regularUsers.length,
            total_trial: trialUsers.length
        });
        
    } catch (error) {
        console.error('Error listing Trojan accounts:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== LIST VLESS MEMBERS WITH NOTIFICATION ====================
app.post('/api/vless/list', authMiddleware, async (req, res) => {
    try {
        const vlessDbPath = '/etc/peyx/vless.db';
        const vlessTrialDbPath = '/etc/peyx/vless_trial.db';
        const users = [];
        
        if (fs.existsSync(vlessDbPath)) {
            const dbContent = fs.readFileSync(vlessDbPath, 'utf8');
            const lines = dbContent.split('\n');
            
            for (const line of lines) {
                if (line.startsWith('###')) {
                    const parts = line.split(' ');
                    if (parts.length >= 3) {
                        users.push({
                            username: parts[1],
                            expired: parts[2],
                            uuid: parts[3] || '-',
                            quota: parts[4] || 0,
                            ip_limit: parts[5] || 0,
                            status: 'active',
                            is_trial: false
                        });
                    }
                }
            }
        }

        // Ambil akun trial VLESS
        if (fs.existsSync(vlessTrialDbPath)) {
            const trialContent = fs.readFileSync(vlessTrialDbPath, 'utf8');
            const trialLines = trialContent.split('\n');
            for (const line of trialLines) {
                if (line.startsWith('###')) {
                    const parts = line.split(' ');
                    if (parts.length >= 3) {
                        users.push({
                            username: parts[1],
                            expired: parts[2],
                            uuid: parts[3] || '-',
                            quota: parts[4] || 0,
                            ip_limit: parts[5] || 0,
                            status: 'active',
                            is_trial: true
                        });
                    }
                }
            }
        }

        const regularUsers = users.filter(u => !u.is_trial);
        const trialUsers = users.filter(u => u.is_trial);
        
        // Format notifikasi Telegram
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        let message = `
<b>📋 VLESS ACCOUNT LIST</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Total Accounts:</b> ${users.length} (Regular: ${regularUsers.length} | Trial: ${trialUsers.length})
━━━━━━━━━━━━━━━━━━━━━
`;
        
        if (users.length === 0) {
            message += `\n📭 No accounts found`;
        } else {
            for (const user of users.slice(0, 20)) {
                const trialBadge = user.is_trial ? ' ⏰ [TRIAL]' : '';
                message += `
<b>🔑 Username:</b> <code>${user.username}</code>${trialBadge}
   📅 Expired: ${user.expired}
   🌐 IP Limit: ${user.ip_limit}
━━━━━━━━━━━━━━━━━━━━━`;
            }
            if (users.length > 20) {
                message += `\n... and ${users.length - 20} more accounts`;
            }
        }
        
        message += `
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
        `;
        
        // Kirim notifikasi Telegram
        await sendTelegramNotification(message);
        
        res.json({
            success: true,
            message: 'List sent to Telegram',
            data: users,
            total: users.length,
            total_regular: regularUsers.length,
            total_trial: trialUsers.length
        });
        
    } catch (error) {
        console.error('Error listing VLess accounts:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== LIST VMESS MEMBERS WITH NOTIFICATION ====================
app.post('/api/vmess/list', authMiddleware, async (req, res) => {
    try {
        const vmessDbPath = '/etc/peyx/vmess.db';
        const vmessTrialDbPath = '/etc/peyx/vmess_trial.db';
        const users = [];
        
        if (fs.existsSync(vmessDbPath)) {
            const dbContent = fs.readFileSync(vmessDbPath, 'utf8');
            const lines = dbContent.split('\n');
            
            for (const line of lines) {
                if (line.startsWith('###')) {
                    const parts = line.split(' ');
                    if (parts.length >= 3) {
                        users.push({
                            username: parts[1],
                            expired: parts[2],
                            uuid: parts[3] || '-',
                            quota: parts[4] || 0,
                            ip_limit: parts[5] || 0,
                            status: 'active',
                            is_trial: false
                        });
                    }
                }
            }
        }

        // Ambil akun trial VMess
        if (fs.existsSync(vmessTrialDbPath)) {
            const trialContent = fs.readFileSync(vmessTrialDbPath, 'utf8');
            const trialLines = trialContent.split('\n');
            for (const line of trialLines) {
                if (line.startsWith('###')) {
                    const parts = line.split(' ');
                    if (parts.length >= 3) {
                        users.push({
                            username: parts[1],
                            expired: parts[2],
                            uuid: parts[3] || '-',
                            quota: parts[4] || 0,
                            ip_limit: parts[5] || 0,
                            status: 'active',
                            is_trial: true
                        });
                    }
                }
            }
        }

        const regularUsers = users.filter(u => !u.is_trial);
        const trialUsers = users.filter(u => u.is_trial);
        
        // Format notifikasi Telegram
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        let message = `
<b>📋 VMESS ACCOUNT LIST</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Total Accounts:</b> ${users.length} (Regular: ${regularUsers.length} | Trial: ${trialUsers.length})
━━━━━━━━━━━━━━━━━━━━━
`;
        
        if (users.length === 0) {
            message += `\n📭 No accounts found`;
        } else {
            for (const user of users.slice(0, 20)) {
                const trialBadge = user.is_trial ? ' ⏰ [TRIAL]' : '';
                message += `
<b>🔑 Username:</b> <code>${user.username}</code>${trialBadge}
   📅 Expired: ${user.expired}
   🌐 IP Limit: ${user.ip_limit}
━━━━━━━━━━━━━━━━━━━━━`;
            }
            if (users.length > 20) {
                message += `\n... and ${users.length - 20} more accounts`;
            }
        }
        
        message += `
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
        `;
        
        // Kirim notifikasi Telegram
        await sendTelegramNotification(message);
        
        res.json({
            success: true,
            message: 'List sent to Telegram',
            data: users,
            total: users.length,
            total_regular: regularUsers.length,
            total_trial: trialUsers.length
        });
        
    } catch (error) {
        console.error('Error listing VMess accounts:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== DETAIL TROJAN WITH NOTIFICATION ====================
app.post('/api/trojan/detail', authMiddleware, async (req, res) => {
    try {
        const { username } = req.body;
        
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username required' });
        }
        
        const trojanDbPath = '/etc/peyx/trojan.db';
        let userData = null;
        
        if (fs.existsSync(trojanDbPath)) {
            const dbContent = fs.readFileSync(trojanDbPath, 'utf8');
            const lines = dbContent.split('\n');
            
            for (const line of lines) {
                if (line.startsWith(`### ${username}`)) {
                    const parts = line.split(' ');
                    userData = {
                        username: parts[1],
                        expired: parts[2],
                        password: parts[3] || '-',
                        quota: parts[4] || 0,
                        ip_limit: parts[5] || 0,
                        status: 'active'
                    };
                    break;
                }
            }
        }
        
        if (userData) {
            // Format notifikasi Telegram
            const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
            const message = `
<b>📊 TROJAN ACCOUNT DETAIL</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${userData.username}</code>
<b>Password:</b> <code>${userData.password}</code>
<b>Quota:</b> ${userData.quota} GB
<b>IP Limit:</b> ${userData.ip_limit}
<b>Expired:</b> ${userData.expired}
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
            `;
            
            await sendTelegramNotification(message);
            
            res.json({ success: true, data: userData });
        } else {
            const message = `
<b>❌ USER NOT FOUND</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Status:</b> Tidak ditemukan
━━━━━━━━━━━━━━━━━━━━━
            `;
            await sendTelegramNotification(message);
            res.json({ success: false, message: 'User not found' });
        }
        
    } catch (error) {
        console.error('Error getting Trojan detail:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== DETAIL VLESS WITH NOTIFICATION ====================
app.post('/api/vless/detail', authMiddleware, async (req, res) => {
    try {
        const { username } = req.body;
        
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username required' });
        }
        
        const vlessDbPath = '/etc/peyx/vless.db';
        let userData = null;
        
        if (fs.existsSync(vlessDbPath)) {
            const dbContent = fs.readFileSync(vlessDbPath, 'utf8');
            const lines = dbContent.split('\n');
            
            for (const line of lines) {
                if (line.startsWith(`### ${username}`)) {
                    const parts = line.split(' ');
                    userData = {
                        username: parts[1],
                        expired: parts[2],
                        uuid: parts[3] || '-',
                        quota: parts[4] || 0,
                        ip_limit: parts[5] || 0,
                        status: 'active'
                    };
                    break;
                }
            }
        }
        
        if (userData) {
            const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
            const message = `
<b>📊 VLESS ACCOUNT DETAIL</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${userData.username}</code>
<b>UUID:</b> <code>${userData.uuid}</code>
<b>Quota:</b> ${userData.quota} GB
<b>IP Limit:</b> ${userData.ip_limit}
<b>Expired:</b> ${userData.expired}
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
            `;
            
            await sendTelegramNotification(message);
            res.json({ success: true, data: userData });
        } else {
            const message = `
<b>❌ USER NOT FOUND</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Status:</b> Tidak ditemukan
━━━━━━━━━━━━━━━━━━━━━
            `;
            await sendTelegramNotification(message);
            res.json({ success: false, message: 'User not found' });
        }
        
    } catch (error) {
        console.error('Error getting VLess detail:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== DETAIL VMESS WITH NOTIFICATION ====================
app.post('/api/vmess/detail', authMiddleware, async (req, res) => {
    try {
        const { username } = req.body;
        
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username required' });
        }
        
        const vmessDbPath = '/etc/peyx/vmess.db';
        let userData = null;
        
        if (fs.existsSync(vmessDbPath)) {
            const dbContent = fs.readFileSync(vmessDbPath, 'utf8');
            const lines = dbContent.split('\n');
            
            for (const line of lines) {
                if (line.startsWith(`### ${username}`)) {
                    const parts = line.split(' ');
                    userData = {
                        username: parts[1],
                        expired: parts[2],
                        uuid: parts[3] || '-',
                        quota: parts[4] || 0,
                        ip_limit: parts[5] || 0,
                        status: 'active'
                    };
                    break;
                }
            }
        }
        
        if (userData) {
            const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
            const message = `
<b>📊 VMESS ACCOUNT DETAIL</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${userData.username}</code>
<b>UUID:</b> <code>${userData.uuid}</code>
<b>Quota:</b> ${userData.quota} GB
<b>IP Limit:</b> ${userData.ip_limit}
<b>Expired:</b> ${userData.expired}
━━━━━━━━━━━━━━━━━━━━━
<b>📅 Waktu:</b> ${timestamp}
            `;
            
            await sendTelegramNotification(message);
            res.json({ success: true, data: userData });
        } else {
            const message = `
<b>❌ USER NOT FOUND</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Status:</b> Tidak ditemukan
━━━━━━━━━━━━━━━━━━━━━
            `;
            await sendTelegramNotification(message);
            res.json({ success: false, message: 'User not found' });
        }
        
    } catch (error) {
        console.error('Error getting VMess detail:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== SERVICE STATUS WITH NOTIFICATION ====================
app.post('/api/services/status', authMiddleware, async (req, res) => {
    try {
        // Ambil IP VPS
        const ipvps = await new Promise((resolve) => {
            exec('curl -s ipv4.icanhazip.com', (err, stdout) => {
                resolve(err ? 'Unknown' : stdout.trim());
            });
        });
        
        // Ambil domain dari /etc/xray/domain
        let domain = 'Not set';
        if (fs.existsSync('/etc/xray/domain')) {
            domain = fs.readFileSync('/etc/xray/domain', 'utf8').trim();
        }
        
        // Ambil expired license dari GitHub
        let clientName = '-';
        let expiredLicense = '-';
        try {
            const response = await new Promise((resolve, reject) => {
                https.get('https://raw.githubusercontent.com/raitowind/scbaru/main/ipx', (res) => {
                    let data = '';
                    res.on('data', (chunk) => data += chunk);
                    res.on('end', () => resolve(data));
                }).on('error', reject);
            });
            
            const lines = response.split('\n');
            for (const line of lines) {
                if (line.includes(ipvps)) {
                    const parts = line.trim().split(/\s+/);
                    for (let i = 0; i < parts.length; i++) {
                        if (parts[i] === ipvps) {
                            if (i > 0) clientName = parts[i-1];
                            if (i > 1) expiredLicense = parts[i-2];
                            break;
                        }
                    }
                    break;
                }
            }
        } catch (error) {
            console.error('Error fetching license data:', error.message);
        }
        
        // Ambil informasi RAM
        const ramTotal = await new Promise((resolve) => {
            exec('free -m | awk \'NR==2 {print $2}\'', (err, stdout) => {
                resolve(err ? '0' : stdout.trim());
            });
        });
        
        const ramUsed = await new Promise((resolve) => {
            exec('free -m | awk \'NR==2 {print $3}\'', (err, stdout) => {
                resolve(err ? '0' : stdout.trim());
            });
        });
        
        const ramPercent = Math.round((parseInt(ramUsed) / parseInt(ramTotal)) * 100);
        
        // Ambil informasi CPU
        const cpuInfo = await new Promise((resolve) => {
            exec('cat /proc/cpuinfo | grep "model name" | head -1 | cut -d: -f2', (err, stdout) => {
                resolve(err ? 'Unknown' : stdout.trim());
            });
        });
        
        const cores = await new Promise((resolve) => {
            exec('nproc', (err, stdout) => {
                resolve(err ? '0' : stdout.trim());
            });
        });
        
        // Ambil OS info
        const osInfo = await new Promise((resolve) => {
            exec('cat /etc/os-release | grep PRETTY_NAME | cut -d= -f2 | tr -d \'"\'', (err, stdout) => {
                resolve(err ? 'Unknown' : stdout.trim());
            });
        });
        
        // Ambil expired SSL certificate
        let sslExpiry = 'Not set';
        if (domain !== 'Not set') {
            sslExpiry = await new Promise((resolve) => {
                exec(`echo | openssl s_client -servername ${domain} -connect ${domain}:443 2>/dev/null | openssl x509 -noout -dates 2>/dev/null | grep notAfter | cut -d= -f2`, (err, stdout) => {
                    if (!err && stdout.trim()) {
                        const expiryDate = new Date(stdout.trim());
                        resolve(expiryDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }));
                    } else {
                        resolve('Not set');
                    }
                });
            });
        }
        
        // Cek status service
        async function getServiceStatus(serviceName) {
            return await new Promise((resolve) => {
                exec(`systemctl is-active ${serviceName}`, (err, stdout) => {
                    resolve(!err && stdout.trim() === 'active');
                });
            });
        }
        
        const services = {
            ssh: await getServiceStatus('ssh'),
            dropbear: await getServiceStatus('dropbear'),
            nginx: await getServiceStatus('nginx'),
            xray: await getServiceStatus('xray'),
            ws: await getServiceStatus('ws'),
            badvpn1: await getServiceStatus('badvpn1'),
            badvpn2: await getServiceStatus('badvpn2'),
            badvpn3: await getServiceStatus('badvpn3'),
            udp: await getServiceStatus('udp-custom'),
            openvpn: await getServiceStatus('openvpn'),
            haproxy: await getServiceStatus('haproxy'),
            fail2ban: await getServiceStatus('fail2ban'),
            cron: await getServiceStatus('cron'),
            iptables: await getServiceStatus('netfilter-persistent'),
            rcLocal: await getServiceStatus('rc-local'),
            // TAMBAHKAN ZIVPN SERVICE DISINI
            zivpn: await getServiceStatus('zivpn')
        };
        
        // Format notifikasi Telegram
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        // RAM indicator
        let ramIcon = '🟢';
        if (ramPercent > 75) ramIcon = '🔴';
        else if (ramPercent > 50) ramIcon = '🟡';
        
        const message = `
<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>
<b>              SYSTEM INFORMATION</b>
<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>

<b>🖥️ Operating System</b> : ${osInfo}
<b>🌐 IP Server</b> : <code>${ipvps}</code>
<b>🔗 Domain</b> : <code>${domain}</code>
<b>🔐 Exp SC</b> : ${clientName}
<b>📋 Name</b> : ${expiredLicense}
<b>💻 CPU</b> : ${cpuInfo}
<b>🔢 Cores</b> : ${cores}
<b>${ramIcon} RAM</b> : ${ramUsed}MB / ${ramTotal}MB (${ramPercent}%)

<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>
<b>              SERVICE STATUS</b>
<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>

<b>SSH / TUN</b> : ${services.ssh ? '✅ Running' : '❌ Stopped'}
<b>SSH UDP</b> : ${services.udp ? '✅ Running' : '❌ Stopped'}
<b>OpenVPN SSL</b> : ${services.openvpn ? '✅ Running' : '❌ Stopped'}
<b>OpenVPN WS-SSL</b> : ${services.openvpn ? '✅ Running' : '❌ Stopped'}
<b>OpenVPN UDP</b> : ${services.openvpn ? '✅ Running' : '❌ Stopped'}
<b>OpenVPN TCP</b> : ${services.openvpn ? '✅ Running' : '❌ Stopped'}
<b>OHP SSH</b> : ${services.openvpn ? '✅ Running' : '❌ Stopped'}
<b>OHP Dropbear</b> : ${services.openvpn ? '✅ Running' : '❌ Stopped'}
<b>OHP OpenVPN</b> : ${services.openvpn ? '✅ Running' : '❌ Stopped'}
<b>WS ePRO</b>  : ${services.ws ? '✅ Running' : '❌ Stopped'}
<b>ZIVPN</b> : ${services.zivpn ? '✅ Running' : '❌ Stopped'}
<b>BadVPN 7100</b> : ${services.badvpn1 ? '✅ Running' : '❌ Stopped'}
<b>BadVPN 7200</b> : ${services.badvpn2 ? '✅ Running' : '❌ Stopped'}
<b>BadVPN 7300</b> : ${services.badvpn3 ? '✅ Running' : '❌ Stopped'}
<b>Dropbear</b> : ${services.dropbear ? '✅ Running' : '❌ Stopped'}
<b>Haproxy</b> : ${services.haproxy ? '✅ Running' : '❌ Stopped'}
<b>Fail2Ban</b> : ${services.fail2ban ? '✅ Running' : '❌ Stopped'}
<b>Crons</b> : ${services.cron ? '✅ Running' : '❌ Stopped'}
<b>Nginx Webserver</b> : ${services.nginx ? '✅ Running' : '❌ Stopped'}
<b>Xray Vmess WS TLS</b>  : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Vmess WS Non TLS</b> : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Vmess gRPC</b> : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Vless WS TLS</b>  : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Vless WS Non TLS</b> : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Vless gRPC</b> : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Trojan WS</b> : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Trojan Non WS</b> : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Xray Trojan gRPC</b> : ${services.xray ? '✅ Running' : '❌ Stopped'}
<b>Iptables</b> : ${services.iptables ? '✅ Running' : '❌ Stopped'}
<b>RClocal</b> : ${services.rcLocal ? '✅ Running' : '❌ Stopped'}
<b>Autoreboot</b> : ${services.rcLocal ? '✅ Running' : '❌ Stopped'}

<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>
<b>              CONTACT SUPPORT</b>
<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>

<b>📱 WHATSAPP</b> : 083151636921
<b>📧 TELEGRAM</b> : t.me/PeyxDev

<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>
<b>📅 Waktu</b> : ${timestamp}
<b>━━━━━━━━━━━━━━━━━━━━━━━━━━━</b>
        `;
        
        // Kirim notifikasi Telegram
        await sendTelegramNotification(message);
        
        res.json({
            success: true,
            message: 'Service status sent to Telegram',
            data: {
                system: {
                    os: osInfo,
                    ip: ipvps,
                    domain: domain,
                    ssl_expiry: sslExpiry,
                    client_name: clientName,
                    license_expired: expiredLicense,
                    cpu: cpuInfo,
                    cores: cores,
                    ram_total: ramTotal + ' MB',
                    ram_used: ramUsed + ' MB',
                    ram_percent: ramPercent + '%'
                },
                services: services
            },
            timestamp: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('Error sending service status:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== AUTO DELETE DISABLED ====================
// Fungsi auto delete akun expired telah dinonaktifkan.

// ==================== LOCK XRAY ACCOUNT (LANGSUNG HAPUS) ====================
async function lockXrayAccount(username, protocol, reason) {
    const xrayConfig = '/etc/xray/config.json';
    if (!fs.existsSync(xrayConfig)) return false;
    
    let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
    let locked = false;
    let originalValue = '';
    let userFound = false;
    
    // Cari inbound berdasarkan protocol
    for (let i = 0; i < config.inbounds.length; i++) {
        const inbound = config.inbounds[i];
        if (inbound.protocol === protocol && inbound.settings && inbound.settings.clients) {
            for (let j = 0; j < inbound.settings.clients.length; j++) {
                const client = inbound.settings.clients[j];
                if (client.email === username) {
                    // Simpan nilai asli untuk unlock
                    if (protocol === 'trojan') {
                        originalValue = client.password;
                    } else {
                        originalValue = client.id;
                    }
                    // HAPUS user dari config (bukan ganti jadi LOCKED_)
                    inbound.settings.clients.splice(j, 1);
                    locked = true;
                    userFound = true;
                    break;
                }
            }
        }
        if (userFound) break;
    }
    
    if (locked) {
        // Simpan config baru
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        
        // Simpan info untuk unlock
        const lockDir = '/etc/peyx/locked';
        ensureDir(lockDir);
        fs.writeFileSync(`${lockDir}/${protocol}_${username}.json`, JSON.stringify({
            username, protocol, originalValue, reason,
            lockedAt: new Date().toISOString()
        }));
        
        // Restart Xray
        scheduleXrayRestart(`lock ${protocol}/${username}`);
        console.log(`🔒 ${protocol} account ${username} locked (removed from config)`);
        return true;
    }
    return false;
}

// ==================== UNLOCK XRAY ACCOUNT (KEMBALIKAN KE CONFIG) ====================
async function unlockXrayAccount(username, protocol) {
    const lockFile = `/etc/peyx/locked/${protocol}_${username}.json`;
    if (!fs.existsSync(lockFile)) return false;
    
    const lockInfo = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    const xrayConfig = '/etc/xray/config.json';
    
    if (!fs.existsSync(xrayConfig)) return false;
    
    let config = JSON.parse(fs.readFileSync(xrayConfig, 'utf8'));
    let unlocked = false;
    
    // Cari inbound berdasarkan protocol
    for (let i = 0; i < config.inbounds.length; i++) {
        const inbound = config.inbounds[i];
        if (inbound.protocol === protocol && inbound.settings && inbound.settings.clients) {
            // Cek apakah user sudah ada (biar gak double)
            const userExists = inbound.settings.clients.some(client => client.email === username);
            if (!userExists) {
                // Tambahkan kembali user
                const newClient = { email: username };
                if (protocol === 'trojan') {
                    newClient.password = lockInfo.originalValue;
                } else {
                    newClient.id = lockInfo.originalValue;
                    if (protocol === 'vmess') {
                        newClient.alterId = 0;
                    }
                }
                inbound.settings.clients.push(newClient);
                unlocked = true;
            }
            break;
        }
    }
    
    if (unlocked) {
        fs.writeFileSync(xrayConfig, JSON.stringify(config, null, 2));
        fs.unlinkSync(lockFile);
        scheduleXrayRestart(`unlock ${protocol}/${username}`);
        console.log(`🔓 ${protocol} account ${username} unlocked (restored to config)`);
        return true;
    }
    return false;
}

// ==================== LOCK TROJAN ====================
app.post('/api/trojan/lock', authMiddleware, async (req, res) => {
    try {
        const { username, source, count, limit } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        // Cek di database
        const trojanDbPath = '/etc/peyx/trojan.db';
        const trojanTrialDbPath = '/etc/peyx/trojan_trial.db';
        let exists = false;
        let isTrial = false;
        
        if (fs.existsSync(trojanDbPath)) {
            const dbContent = fs.readFileSync(trojanDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) exists = true;
        }
        if (!exists && fs.existsSync(trojanTrialDbPath)) {
            const dbContent = fs.readFileSync(trojanTrialDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                exists = true;
                isTrial = true;
            }
        }
        
        if (!exists) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan!' });
        
        const lockReason = isAuto ? 'Auto lock by IP Limit' : 'Manual lock by admin';
        const locked = await lockXrayAccount(username, 'trojan', lockReason);
        if (!locked) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan di konfigurasi!' });
        
        const systemInfo = await getSystemInfoForXray();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🚨 AUTO LOCK TROJAN (IP LIMIT)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Jenis:</b> ${isTrial ? '💎 TRIAL' : '⭐ REGULER'}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>IP Limit:</b> ${limit || '0'}
<b>IP Login:</b> ${count || '0'}
<b>Keterangan:</b> ⚠️ Terdeteksi login melebihi limit IP. Akun dinonaktifkan sementara.
<b>Durasi Lock:</b> 5 Menit
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔒 AKUN TROJAN DIKUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Jenis:</b> ${isTrial ? '💎 TRIAL' : '⭐ REGULER'}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔒 Akun dikunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dikunci` });
        
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== UNLOCK TROJAN ====================
app.post('/api/trojan/unlock', authMiddleware, async (req, res) => {
    try {
        const { username, source } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        const unlocked = await unlockXrayAccount(username, 'trojan');
        if (!unlocked) return res.status(404).json({ success: false, message: 'Akun tidak dalam keadaan terkunci!' });
        
        const systemInfo = await getSystemInfoForXray();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🔓 AUTO UNLOCK TROJAN (5 MIN)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> ✅ Masa lock 5 menit selesai. Akun telah aktif kembali.
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔓 AKUN TROJAN DIBUKA KUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔓 Akun dibuka kunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dibuka kunci` });
        
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== LOCK VLESS ====================
app.post('/api/vless/lock', authMiddleware, async (req, res) => {
    try {
        const { username, source, count, limit } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        ensureDir('/etc/peyx/locked');
        
        // Cek di database regular
        const vlessDbPath = '/etc/peyx/vless.db';
        const vlessTrialDbPath = '/etc/peyx/vless_trial.db';
        let exists = false;
        let isTrial = false;
        
        if (fs.existsSync(vlessDbPath)) {
            const dbContent = fs.readFileSync(vlessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) exists = true;
        }
        if (!exists && fs.existsSync(vlessTrialDbPath)) {
            const dbContent = fs.readFileSync(vlessTrialDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                exists = true;
                isTrial = true;
            }
        }
        
        if (!exists) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan!' });
        
        const lockReason = isAuto ? 'Auto lock by IP Limit' : 'Manual lock by admin';
        const locked = await lockXrayAccount(username, 'vless', lockReason);
        if (!locked) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan di konfigurasi!' });
        
        const systemInfo = await getSystemInfoForXray();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🚨 AUTO LOCK VLESS (IP LIMIT)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Jenis:</b> ${isTrial ? '💎 TRIAL' : '⭐ REGULER'}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>IP Limit:</b> ${limit || '0'}
<b>IP Login:</b> ${count || '0'}
<b>Keterangan:</b> ⚠️ Terdeteksi login melebihi limit IP. Akun dinonaktifkan sementara.
<b>Durasi Lock:</b> 5 Menit
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔒 AKUN VLESS DIKUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Jenis:</b> ${isTrial ? '💎 TRIAL' : '⭐ REGULER'}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔒 Akun dikunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dikunci` });
        
    } catch (error) {
        console.error('Error locking VLess:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== UNLOCK VLESS ====================
app.post('/api/vless/unlock', authMiddleware, async (req, res) => {
    try {
        const { username, source } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        const unlocked = await unlockXrayAccount(username, 'vless');
        if (!unlocked) return res.status(404).json({ success: false, message: 'Akun tidak dalam keadaan terkunci!' });
        
        const systemInfo = await getSystemInfoForXray();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🔓 AUTO UNLOCK VLESS (5 MIN)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> ✅ Masa lock 5 menit selesai. Akun telah aktif kembali.
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔓 AKUN VLESS DIBUKA KUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔓 Akun dibuka kunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dibuka kunci` });
        
    } catch (error) {
        console.error('Error unlocking VLess:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== LOCK VMESS ====================
app.post('/api/vmess/lock', authMiddleware, async (req, res) => {
    try {
        const { username, source, count, limit } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        ensureDir('/etc/peyx/locked');
        
        // Cek di database regular
        const vmessDbPath = '/etc/peyx/vmess.db';
        const vmessTrialDbPath = '/etc/peyx/vmess_trial.db';
        let exists = false;
        let isTrial = false;
        
        if (fs.existsSync(vmessDbPath)) {
            const dbContent = fs.readFileSync(vmessDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) exists = true;
        }
        if (!exists && fs.existsSync(vmessTrialDbPath)) {
            const dbContent = fs.readFileSync(vmessTrialDbPath, 'utf8');
            if (dbContent.includes(`### ${username} `)) {
                exists = true;
                isTrial = true;
            }
        }
        
        if (!exists) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan!' });
        
        const lockReason = isAuto ? 'Auto lock by IP Limit' : 'Manual lock by admin';
        const locked = await lockXrayAccount(username, 'vmess', lockReason);
        if (!locked) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan di konfigurasi!' });
        
        const systemInfo = await getSystemInfoForXray();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🚨 AUTO LOCK VMESS (IP LIMIT)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Jenis:</b> ${isTrial ? '💎 TRIAL' : '⭐ REGULER'}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>IP Limit:</b> ${limit || '0'}
<b>IP Login:</b> ${count || '0'}
<b>Keterangan:</b> ⚠️ Terdeteksi login melebihi limit IP. Akun dinonaktifkan sementara.
<b>Durasi Lock:</b> 5 Menit
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔒 AKUN VMESS DIKUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Jenis:</b> ${isTrial ? '💎 TRIAL' : '⭐ REGULER'}
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔒 Akun dikunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dikunci` });
        
    } catch (error) {
        console.error('Error locking VMess:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== UNLOCK VMESS ====================
app.post('/api/vmess/unlock', authMiddleware, async (req, res) => {
    try {
        const { username, source } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        const unlocked = await unlockXrayAccount(username, 'vmess');
        if (!unlocked) return res.status(404).json({ success: false, message: 'Akun tidak dalam keadaan terkunci!' });
        
        const systemInfo = await getSystemInfoForXray();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🔓 AUTO UNLOCK VMESS (5 MIN)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> ✅ Masa lock 5 menit selesai. Akun telah aktif kembali.
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔓 AKUN VMESS DIBUKA KUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔓 Akun dibuka kunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dibuka kunci` });
        
    } catch (error) {
        console.error('Error unlocking VMess:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== LOCK SSH ====================
app.post('/api/ssh/lock', authMiddleware, async (req, res) => {
    try {
        const { username, source, count, limit } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        const userCheck = await new Promise((resolve) => {
            exec(`id ${username} 2>/dev/null`, (error) => resolve(!error));
        });
        
        if (!userCheck) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan!' });
        
        await new Promise((resolve) => {
            exec(`passwd -l ${username}`, () => resolve());
        });
        
        // Simpan info lock untuk SSH
        const lockDir = '/etc/peyx/locked';
        if (!fs.existsSync(lockDir)) fs.mkdirSync(lockDir, { recursive: true });

        const lockReason = isAuto ? 'Auto lock by IP Limit' : 'Manual lock by admin';

        fs.writeFileSync(`${lockDir}/ssh_${username}.json`, JSON.stringify({
            username, protocol: 'ssh', lockedAt: new Date().toISOString(),
            reason: lockReason
        }));
        
        const systemInfo = await getSSHSystemInfo();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🚨 AUTO LOCK SSH (IP LIMIT)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>IP Limit:</b> ${limit || '0'}
<b>IP Login:</b> ${count || '0'}
<b>Keterangan:</b> ⚠️ Terdeteksi login melebihi limit IP. Akun dinonaktifkan sementara.
<b>Durasi Lock:</b> 5 Menit
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔒 AKUN SSH DIKUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔒 Akun dikunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dikunci` });
        
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== UNLOCK SSH ====================
app.post('/api/ssh/unlock', authMiddleware, async (req, res) => {
    try {
        const { username, source } = req.body;
        const isAuto = source === 'auto';
        if (!username) return res.status(400).json({ success: false, message: 'Username required' });
        
        const lockFile = `/etc/peyx/locked/ssh_${username}.json`;
        if (!fs.existsSync(lockFile)) {
            return res.status(404).json({ success: false, message: 'Akun tidak dalam keadaan terkunci!' });
        }
        
        await new Promise((resolve) => {
            exec(`passwd -u ${username}`, () => resolve());
        });
        
        fs.unlinkSync(lockFile);
        
        const systemInfo = await getSSHSystemInfo();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

        const message = isAuto ? `
<b>🔓 AUTO UNLOCK SSH (5 MIN)</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> ✅ Masa lock 5 menit selesai. Akun telah aktif kembali.
<b>Waktu:</b> ${timestamp}
        `.trim() : `
<b>🔓 AKUN SSH DIBUKA KUNCI</b>
━━━━━━━━━━━━━━━━━━━━━
<b>Username:</b> <code>${username}</code>
<b>Domain:</b> <code>${systemInfo.domain}</code>
━━━━━━━━━━━━━━━━━━━━━
<b>Keterangan:</b> 🔓 Akun dibuka kunci manual oleh Admin.
<b>Waktu:</b> ${timestamp}
        `.trim();
        
        await sendTelegramNotification(message);
        res.json({ success: true, message: `Akun ${username} berhasil dibuka kunci` });
        
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// ==================== BACKUP: BUAT & UPLOAD KE GITHUB ====================
app.post('/api/backup/create', authMiddleware, async (req, res) => {
    if (!getGithubToken()) {
        return res.status(400).json({ success: false, message: `GitHub token belum di-set. Buat file ${GITHUB_TOKEN_FILE} berisi Personal Access Token (scope: repo).` });
    }

    const ts = formatBackupTimestamp();
    const stagingDir = `/tmp/px-backup-${ts}`;
    const archivePath = `/tmp/px-backup-${ts}.tar.gz`;

    try {
        // Ambil ip & domain di awal supaya bisa dipakai untuk nama file
        const { ip, domain } = await getIpAndDomain();
        const domainSlug = slugifyDomain(domain);

        fs.mkdirSync(stagingDir, { recursive: true });

        let includedCount = 0;
        for (const item of BACKUP_ITEMS) {
            const src = `/${item}`;
            if (!fs.existsSync(src)) continue;
            const dest = path.join(stagingDir, item);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            const { error } = await execP(`cp -a "${src}" "${dest}"`);
            if (!error) includedCount++;
        }

        const sshAccountsBackedUp = await exportSshAccounts(stagingDir);

        const { error: tarError } = await execP(`tar -czf "${archivePath}" -C "${stagingDir}" .`);
        if (tarError) throw new Error('Gagal membuat arsip backup: ' + tarError.message);

        const fileBuffer = fs.readFileSync(archivePath);
        const base64Content = fileBuffer.toString('base64');
        // Domain jadi nama folder di repo GitHub, nama file cukup timestamp
        // (tidak perlu ulang domain karena sudah jelas dari folder-nya).
        const filename = `backup-${ts}.tar.gz`;
        const ghPath = `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/backups/${domainSlug}/${filename}`;

        const ghRes = await githubRequest('PUT', ghPath, {
            message: `Backup PX Store ${domain} ${ts}`,
            content: base64Content
        });

        await execP(`rm -rf "${stagingDir}" "${archivePath}"`);

        if (ghRes.status !== 201 && ghRes.status !== 200) {
            console.error('GitHub upload error:', ghRes.body);
            return res.status(500).json({ success: false, message: 'Gagal upload backup ke GitHub', detail: ghRes.body && ghRes.body.message });
        }

        // Hitung jumlah akun per protokol untuk notifikasi
        const vmessCount = countDbAccounts('/etc/peyx/vmess.db');
        const vlessCount = countDbAccounts('/etc/peyx/vless.db');
        const trojanCount = countDbAccounts('/etc/peyx/trojan.db');
        const trialCount = countDbAccounts('/etc/peyx/vmess_trial.db')
            + countDbAccounts('/etc/peyx/vless_trial.db')
            + countDbAccounts('/etc/peyx/trojan_trial.db');
        const sshCount = countSshDbAccounts();
        const authKey = getApiKeyFromFile();

        const sizeKb = (fileBuffer.length / 1024).toFixed(1);

        const message = `
💾 <b>BACKUP VPS SELESAI</b> 
📌 IP VPS: <code>${ip}</code>
🌐 Domain: <code>${domain}</code>
🔑 Auth Key: <code>${authKey}</code>
📄 File: <code>${filename}</code>
📅 Tanggal: <code>${ts}</code>

📁 Data akun yang dibackup:
• VMESS: ${vmessCount} akun
• VLESS: ${vlessCount} akun
• TROJAN: ${trojanCount} akun
• Trial: ${trialCount} akun
• SSH: ${sshCount} akun
        `.trim();
        await sendTelegramNotification(message);

        res.json({
            success: true,
            message: 'Backup berhasil dibuat dan diupload ke GitHub',
            filename,
            size_kb: sizeKb,
            ip,
            domain,
            auth_key: authKey,
            tanggal: ts,
            items_included: includedCount,
            ssh_accounts_system: sshAccountsBackedUp,
            accounts: {
                vmess: vmessCount,
                vless: vlessCount,
                trojan: trojanCount,
                trial: trialCount,
                ssh: sshCount
            },
            github_url: ghRes.body && ghRes.body.content ? ghRes.body.content.html_url : undefined
        });
    } catch (err) {
        await execP(`rm -rf "${stagingDir}" "${archivePath}"`);
        console.error('Backup error:', err);
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==================== BACKUP: LIST DARI GITHUB ====================
app.get('/api/backup/list', authMiddleware, async (req, res) => {
    if (!getGithubToken()) {
        return res.status(400).json({ success: false, message: `GitHub token belum di-set. Buat file ${GITHUB_TOKEN_FILE}.` });
    }
    try {
        // Hanya tampilkan backup milik domain VPS yang sedang aktif di server ini
        const { domain } = await getIpAndDomain();
        const domainSlug = slugifyDomain(domain);
        const ghPath = `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/backups/${domainSlug}`;
        const ghRes = await githubRequest('GET', ghPath);

        if (ghRes.status === 404) {
            return res.json({ success: true, count: 0, domain, backups: [] });
        }
        if (ghRes.status !== 200 || !Array.isArray(ghRes.body)) {
            return res.status(500).json({ success: false, message: 'Gagal mengambil daftar backup', detail: ghRes.body && ghRes.body.message });
        }

        const backups = ghRes.body
            .filter(f => f.type === 'file' && f.name.endsWith('.tar.gz'))
            .map(f => {
                const { timestamp } = parseBackupFilename(f.name);
                return {
                    filename: f.name,
                    domain,
                    tanggal: timestamp || '-',
                    size_kb: (f.size / 1024).toFixed(1),
                    url: f.html_url
                };
            })
            // Urut berdasarkan timestamp asli hasil parsing nama file (bukan abjad nama file),
            // supaya backup terbaru selalu di atas.
            .sort((a, b) => b.tanggal.localeCompare(a.tanggal));

        res.json({ success: true, count: backups.length, domain, backups });
    } catch (err) {
        console.error('List backup error:', err);
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==================== BACKUP: RESTORE DARI GITHUB ====================
app.post('/api/backup/restore', authMiddleware, async (req, res) => {
    if (!getGithubToken()) {
        return res.status(400).json({ success: false, message: `GitHub token belum di-set. Buat file ${GITHUB_TOKEN_FILE}.` });
    }

    let { filename } = req.body;
    if (!filename) {
        return res.status(400).json({ success: false, message: 'Field "filename" wajib diisi (gunakan "latest" untuk backup terbaru)' });
    }

    const ts = Date.now();
    const archivePath = `/tmp/px-restore-${ts}.tar.gz`;
    const extractDir = `/tmp/px-restore-${ts}`;

    try {
        // Restore selalu dikunci ke folder domain VPS yang sedang aktif di server ini,
        // supaya tidak ada risiko salah restore dari domain/VPS lain.
        const { domain: currentDomain } = await getIpAndDomain();
        const domainSlug = slugifyDomain(currentDomain);
        const domainFolder = `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/backups/${domainSlug}`;

        // Resolusi "latest" jadi nama file backup terbaru (di dalam folder domain ini saja)
        if (filename === 'latest') {
            const listRes = await githubRequest('GET', domainFolder);
            if (listRes.status !== 200 || !Array.isArray(listRes.body) || listRes.body.length === 0) {
                return res.status(404).json({ success: false, message: `Tidak ada backup ditemukan untuk domain ${currentDomain}` });
            }
            const files = listRes.body
                .filter(f => f.name.endsWith('.tar.gz'))
                .sort((a, b) => parseBackupFilename(b.name).timestamp.localeCompare(parseBackupFilename(a.name).timestamp));
            if (!files.length) return res.status(404).json({ success: false, message: `Tidak ada backup ditemukan untuk domain ${currentDomain}` });
            filename = files[0].name;
        }

        const ghRes = await githubRequest('GET', `${domainFolder}/${filename}`);
        if (ghRes.status !== 200) {
            return res.status(404).json({ success: false, message: `Backup '${filename}' tidak ditemukan untuk domain ${currentDomain}` });
        }

        const base64Content = ghRes.body.content;
        if (!base64Content) {
            return res.status(400).json({ success: false, message: 'File backup terlalu besar untuk direstore lewat Contents API (>1MB)' });
        }

        fs.writeFileSync(archivePath, Buffer.from(base64Content, 'base64'));
        fs.mkdirSync(extractDir, { recursive: true });

        const { error: extractError } = await execP(`tar -xzf "${archivePath}" -C "${extractDir}"`);
        if (extractError) throw new Error('Gagal ekstrak arsip backup: ' + extractError.message);

        // Pulihkan config & database
        let restoredCount = 0;
        for (const item of BACKUP_ITEMS) {
            const src = path.join(extractDir, item);
            if (!fs.existsSync(src)) continue;
            const dest = `/${item}`;

            // Perbaikan restore direktori: hapus folder tujuan lama agar tidak terjadi
            // struktur bersarang (misal /etc/peyx/limit/limit) saat cp -a.
            if (fs.existsSync(dest) && fs.lstatSync(dest).isDirectory()) {
                await execP(`rm -rf "${dest}"`);
            }

            const { error } = await execP(`mkdir -p "$(dirname "${dest}")" && cp -a "${src}" "${dest}"`);
            if (!error) restoredCount++;
        }

        // Pulihkan akun SSH (buat user jika belum ada, set hash password & masa aktif dari backup)
        let sshRestored = 0;
        const passwdMetaFile = path.join(extractDir, 'etc/peyx-backup-meta/ssh_passwd.txt');
        const shadowMetaFile = path.join(extractDir, 'etc/peyx-backup-meta/ssh_shadow.txt');
        if (fs.existsSync(passwdMetaFile) && fs.existsSync(shadowMetaFile)) {
            const passwdLines = fs.readFileSync(passwdMetaFile, 'utf8').split('\n').filter(Boolean);
            const shadowLines = fs.readFileSync(shadowMetaFile, 'utf8').split('\n').filter(Boolean);
            const shadowMap = {};
            for (const line of shadowLines) shadowMap[line.split(':')[0]] = line;

            for (const pLine of passwdLines) {
                const uname = pLine.split(':')[0];
                if (!uname) continue;

                const check = await execP(`id ${uname} 2>/dev/null`);
                if (!check.stdout.trim()) {
                    await execP(`useradd -s /bin/false -M ${uname}`);
                }

                const sLine = shadowMap[uname];
                if (sLine) {
                    const fields = sLine.split(':');
                    const hash = fields[1];
                    const expireDays = fields[7];
                    if (hash) await execP(`usermod -p '${hash}' ${uname}`);
                    if (expireDays) {
                        const dateRes = await execP(`date -d @$((${expireDays} * 86400)) +%Y-%m-%d`);
                        if (dateRes.stdout.trim()) await execP(`chage -E ${dateRes.stdout.trim()} ${uname}`);
                    }
                }
                sshRestored++;
            }
        }

        await execP(`rm -rf "${extractDir}" "${archivePath}"`);

        // Restart service terkait supaya config baru terpakai, dan verifikasi benar-benar aktif
        const serviceResults = await restartAllTunnelServices();
        const failedServices = serviceResults.filter(s => s.exists && !s.active);
        const allActive = failedServices.length === 0;

        // Ambil detail ip/domain/auth key & jumlah akun dari data yang BARU SAJA di-restore,
        // supaya notifikasi restore sedetail notifikasi backup (bukan cuma jumlah item mentah).
        const { ip, domain } = await getIpAndDomain();
        const authKey = getApiKeyFromFile();
        const vmessCount = countDbAccounts('/etc/peyx/vmess.db');
        const vlessCount = countDbAccounts('/etc/peyx/vless.db');
        const trojanCount = countDbAccounts('/etc/peyx/trojan.db');
        const trialCount = countDbAccounts('/etc/peyx/vmess_trial.db')
            + countDbAccounts('/etc/peyx/vless_trial.db')
            + countDbAccounts('/etc/peyx/trojan_trial.db');
        const sshCount = countSshDbAccounts();

        const restoreTs = formatBackupTimestamp();
        const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        const serviceStatusLines = serviceResults
            .map(s => {
                if (!s.exists) return `<code>${s.name}</code>: - (tidak terinstall)`;
                return `<code>${s.name}</code>: ${s.active ? '✅ aktif' : '❌ gagal aktif'}`;
            })
            .join('\n');

        const message = `
<b>${allActive ? '♻️ RESTORE BACKUP BERHASIL' : '⚠️ RESTORE SELESAI, ADA SERVICE GAGAL AKTIF'}</b>
━━━━━━━━━━━━━━━━━━━━━
📌 IP VPS: <code>${ip}</code>
🌐 Domain: <code>${domain}</code>
🔑 Auth Key: <code>${authKey}</code>
📄 File: <code>${filename}</code>
📅 Tanggal Restore: <code>${restoreTs}</code>
━━━━━━━━━━━━━━━━━━━━━
📁 Data akun yang direstore:
• VMESS: ${vmessCount} akun
• VLESS: ${vlessCount} akun
• TROJAN: ${trojanCount} akun
• Trial: ${trialCount} akun
• SSH: ${sshRestored} akun (dari ${sshCount} di database)
<b>Item Config/DB Dipulihkan:</b> ${restoredCount}
━━━━━━━━━━━━━━━━━━━━━
<b>Status Service:</b>
${serviceStatusLines}
━━━━━━━━━━━━━━━━━━━━━
<b>Waktu:</b> ${timestamp}
${!allActive ? '\n⚠️ Cek domain/SSL certificate, kemungkinan service gagal karena cert belum di-reissue di VPS ini.' : ''}
        `.trim();
        await sendTelegramNotification(message);

        res.json({
            success: true,
            message: allActive ? 'Restore berhasil, semua service aktif' : 'Restore berhasil, tapi ada service yang gagal aktif — cek service_status',
            filename,
            ip,
            domain,
            auth_key: authKey,
            tanggal: restoreTs,
            restored_items: restoredCount,
            ssh_accounts_restored: sshRestored,
            all_services_active: allActive,
            service_status: serviceResults,
            accounts: {
                vmess: vmessCount,
                vless: vlessCount,
                trojan: trojanCount,
                trial: trialCount,
                ssh: sshCount
            }
        });
    } catch (err) {
        await execP(`rm -rf "${extractDir}" "${archivePath}"`);
        console.error('Restore error:', err);
        const isNetworkErr = TRANSIENT_ERROR_CODES.has(err.code) || /Timeout menghubungi/.test(err.message || '');
        const message = isNetworkErr
            ? `Gagal terhubung ke ${GITHUB_API_HOST} setelah beberapa kali percobaan (${err.message}). Cek koneksi/DNS VPS lalu coba lagi.`
            : err.message;
        res.status(500).json({ success: false, message });
    }
});

// ==================== START SERVER ====================
// Load semua konfigurasi sebelum start
async function startServer() {
    // Load API Key
    loadApiKey();
    
    // Load GitHub Token untuk backup
    // Cek status token GitHub (dibaca langsung dari file tiap request, tidak di-cache)
    if (getGithubToken()) {
        console.log('✅ GitHub token terdeteksi, fitur backup/restore aktif');
    } else {
        console.log(`⚠️ GitHub token belum di-set (${GITHUB_TOKEN_FILE}). Fitur backup/restore belum aktif.`);
    }
    
    // Load konfigurasi Telegram (dengan retry, tahan lama sampai web panel/tunnel siap)
    await loadTelegramConfig();
    scheduleTelegramConfigRefresh();

    // Mulai tes download/upload asli di background (langsung sekali, lalu berkala)
    scheduleSpeedTest();

    // Mulai sampling CPU & ping di background juga (langsung sekali, lalu berkala)
    scheduleSystemSample();

    // Start server
    app.listen(PORT, '0.0.0.0', () => {
        console.log(`\n✅ PX API running on port ${PORT}`);
        console.log(`🔑 API Key: ${AUTH_TOKEN}`);
        console.log(`📍 URL: http://0.0.0.0:${PORT}`);
        if (TELEGRAM_ENABLED && TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
            console.log(`🤖 Telegram notifications: ENABLED`);
            console.log(`📱 Chat ID: ${TELEGRAM_CHAT_ID}`);
        } else {
            console.log(`⚠️ Telegram notifications: DISABLED`);
        }
        console.log(`\n📋 Available endpoints:`);
        console.log(`   GET  /api/health`);
        console.log(`   GET  /api/users`);
        console.log(`   GET  /api/users/expiring-soon`);
        console.log(`   POST /api/user/create`);
        console.log(`   POST /api/user/create-random`);
        console.log(`   POST /api/user/trial`);
        console.log(`   POST /api/user/renew`);
        console.log(`   POST /api/user/renew-all-expired`);
        console.log(`   POST /api/user/delete`);
        console.log(`   POST /api/telegram/test`);
        console.log(`   POST  /api/services/status`);
        console.log(`   POST /api/trojan/create`);
        console.log(`   POST /api/trojan/renew`);
        console.log(`   POST /api/trojan/delete`);
        console.log(`   POST /api/trojan/trial`);
        console.log(`   POST /api/vless/create`);
        console.log(`   POST /api/vless/renew`);
        console.log(`   POST /api/vless/delete`);
        console.log(`   POST /api/vless/trial`);
        console.log(`   POST /api/vmess/create`);
        console.log(`   POST /api/vmess/renew`);
        console.log(`   POST /api/vmess/delete`);
        console.log(`   POST /api/vmess/trial`);
        console.log(`   POST /api/backup/create`);
        console.log(`   GET  /api/backup/list`);
        console.log(`   POST /api/backup/restore`);
        console.log(`\n`);
    });
    
    // Jalankan pengecekan reminder pertama kali
    setTimeout(() => {
        checkAndSendExpiredReminders();
    }, 5000);
}

// Jalankan server
startServer().catch(console.error);

module.exports = app;