// bot.js - VPN Bot with QRIS Payment & Auto Approval (Polling + Teks Jadi Satu Pesan)
require('dotenv').config();
const { Client, LocalAuth, Poll } = require('whatsapp-web.js');
const qrcodeTerminal = require('qrcode-terminal');
const QRCode = require('qrcode');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');
const FormData = require('form-data');

// Import modules
const sshModule = require('./ssh.js');
const trojanModule = require('./trojan.js');
const vlessModule = require('./vless.js');
const vmessModule = require('./vmess.js');
const zivpnModule = require('./zivpn.js');

// ==================== IMPORT RESELLER MODULE ====================
const resellerModule = require('./reseller.js');
const {
    isReseller,
    getLabelStatus,
    formatInfoReseller,
    hitungHargaReseller,
    daftarReseller,
    updateResellerActivity,
    checkAndCleanReseller,
    BIAYA_DAFTAR_RESELLER: BIAYA_DAFTAR_RESELLER_DEFAULT,
} = resellerModule;

// Biaya join reseller — bisa diubah via dashboard admin tanpa restart
let BIAYA_DAFTAR_RESELLER = parseInt(process.env.BIAYA_DAFTAR_RESELLER) || BIAYA_DAFTAR_RESELLER_DEFAULT || 10000;

// ==================== OPTIMASI ====================
process.removeAllListeners('warning');
process.env.PUPPETEER_SKIP_DOWNLOAD = 'true';
process.env.NODE_NO_WARNINGS = '1';

if (global.gc) {
    setInterval(() => { try { global.gc(); } catch(e) {} }, 60000);
}

// ==================== KONFIGURASI DARI .ENV ====================
const ADMIN_NUMBERS = process.env.ADMIN_NUMBERS
    ? process.env.ADMIN_NUMBERS.split(',').map(n => n.trim().replace('@c.us', ''))
    : [];

// ==================== DYNAMIC ADMIN MANAGEMENT ====================
const ADMIN_FILE = path.join(__dirname, 'admins.json');

function loadAdmins() {
    try {
        if (fs.existsSync(ADMIN_FILE)) {
            return JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
        }
    } catch(e) {}
    // Inisialisasi dari .env jika file belum ada
    return { admins: [...ADMIN_NUMBERS] };
}

function saveAdmins(adminList) {
    try {
        fs.writeFileSync(ADMIN_FILE, JSON.stringify({ admins: adminList }, null, 2));
        // Update juga di .env agar sinkron
        updateEnvValue('ADMIN_NUMBERS', adminList.join(','));
        return true;
    } catch(e) {
        console.log('Gagal simpan admins:', e.message);
        return false;
    }
}

function getAdminList() {
    const data = loadAdmins();
    return data.admins || [];
}

function addAdmin(number) {
    // Normalisasi ke format 62xxx
    let clean = number.toString().replace(/[^0-9]/g, '');
    if (!isLID(clean)) {
        if (clean.startsWith('0')) clean = '62' + clean.substring(1);
        if (!clean.startsWith('62') && clean.length >= 9) clean = '62' + clean;
    }
    const list = getAdminList();
    // Cek duplikat (cocokkan digits)
    for (const existing of list) {
        if (existing.replace(/[^0-9]/g, '') === clean) return false;
    }
    list.push(clean);
    saveAdmins(list);
    return true;
}

function removeAdmin(number) {
    const clean = number.toString().replace(/[^0-9]/g, '');
    let list = getAdminList();
    const before = list.length;
    list = list.filter(n => n.replace(/[^0-9]/g, '') !== clean);
    if (list.length === before) return false;
    saveAdmins(list);
    return true;
}

// Harga & Paket
// ==================== CONFIG DINAMIS (bisa diubah tanpa restart) ====================
const CONFIG = {
    HARGA_PER_HARI_PER_IP: parseInt(process.env.HARGA_PER_HARI_PER_IP) || 267,
    MAX_TRIAL_MENIT:       parseInt(process.env.MAX_TRIAL_MENIT)        || 60,
    MAX_TRIAL_PER_USER:    parseInt(process.env.MAX_TRIAL_PER_USER)     || 1,
    MAX_IP_LIMIT:          parseInt(process.env.MAX_IP_LIMIT)           || 5,
    DEFAULT_QUOTA:         parseInt(process.env.DEFAULT_QUOTA)          || 100,
    MIN_TOPUP:             parseInt(process.env.MIN_TOPUP)              || 10000,
    MERCHANT_NAME:         process.env.MERCHANT_NAME                    || 'PEYX STORE',
    QRIS_FEE_PERSEN:       parseFloat(process.env.QRIS_FEE_PERSEN)      || 0,      // % fee QRIS (contoh: 0.7 = 0.7%)
};

function updateConfig(key, value) {
    CONFIG[key] = value;
    updateEnvValue(key, value.toString());
    console.log(`Config updated: ${key} = ${value}`);
}
// ==================== TELEGRAM CONFIG ====================
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_ADMIN_ID = process.env.TELEGRAM_ADMIN_ID;
const TELEGRAM_GROUP_ID = process.env.TELEGRAM_GROUP_ID;

console.log('📱 Telegram Bot Token:', TELEGRAM_BOT_TOKEN ? '✅ Loaded' : '❌ Not found');
console.log('👤 Telegram Admin ID:', TELEGRAM_ADMIN_ID ? '✅ Loaded' : '❌ Not found');
console.log('👥 Telegram Group ID:', TELEGRAM_GROUP_ID ? '✅ Loaded' : '❌ Not found');

// QRIS Dinamis
let QRIS_STATIS            = process.env.QRIS_STATIS          || '';
const QRIS_API_URL         = process.env.QRIS_API_URL          || 'https://api-mininxd.vercel.app/qris';
let QRIS_DINAMIS_AKTIF     = process.env.QRIS_DINAMIS_AKTIF   !== 'false'; // true by default
// CONFIG.MERCHANT_NAME dan CONFIG.MIN_TOPUP sudah dipindah ke CONFIG object di atas

// ==================== KONFIGURASI PAKASIR ====================
let PAKASIR_API_KEY       = process.env.PAKASIR_API_KEY       || '';
let PAKASIR_SLUG          = process.env.PAKASIR_SLUG          || '';
let PAKASIR_AKTIF         = process.env.PAKASIR_AKTIF         === 'true';
let PAKASIR_TAMPIL        = process.env.PAKASIR_TAMPIL        !== 'false';
let PAKASIR_MERCHANT_NAME = process.env.PAKASIR_MERCHANT_NAME || '';

// ==================== KONFIGURASI DANA ====================
let DANA_AKTIF  = process.env.DANA_AKTIF  === 'true';
let DANA_NOMOR  = process.env.DANA_NOMOR  || '';
let DANA_NAMA   = process.env.DANA_NAMA   || '';

// ==================== KONFIGURASI GOPAY ====================
let GOPAY_AKTIF = process.env.GOPAY_AKTIF === 'true';
let GOPAY_NOMOR = process.env.GOPAY_NOMOR || '';
let GOPAY_NAMA  = process.env.GOPAY_NAMA  || '';

// File paths
const CONFIG_FILE       = path.join(__dirname, 'server.json');
const SALDO_FILE        = path.join(__dirname, 'saldo.json');
const TRANSAKSI_FILE    = path.join(__dirname, 'transaksi.json');
const TRIAL_FILE        = path.join(__dirname, 'trial.json');
const TRIAL_ACTIVE_FILE = path.join(__dirname, 'trial_active.json'); // trial aktif yang belum expired
const AKUN_FILE         = path.join(__dirname, 'akun.json');
const USERNAMES_FILE    = path.join(__dirname, 'usernames.json');
const QRIS_CENTER_ICON  = path.join(__dirname, 'assets', 'icon.png');
const SESSION_PATH      = path.join(__dirname, 'session');
const IMAGE_HASH_FILE   = path.join(__dirname, 'used_image_hashes.json'); // hash gambar bukti yang sudah pernah dipakai

// ==================== CLEANUP SESSION LOCK ====================
const lockFiles = [
    path.join(SESSION_PATH, 'SingletonLock'),
    path.join(SESSION_PATH, 'SingletonSocket'),
    path.join(SESSION_PATH, 'SingletonCookie'),
    path.join(SESSION_PATH, 'lockfile')
];

for (const lockFile of lockFiles) {
    if (fs.existsSync(lockFile)) {
        try {
            fs.unlinkSync(lockFile);
            console.log(`🗑️ Deleted lock file: ${lockFile}`);
        } catch(e) {}
    }
}

// ==================== CLIENT ====================
const client = new Client({
    authStrategy: new LocalAuth({ 
        clientId: "vpn-bot", 
        dataPath: SESSION_PATH 
    }),
    puppeteer: {
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/opt/google/chrome/google-chrome',
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-software-rasterizer',
            '--disable-extensions',
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            '--disable-ipc-flooding-protection',
            '--no-default-browser-check',
            '--no-first-run',
            '--disk-cache-size=0',
            '--media-cache-size=0',
            '--log-level=3',
            '--silent',
            '--max-old-space-size=512'
        ],
        timeout: 60000,
        dumpio: false,
        ignoreHTTPSErrors: true,
        defaultViewport: null
    },
    qrMaxRetries: 5,
    takeoverTimeoutMs: 60000,
    takeoverOnConflict: true
});

const BOT_START_TIME = Date.now();
let SERVERS = {};
let isReady = false;

// State management
let processState     = {};
let serverSelState   = {};
let pendingQRIS      = {};
let pendingDANA      = {};   // sesi topup DANA pending (menunggu bukti foto)
let pendingGOPAY     = {};   // sesi topup GoPay pending (menunggu bukti foto)

// ==================== PERSISTENT POLL STATE ====================
const POLL_STATE_FILE = path.join(__dirname, 'pollstate.json');

function loadPollState() {
    try {
        if (fs.existsSync(POLL_STATE_FILE)) {
            const raw = JSON.parse(fs.readFileSync(POLL_STATE_FILE, 'utf8'));
            const map = new Map();
            for (const [k, v] of Object.entries(raw)) {
                map.set(k, v);
            }
            console.log(`📂 Loaded ${map.size} poll states from file`);
            return map;
        }
    } catch(e) {
        console.log('⚠️ Failed to load pollstate.json:', e.message);
    }
    return new Map();
}

function savePollState() {
    try {
        const obj = {};
        for (const [k, v] of pollState.entries()) {
            obj[k] = v;
        }
        fs.writeFileSync(POLL_STATE_FILE, JSON.stringify(obj, null, 2));
    } catch(e) {
        console.log('⚠️ Failed to save pollstate.json:', e.message);
    }
}

let pollState = loadPollState();

// Anti duplicate & spam
const processedMessages = new Map();
const userLastCommand   = new Map();
const userLocks         = new Map();
const userRateLimits    = new Map();

// ==================== ANTI SPAM BUKTI PEMBAYARAN ====================
// Mencegah user kirim gambar berulang kali / gambar sembarangan untuk topup
const processingBukti   = new Map(); // userId -> true (sedang diproses)
const buktiMessageIds   = new Map(); // userId -> Set<messageId> (ID gambar yang sudah diproses)

// ==================== HASH GAMBAR BUKTI (seperti beranda.js) ====================
// Hash dari KONTEN gambar disimpan permanen ke file JSON
// Sehingga gambar yang sama tidak bisa dipakai ulang di topup manapun / kapanpun

function loadImageHashes() {
    try {
        if (fs.existsSync(IMAGE_HASH_FILE)) {
            return JSON.parse(fs.readFileSync(IMAGE_HASH_FILE, 'utf8'));
        }
    } catch(e) {
        console.error('[ImageHash] Error loading hashes:', e.message);
    }
    return [];
}

function saveImageHashes(hashes) {
    try {
        fs.writeFileSync(IMAGE_HASH_FILE, JSON.stringify(hashes, null, 2));
    } catch(e) {
        console.error('[ImageHash] Error saving hashes:', e.message);
    }
}

// Generate hash dari konten base64 gambar (algoritma sama dengan beranda.js)
function generateImageHash(base64Data) {
    // Ambil 1000 karakter pertama dari base64 sebagai fingerprint
    const sample = base64Data.substring(0, 1000);
    let hash = 0;
    for (let i = 0; i < sample.length; i++) {
        const char = sample.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert ke 32-bit integer
    }
    return hash.toString();
}

// Validasi keunikan gambar — return { isValid, message, hash }
function validateImageUniqueness(base64Data) {
    const hash = generateImageHash(base64Data);
    const usedHashes = loadImageHashes();

    if (usedHashes.includes(hash)) {
        return {
            isValid: false,
            message: '❌ Gambar ini sudah pernah digunakan untuk transaksi sebelumnya!\n\nHarap kirim screenshot bukti pembayaran yang baru/berbeda.',
            hash: hash
        };
    }

    return { isValid: true, message: 'Valid', hash: hash };
}

// Simpan hash gambar setelah transaksi berhasil
function markImageHashUsed(hash) {
    const usedHashes = loadImageHashes();
    if (!usedHashes.includes(hash)) {
        usedHashes.push(hash);
        saveImageHashes(usedHashes);
        console.log(`[ImageHash] ✅ Hash gambar disimpan: ${hash}`);
    }
}

// ==================== VALIDASI BUKTI TRANSFER (OCR Lokal — Tesseract.js) ====================
// Gratis, offline, tidak butuh API key.
// Alur:
//   1. Preprocessing gambar: resize ke 1400px, grayscale, kontras, sharpen (toleran layar besar/kecil)
//   2. Multi-pass OCR: PSM 6 → PSM 3 → PSM 11 sebagai fallback
//   3. Bersihkan noise OCR: O→0, l→1, S→5, dll.
//   4. Cek kata kunci status berhasil
//   5. Ekstrak nominal secara universal (tidak bergantung konteks Rp, ambil angka terbesar)
//   6. Ekstrak & validasi tanggal = hari ini (WIB)

let Tesseract = null;
function getTesseract() {
    if (!Tesseract) {
        try {
            Tesseract = require('tesseract.js');
        } catch(e) {
            console.error('[ValidasiBukti] ❌ tesseract.js belum terinstall. Jalankan: npm install tesseract.js');
        }
    }
    return Tesseract;
}

// Kata kunci yang wajib ada agar dianggap bukti transfer sah
const KEYWORD_BERHASIL = [
    'berhasil', 'sukses', 'success', 'transfer berhasil',
    'pembayaran berhasil', 'transaksi berhasil', 'selesai',
    'completed', 'approved', 'diterima', 'berhasil dikirim',
    'pengiriman berhasil', 'telah dikirim', 'sudah dikirim', 'terkirim', 'dikirim'
];

// Nama bank / e-wallet yang dikenali
const NAMA_BANK = [
    'bca', 'mandiri', 'bri', 'bni', 'cimb', 'danamon', 'permata', 'bsi',
    'gopay', 'ovo', 'dana', 'shopeepay', 'linkaja', 'jenius', 'flip',
    'seabank', 'jago', 'blu', 'livin', 'digibank', 'ocbc', 'maybank',
    'm-banking', 'mobile banking', 'internet banking', 'mybca', 'klikbca',
    'livin by mandiri', 'brimo', 'bni mobile', 'cimb clicks'
];

// ── Preprocessing gambar: resize + grayscale + kontras + sharpen ──
// Menggunakan node-canvas (sudah ada di project). Toleran untuk resolusi HP besar maupun kecil.
async function preprocessImageForOCR(imageBuffer) {
    try {
        const { createCanvas, loadImage } = require('canvas');
        const img = await loadImage(imageBuffer);

        // Skala ke lebar 1400px max (optimal Tesseract), gambar kecil tidak diperbesar
        const TW    = 1400;
        const scale = img.width > TW ? TW / img.width : 1;
        const W     = Math.round(img.width  * scale);
        const H     = Math.round(img.height * scale);

        const c   = createCanvas(W, H);
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, W, H);

        // Grayscale + tingkatkan kontras
        const id = ctx.getImageData(0, 0, W, H);
        const p  = id.data;
        for (let i = 0; i < p.length; i += 4) {
            const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
            let   v = 1.6 * (g - 128) + 128 + 10;
            p[i] = p[i + 1] = p[i + 2] = Math.max(0, Math.min(255, v));
        }
        ctx.putImageData(id, 0, 0);

        // Sharpen: unsharp mask sederhana (orig + 2*(orig - blur))
        const cb  = createCanvas(W, H);
        const xb  = cb.getContext('2d');
        // Simulasi blur dengan scale down + scale up (canvas tidak punya filter di node)
        const BSCALE = 0.15;
        const bw = Math.max(1, Math.round(W * BSCALE));
        const bh = Math.max(1, Math.round(H * BSCALE));
        const tmp = createCanvas(bw, bh);
        tmp.getContext('2d').drawImage(c, 0, 0, bw, bh);
        xb.drawImage(tmp, 0, 0, W, H);

        const orig = ctx.getImageData(0, 0, W, H);
        const blr  = xb.getImageData(0, 0, W, H);
        for (let i = 0; i < orig.data.length; i += 4) {
            for (let k = 0; k < 3; k++) {
                const v = orig.data[i + k] + 2 * (orig.data[i + k] - blr.data[i + k]);
                orig.data[i + k] = Math.max(0, Math.min(255, v));
            }
        }
        ctx.putImageData(orig, 0, 0);

        return c.toBuffer('image/png');
    } catch(e) {
        console.warn('[ValidasiBukti] preprocessing gagal, pakai buffer asli:', e.message);
        return imageBuffer;
    }
}

// ── Jalankan satu pass OCR ──
async function runOCRPass(tess, buffer, psm) {
    try {
        const { data: { text } } = await tess.recognize(buffer, 'ind+eng', {
            logger: () => {},
            tessedit_pageseg_mode: psm,
            preserve_interword_spaces: '1'
        });
        return text || '';
    } catch(e) {
        return '';
    }
}

// ── Bersihkan teks OCR: ganti karakter mirip angka ──
// Kunci untuk HP resolusi tinggi: O→0, l→1, S→5, dll.
function ocr_bersihkan(teks) {
    return teks
        .replace(/(?<=[\d.,\s])O(?=[\d.,\s])/g, '0')
        .replace(/(?<=[\d])O\b/g, '0')
        .replace(/\bO(?=[\d])/g, '0')
        .replace(/[–—]/g, '-')
        .replace(/\u00A0/g, ' ');
}

// ── Konversi satu token angka → integer, toleran noise OCR ──
function ocr_parseAngkaTunggal(s) {
    s = s.replace(/O/g, '0').replace(/o/g, '0')
         .replace(/[lI]/g, '1').replace(/S/g, '5')
         .replace(/\s/g, '');

    const dots   = (s.match(/\./g) || []).length;
    const commas = (s.match(/,/g)  || []).length;

    if (dots > 1) {
        s = s.replace(/\./g, '');                          // 1.000.000 → 1000000
    } else if (commas > 1) {
        s = s.replace(/,/g, '');                           // 1,000,000 → 1000000
    } else if (dots === 1 && commas === 0) {
        const [a, b] = s.split('.');
        s = (b && b.length === 3) ? s.replace('.', '') : a; // 1.000→1000 / 1.50→1
    } else if (commas === 1 && dots === 0) {
        const [a, b] = s.split(',');
        s = (b && b.length === 3) ? s.replace(',', '') : a;
    } else if (dots === 1 && commas === 1) {
        s = s.replace('.', '').replace(/,\d+$/, '');        // 1.000,00 format Eropa
    }

    const n = parseInt(s, 10);
    return isNaN(n) ? null : n;
}

// ── Ekstrak SEMUA angka dari teks yang masuk akal sebagai nominal (1.000 – 999.999.999) ──
function ocr_semuaAngka(teks) {
    const hasil = [];
    const re = /\b(\d[\d.,\s]{0,15}\d|\d{4,})\b/g;
    let m;
    while ((m = re.exec(teks)) !== null) {
        const n = ocr_parseAngkaTunggal(m[1].trim());
        if (n !== null && n >= 1000 && n <= 999999999) hasil.push(n);
    }
    return hasil;
}

// ── Ekstrak nominal: prioritas Rp/IDR, fallback angka terbesar ──
function parseJumlahOCR(teks) {
    const t    = ocr_bersihkan(teks);
    const semua = ocr_semuaAngka(t);
    if (semua.length === 0) return null;

    // Prioritas 1: ada konteks Rp/IDR langsung sebelum angka
    const reRp = /(?:Rp\.?|IDR)\s*([0-9][0-9.,\s]{1,14})/gi;
    let m;
    const dariRp = [];
    while ((m = reRp.exec(t)) !== null) {
        const n = ocr_parseAngkaTunggal(m[1].trim());
        if (n && n >= 1000) dariRp.push(n);
    }
    if (dariRp.length > 0) return Math.max(...dariRp);

    // Prioritas 2: konteks kata kunci nominal
    const reKata = /(?:nominal|jumlah|total|amount|dikirim|ditransfer|disetor)[^\d]{0,10}([0-9][0-9.,\s]{1,14})/gi;
    const dariKata = [];
    while ((m = reKata.exec(t)) !== null) {
        const n = ocr_parseAngkaTunggal(m[1].trim());
        if (n && n >= 1000) dariKata.push(n);
    }
    if (dariKata.length > 0) return Math.max(...dariKata);

    // Prioritas 3: angka terbesar di seluruh teks (nominal transfer biasanya angka terbesar)
    return Math.max(...semua);
}

/**
 * Parse tanggal dari teks OCR.
 * Mendukung banyak format: DD/MM/YYYY, YYYY-MM-DD, "15 Mei 2025", "May 15 2025",
 * DD/MM/YY, format kompak ddmmyyyy, yyyymmdd.
 * Mengembalikan Date object atau null.
 */
function parseTanggalOCR(teks) {
    const t = ocr_bersihkan(teks);

    const bulanMap = {
        jan:0, feb:1, mar:2, apr:3, mei:4, may:4,
        jun:5, jul:6, agu:7, aug:7, sep:8, okt:9, oct:9, nov:10, des:11, dec:11
    };

    const pola = [
        // DD/MM/YYYY  DD-MM-YYYY  DD.MM.YYYY
        { re: /\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](20\d{2})\b/g,
          fn: m => new Date(+m[3], +m[2]-1, +m[1]) },
        // YYYY/MM/DD  YYYY-MM-DD
        { re: /\b(20\d{2})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})\b/g,
          fn: m => new Date(+m[1], +m[2]-1, +m[3]) },
        // "15 Mei 2025"  "15 May 2025"
        { re: /\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/g,
          fn: m => { const b = bulanMap[m[2].toLowerCase().slice(0,3)]; return b != null ? new Date(+m[3], b, +m[1]) : null; } },
        // "Mei 15 2025"  "May 15, 2025"
        { re: /\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(20\d{2})\b/g,
          fn: m => { const b = bulanMap[m[1].toLowerCase().slice(0,3)]; return b != null ? new Date(+m[3], b, +m[2]) : null; } },
        // DD/MM/YY  (2 digit tahun)
        { re: /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2})\b/g,
          fn: m => new Date(2000 + +m[3], +m[2]-1, +m[1]) },
        // Format kompak ddmmyyyy atau yyyymmdd (8 digit)
        { re: /\b(\d{2})(\d{2})(20\d{2})\b/g,
          fn: m => new Date(+m[3], +m[2]-1, +m[1]) },
        { re: /\b(20\d{2})(\d{2})(\d{2})\b/g,
          fn: m => new Date(+m[1], +m[2]-1, +m[3]) },
    ];

    const hasil = [];
    for (const { re, fn } of pola) {
        let m;
        re.lastIndex = 0;
        while ((m = re.exec(t)) !== null) {
            try {
                const d = fn(m);
                if (d && !isNaN(d) && d.getFullYear() >= 2020 && d.getFullYear() <= 2030
                    && d.getMonth() >= 0 && d.getDate() >= 1 && d.getDate() <= 31) {
                    hasil.push(d);
                }
            } catch(e) {}
        }
    }

    if (hasil.length === 0) return null;
    const now = Date.now();
    hasil.sort((a, b) => Math.abs(a - now) - Math.abs(b - now));
    return hasil[0];
}

/**
 * Deteksi nama bank/e-wallet dari teks OCR.
 */
function parseBankOCR(teks) {
    const lower = teks.toLowerCase();
    for (const nama of NAMA_BANK) {
        if (lower.includes(nama)) return nama.toUpperCase();
    }
    return null;
}

/**
 * Cek apakah ada kata kunci "berhasil/sukses" di teks.
 */
function cekKataBerhasil(teks) {
    const lower = teks.toLowerCase();
    return KEYWORD_BERHASIL.some(k => lower.includes(k));
}

/**
 * Validasi bukti transfer menggunakan OCR lokal (Tesseract.js).
 * Menggunakan preprocessing gambar + multi-pass OCR agar akurat
 * untuk screenshot dari layar HP kecil maupun besar/resolusi tinggi.
 *
 * @param {Buffer} imageBuffer - Buffer gambar
 * @returns {Promise<{
 *   isValid: boolean,
 *   reason: string,
 *   tanggalTransfer: string|null,
 *   jumlahTransfer: number|null,
 *   namaBank: string|null,
 *   ocrTeks: string
 * }>}
 */
async function validateBuktiTransfer(imageBuffer) {
    const tess = getTesseract();
    if (!tess) {
        console.warn('[ValidasiBukti] ⚠️ tesseract.js tidak tersedia, validasi dilewati.');
        return { isValid: true, reason: 'OCR tidak tersedia, validasi dilewati', tanggalTransfer: null, jumlahTransfer: null, namaBank: null, ocrTeks: '' };
    }

    let ocrTeks = '';
    try {
        // Preprocessing: resize + grayscale + kontras + sharpen
        const processedBuffer = await preprocessImageForOCR(imageBuffer);

        // Pass 1: gambar preprocessed, PSM 6 (uniform block of text) — terbaik untuk kebanyakan bukti
        ocrTeks = await runOCRPass(tess, processedBuffer, '6');
        console.log(`[ValidasiBukti] Pass1 (PSM6) panjang=${ocrTeks.length}: ${ocrTeks.replace(/\n/g,' ').substring(0,200)}`);

        // Pass 2 fallback: gambar asli, PSM 3 (fully automatic) — jika hasil pass 1 pendek
        if (ocrTeks.trim().length < 40) {
            const t2 = await runOCRPass(tess, imageBuffer, '3');
            if (t2.trim().length > ocrTeks.trim().length) {
                ocrTeks = t2;
                console.log(`[ValidasiBukti] Pass2 (PSM3) panjang=${ocrTeks.length}: ${ocrTeks.replace(/\n/g,' ').substring(0,200)}`);
            }
        }

        // Pass 3 fallback: gambar preprocessed, PSM 11 (sparse text) — untuk layout tidak standar
        if (ocrTeks.trim().length < 40) {
            const t3 = await runOCRPass(tess, processedBuffer, '11');
            if (t3.trim().length > ocrTeks.trim().length) {
                ocrTeks = t3;
                console.log(`[ValidasiBukti] Pass3 (PSM11) panjang=${ocrTeks.length}: ${ocrTeks.replace(/\n/g,' ').substring(0,200)}`);
            }
        }

    } catch(e) {
        console.error('[ValidasiBukti] ❌ OCR gagal:', e.message);
        return { isValid: true, reason: 'OCR gagal dijalankan, validasi dilewati', tanggalTransfer: null, jumlahTransfer: null, namaBank: null, ocrTeks: '' };
    }

    // ── Cek 1: Apakah ada kata kunci bukti transfer berhasil? ──
    const adaBerhasil = cekKataBerhasil(ocrTeks);
    if (!adaBerhasil) {
        return {
            isValid: false,
            reason: 'Tidak ditemukan kata kunci *Berhasil/Sukses/Success* pada gambar. Pastikan gambar menunjukkan transaksi yang sudah BERHASIL dan teks terlihat jelas.',
            tanggalTransfer: null,
            jumlahTransfer: null,
            namaBank: null,
            ocrTeks
        };
    }

    // ── Cek 2: Apakah ada nominal Rupiah? ──
    const jumlahTransfer = parseJumlahOCR(ocrTeks);
    console.log(`[ValidasiBukti] Jumlah: ${jumlahTransfer} | Semua angka: ${ocr_semuaAngka(ocr_bersihkan(ocrTeks)).join(', ')}`);
    if (!jumlahTransfer) {
        return {
            isValid: false,
            reason: 'Tidak ditemukan nominal/jumlah uang yang jelas pada gambar bukti.',
            tanggalTransfer: null,
            jumlahTransfer: null,
            namaBank: null,
            ocrTeks
        };
    }

    // ── Cek 3: Apakah ada tanggal & tanggal = HARI INI (WIB)? ──
    const tglDate = parseTanggalOCR(ocrTeks);
    console.log(`[ValidasiBukti] Tanggal ditemukan: ${tglDate}`);

    // Hari ini versi WIB (UTC+7)
    const nowWIB  = new Date(Date.now() + 7 * 3600 * 1000);
    const hariIni = { d: nowWIB.getUTCDate(), m: nowWIB.getUTCMonth(), y: nowWIB.getUTCFullYear() };
    const hariIniStr = `${String(hariIni.d).padStart(2,'0')}/${String(hariIni.m+1).padStart(2,'0')}/${hariIni.y}`;

    if (!tglDate) {
        return {
            isValid: false,
            reason: 'Tidak ditemukan tanggal transaksi pada gambar. Pastikan tanggal terlihat jelas di screenshot.',
            tanggalTransfer: null,
            jumlahTransfer,
            namaBank: parseBankOCR(ocrTeks),
            ocrTeks
        };
    }

    const samaTanggal = (
        tglDate.getDate()     === hariIni.d &&
        tglDate.getMonth()    === hariIni.m &&
        tglDate.getFullYear() === hariIni.y
    );
    const tglStr = `${String(tglDate.getDate()).padStart(2,'0')}/${String(tglDate.getMonth()+1).padStart(2,'0')}/${tglDate.getFullYear()}`;

    if (!samaTanggal) {
        return {
            isValid: false,
            reason: `Tanggal transfer pada bukti (*${tglStr}*) bukan hari ini (*${hariIniStr}*). Bukti pembayaran harus dari hari yang sama.`,
            tanggalTransfer: tglStr,
            jumlahTransfer,
            namaBank: parseBankOCR(ocrTeks),
            ocrTeks
        };
    }

    // ── Semua cek lolos ──
    return {
        isValid: true,
        reason: 'Valid',
        tanggalTransfer: tglStr,
        jumlahTransfer,
        namaBank: parseBankOCR(ocrTeks),
        ocrTeks
    };
}
// ==================== END VALIDASI BUKTI TRANSFER ====================

// Cache nama user
const userNamesCache = new Map();

// ==================== QUEUE SYSTEM ====================
const messageQueue = [];
let isProcessingQueue = false;
const MAX_CONCURRENT = 3;
let activeProcesses = 0;
const userLastResponse = new Map();

// File operation queue
const fileQueue = [];
let isFileWriting = false;

async function writeFileAsync(filePath, data) {
    return new Promise((resolve, reject) => {
        fileQueue.push({ filePath, data, resolve, reject });
        processFileQueue();
    });
}

async function processFileQueue() {
    if (isFileWriting || fileQueue.length === 0) return;
    
    isFileWriting = true;
    const { filePath, data, resolve, reject } = fileQueue.shift();
    
    try {
        await fs.promises.writeFile(filePath, JSON.stringify(data, null, 2));
        resolve();
    } catch (error) {
        reject(error);
    } finally {
        isFileWriting = false;
        setTimeout(processFileQueue, 10);
    }
}

async function addToQueue(msg) {
    return new Promise((resolve) => {
        messageQueue.push({ msg, resolve, timestamp: Date.now() });
        processMessageQueue();
    });
}

async function processMessageQueue() {
    if (isProcessingQueue || messageQueue.length === 0) return;
    
    isProcessingQueue = true;
    
    while (messageQueue.length > 0 && activeProcesses < MAX_CONCURRENT) {
        const item = messageQueue.shift();
        
        if (Date.now() - item.timestamp > 10000) {
            item.resolve();
            continue;
        }
        
        activeProcesses++;
        
        (async () => {
            try {
                await handleMessageWithLock(item.msg);
            } catch (error) {
                console.error('Queue error:', error);
            } finally {
                activeProcesses--;
                item.resolve();
                setTimeout(() => processMessageQueue(), 10);
            }
        })();
    }
    
    isProcessingQueue = false;
}

async function withUserLock(userId, callback) {
    let waitCount = 0;
    while (userLocks.get(userId) && waitCount < 50) {
        await new Promise(resolve => setTimeout(resolve, 100));
        waitCount++;
    }
    
    if (userLocks.get(userId)) return null;
    
    userLocks.set(userId, true);
    try {
        return await callback();
    } finally {
        setTimeout(() => userLocks.set(userId, false), 50);
    }
}

function checkRateLimit(userId) {
    const now = Date.now();
    const userLimit = userRateLimits.get(userId) || [];
    const recent = userLimit.filter(time => now - time < 2000);
    
    if (recent.length >= 5) return false;
    
    recent.push(now);
    userRateLimits.set(userId, recent);
    return true;
}

function isDuplicate(messageId) {
    const now = Date.now();
    const existing = processedMessages.get(messageId);
    
    if (existing && (now - existing) < 10000) return true;
    
    processedMessages.set(messageId, now);
    
    for (const [id, timestamp] of processedMessages) {
        if (now - timestamp > 30000) processedMessages.delete(id);
    }
    
    return false;
}

async function sendReaction(msg, emoji) {
    try {
        if (msg && msg.react) {
            await msg.react(emoji);
            console.log(`✅ Reaction ${emoji} sent`);
        }
    } catch(e) {
        console.log(`❌ Failed to send reaction: ${e.message}`);
    }
}

// ==================== AUTO DELETE HELPER ====================
// Kirim pesan lalu hapus otomatis setelah delayMs (default 30 detik)
// Pesan result akun (create/renew/trial success) TIDAK pakai ini
async function sendAutoDelete(chatId, text, delayMs = 30000) {
    try {
        const sent = await client.sendMessage(chatId, text);
        setTimeout(async () => {
            try {
                await sent.delete(true); // true = hapus untuk semua orang
            } catch(e) {
                console.log(`[AutoDelete] Gagal hapus pesan: ${e.message}`);
            }
        }, delayMs);
        return sent;
    } catch(e) {
        console.log(`[sendAutoDelete] Error: ${e.message}`);
        return null;
    }
}

// Hapus pesan setelah delay
async function deleteAfter(msg, delayMs = 30000) {
    if (!msg) return;
    setTimeout(async () => {
        try {
            await msg.delete(true);
        } catch(e) {
            console.log(`[deleteAfter] Gagal hapus: ${e.message}`);
        }
    }, delayMs);
}

// ==================== HELPER ====================
function getCleanUserId(userId) {
    return userId.toString().replace('@c.us', '').replace('@lid', '');
}

// ==================== FORMAT ADMIN ID ====================
function formatAdminId(admin) {
    let adminId = admin.toString().trim();
    
    // Jika sudah dalam format yang benar, return
    if (adminId.includes('@c.us') || adminId.includes('@lid')) {
        return adminId;
    }
    
    // Jika hanya angka (User ID), tambahkan @c.us
    if (/^\d+$/.test(adminId)) {
        return adminId + '@c.us';
    }
    
    // Jika nomor telepon dimulai dengan 62 atau 08
    if (adminId.startsWith('62') || adminId.startsWith('0')) {
        return adminId + '@c.us';
    }
    
    // Default
    return adminId + '@c.us';
}

// ==================== UPDATE ENV VALUE ====================
function updateEnvValue(key, value) {
    try {
        const envPath = path.join(__dirname, '.env');
        let content = fs.readFileSync(envPath, 'utf8');
        const regex = new RegExp(`^${key}=.*$`, 'm');
        const newLine = `${key}=${value}`;
        
        if (regex.test(content)) {
            content = content.replace(regex, newLine);
        } else {
            content += `\n${newLine}`;
        }
        
        fs.writeFileSync(envPath, content, 'utf8');
        console.log(`✅ Updated .env: ${key}=${value}`);
        return true;
    } catch(e) {
        console.log('Gagal update .env:', e.message);
        return false;
    }
}

// ==================== PM2 RESTART FUNCTION ====================
async function restartBotWithPM2(chatId, userId, perubahan) {
    try {
        const { exec } = require('child_process');
        
        await sendAutoDelete(chatId, `✅ *${perubahan} berhasil diubah!*\n\n🔄 *Memulai ulang bot...*\n⏳ Mohon tunggu 10-15 detik.\n\n_Bot akan otomatis restart menggunakan systemctl_`);
        
        exec('systemctl restart wa-bot', (error, stdout, stderr) => {
            if (error) {
                console.error(`❌ Restart error: ${error.message}`);
                client.sendMessage(chatId, `❌ Gagal merestart otomatis. Silakan restart manual: *systemctl restart wa-bot*`);
            } else {
                console.log(`✅ Bot restart initiated via systemctl`);
            }
        });
        
        setTimeout(() => {
            process.exit(0);
        }, 2000);
        
    } catch(e) {
        console.error('Restart error:', e.message);
        await sendAutoDelete(chatId, `❌ Gagal merestart bot: ${e.message}\nSilakan restart manual: *systemctl restart wa-bot*`);
    }
}

// ==================== AUTO CLEANUP FILES ====================
// DEFINISIKAN TEMP_DIR DULU SEBELUM DIPAKAI
const TEMP_DIR = path.join(__dirname, 'temp');

// Buat folder temp jika belum ada
if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR);
}

// Fungsi untuk menghapus file setelah waktu tertentu
async function scheduleFileDelete(filePath, delayMs = 600000) {
    setTimeout(() => {
        try {
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
                console.log(`🗑️ Deleted temp file: ${filePath}`);
            }
        } catch(e) {
            console.log(`Failed to delete ${filePath}:`, e.message);
        }
    }, delayMs);
}

// Fungsi untuk membersihkan semua file temp lama
function cleanupOldTempFiles() {
    try {
        if (!fs.existsSync(TEMP_DIR)) return;
        const files = fs.readdirSync(TEMP_DIR);
        const now = Date.now();
        const oneHourAgo = now - 3600000;
        let deleted = 0;
        
        for (const file of files) {
            const filePath = path.join(TEMP_DIR, file);
            try {
                const stats = fs.statSync(filePath);
                if (stats.mtimeMs < oneHourAgo) {
                    fs.unlinkSync(filePath);
                    deleted++;
                    console.log(`🗑️ Cleaned old temp file: ${file}`);
                }
            } catch(e) {}
        }
        if (deleted > 0) console.log(`🗑️ Cleaned ${deleted} old temp files`);
    } catch(e) {
        console.log('Cleanup error:', e.message);
    }
}

// ==================== CLEANUP EXPIRED PENDING PAYMENTS ====================
setInterval(async () => {
    const now = Date.now();
    let expiredCount = 0;
    
    for (const [userId, pending] of Object.entries(pendingQRIS)) {
        if (pending.expiresAt && now > pending.expiresAt) {
            delete pendingQRIS[userId];
            expiredCount++;
            console.log(`🗑️ Cleaned expired pending payment for ${userId}`);

            // Hapus pesan QRIS untuk semua orang
            if (pending.qrMessageId) {
                try {
                    const msgToDelete = await client.getMessageById(pending.qrMessageId);
                    if (msgToDelete) await msgToDelete.delete(true);
                } catch(e) {
                    console.log(`[Cleanup] Gagal hapus QR msg: ${e.message}`);
                }
            }

            // Kirim notif expired ke user, auto-delete 30 detik
            if (pending.chatId) {
                try {
                    await sendAutoDelete(pending.chatId,
                        `⏰ *Waktu pembayaran telah habis!*\n\n` +
                        `Kode TX: \`${pending.txId}\`\n` +
                        `Nominal: ${formatRp(pending.amount)}\n\n` +
                        `Silakan lakukan topup ulang dengan memilih *Topup Saldo* di menu.`,
                        30000
                    );
                } catch(e) {}
            }
        }
    }
    
    if (expiredCount > 0) {
        console.log(`🗑️ Cleaned ${expiredCount} expired pending payments`);
    }
}, 60000); // Cek setiap 1 menit

// Jalankan cleanup file saat startup
cleanupOldTempFiles();

// Jalankan cleanup file setiap 30 menit
setInterval(cleanupOldTempFiles, 30 * 60 * 1000);

// ==================== CACHE LID -> NOMOR TELEPON ====================
// WhatsApp terbaru pakai LID (angka panjang) bukan nomor langsung
const LID_PHONE_FILE = path.join(__dirname, 'lid_phone.json');
const lidPhoneCache = new Map();

function loadLidPhoneCache() {
    try {
        if (fs.existsSync(LID_PHONE_FILE)) {
            const data = JSON.parse(fs.readFileSync(LID_PHONE_FILE, 'utf8'));
            for (const [lid, phone] of Object.entries(data)) {
                lidPhoneCache.set(lid, phone);
            }
            console.log(`📂 Loaded ${lidPhoneCache.size} LID->Phone mappings`);
        }
    } catch(e) {}
}

function saveLidPhoneCache() {
    try {
        const obj = {};
        for (const [lid, phone] of lidPhoneCache.entries()) {
            obj[lid] = phone;
        }
        fs.writeFileSync(LID_PHONE_FILE, JSON.stringify(obj, null, 2));
    } catch(e) {}
}

function cacheLidPhone(lid, phone) {
    if (!lid || !phone) return;
    const cleanLid = lid.toString().replace(/[^0-9]/g, '');
    const cleanPhone = phone.toString().replace(/[^0-9]/g, '');
    if (!cleanLid || !cleanPhone) return;
    if (lidPhoneCache.get(cleanLid) === cleanPhone) return; // sudah sama
    lidPhoneCache.set(cleanLid, cleanPhone);
    saveLidPhoneCache();
    console.log(`🔗 Cached LID->Phone: ${cleanLid} -> ${cleanPhone}`);
}

// Muat cache saat startup
loadLidPhoneCache();

// Deteksi apakah ID adalah LID (bukan nomor telepon)
// LID biasanya angka > 13 digit atau tidak diawali 62/08/+62
function isLID(id) {
    const clean = id.toString().replace(/[^0-9]/g, '');
    // Nomor telepon Indonesia: 10-14 digit, diawali 62 atau 08
    if (clean.startsWith('62') && clean.length >= 10 && clean.length <= 15) return false;
    if (clean.startsWith('0') && clean.length >= 9 && clean.length <= 14) return false;
    // LID: angka panjang yang bukan format nomor telepon
    if (clean.length > 14) return true;
    return false;
}

// ==================== MENDAPATKAN NOMOR TELEPON ====================
async function getPhoneNumberFromId(userId) {
    const cleanId = getCleanUserId(userId);
    
    // Cek cache LID dulu
    if (isLID(cleanId)) {
        const cached = lidPhoneCache.get(cleanId.replace(/[^0-9]/g, ''));
        if (cached) {
            console.log(`📞 LID cache hit: ${cleanId} -> ${cached}`);
            return cached;
        }
    }
    
    // Coba via kontak WhatsApp
    // Coba dengan @lid dulu (untuk LID), lalu @c.us
    const tryIds = [];
    if (isLID(cleanId)) {
        tryIds.push(cleanId + '@lid');
        tryIds.push(cleanId + '@c.us');
    } else {
        tryIds.push(cleanId + '@c.us');
        tryIds.push(cleanId + '@lid');
    }
    
    for (const contactId of tryIds) {
        try {
            const contact = await client.getContactById(contactId);
            let phoneNumber = contact.number || contact.id.user || '';
            
            // Jika dapat nomor dari @lid, coba juga ambil nomor asli dari properti lain
            if (contact.id && contact.id._serialized) {
                // Format: 628xxx@c.us
                const fromSerial = contact.id._serialized.replace('@c.us', '').replace('@lid', '').replace(/[^0-9]/g, '');
                if (fromSerial && !isLID(fromSerial)) {
                    phoneNumber = fromSerial;
                }
            }
            
            phoneNumber = phoneNumber.toString().replace(/[^0-9]/g, '');
            
            if (!phoneNumber || isLID(phoneNumber)) continue;
            
            // Normalisasi ke format 62xxx
            if (phoneNumber.startsWith('0')) {
                phoneNumber = '62' + phoneNumber.substring(1);
            }
            if (!phoneNumber.startsWith('62') && phoneNumber.length >= 9) {
                phoneNumber = '62' + phoneNumber;
            }
            
            // Simpan ke cache jika ini LID
            if (isLID(cleanId)) {
                cacheLidPhone(cleanId, phoneNumber);
            }
            
            console.log(`📞 Convert ID ${userId} -> Phone: ${phoneNumber}`);
            return phoneNumber;
        } catch(e) {
            // Lanjut ke tryId berikutnya
        }
    }
    
    // Fallback: kembalikan cleanId apa adanya
    console.log(`⚠️ Gagal resolve nomor untuk ${userId}, pakai cleanId: ${cleanId}`);
    return cleanId;
}

// ==================== CEK ADMIN ====================
async function isAdminAsync(userId) {
    const cleanId = getCleanUserId(userId);
    const currentAdmins = getAdminList();
    
    // Cek 1: cocokkan LID langsung (jika admin disimpan sebagai LID)
    const cleanIdNum = cleanId.replace(/[^0-9]/g, '');
    for (const admin of currentAdmins) {
        const cleanAdmin = admin.toString().replace(/[^0-9]/g, '');
        if (cleanIdNum === cleanAdmin) {
            console.log(`✅ Admin match (direct ID): ${cleanIdNum}`);
            return true;
        }
    }
    
    // Cek 2: coba resolve ke nomor telepon lalu cocokkan
    const phoneNumber = await getPhoneNumberFromId(userId);
    
    console.log(`🔍 Cek admin untuk: ID=${cleanId}, Phone=${phoneNumber}`);
    console.log(`📋 Daftar admin aktif: ${currentAdmins.join(', ')}`);
    
    // Jika nomor masih LID (gagal resolve), tidak bisa cocokkan
    if (isLID(phoneNumber)) {
        console.log(`⚠️ Gagal resolve ke nomor, LID belum di-cache: ${phoneNumber}`);
        return false;
    }
    
    for (const admin of currentAdmins) {
        const cleanAdmin = admin.toString().replace(/[^0-9]/g, '');
        if (phoneNumber === cleanAdmin) {
            // Simpan LID ke cache agar pengecekan berikutnya langsung match
            if (isLID(cleanId)) cacheLidPhone(cleanId, phoneNumber);
            console.log(`✅ Admin match (phone): ${phoneNumber} === ${cleanAdmin}`);
            return true;
        }
        if (phoneNumber === '0' + cleanAdmin.substring(2)) {
            if (isLID(cleanId)) cacheLidPhone(cleanId, phoneNumber);
            console.log(`✅ Admin match (0 format): ${phoneNumber}`);
            return true;
        }
        if (phoneNumber === cleanAdmin.substring(2) && cleanAdmin.startsWith('62')) {
            if (isLID(cleanId)) cacheLidPhone(cleanId, phoneNumber);
            console.log(`✅ Admin match (no 62): ${phoneNumber}`);
            return true;
        }
    }
    
    console.log(`❌ Bukan admin: ${phoneNumber}`);
    return false;
}

function formatRp(amount) {
    return 'Rp ' + amount.toLocaleString('id-ID');
}

function formatTimestamp() {
    return new Date().toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short',
        year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
}

function getHeader(title) {
    return `╔══━━────── • ──────━━══╗\n   ${title}\n╚══━━────── • ──────━━══╝`;
}

function getGreeting() {
    const now = new Date();
    const hours = now.getHours();
    if (hours >= 3 && hours < 11) return "🌅 Selamat Pagi";
    else if (hours >= 11 && hours < 15) return "☀️ Selamat Siang";
    else if (hours >= 15 && hours < 18) return "🌇 Selamat Sore";
    else return "🌙 Selamat Malam";
}

function hitungHarga(days, iplimit, server) {
    // Harga base untuk 1 IP + biaya tambah IP terpisah untuk IP ke-2 dst
    const hargaBase = getServerHargaPerHari(server || null) * days;
    const hargaTambahIp = iplimit > 1 ? (iplimit - 1) * getHargaTambahIpPerHari() * days : 0;
    return hargaBase + hargaTambahIp;
}

function formatHarga(server) {
    return `${formatRp(getServerHargaPerHari(server || null))}/hari`;
}

// ==================== IP LIMIT POLL HELPER ====================
// Harga tambah 1 IP masuk ke CONFIG agar bisa diedit tanpa restart
if (!CONFIG.HARGA_TAMBAH_IP_PER_BULAN) {
    CONFIG.HARGA_TAMBAH_IP_PER_BULAN = parseInt(process.env.HARGA_TAMBAH_IP_PER_BULAN) || 3000;
}

function getHargaTambahIpPerHari() { return Math.ceil(CONFIG.HARGA_TAMBAH_IP_PER_BULAN / 30); }
function getHargaTambahIpPerJam()  { return Math.ceil(CONFIG.HARGA_TAMBAH_IP_PER_BULAN / 30 / 24); }

// Alias agar referensi lama tetap berfungsi
function getHargaTambahIpPerBulan() { return CONFIG.HARGA_TAMBAH_IP_PER_BULAN; }

// hitungHargaDenganIP sudah terintegrasi di hitungHarga di atas

// Hitung tarif per jam PAYG:
// - 1 IP  → HARGA_PER_HARI_PER_IP / 24
// - IP ke-2 dst → getHargaTambahIpPerJam() masing-masing (bukan pakai HARGA_PER_HARI_PER_IP)
function hitungPerJamPayg(iplimit, server) {
    const perJamBase = Math.ceil(getServerHargaPerHari(server || null) / 24); // hanya 1 IP
    const tambahIpPerJam = iplimit > 1 ? (iplimit - 1) * getHargaTambahIpPerJam() : 0;
    return perJamBase + tambahIpPerJam;
}

async function sendIpLimitPoll(chatId, userId, pollType, context, days = null) {
    const server         = context.server || null;
    const saldo          = getSaldo(userId);
    const isResellerUser = isReseller(userId);

    let infoText = '';
    if (pollType.startsWith('payg')) {
        // PAYG: tampilkan harga per jam (pakai harga server jika ada)
        const perJam1Normal = hitungPerJamPayg(1, server);
        const perJam2Normal = hitungPerJamPayg(2, server);
        const perJam1 = isResellerUser ? hitungHargaReseller(perJam1Normal) : perJam1Normal;
        const perJam2 = isResellerUser ? hitungHargaReseller(perJam2Normal) : perJam2Normal;
        const resellerNotePayg = isResellerUser ? '\n│  👑 *Harga Reseller (Diskon 50%)*' : '';
        infoText =
`${getHeader('🔗 PILIH JUMLAH IP/DEVICES')}
╭───────────────────╮
│  Pilih jumlah IP:${resellerNotePayg}
│
│  1️⃣  *1 IP* — ${formatRp(perJam1)}/jam
│  2️⃣  *2 IP* — ${formatRp(perJam2)}/jam
│  📝  *Custom* — masukkan sendiri
╰───────────────────╯

💳 *Saldo:* ${formatRp(saldo)}
ℹ️ IP ke-2 dst: +Rp ${getHargaTambahIpPerJam()}/jam per IP (terpisah dari tarif dasar)`;
    } else {
        // Akun biasa / renew: tampilkan harga per hari (pakai harga server jika ada)
        const d        = days || 30;
        const h1Normal = hitungHarga(d, 1, server);
        const h2Normal = hitungHarga(d, 2, server);
        const h1 = isResellerUser ? hitungHargaReseller(h1Normal) : h1Normal;
        const h2 = isResellerUser ? hitungHargaReseller(h2Normal) : h2Normal;
        const resellerNoteReg = isResellerUser ? '\n│  👑 *Harga Reseller (Diskon 50%)*' : '';
        infoText =
`${getHeader('🔗 PILIH JUMLAH IP/DEVICES')}
╭───────────────────╮
│  Pilih jumlah IP untuk ${d} hari:${resellerNoteReg}
│
│  1️⃣  *1 IP* — ${formatRp(h1)}
│  2️⃣  *2 IP* — ${formatRp(h2)}  _(+Rp ${getHargaTambahIpPerHari()}/hari)_
│  📝  *Custom* — masukkan sendiri
╰───────────────────╯

💳 *Saldo:* ${formatRp(saldo)}
ℹ️ IP ke-2 dst: +Rp ${getHargaTambahIpPerHari()}/hari per IP (terpisah dari tarif dasar)`
;
    }

    await sendPoll(chatId, userId, infoText,
        ['1️⃣ 1 IP', '2️⃣ 2 IP', '📝 Custom IP'],
        pollType, context);
}

// ==================== SEND POLL (TEKS + POLLING JADI SATU) ====================
async function sendPoll(chatId, userId, textMenu, options, type, context = {}) {
    // Gabungkan teks menu dengan pertanyaan polling
    const question = textMenu + '\n\n📋 Pilih menu di bawah ini:';
    
    const poll = new Poll(question, options, { allowMultipleAnswers: false });
    const sent = await client.sendMessage(chatId, poll);
    
    const cleanUserId = getCleanUserId(userId);
    pollState.set(sent.id._serialized, {
        userId: cleanUserId,
        chatId: chatId,
        type, 
        options, 
        context, 
        timestamp: Date.now()
    });
    
    // Simpan ke file agar tetap ada walau bot restart / user keluar chat
    // Poll TIDAK pernah expired - tetap bisa diklik kapan saja
    savePollState();
    return sent;
}

// ==================== AKUN MANAGEMENT ====================
function loadAkun() {
    try {
        if (fs.existsSync(AKUN_FILE)) {
            return JSON.parse(fs.readFileSync(AKUN_FILE, 'utf8'));
        }
    } catch(e) {}
    return {};
}

function saveAkun(data) {
    writeFileAsync(AKUN_FILE, data);
}

function tambahAkun(userId, akunInfo) {
    const akun = loadAkun();
    if (!akun[userId]) akun[userId] = [];

    // Hitung expiredTimestamp (Unix ms) untuk akun biasa (non-PAYG, non-trial)
    // Dipakai oleh auto-delete expired checker agar tidak perlu parse string tanggal
    let expiredTimestamp = akunInfo.expiredTimestamp || null;
    if (!expiredTimestamp && !akunInfo.payAsYouGo && !akunInfo.isTrial && akunInfo.expired && akunInfo.expired !== '-') {
        try {
            // Format: "15 Jun 2025" (dari toLocaleDateString id-ID)
            const bulanMap = {
                'jan':0,'feb':1,'mar':2,'apr':3,'mei':4,'may':4,
                'jun':5,'jul':6,'agu':7,'aug':7,'sep':8,'okt':9,'oct':9,'nov':10,'des':11,'dec':11
            };
            const parts = akunInfo.expired.trim().split(/\s+/);
            if (parts.length >= 3) {
                const day   = parseInt(parts[0]);
                const month = bulanMap[parts[1].toLowerCase().slice(0,3)];
                const year  = parseInt(parts[2]);
                if (!isNaN(day) && month !== undefined && !isNaN(year)) {
                    // Set jam 23:59:59 WIB (UTC+7) agar akun aktif sepanjang hari expired
                    const d = new Date(year, month, day, 23, 59, 59, 0);
                    expiredTimestamp = d.getTime() - (7 * 60 * 60 * 1000); // konversi WIB → UTC
                }
            }
        } catch(e) {
            console.log('[tambahAkun] Gagal parse expiredTimestamp:', e.message);
        }
    }

    akun[userId].push({
        ...akunInfo,
        ...(expiredTimestamp ? { expiredTimestamp } : {}),
        createdAt: new Date().toISOString(),
        status: 'active'
    });
    saveAkun(akun);
}

function getJumlahAkun(userId) {
    const akun = loadAkun();
    return akun[userId] ? akun[userId].length : 0;
}

function getAllAkunCount() {
    const akun = loadAkun();
    let total = 0;
    for (const userId in akun) {
        total += akun[userId].length;
    }
    return total;
}

// ==================== SALDO MANAGEMENT ====================
function loadSaldo() {
    try {
        if (fs.existsSync(SALDO_FILE)) {
            return JSON.parse(fs.readFileSync(SALDO_FILE, 'utf8'));
        }
    } catch(e) {}
    return {};
}

function saveSaldo(data) {
    writeFileAsync(SALDO_FILE, data);
}

function getSaldo(userId) {
    const data = loadSaldo();
    return data[userId] || 0;
}

function setSaldo(userId, amount) {
    const data = loadSaldo();
    data[userId] = Math.max(0, amount);
    saveSaldo(data);
    return true;
}

function tambahSaldo(userId, amount) {
    const cur = getSaldo(userId);
    const newAmount = cur + amount;
    setSaldo(userId, newAmount);
    return newAmount;
}

function kurangiSaldo(userId, amount) {
    const cur = getSaldo(userId);
    if (cur < amount) return false;
    const newAmount = cur - amount;
    setSaldo(userId, newAmount);
    return true;
}

// ==================== TRANSAKSI MANAGEMENT ====================
function loadTransaksi() {
    try {
        if (fs.existsSync(TRANSAKSI_FILE)) {
            return JSON.parse(fs.readFileSync(TRANSAKSI_FILE, 'utf8'));
        }
    } catch(e) {}
    return [];
}

function simpanTransaksi(tx) {
    const data = loadTransaksi();
    data.unshift(tx);
    if (data.length > 1000) data.splice(1000);
    writeFileAsync(TRANSAKSI_FILE, data);
}

function generateTxId() {
    return 'TX' + Date.now().toString().slice(-8) + Math.floor(Math.random()*100).toString().padStart(2,'0');
}

// ==================== TRIAL MANAGEMENT ====================
function loadTrialData() {
    try {
        if (fs.existsSync(TRIAL_FILE)) {
            return JSON.parse(fs.readFileSync(TRIAL_FILE, 'utf8'));
        }
    } catch(e) {}
    return {};
}

function saveTrialData(data) {
    writeFileAsync(TRIAL_FILE, data);
}

function cekBisaTrial(userId) {
    const data = loadTrialData();
    const today = new Date().toDateString();
    const userTrials = data[userId] || [];
    const trialsToday = userTrials.filter(t => new Date(t).toDateString() === today);
    return trialsToday.length < CONFIG.MAX_TRIAL_PER_USER;
}

function catatTrial(userId) {
    const data = loadTrialData();
    if (!data[userId]) data[userId] = [];
    data[userId].push(new Date().toISOString());
    saveTrialData(data);
}

// ==================== TRIAL ACTIVE MANAGEMENT (AUTO-DELETE) ====================
function loadTrialActive() {
    try {
        if (fs.existsSync(TRIAL_ACTIVE_FILE)) {
            return JSON.parse(fs.readFileSync(TRIAL_ACTIVE_FILE, 'utf8'));
        }
    } catch(e) {}
    return [];
}

function saveTrialActive(data) {
    try {
        fs.writeFileSync(TRIAL_ACTIVE_FILE, JSON.stringify(data, null, 2));
    } catch(e) {
        console.log('[TrialActive] Gagal simpan:', e.message);
    }
}

function addTrialActive(entry) {
    const data = loadTrialActive();
    const filtered = data.filter(t => !(t.username === entry.username && t.serverId === entry.serverId));
    filtered.push(entry);
    saveTrialActive(filtered);
}

function removeTrialActive(username, serverId) {
    const data = loadTrialActive();
    const filtered = data.filter(t => !(t.username === username && t.serverId === serverId));
    saveTrialActive(filtered);
}

async function deleteTrialFromServer(server, serviceType, username) {
    try {
        const mod = getModule(serviceType);
        let result;
        if (serviceType === 'ssh') {
            result = await mod.deleteSSH(server, username);
        } else if (serviceType === 'trojan') {
            result = await mod.deleteTrojan(server, username);
        } else if (serviceType === 'vless') {
            result = await mod.deleteVless(server, username);
        } else if (serviceType === 'vmess') {
            result = await mod.deleteVmess(server, username);
        } else if (serviceType === 'zivpn') {
            result = await mod.zivpnDelete(server, username);
        } else {
            result = { success: false, message: `Tipe tidak dikenal: ${serviceType}` };
        }
        if (result && result.success) {
            console.log(`✅ [TrialDelete] Berhasil hapus ${serviceType.toUpperCase()} "${username}" dari ${server.name}`);
        } else {
            console.log(`⚠️ [TrialDelete] Gagal hapus "${username}": ${result?.message || 'Unknown'}`);
        }
        return result;
    } catch(err) {
        console.log(`❌ [TrialDelete] Error hapus "${username}": ${err.message}`);
        return { success: false, message: err.message };
    }
}

function scheduleTrialAutoDelete(entry) {
    const now = Date.now();
    const delay = Math.max(0, entry.expiredAt - now);
    const delayMinutes = Math.round(delay / 60000);
    console.log(`⏰ [TrialSchedule] "${entry.username}" (${entry.serviceType}) dihapus dalam ${delayMinutes} menit`);

    setTimeout(async () => {
        console.log(`🗑️ [TrialDelete] Hapus trial "${entry.username}" (${entry.serviceType}), server: ${entry.serverId}`);

        const servers = loadServers();
        const server = servers[entry.serverId];

        if (!server) {
            console.log(`❌ [TrialDelete] Server "${entry.serverId}" tidak ditemukan, skip`);
            removeTrialActive(entry.username, entry.serverId);
            return;
        }

        // Hapus dari server via API
        await deleteTrialFromServer(server, entry.serviceType, entry.username);

        // Hapus dari akun.json lokal
        try {
            const akun = loadAkun();
            if (akun[entry.userId]) {
                akun[entry.userId] = akun[entry.userId].filter(a =>
                    !(a.username === entry.username && a.isTrial === true)
                );
                saveAkun(akun);
            }
        } catch(e) {
            console.log(`[TrialDelete] Gagal hapus dari akun.json: ${e.message}`);
        }

        // Hapus dari trial_active.json
        removeTrialActive(entry.username, entry.serverId);

        // Notifikasi ke user
        if (entry.chatId && isReady) {
            try {
                await sendAutoDelete(
                    entry.chatId,
                    `⏰ *Trial Akun Telah Berakhir*\n\n` +
                    `🔐 Tipe    : *${entry.serviceType.toUpperCase()}*\n` +
                    `👤 Username: *${entry.username}*\n` +
                    `🌐 Server  : *${server.name}*\n\n` +
                    `❌ Akun trial Anda telah dihapus otomatis.\n` +
                    `✅ Silakan buat akun berbayar dengan */menu*`,
                    60000
                );
            } catch(e) {
                console.log(`[TrialDelete] Gagal kirim notif: ${e.message}`);
            }
        }

        console.log(`✅ [TrialDelete] Selesai: "${entry.username}" dari ${server.name}`);
    }, delay);
}

function restoreTrialSchedulers() {
    const activeTrials = loadTrialActive();
    const now = Date.now();
    let restored = 0;
    let expired = 0;

    for (const entry of activeTrials) {
        if (entry.expiredAt > now) {
            scheduleTrialAutoDelete(entry);
            restored++;
        } else {
            console.log(`🗑️ [TrialRestore] "${entry.username}" sudah expired, hapus segera`);
            (async () => {
                const servers = loadServers();
                const server = servers[entry.serverId];
                if (server) {
                    await deleteTrialFromServer(server, entry.serviceType, entry.username);
                    const akun = loadAkun();
                    if (akun[entry.userId]) {
                        akun[entry.userId] = akun[entry.userId].filter(a =>
                            !(a.username === entry.username && a.isTrial === true)
                        );
                        saveAkun(akun);
                    }
                }
                removeTrialActive(entry.username, entry.serverId);
            })();
            expired++;
        }
    }
    console.log(`✅ [TrialRestore] ${restored} scheduler restored, ${expired} langsung dihapus (expired)`);
}

// ==================== SERVER MANAGEMENT ====================
// ==================== SERVER MANAGEMENT ====================
function loadServers() {
    try {
        if (fs.existsSync(CONFIG_FILE)) {
            const data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
            const servers = data.servers || {};
            const formatted = {};
            for (const [id, info] of Object.entries(servers)) {
                formatted[id] = {
                    id, 
                    name: info.name || `Server ${id}`,
                    apiUrl: (info.api_url || '').replace(/\/$/, ''),
                    authKey: info.auth_key || '',
                    type: info.type || 'ssh',  // type: ssh, xray, zivpn
                    serviceType: info.service_type || null,  // untuk xray: vmess, vless, trojan
                    hargaPerHari: info.harga_per_hari ? parseInt(info.harga_per_hari) : null  // null = pakai CONFIG global
                };
            }
            return formatted;
        }
    } catch(e) {}
    return {};
}

function saveServers(servers) {
    const data = { servers: {} };
    for (const [id, info] of Object.entries(servers)) {
        data.servers[id] = { 
            name: info.name, 
            api_url: info.apiUrl, 
            auth_key: info.authKey, 
            type: info.type,
            service_type: info.serviceType || null,
            harga_per_hari: info.hargaPerHari || null
        };
    }
    writeFileAsync(CONFIG_FILE, data);
}

// Helper: dapatkan harga per hari untuk server tertentu (fallback ke CONFIG global)
function getServerHargaPerHari(server) {
    if (server && server.hargaPerHari && server.hargaPerHari > 0) return server.hargaPerHari;
    return CONFIG.HARGA_PER_HARI_PER_IP;
}

function generateServerId() {
    let num = 1;
    while (Object.keys(SERVERS).includes(`server${num}`)) num++;
    return `server${num}`;
}

SERVERS = loadServers();

// ==================== USERNAME MANAGEMENT ====================
function loadUserNames() {
    try {
        if (fs.existsSync(USERNAMES_FILE)) {
            return JSON.parse(fs.readFileSync(USERNAMES_FILE, 'utf8'));
        }
    } catch(e) {}
    return {};
}

function saveUserNames(names) {
    writeFileAsync(USERNAMES_FILE, names);
}

// Bersihkan nama untuk dipakai sebagai opsi poll WhatsApp
// Poll WA hanya terima karakter printable; buang invisible/kontrol, potong panjang
function sanitizeForPoll(str, maxLen = 20) {
    if (!str) return '-';
    // Hapus karakter kontrol, invisible, dan karakter Unicode non-printable umum
    let clean = str
        .replace(/[\u0000-\u001F\u007F]/g, '')       // kontrol ASCII
        .replace(/[\u200B-\u200D\uFEFF]/g, '')        // zero-width
        .replace(/\u3164/g, '')                        // hangul filler (ㅤ)
        .replace(/[\uD800-\uDFFF]/g, '')              // lone surrogates
        .trim();
    // Jika setelah dibersihkan kosong, kembalikan '-'
    if (!clean || clean.length === 0) return '-';
    // Potong jika terlalu panjang
    if (clean.length > maxLen) clean = clean.substring(0, maxLen - 2) + '..';
    return clean;
}

// ==================== CLEANUP DIRTY USERNAMES (LID tersimpan sebagai value) ====================
// Jalankan sekali saat boot untuk membersihkan entri kotor dari usernames.json
function cleanupDirtyUsernames() {
    try {
        const names = loadUserNames();
        let changed = false;
        for (const [key, val] of Object.entries(names)) {
            // Jika value adalah LID itu sendiri (angka panjang >14 digit) → hapus agar bisa di-resolve ulang
            if (val && isLID(val.toString().replace(/[^0-9]/g, '')) && val.toString().replace(/[^0-9]/g, '') === key.replace(/[^0-9]/g, '')) {
                delete names[key];
                changed = true;
                console.log(`🧹 Cleaned dirty username entry: ${key} -> "${val}"`);
            }
        }
        if (changed) saveUserNames(names);
        console.log(`✅ Username cleanup done, removed dirty LID entries`);
    } catch(e) {
        console.log('⚠️ Username cleanup error:', e.message);
    }
}
cleanupDirtyUsernames();

async function getUserName(userId) {
    const cleanId = getCleanUserId(userId);
    const isLidId = isLID(cleanId);
    
    // Cek cache memory dulu
    if (userNamesCache.has(cleanId)) {
        const cached = userNamesCache.get(cleanId);
        if (cached && cached !== 'User' && cached !== 'Guest' && cached !== cleanId) {
            console.log(`📛 Using cached name: ${cached}`);
            return cached;
        }
    }
    
    // Cek file usernames.json — abaikan jika value-nya adalah LID itu sendiri (berarti belum pernah resolve)
    const savedNames = loadUserNames();
    const savedVal = savedNames[cleanId];
    if (savedVal && savedVal !== 'User' && savedVal !== 'Guest' && savedVal !== cleanId && !isLID(savedVal)) {
        userNamesCache.set(cleanId, savedVal);
        console.log(`📛 Using saved name: ${savedVal}`);
        return savedVal;
    }

    // Untuk LID: coba via @lid dulu, kemudian @c.us sebagai fallback
    const tryIds = isLidId
        ? [cleanId + '@lid', cleanId + '@c.us']
        : [cleanId + '@c.us', cleanId + '@lid'];

    for (const contactId of tryIds) {
        try {
            console.log(`🔍 Fetching contact for: ${contactId}`);
            const contact = await client.getContactById(contactId);

            // Ambil nama dengan prioritas
            let name = null;
            if (contact.pushname && contact.pushname !== 'undefined' && contact.pushname.trim().length > 0) {
                name = contact.pushname;
                console.log(`✅ Got pushname: ${name}`);
            } else if (contact.name && contact.name !== 'undefined' && contact.name.trim().length > 0) {
                name = contact.name;
                console.log(`✅ Got name: ${name}`);
            } else if (contact.shortName && contact.shortName !== 'undefined' && contact.shortName.trim().length > 0) {
                name = contact.shortName;
                console.log(`✅ Got shortName: ${name}`);
            } else if (contact.verifiedName && contact.verifiedName !== 'undefined' && contact.verifiedName.trim().length > 0) {
                name = contact.verifiedName;
                console.log(`✅ Got verifiedName: ${name}`);
            }

            if (name) {
                // Hapus hanya karakter kontrol & invisible (bukan Unicode biasa), lalu trim
                name = name.replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF\u3164]/g, '').trim();
                if (name.length > 0 && name !== 'undefined') {
                    userNamesCache.set(cleanId, name);
                    savedNames[cleanId] = name;
                    saveUserNames(savedNames);
                    console.log(`💾 Saved username: ${cleanId} -> "${name}"`);
                    return name;
                }
            }

            // Jika nama kosong tapi nomor HP tersedia dari kontak, simpan nomor sebagai fallback
            const phoneFromContact = (contact.number || '').toString().replace(/[^0-9]/g, '');
            if (phoneFromContact && !isLID(phoneFromContact)) {
                // Jangan simpan nomor sebagai nama — lanjut cek lidPhoneCache di bawah
                console.log(`⚠️ Contact found but no name, phone: ${phoneFromContact}`);
                if (isLidId) cacheLidPhone(cleanId, phoneFromContact);
            }
        } catch(e) {
            console.log(`⚠️ getContactById(${contactId}) failed: ${e.message}`);
        }
    }

    // Fallback untuk LID: cek lidPhoneCache, kembalikan nomor HP sebagai "nama"
    if (isLidId) {
        const cachedPhone = lidPhoneCache.get(cleanId);
        if (cachedPhone) {
            console.log(`📞 Using phone from lidPhoneCache as name: ${cachedPhone}`);
            return cachedPhone;
        }
    }

    // Fallback: coba ambil dari pesan yang pernah dikirim
    try {
        const messages = await client.searchMessages('', { fromMe: false, limit: 1 });
        for (const msg of messages) {
            const msgUserId = getCleanUserId(msg.author || msg.from);
            if (msgUserId === cleanId) {
                if (msg._data && msg._data.pushName) {
                    const msgName = msg._data.pushName.replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF\u3164]/g, '').trim();
                    if (msgName && msgName.length > 0) {
                        userNamesCache.set(cleanId, msgName);
                        savedNames[cleanId] = msgName;
                        saveUserNames(savedNames);
                        console.log(`💾 Got name from message: ${msgName}`);
                        return msgName;
                    }
                }
            }
        }
    } catch(err) {}

    return 'User';
}

// ==================== QRIS FUNCTIONS ====================
async function generateQRISDinamis(amount) {
    if (!QRIS_STATIS) throw new Error('QRIS_STATIS belum dikonfigurasi di .env');
    const url = `${QRIS_API_URL}?qris=${encodeURIComponent(QRIS_STATIS)}&nominal=${amount}`;
    const res = await axios.get(url, { timeout: 15000 });
    const qrString = res.data.QR || res.data.qr || res.data.qris;
    if (!qrString) throw new Error('API QRIS tidak mengembalikan data');
    return qrString;
}

async function generateQRCodeWithCenterIcon(qrString, iconPath) {
    return new Promise((resolve, reject) => {
        const { createCanvas, loadImage } = require('canvas');
        
        QRCode.toBuffer(qrString, {
            type: 'png',
            width: 500,
            margin: 2,
            color: { dark: '#000000', light: '#FFFFFF' }
        }, async (err, qrBuffer) => {
            if (err) {
                reject(err);
                return;
            }
            
            try {
                const qrImage = await loadImage(qrBuffer);
                const qrSize = qrImage.width;
                const iconSize = Math.floor(qrSize * 0.2);
                const canvas = createCanvas(qrSize, qrSize);
                const ctx = canvas.getContext('2d');
                ctx.drawImage(qrImage, 0, 0, qrSize, qrSize);
                
                let iconImage = null;
                if (fs.existsSync(iconPath)) {
                    try {
                        iconImage = await loadImage(iconPath);
                    } catch(e) {}
                }
                
                if (iconImage) {
                    const x = (qrSize - iconSize) / 2;
                    const y = (qrSize - iconSize) / 2;
                    ctx.beginPath();
                    ctx.arc(qrSize / 2, qrSize / 2, iconSize / 2 + 5, 0, 2 * Math.PI);
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fill();
                    ctx.drawImage(iconImage, x, y, iconSize, iconSize);
                }
                
                const buffer = canvas.toBuffer('image/png');
                
                // Simpan ke file temp dengan nama unik
                const tempFile = path.join(TEMP_DIR, `qris_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.png`);
                fs.writeFileSync(tempFile, buffer);
                console.log(`💾 QRIS saved to: ${tempFile}`);
                
                // Jadwal hapus setelah 10 menit (600000 ms)
                scheduleFileDelete(tempFile, 600000);
                
                resolve(buffer);
            } catch(err) {
                console.error('Error generating QR code:', err);
                resolve(qrBuffer);
            }
        });
    });
}

async function kirimNotifikasiAdminTopup(userId, userName, amount, newSaldo) {
    const timestamp = formatTimestamp();
    const message = `<b>✅ TOPUP BERHASIL</b>
    
<b>👤 User:</b> ${userName}
<b>🆔 User ID:</b> ${userId}
<b>💰 Nominal:</b> ${formatRp(amount)}
<b>💳 Saldo Baru:</b> ${formatRp(newSaldo)}
<b>⏰ Waktu:</b> ${timestamp}`;

    // Kirim ke GROUP Telegram
    await sendToTelegram(message, null, 'group');
}

// ==================== TOPUP & PEMBAYARAN ====================
async function mulaiPembayaranQRIS(chatId, userId, amount, tujuan, callback) {
    const txId = generateTxId();
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 menit
    const userName = await getUserName(userId);
    const cleanUserId = getCleanUserId(userId);

    // Hitung fee QRIS jika dikonfigurasi
    const feeQris   = CONFIG.QRIS_FEE_PERSEN > 0 ? Math.ceil(amount * CONFIG.QRIS_FEE_PERSEN / 100) : 0;
    const totalQris = amount + feeQris;

    const loading = await client.sendMessage(chatId, `⏳ Membuat QRIS dinamis untuk ${formatRp(totalQris)}...`);

    // Simpan messageId untuk cleanup nanti
    let qrMessageId = null;

    try {
        const qrString = await generateQRISDinamis(totalQris);
        const qrImageBuffer = await generateQRCodeWithCenterIcon(qrString, QRIS_CENTER_ICON);
        
        try { await loading.delete(true); } catch(e) {}
        
        pendingQRIS[cleanUserId] = { 
            amount, 
            txId, 
            tujuan, 
            callback, 
            expiresAt,
            chatId: chatId, 
            userName: userName,
            qrMessageId: null  // akan diisi setelah kirim
        };
        
        const qrBase64 = qrImageBuffer.toString('base64');
        const qrMedia = new MessageMedia('image/png', qrBase64);

        const feeRowQris = feeQris > 0 ? `│ ├ *Fee QRIS :* ${formatRp(feeQris)}\n` : '';
        const caption = `${getHeader('💳 *PAY QRIS DINAMIS*')}
╭──────────────────╮
│ ├ *User :* ${userName}
│ ├ *Merchant :* ${tujuan}
│ ├ *Nominal Topup :* *${formatRp(amount)}*
${feeRowQris}│ ├ *Total Bayar :* *${formatRp(totalQris)}*
│ ├ *Kode TX :* \`${txId}\`
│ ├ *Berlaku :* 10 menit
╰──────────────────╯

📸 *Langkah:*
1. Scan QR code di atas
2. Lakukan pembayaran sebesar *${formatRp(totalQris)}*
3. Kirim screenshot bukti pembayaran KE CHAT INI

✅ Saldo akan otomatis masuk setelah bukti dikirim

⏰ *Peringatan:* QRIS akan kadaluarsa dalam 10 menit!`;

        const qrMessage = await client.sendMessage(chatId, qrMedia, { caption: caption });
        qrMessageId = qrMessage.id._serialized;

        // Simpan qrMessageId ke pendingQRIS
        if (pendingQRIS[cleanUserId]) {
            pendingQRIS[cleanUserId].qrMessageId = qrMessageId;
        }

        // Auto expired setelah 10 menit - HAPUS PESAN QRIS + kirim notif
        setTimeout(async () => {
            if (pendingQRIS[cleanUserId] && pendingQRIS[cleanUserId].txId === txId) {
                const pending = pendingQRIS[cleanUserId];
                delete pendingQRIS[cleanUserId];
                // Bersihkan lock dan set bukti saat expired
                processingBukti.delete(cleanUserId);
                buktiMessageIds.delete(cleanUserId);
                
                // Hapus pesan QRIS untuk semua orang
                if (pending.qrMessageId) {
                    try {
                        const msgToDelete = await client.getMessageById(pending.qrMessageId);
                        if (msgToDelete) await msgToDelete.delete(true);
                        console.log(`🗑️ Deleted expired QR message for TX: ${txId}`);
                    } catch(e) {
                        console.log(`Failed to delete QR message: ${e.message}`);
                    }
                }
                
                // Kirim pesan expired lalu auto-delete setelah 30 detik
                if (pending && pending.chatId) {
                    await sendAutoDelete(pending.chatId,
                        `⏰ *Waktu pembayaran telah habis!*\n\n` +
                        `Kode TX: \`${txId}\`\n` +
                        `Nominal: ${formatRp(amount)}\n\n` +
                        `Silakan lakukan topup ulang dengan memilih *Topup Saldo* di menu.`,
                        30000
                    );
                }
                console.log(`⏰ Auto-expired: Payment ${txId} for ${userName} has expired`);
            }
        }, 10 * 60 * 1000);

    } catch(err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Gagal membuat QRIS: ${err.message}`);
    }
}

async function handleTopup(chatId, userId) {
    const cleanUserId = getCleanUserId(userId);
    const userName = await getUserName(cleanUserId);
    const currentSaldo = getSaldo(cleanUserId);

    const qrisAktif   = !!QRIS_STATIS && QRIS_DINAMIS_AKTIF;
    const pakasirBisa = PAKASIR_AKTIF && !!PAKASIR_API_KEY && !!PAKASIR_SLUG;
    const danaBisa    = DANA_AKTIF && !!DANA_NOMOR && !!DANA_NAMA;
    const gopayBisa   = GOPAY_AKTIF && !!GOPAY_NOMOR && !!GOPAY_NAMA;

    const jumlahMetode = [qrisAktif, pakasirBisa, danaBisa, gopayBisa].filter(Boolean).length;

    // Jika lebih dari 1 metode aktif → tampilkan pilihan via poll
    if (jumlahMetode > 1) {
        const headerText =
            `${getHeader('💰 TOPUP SALDO')}\n` +
            `╭────────────────────╮\n` +
            `│ ├ *User    :* ${userName}\n` +
            `│ ├ *Saldo   :* ${formatRp(currentSaldo)}\n` +
            `│ ├ *Min     :* ${formatRp(CONFIG.MIN_TOPUP)}\n` +
            `╰────────────────────╯\n\n` +
            `Pilih metode pembayaran:`;

        const opts = [];
        if (qrisAktif)   opts.push('📷 QRIS Dinamis');
        if (pakasirBisa) opts.push('💳 QRIS Pakasir');
        if (danaBisa)    opts.push('🔵 DANA');
        if (gopayBisa)   opts.push('🟢 GoPay');
        opts.push('❌ Batal');

        await sendPoll(chatId, userId, headerText, opts, 'topup_pilih_metode', {});
        return;
    }

    // Hanya 1 metode aktif atau langsung ke QRIS default
    let metode = 'qris';
    if (pakasirBisa && !qrisAktif && !danaBisa && !gopayBisa) metode = 'pakasir';
    else if (danaBisa && !qrisAktif && !pakasirBisa && !gopayBisa) metode = 'dana';
    else if (gopayBisa && !qrisAktif && !pakasirBisa && !danaBisa) metode = 'gopay';

    await mulaiInputTopup(chatId, cleanUserId, metode, userName, currentSaldo);
}

async function mulaiInputTopup(chatId, userId, metode, userName, currentSaldo) {
    const metodeLabel = {
        qris: '📷 QRIS Dinamis',
        pakasir: '💳 QRIS Pakasir',
        dana: '🔵 DANA',
        gopay: '🟢 GoPay'
    }[metode] || '📷 QRIS';

    processState[userId] = {
        action: 'topup_amount',
        metode,
        waitingForInput: true,
        chatId
    };

    await client.sendMessage(chatId,
        `${getHeader('💰 TOPUP SALDO')}\n` +
        `╭────────────────────╮\n` +
        `│ ├ *User    :* ${userName}\n` +
        `│ ├ *Saldo   :* ${formatRp(currentSaldo)}\n` +
        `│ ├ *Min     :* ${formatRp(CONFIG.MIN_TOPUP)}\n` +
        `│ ├ *Metode  :* ${metodeLabel}\n` +
        `╰────────────────────╯\n\n` +
        `Kirim nominal topup (contoh: *5000*):\nKetik *cancel* untuk batal`);
}

// ==================== TELEGRAM NOTIFICATION ====================
async function sendToTelegram(message, photoBuffer = null, target = 'admin') {
    // target: 'admin' untuk chat pribadi, 'group' untuk grup
    let chatId;
    
    if (target === 'group') {
        chatId = TELEGRAM_GROUP_ID;
        if (!chatId) {
            console.log('⚠️ Telegram Group ID not configured');
            return false;
        }
    } else {
        chatId = TELEGRAM_ADMIN_ID;
        if (!chatId) {
            console.log('⚠️ Telegram Admin ID not configured');
            return false;
        }
    }
    
    if (!TELEGRAM_BOT_TOKEN) {
        console.log('⚠️ Telegram Bot Token not configured');
        return false;
    }
    
    try {
        if (photoBuffer) {
            // Kirim foto ke Telegram
            const FormData = require('form-data');
            const form = new FormData();
            form.append('chat_id', chatId);
            form.append('photo', photoBuffer, { filename: 'bukti.jpg', contentType: 'image/jpeg' });
            form.append('caption', message);
            form.append('parse_mode', 'HTML');
            
            await axios.post(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`, form, {
                headers: form.getHeaders()
            });
        } else {
            // Kirim pesan teks ke Telegram
            await axios.post(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
                chat_id: chatId,
                text: message,
                parse_mode: 'HTML',
                disable_web_page_preview: true
            });
        }
        console.log(`✅ Notification sent to Telegram ${target === 'group' ? 'Group' : 'Admin'}`);
        return true;
    } catch (error) {
        console.error(`❌ Failed to send to Telegram ${target}:`, error.message);
        if (error.response) {
            console.error('Telegram response:', error.response.data);
        }
        return false;
    }
}

// ==================== NOTIFIKASI ORDER ====================
function sensorUsername(str) {
    if (!str || str.length <= 2) return str;
    const v = 2;
    return str.substring(0, v) + 'xxxx' + str.substring(str.length - v);
}

function getNamaLayanan(serviceType, isPayg, isTrial) {
    const map = { ssh:'SSH', trojan:'TROJAN', vless:'VLESS', vmess:'VMESS', zivpn:'ZIVPN' };
    const base = (map[serviceType] || serviceType.toUpperCase()) + ' HP';
    if (isTrial) return base + ' Trial';
    if (isPayg)  return base + ' Pay as You Go';
    return base;
}

function getKodeAkun(userId, isPayg, isTrial, serviceType, days) {
    const produkMap = { ssh: 'SSH', trojan: 'TROJAN', vless: 'VLESS', vmess: 'VMESS', zivpn: 'ZIVPN' };
    const produkPrefix = serviceType ? (produkMap[serviceType] || serviceType.toUpperCase()) : 'ORDER';
    if (isPayg) return `${produkPrefix}-PAYG`;
    if (isTrial) return `${produkPrefix}-TRIAL`;
    const daysSuffix = days ? `${days}H` : '';
    return `${produkPrefix}-${daysSuffix}`;
}

function getKodeRenew(userId) {
    const tx = loadTransaksi();
    const n = tx.filter(t => t.userId === userId && t.type === 'renew').length;
    return `RENEW${n}D`;
}

async function kirimNotifikasiOrderCreate({ userId, userName, serviceType, username, password, serverName, iplimit, days, isPayg, isTrial, kode }) {
    const waktu = formatTimestamp();
    const produk = getNamaLayanan(serviceType, isPayg, isTrial);
    const masaAktif = isPayg || isTrial ? '0 Hari' : `${days} Hari`;
    const metode = 'saldo';
    const usernameDisplay = username || password || '-';

    // ---- GRUP: sensor username ----
    const usernameGrup = sensorUsername(usernameDisplay);
    const msgGrup =
`<b>-----------------------------------------</b>
<b>🛒 ORDER SUKSES</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member
<b>Produk:</b> ${produk}
<b>Kode:</b> ${kode}
<b>Masa Aktif:</b> ${masaAktif}
<b>Login:</b> ${iplimit} devices
<b>Metode:</b> ${metode}
<b>Server:</b> ${serverName}
<b>Username:</b> <code>${usernameGrup}</code>
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    // ---- ADMIN: full tanpa sensor ----
    let extraAdmin = '';
    if (serviceType !== 'zivpn' && password && password !== username) {
        extraAdmin = `\n<b>Password:</b> <code>${password}</code>`;
    }
    const msgAdmin =
`<b>-----------------------------------------</b>
<b>🛒 ORDER SUKSES</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member (${userName})
<b>Produk:</b> ${produk}
<b>Kode:</b> ${kode}
<b>Masa Aktif:</b> ${masaAktif}
<b>Login:</b> ${iplimit} devices
<b>Metode:</b> ${metode}
<b>Server:</b> ${serverName}
<b>Username:</b> <code>${usernameDisplay}</code>${extraAdmin}
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    try { await sendToTelegram(msgGrup, null, 'group'); } catch(e) {}
    try { await sendToTelegram(msgAdmin, null, 'admin'); } catch(e) {}
}

async function kirimNotifikasiRenew({ userId, userName, serviceType, username, serverName, iplimit, days, kode }) {
    const waktu = formatTimestamp();
    const produk = getNamaLayanan(serviceType, false, false);

    const usernameGrup = sensorUsername(username || '-');
    const msgGrup =
`<b>-----------------------------------------</b>
<b>🔄 RENEW SUKSES</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member
<b>Produk:</b> ${produk}
<b>Kode:</b> ${kode}
<b>Tambah:</b> +${days} Hari
<b>Login:</b> ${iplimit} devices
<b>Metode:</b> saldo
<b>Server:</b> ${serverName}
<b>Username:</b> <code>${usernameGrup}</code>
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    const msgAdmin =
`<b>-----------------------------------------</b>
<b>🔄 RENEW SUKSES</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member (${userName})
<b>Produk:</b> ${produk}
<b>Kode:</b> ${kode}
<b>Tambah:</b> +${days} Hari
<b>Login:</b> ${iplimit} devices
<b>Metode:</b> saldo
<b>Server:</b> ${serverName}
<b>Username:</b> <code>${username || '-'}</code>
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    try { await sendToTelegram(msgGrup, null, 'group'); } catch(e) {}
    try { await sendToTelegram(msgAdmin, null, 'admin'); } catch(e) {}
}

async function kirimNotifikasiStopPayg({ userId, userName, serviceType, identifier, serverName, sisaSaldo }) {
    const waktu = formatTimestamp();
    const produk = getNamaLayanan(serviceType, true, false);
    const identifierGrup = sensorUsername(identifier || '-');

    const msgGrup =
`<b>-----------------------------------------</b>
<b>🛑 STOP PAYG</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member
<b>Produk:</b> ${produk}
<b>Aksi:</b> User hentikan layanan
<b>Server:</b> ${serverName || '-'}
<b>Username:</b> <code>${identifierGrup}</code>
<b>Saldo Sisa:</b> ${formatRp(sisaSaldo)}
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    const msgAdmin =
`<b>-----------------------------------------</b>
<b>🛑 STOP PAYG</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member (${userName})
<b>User ID:</b> ${userId}
<b>Produk:</b> ${produk}
<b>Aksi:</b> User hentikan layanan sendiri
<b>Server:</b> ${serverName || '-'}
<b>Username:</b> <code>${identifier || '-'}</code>
<b>Saldo Sisa:</b> ${formatRp(sisaSaldo)}
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    try { await sendToTelegram(msgGrup, null, 'group'); } catch(e) {}
    try { await sendToTelegram(msgAdmin, null, 'admin'); } catch(e) {}
}

async function kirimNotifikasiAutoHapusPayg({ userId, userName, serviceType, identifier, serverName, sisaSaldo }) {
    const waktu = formatTimestamp();
    const produk = getNamaLayanan(serviceType, true, false);
    const identifierGrup = sensorUsername(identifier || '-');

    const msgGrup =
`<b>-----------------------------------------</b>
<b>🚫 PAYG DIHAPUS OTOMATIS</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member
<b>Produk:</b> ${produk}
<b>Alasan:</b> Saldo habis
<b>Server:</b> ${serverName || '-'}
<b>Username:</b> <code>${identifierGrup}</code>
<b>Saldo Sisa:</b> ${formatRp(sisaSaldo)}
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    const msgAdmin =
`<b>-----------------------------------------</b>
<b>🚫 PAYG DIHAPUS OTOMATIS</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member (${userName})
<b>User ID:</b> ${userId}
<b>Produk:</b> ${produk}
<b>Alasan:</b> Saldo habis — akun dihapus dari server
<b>Server:</b> ${serverName || '-'}
<b>Username:</b> <code>${identifier || '-'}</code>
<b>Saldo Sisa:</b> ${formatRp(sisaSaldo)}
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    try { await sendToTelegram(msgGrup, null, 'group'); } catch(e) {}
    try { await sendToTelegram(msgAdmin, null, 'admin'); } catch(e) {}
}

async function kirimNotifikasiDeductPayg({ userId, userName, serviceType, identifier, serverName, potongan, sisaSaldo }) {
    const waktu = formatTimestamp();
    const produk = getNamaLayanan(serviceType, true, false);
    const identifierGrup = sensorUsername(identifier || '-');
    const identifierAdmin = identifier || '-';

    const msgGrup =
`<b>-----------------------------------------</b>
<b>⏰ PAYG PEMOTONGAN SALDO</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member
<b>Produk:</b> ${produk}
<b>Server:</b> ${serverName || '-'}
<b>Username:</b> <code>${identifierGrup}</code>
<b>Dipotong:</b> ${formatRp(potongan)}/jam
<b>Saldo Sisa:</b> ${formatRp(sisaSaldo)}
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    const msgAdmin =
`<b>-----------------------------------------</b>
<b>⏰ PAYG PEMOTONGAN SALDO</b>
<b>-----------------------------------------</b>
<b>Status:</b> Member (${userName})
<b>User ID:</b> ${userId}
<b>Produk:</b> ${produk}
<b>Server:</b> ${serverName || '-'}
<b>Username:</b> <code>${identifierAdmin}</code>
<b>Dipotong:</b> ${formatRp(potongan)}/jam
<b>Saldo Sisa:</b> ${formatRp(sisaSaldo)}
<b>Waktu:</b> ${waktu}
<b>-----------------------------------------</b>`;

    try { await sendToTelegram(msgGrup, null, 'group'); } catch(e) {}
    try { await sendToTelegram(msgAdmin, null, 'admin'); } catch(e) {}
}

// ==================== END NOTIFIKASI ORDER ====================

async function handleBuktiPembayaran(chatId, userId, msg) {
    const cleanUserId = getCleanUserId(userId);

    // ── PROTEKSI 1: Hanya proses jika ada pendingQRIS yang valid ──
    const pending = pendingQRIS[cleanUserId];
    if (!pending) {
        // User kirim gambar sembarangan tanpa proses topup aktif — abaikan diam-diam
        // (tidak perlu balas agar tidak mengundang percobaan lebih lanjut)
        console.log(`[BuktiPembayaran] ⚠️ Gambar dikirim tanpa pendingQRIS: ${cleanUserId}`);
        try { await msg.delete(true); } catch(e) {}
        return false;
    }

    // ── PROTEKSI 2: Cek apakah gambar ini sudah pernah diproses (anti replay) ──
    const msgId = msg.id && msg.id._serialized ? msg.id._serialized : null;
    if (msgId) {
        if (!buktiMessageIds.has(cleanUserId)) {
            buktiMessageIds.set(cleanUserId, new Set());
        }
        const processedSet = buktiMessageIds.get(cleanUserId);
        if (processedSet.has(msgId)) {
            console.log(`[BuktiPembayaran] ⚠️ Gambar duplikat diabaikan: ${cleanUserId} msgId=${msgId}`);
            try { await msg.delete(true); } catch(e) {}
            return true;
        }
        // Tandai message ID ini sudah diproses
        processedSet.add(msgId);
        // Bersihkan set lama setelah 10 menit agar tidak bocor memori
        setTimeout(() => {
            const s = buktiMessageIds.get(cleanUserId);
            if (s) { s.delete(msgId); if (s.size === 0) buktiMessageIds.delete(cleanUserId); }
        }, 10 * 60 * 1000);
    }

    // ── PROTEKSI 3: Anti double-process — cegah dua gambar diproses bersamaan ──
    if (processingBukti.get(cleanUserId)) {
        console.log(`[BuktiPembayaran] ⚠️ Proses gambar masih berjalan untuk: ${cleanUserId}`);
        try { await msg.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, '⏳ Bukti sedang diproses, harap tunggu...', 10000);
        return true;
    }

    // ── PROTEKSI 4: Cek waktu kadaluarsa ──
    if (Date.now() > pending.expiresAt) {
        delete pendingQRIS[cleanUserId];
        buktiMessageIds.delete(cleanUserId);
        if (pending.qrMessageId) {
            try {
                const qrMsg = await client.getMessageById(pending.qrMessageId);
                if (qrMsg) await qrMsg.delete(true);
            } catch(e) {}
        }
        await sendAutoDelete(chatId, '⏰ Waktu pembayaran sudah habis. Silakan topup ulang dengan /menu', 20000);
        return true;
    }

    // ── PROTEKSI 5: Pastikan pesan adalah gambar ──
    const isImage = msg.type === 'image' || (msg.hasMedia === true && msg.type !== 'document');
    if (!isImage) {
        await sendAutoDelete(chatId, '📸 Kirim *foto/screenshot* bukti pembayaran.\n\nKetik *cancel* untuk membatalkan.', 20000);
        return true;
    }

    // ── SET LOCK — mulai proses, hapus pendingQRIS SEGERA agar tidak bisa trigger lagi ──
    processingBukti.set(cleanUserId, true);

    // Ambil semua data yang dibutuhkan SEBELUM hapus pendingQRIS
    const amount   = pending.amount;
    const txId     = pending.txId;
    const callback = pending.callback;
    let userName   = pending.userName;

    // HAPUS pendingQRIS sekarang juga — ini kunci utama anti-double topup
    delete pendingQRIS[cleanUserId];
    buktiMessageIds.delete(cleanUserId);

    if (!userName || userName === 'User') {
        userName = await getUserName(cleanUserId);
    }

    const loading = await client.sendMessage(chatId, '⏳ Memproses bukti pembayaran...');

    try {
        // Hapus pesan QRIS
        if (pending.qrMessageId) {
            try {
                const qrMsg = await client.getMessageById(pending.qrMessageId);
                if (qrMsg) await qrMsg.delete(true);
                console.log(`🗑️ [BuktiPembayaran] Pesan QRIS dihapus: ${pending.qrMessageId}`);
            } catch(e) {
                console.log(`[BuktiPembayaran] Gagal hapus pesan QRIS: ${e.message}`);
            }
        }

        const media = await msg.downloadMedia();
        if (!media || !media.data) {
            throw new Error('Gagal mengunduh gambar');
        }

        // ── VALIDASI HASH KONTEN GAMBAR (seperti beranda.js) ──
        // Cek apakah gambar ini sudah pernah dipakai di transaksi manapun sebelumnya
        const hashValidation = validateImageUniqueness(media.data);
        if (!hashValidation.isValid) {
            // Gambar duplikat — hapus gambar, lepas lock, kembalikan state agar bisa kirim ulang
            try { await msg.delete(true); } catch(e) {}
            try { await loading.delete(true); } catch(e) {}
            processingBukti.delete(cleanUserId);
            // Kembalikan pendingQRIS agar user bisa kirim bukti yang benar
            pendingQRIS[cleanUserId] = { ...pending, qrMessageId: null };
            await sendAutoDelete(chatId, hashValidation.message + '\n\nSilakan kirim ulang screenshot bukti pembayaran yang valid.', 30000);
            return true;
        }

        // Konversi base64 ke Buffer (dipakai oleh OCR dan Telegram)
        const buktiBuffer = Buffer.from(media.data, 'base64');

        // ── VALIDASI OCR: Pastikan gambar adalah screenshot bukti transfer yang sah ──
        {
            const ocrValidasi = await validateBuktiTransfer(buktiBuffer);
            console.log(`[BuktiPembayaran] Hasil validasi OCR: isValid=${ocrValidasi.isValid} bank=${ocrValidasi.namaBank} tgl=${ocrValidasi.tanggalTransfer} jml=${ocrValidasi.jumlahTransfer}`);

            if (!ocrValidasi.isValid) {
                // Bukan bukti transfer atau tanggal tidak sesuai — tolak, lepas lock, kembalikan state
                try { await msg.delete(true); } catch(e) {}
                try { await loading.delete(true); } catch(e) {}
                processingBukti.delete(cleanUserId);
                pendingQRIS[cleanUserId] = { ...pending, qrMessageId: null };

                await sendAutoDelete(chatId,
                    `❌ *Bukti tidak valid!*\n\n` +
                    `⚠️ ${ocrValidasi.reason}\n\n` +
                    `Harap kirim *screenshot bukti transfer* dari aplikasi bank atau e-wallet (BCA, Mandiri, GoPay, Dana, OVO, dll) yang menunjukkan transaksi *BERHASIL hari ini*.\n\n` +
                    `Ketik *cancel* untuk membatalkan.`,
                    30000
                );
                return true;
            }

            // Simpan info tambahan dari OCR ke pending untuk dipakai di caption Telegram
            pending._aiTanggal = ocrValidasi.tanggalTransfer;
            pending._aiJumlah  = ocrValidasi.jumlahTransfer;
            pending._aiBank    = ocrValidasi.namaBank;

            console.log(`[BuktiPembayaran] ✅ Bukti valid | Bank: ${ocrValidasi.namaBank} | Tanggal: ${ocrValidasi.tanggalTransfer} | Jumlah: Rp${ocrValidasi.jumlahTransfer}`);
        }

        // Simpan bukti ke temp
        const buktiFile = path.join(TEMP_DIR, `bukti_${txId}_${Date.now()}.jpg`);
        fs.writeFileSync(buktiFile, buktiBuffer);
        scheduleFileDelete(buktiFile, 3600000);

        // Hapus pesan bukti pembayaran user + loading setelah hash valid
        try { await msg.delete(true); } catch(e) {}
        try { await loading.delete(true); } catch(e) {}

        // Kirim ke Telegram Admin
        if (TELEGRAM_BOT_TOKEN && TELEGRAM_ADMIN_ID) {
            const aiBank   = pending._aiBank    ? `\n<b>🏦 Bank/E-Wallet:</b> ${pending._aiBank}` : '';
            const aiTgl    = pending._aiTanggal ? `\n<b>📅 Tgl Transfer:</b> ${pending._aiTanggal}` : '';
            const aiJumlah = pending._aiJumlah  ? `\n<b>💵 Jumlah di Bukti:</b> ${formatRp(pending._aiJumlah)}` : '';
            const caption = `<b>📸 BUKTI PEMBAYARAN</b>

<b>👤 User:</b> ${userName}
<b>🆔 User ID:</b> ${cleanUserId}
<b>💰 Nominal Topup:</b> ${formatRp(amount)}${aiBank}${aiTgl}${aiJumlah}
<b>📝 TX ID:</b> ${txId}
<b>⏰ Waktu Proses:</b> ${formatTimestamp()}`;
            await sendToTelegram(caption, buktiBuffer, 'admin');
        }

        // Jalankan callback (tambah saldo dll)
        if (callback) {
            await callback();
        }

        // ✅ Transaksi sukses — simpan hash gambar ke file agar tidak bisa dipakai lagi di topup manapun
        markImageHashUsed(hashValidation.hash);

        const newSaldo = getSaldo(cleanUserId);

        await sendAutoDelete(chatId,
            `✅ *PEMBAYARAN BERHASIL!*\n\n` +
            `👤 *User:* ${userName}\n` +
            `💰 *Nominal:* ${formatRp(amount)}\n` +
            `💳 *Saldo Baru:* ${formatRp(newSaldo)}\n` +
            `📝 *Kode TX:* \`${txId}\`\n\n` +
            `Silakan gunakan menu *Create Akun* untuk membuat VPN.`,
            60000
        );

        await showMainMenu(chatId, cleanUserId);

    } catch(err) {
        try { await loading.delete(true); } catch(e) {}
        console.error('Error processing payment proof:', err);
        // Jika gagal proses, kembalikan pendingQRIS agar user bisa kirim ulang
        // (tapi jangan kembalikan jika errornya karena download gagal berulang)
        await sendAutoDelete(chatId, `❌ Gagal memproses bukti: ${err.message}\n\nSilakan kirim ulang bukti pembayaran.`, 20000);
    } finally {
        // Selalu lepas lock setelah selesai
        processingBukti.delete(cleanUserId);
    }

    return true;
}

async function processTopupAmount(chatId, userId, msg) {
    const cleanUserId = getCleanUserId(userId);
    const state = processState[cleanUserId];
    
    if (!state || state.action !== 'topup_amount') return false;

    const input = msg.body.trim();
    
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Topup dibatalkan.');
        delete processState[cleanUserId];
        await showMainMenu(chatId, cleanUserId);
        return true;
    }

    const amount = parseInt(input.replace(/\D/g, ''));
    if (isNaN(amount) || amount < CONFIG.MIN_TOPUP) {
        await sendAutoDelete(chatId, `❌ Minimal topup ${formatRp(CONFIG.MIN_TOPUP)}\nKetik *cancel* untuk batal`);
        return false;
    }

    const metode = state.metode || 'qris';
    delete processState[cleanUserId];

    const userName = await getUserName(cleanUserId);

    if (metode === 'pakasir') {
        await processTopupPakasir(chatId, cleanUserId, amount, userName);
    } else if (metode === 'dana') {
        await processTopupDana(chatId, cleanUserId, amount, userName);
    } else if (metode === 'gopay') {
        await processTopupGopay(chatId, cleanUserId, amount, userName);
    } else {
        // Default QRIS
        await mulaiPembayaranQRIS(chatId, cleanUserId, amount, CONFIG.MERCHANT_NAME, async () => {
            const newSaldo = tambahSaldo(cleanUserId, amount);
            simpanTransaksi({
                txId: generateTxId(),
                userId: cleanUserId,
                userName: userName,
                type: 'topup',
                amount,
                keterangan: `Topup Saldo oleh ${userName}`,
                waktu: new Date().toISOString(),
                status: 'success'
            });
            await kirimNotifikasiAdminTopup(cleanUserId, userName, amount, newSaldo);
        });
    }
}

// ==================== PAKASIR TOPUP HANDLER ====================
// Docs resmi: https://pakasir.com/p/docs
// Base URL   : https://app.pakasir.com  (bukan pakasir.com)
// Create     : POST /api/transactioncreate/qris
//              Body: { project, order_id, amount, api_key }
// Cek status : GET  /api/transactiondetail
//              Query: ?project=&amount=&order_id=&api_key=
// Status lunas: transaction.status === 'completed'
async function processTopupPakasir(chatId, userId, amount, userName) {
    const orderId = `WA-${generateTxId()}`;   // order_id unik per transaksi
    const merchantName = PAKASIR_MERCHANT_NAME || CONFIG.MERCHANT_NAME;

    // Pre-kalkulasi fee sebelum hit API
    const feePakasir  = CONFIG.QRIS_FEE_PERSEN > 0 ? Math.ceil(amount * CONFIG.QRIS_FEE_PERSEN / 100) : 0;
    const totalBayarPakasir = amount + feePakasir;

    const waitMsg = await client.sendMessage(chatId, `⏳ Membuat QRIS Pakasir untuk ${formatRp(totalBayarPakasir)}...`);

    try {
        // ── 1. Buat transaksi ──────────────────────────────────────────────
        const resp = await axios.post(
            'https://app.pakasir.com/api/transactioncreate/qris',
            {
                project:  PAKASIR_SLUG,      // slug proyek di Pakasir
                order_id: orderId,
                amount:   totalBayarPakasir,  // kirim nominal + fee ke API
                api_key:  PAKASIR_API_KEY
            },
            {
                headers: { 'Content-Type': 'application/json' },
                timeout: 15000
            }
        );

        try { await waitMsg.delete(true); } catch(e) {}

        // Response: { payment: { project, order_id, amount, fee, total_payment, payment_number, expired_at } }
        const payment = resp.data?.payment;
        if (!payment || !payment.payment_number) {
            const errMsg = resp.data?.message || resp.data?.error || JSON.stringify(resp.data);
            throw new Error(errMsg);
        }

        const qrString   = payment.payment_number;   // string QRIS mentah
        const fee        = feePakasir;  // gunakan fee pre-kalkulasi
        const totalBayar = totalBayarPakasir;
        const expiredAt  = payment.expired_at
            ? new Date(payment.expired_at).getTime()
            : Date.now() + 15 * 60 * 1000;

        // ── 2. Generate gambar QR ──────────────────────────────────────────
        let qrBuffer = null;
        try {
            qrBuffer = await generateQRCodeWithCenterIcon(qrString, QRIS_CENTER_ICON);
        } catch(e) {
            try { qrBuffer = await QRCode.toBuffer(qrString, { width: 400 }); } catch(e2) {}
        }

        // ── 3. Kirim QR ke user ────────────────────────────────────────────
        const sisaMenit = Math.max(1, Math.round((expiredAt - Date.now()) / 60000));
        const feeText = fee > 0 ? `│ ├ *Fee :* ${formatRp(fee)}\n` : '';
        const caption =
            `${getHeader('💳 *PAY QRIS PAKASIR*')}\n` +
            `╭──────────────────╮\n` +
            `│ ├ *User :* ${userName}\n` +
            `│ ├ *Merchant* : ${merchantName}\n` +
            `│ ├ *Nominal :* ${formatRp(amount)}\n` +
            feeText +
            `│ ├ *Total Bayar :* ${formatRp(totalBayar)}\n` +
            `│ ├ *Order ID :* \`${orderId}\`\n` +
            `│ ├ *Berlaku  :* ±${sisaMenit} menit\n` +
            `╰──────────────────╯\n\n` +
            `📲 *Cara bayar:*\n` +
            `1. Scan QR code di atas\n` +
            `2. Bayar sebesar *${formatRp(totalBayar)}*\n` +
            `3. Saldo otomatis masuk ✅`;

        if (qrBuffer) {
            const media = new MessageMedia('image/png', qrBuffer.toString('base64'), 'pakasir_qris.png');
            await client.sendMessage(chatId, media, { caption });
        } else {
            await client.sendMessage(chatId, caption);
        }

        // ── 4. Polling status (GET) setiap 5 detik, max sampai expired ─────
        let sudahBayar = false;
        const pollInterval = setInterval(async () => {
            if (sudahBayar) { clearInterval(pollInterval); return; }
            if (Date.now() > expiredAt + 60000) {
                clearInterval(pollInterval);
                await sendAutoDelete(chatId,
                    `⏰ Waktu pembayaran Pakasir habis.\nSilakan topup ulang melalui menu *Topup Saldo*.`);
                return;
            }
            try {
                const cekResp = await axios.get(
                    'https://app.pakasir.com/api/transactiondetail',
                    {
                        params: {
                            project:  PAKASIR_SLUG,
                            amount:   totalBayarPakasir,
                            order_id: orderId,
                            api_key:  PAKASIR_API_KEY
                        },
                        timeout: 10000
                    }
                );

                // Response: { transaction: { amount, order_id, project, status, payment_method, completed_at } }
                const tx = cekResp.data?.transaction;
                if (tx && tx.status === 'completed') {
                    sudahBayar = true;
                    clearInterval(pollInterval);

                    const newSaldo = tambahSaldo(userId, amount);
                    simpanTransaksi({
                        txId: orderId, userId, userName,
                        type: 'topup', amount,
                        keterangan: `Topup via Pakasir oleh ${userName}`,
                        waktu: new Date().toISOString(), status: 'success'
                    });
                    const feeInfo = fee > 0
                        ? `💸 *Fee Pakasir:* ${formatRp(fee)}\n💳 *Total Dibayar:* ${formatRp(totalBayar)}\n`
                        : '';
                    await sendAutoDelete(chatId,
                        `✅ *PEMBAYARAN PAKASIR BERHASIL!*\n\n` +
                        `👤 *User:* ${userName}\n` +
                        `💰 *Nominal Topup:* ${formatRp(amount)}\n` +
                        feeInfo +
                        `🏦 *Saldo Baru:* ${formatRp(newSaldo)}\n` +
                        `📝 *Order ID:* \`${orderId}\``, 60000);
                    await kirimNotifikasiAdminTopup(userId, userName, amount, newSaldo);
                    await showMainMenu(chatId, userId);
                }
            } catch(e) {
                // Abaikan error polling, coba lagi di iterasi berikutnya
                console.log(`[Pakasir] Polling error: ${e.message}`);
            }
        }, 5000);

    } catch(err) {
        try { await waitMsg.delete(true); } catch(e) {}
        console.error('[Pakasir] Error:', err.response?.data || err.message);
        const detail = err.response?.data
            ? JSON.stringify(err.response.data).substring(0, 120)
            : err.message;
        await sendAutoDelete(chatId,
            `❌ *Gagal membuat QRIS Pakasir*\n\n` +
            `_${detail}_\n\n` +
            `Pastikan *API Key* dan *Slug* sudah benar di menu Edit Data Bot.`);
    }
}

// ==================== DANA TOPUP HANDLER ====================
async function processTopupDana(chatId, userId, amount, userName) {
    const txId = generateTxId();
    const expiresAt = Date.now() + 15 * 60 * 1000;

    pendingDANA[userId] = { amount, txId, expiresAt, chatId, userName };

    const caption =
        `${getHeader('💳 *PAY DANA*')}\n` +
        `╭──────────────────╮\n` +
        `│ ├ *User :* ${userName}\n` +
        `│ ├ *Nominal :* ${formatRp(amount)}\n` +
        `│ ├ *Kode TX :* \`${txId}\`\n` +
        `│ ├ *Berlaku :* 15 menit\n` +
        `╰──────────────────╯\n\n` +
        `📲 *Transfer DANA ke:*\n` +
        `🔵 *No. DANA :* ${DANA_NOMOR}\n` +
        `👤 *Nama     :* ${DANA_NAMA}\n` +
        `💰 *Nominal  :* *${formatRp(amount)}*\n\n` +
        `📸 *Langkah:*\n` +
        `1. Buka aplikasi DANA\n` +
        `2. Transfer sebesar ${formatRp(amount)} ke nomor di atas\n` +
        `3. Screenshot bukti transfer\n` +
        `4. Kirim screenshot ke chat ini\n\n` +
        `✅ Saldo masuk setelah bukti diverifikasi`;

    await client.sendMessage(chatId, caption);

    // Auto-expire 15 menit
    setTimeout(async () => {
        if (pendingDANA[userId] && pendingDANA[userId].txId === txId) {
            delete pendingDANA[userId];
            await sendAutoDelete(chatId, `⏰ Waktu pembayaran DANA habis.\nSilakan topup ulang melalui menu *Topup Saldo*.`);
        }
    }, 15 * 60 * 1000);
}

// ==================== GOPAY TOPUP HANDLER ====================
async function processTopupGopay(chatId, userId, amount, userName) {
    const txId = generateTxId();
    const expiresAt = Date.now() + 15 * 60 * 1000;

    pendingGOPAY[userId] = { amount, txId, expiresAt, chatId, userName };

    const caption =
        `${getHeader('💳 *PAY GOPAY*')}\n` +
        `╭──────────────────╮\n` +
        `│ ├ *User :* ${userName}\n` +
        `│ ├ *Nominal :* ${formatRp(amount)}\n` +
        `│ ├ *Kode TX :* \`${txId}\`\n` +
        `│ ├ *Berlaku :* 15 menit\n` +
        `╰──────────────────╯\n\n` +
        `📲 *Transfer GoPay ke:*\n` +
        `🟢 *No. GoPay :* ${GOPAY_NOMOR}\n` +
        `👤 *Nama      :* ${GOPAY_NAMA}\n` +
        `💰 *Nominal   :* *${formatRp(amount)}*\n\n` +
        `📸 *Langkah:*\n` +
        `1. Buka aplikasi GoPay/Gojek\n` +
        `2. Transfer sebesar ${formatRp(amount)} ke nomor di atas\n` +
        `3. Screenshot bukti transfer\n` +
        `4. Kirim screenshot ke chat ini\n\n` +
        `✅ Saldo masuk setelah bukti diverifikasi`;

    await client.sendMessage(chatId, caption);

    // Auto-expire 15 menit
    setTimeout(async () => {
        if (pendingGOPAY[userId] && pendingGOPAY[userId].txId === txId) {
            delete pendingGOPAY[userId];
            await sendAutoDelete(chatId, `⏰ Waktu pembayaran GoPay habis.\nSilakan topup ulang melalui menu *Topup Saldo*.`);
        }
    }, 15 * 60 * 1000);
}

// ==================== BUKTI PEMBAYARAN DANA / GOPAY ====================
async function handleBuktiDanaGopay(chatId, userId, msg, metode) {
    const cleanUserId = getCleanUserId(userId);
    const pending = metode === 'dana' ? pendingDANA[cleanUserId] : pendingGOPAY[cleanUserId];

    if (!pending) return false;
    if (Date.now() > pending.expiresAt) {
        if (metode === 'dana') delete pendingDANA[cleanUserId];
        else delete pendingGOPAY[cleanUserId];
        await sendAutoDelete(chatId, `⏰ Sesi topup ${metode.toUpperCase()} sudah expired. Silakan topup ulang.`);
        return true;
    }

    if (processingBukti.get(cleanUserId)) {
        try { await msg.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, '⏳ Bukti sedang diproses, harap tunggu...');
        return true;
    }
    processingBukti.set(cleanUserId, true);

    const { amount, txId, userName } = pending;
    if (metode === 'dana') delete pendingDANA[cleanUserId];
    else delete pendingGOPAY[cleanUserId];

    const loading = await client.sendMessage(chatId, '⏳ *Memverifikasi bukti pembayaran...*');

    try {
        const media = await msg.downloadMedia();
        if (!media || !media.data) throw new Error('Gagal mengunduh gambar');

        // Cek hash duplikat
        const hashValidation = validateImageUniqueness(media.data);
        if (!hashValidation.isValid) {
            try { await msg.delete(true); } catch(e) {}
            try { await loading.delete(true); } catch(e) {}
            processingBukti.delete(cleanUserId);
            if (metode === 'dana') pendingDANA[cleanUserId] = { ...pending };
            else pendingGOPAY[cleanUserId] = { ...pending };
            await sendAutoDelete(chatId, hashValidation.message + '\n\nSilakan kirim ulang screenshot yang berbeda.', 30000);
            return true;
        }

        // Validasi OCR
        const buktiBuffer = Buffer.from(media.data, 'base64');
        const ocrValidasi = await validateBuktiTransfer(buktiBuffer);

        try { await loading.delete(true); } catch(e) {}

        if (!ocrValidasi.isValid) {
            try { await msg.delete(true); } catch(e) {}
            processingBukti.delete(cleanUserId);
            if (metode === 'dana') pendingDANA[cleanUserId] = { ...pending };
            else pendingGOPAY[cleanUserId] = { ...pending };
            await sendAutoDelete(chatId,
                `❌ *Bukti tidak valid!*\n\n⚠️ ${ocrValidasi.reason}\n\n` +
                `Harap kirim screenshot *BERHASIL hari ini* dari aplikasi ${metode.toUpperCase()}.\n\nKetik *cancel* untuk membatalkan.`,
                30000);
            return true;
        }

        try { await msg.delete(true); } catch(e) {}

        // Kirim ke Telegram Admin
        if (TELEGRAM_BOT_TOKEN && TELEGRAM_ADMIN_ID) {
            const metodeLabel = metode === 'dana' ? '🔵 DANA' : '🟢 GoPay';
            const caption =
                `<b>📸 BUKTI ${metode.toUpperCase()}</b>\n\n` +
                `<b>👤 User:</b> ${userName}\n` +
                `<b>💰 Nominal:</b> ${formatRp(amount)}\n` +
                `<b>📲 Metode:</b> ${metodeLabel}\n` +
                `<b>📝 TX ID:</b> ${txId}\n` +
                `<b>⏰ Waktu:</b> ${formatTimestamp()}`;
            await sendToTelegram(caption, buktiBuffer, 'admin');
        }

        const newSaldo = tambahSaldo(cleanUserId, amount);
        simpanTransaksi({
            txId, userId: cleanUserId, userName,
            type: 'topup', amount,
            keterangan: `Topup via ${metode.toUpperCase()} oleh ${userName}`,
            waktu: new Date().toISOString(), status: 'success'
        });
        markImageHashUsed(hashValidation.hash);

        await sendAutoDelete(chatId,
            `✅ *PEMBAYARAN ${metode.toUpperCase()} BERHASIL!*\n\n` +
            `👤 *User:* ${userName}\n` +
            `💰 *Nominal:* ${formatRp(amount)}\n` +
            `💳 *Saldo Baru:* ${formatRp(newSaldo)}\n` +
            `📝 *Kode TX:* \`${txId}\`\n\n` +
            `Silakan gunakan menu *Create Akun* untuk membuat VPN.`,
            60000);

        await kirimNotifikasiAdminTopup(cleanUserId, userName, amount, newSaldo);
        await showMainMenu(chatId, cleanUserId);

    } catch(err) {
        try { await loading.delete(true); } catch(e) {}
        if (metode === 'dana') pendingDANA[cleanUserId] = { ...pending };
        else pendingGOPAY[cleanUserId] = { ...pending };
        await sendAutoDelete(chatId, `❌ Gagal memproses bukti: ${err.message}\n\nSilakan kirim ulang bukti.`);
    } finally {
        processingBukti.delete(cleanUserId);
    }
    return true;
}

// ==================== API CALL ====================
async function callApi(server, endpoint, payload = null, method = 'POST') {
    try {
        const url = `${server.apiUrl}${endpoint}`;
        const headers = { 'x-api-key': server.authKey, 'Content-Type': 'application/json' };
        let response;
        if (method === 'POST') response = await axios.post(url, payload, { headers, timeout: 30000 });
        else response = await axios.get(url, { headers, timeout: 30000 });
        return response.data;
    } catch(error) {
        if (error.response) return { success: false, message: error.response.data?.message || `HTTP ${error.response.status}` };
        return { success: false, message: error.message };
    }
}

function getModule(serviceType) {
    const map = { ssh: sshModule, trojan: trojanModule, vless: vlessModule, vmess: vmessModule, zivpn: zivpnModule };
    return map[serviceType] || sshModule;
}

// ==================== SELECT SERVER ====================
async function selectServer(chatId, userId, serviceType, action) {
    let available = [];
    
    if (serviceType === 'zivpn') {
        available = Object.values(SERVERS).filter(s => s.type === 'zivpn');
    } else if (serviceType === 'ssh') {
        available = Object.values(SERVERS).filter(s => s.type === 'ssh');
    } else if (serviceType === 'vmess' || serviceType === 'vless' || serviceType === 'trojan') {
        available = Object.values(SERVERS).filter(s => s.type === 'xray');
    } else {
        available = Object.values(SERVERS).filter(s => s.type !== 'zivpn');
    }

    if (available.length === 0) {
        let serverTypeHint = '';
        if (serviceType === 'ssh') serverTypeHint = 'SSH';
        else if (serviceType === 'zivpn') serverTypeHint = 'ZiVPN';
        else serverTypeHint = 'XRAY';
        
        await sendAutoDelete(chatId, `❌ Tidak ada server untuk *${serviceType.toUpperCase()}*\n\nSilakan tambah server dengan tipe *${serverTypeHint}* terlebih dahulu.`);
        return null;
    }
    
    if (available.length === 1) return available[0];

    // Buat opsi polling - HANYA nama server, tanpa tambahan (type) agar mudah dicocokkan
    const opts = available.map(s => {
        let icon = '🛡️';
        if (s.type === 'zivpn') icon = '🔥';
        else if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        return `${icon} ${s.name}`;  // <-- Hanya icon + nama
    });
    opts.push('❌ Batal');

    // Kirim polling
    const question = `🌐 Pilih Server untuk ${action} ${serviceType.toUpperCase()}`;
    
    console.log(`📤 Mengirim polling selectServer dengan ${opts.length} opsi`);
    
    await sendPoll(chatId, userId, question, opts, 'server_select', { 
        serviceType, 
        action, 
        servers: available 
    });

    return new Promise(resolve => {
        // Hapus state lama jika ada
        if (serverSelState[userId]) {
            clearTimeout(serverSelState[userId].timeout);
            delete serverSelState[userId];
        }
        
        const timeout = setTimeout(() => {
            if (serverSelState[userId]) {
                console.log(`⏰ Timeout selectServer untuk ${userId}`);
                serverSelState[userId].resolve(null);
                delete serverSelState[userId];
            }
        }, 60000);
        
        serverSelState[userId] = { resolve, timeout, servers: available };
    });
}

// ==================== CREATE ACCOUNT STEP BY STEP ====================
async function processCreateStepByStep(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || !state.action || !state.action.startsWith('create_step_')) return false;
    
    const input = msg.body.trim();
    
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Pembuatan akun dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }
    
    const action = state.action;
    const serviceType = state.serviceType;
    const server = state.server;
    const data = state.data || {};
    
    // ========== STEP 1: Input Username (kecuali ZiVPN langsung password) ==========
    if (action === 'create_step_username') {
        if (!input || input.length < 3) {
            await sendAutoDelete(chatId, '❌ Username terlalu pendek (minimal 3 karakter). Silakan coba lagi.\nKetik *cancel* untuk batal.');
            return false;
        }
        
        // Cek apakah username sudah ada (opsional)
        data.username = input;
        
        processState[userId] = {
            action: 'create_step_days',
            serviceType: serviceType,
            server: server,
            step: 2,
            data: data,
            waitingForInput: true
        };
        
        await sendAutoDelete(chatId, 
            `✅ Username: *${input}*\n\n` +
            `📝 *Langkah 2/4: Berapa hari?*\n\n` +
            `Masukkan durasi berlangganan (dalam hari).\n\n` +
            `Contoh: *30* (untuk 30 hari)\n\n` +
            `💰 Harga: ${formatHarga(server)}\n` +
            `🔗 IP Limit: ${CONFIG.MAX_IP_LIMIT} IP (otomatis)\n` +
            `${serviceType !== 'ssh' ? `💾 Quota: ${CONFIG.DEFAULT_QUOTA === 0 ? "♾️ Unlimited" : CONFIG.DEFAULT_QUOTA + " GB"} (otomatis)\n` : ''}` +
            `Ketik *cancel* untuk batal`);
        return true;
    }
    
    // ========== STEP 2: Input Hari ==========
    if (action === 'create_step_days') {
        const days = parseInt(input);
        if (isNaN(days) || days < 1 || days > 365) {
            await sendAutoDelete(chatId, '❌ Jumlah hari tidak valid. Masukkan angka 1-365.\nKetik *cancel* untuk batal.');
            return false;
        }
        
        data.days = days;
        // Simpan state sementara, totalHarga dihitung setelah IP dipilih
        processState[userId] = {
            action: 'create_step_iplimit',
            serviceType: serviceType,
            server: server,
            step: 2.5,
            data: data,
            waitingForInput: false
        };
        
        // Tampilkan poll pilih IP
        await sendIpLimitPoll(chatId, userId, 'create_ip_select', {
            serviceType, server, data: { ...data }
        }, days);
        return true;
    }
    
    // ========== STEP 3: Input Password (kecuali ZiVPN) ==========
    if (action === 'create_step_password') {
        let password = input;
        
        // Cek apakah user ingin random password
        if (password.toLowerCase() === 'random') {
            password = Math.random().toString(36).substring(2, 12);
            await sendAutoDelete(chatId, `🔑 Password otomatis dibuat: *${password}*`);
        }
        
        if (password.length < 4) {
            await sendAutoDelete(chatId, '❌ Password terlalu pendek (minimal 4 karakter). Silakan coba lagi.\nKetik *cancel* untuk batal.');
            return false;
        }
        
        data.password = password;
        
        processState[userId] = {
            action: 'create_step_confirm',
            serviceType: serviceType,
            server: server,
            data: data,
            waitingForInput: false
        };
        
        const days    = data.days;
        const iplimit = data.iplimit || CONFIG.MAX_IP_LIMIT;
        const hargaNormal  = data.totalHarga || hitungHarga(days, iplimit, server);
        const totalHarga   = isReseller(userId) ? hitungHargaReseller(hargaNormal) : hargaNormal;
        const diskonLabel  = isReseller(userId)
            ? `\n│ 🏷️ *Harga Reseller (50% off):* ${formatRp(totalHarga)}`
            : '';
        
        let ringkasan = '';
        if (serviceType === 'ssh') {
            ringkasan = `🔐 Username: ${data.username}\n│ ├ 🔑 Password: ${password}\n│ ├ 📅 Durasi: ${days} hari\n│ ├ 🔗 IP Limit: ${iplimit} IP`;
        } else {
            ringkasan = `🔐 Username: ${data.username}\n│ ├ 🔑 Password: ${password}\n│ ├ 📅 Durasi: ${days} hari\n│ ├ 🔗 IP Limit: ${iplimit} IP\n│ ├ 💾 Quota: ${CONFIG.DEFAULT_QUOTA === 0 ? "♾️ Unlimited" : CONFIG.DEFAULT_QUOTA + " GB"}`;
        }
        
        const confirmText = `${getHeader('💳 KONFIRMASI PEMBAYARAN')}
╭───────────────────╮
│ 📋 *Ringkasan Akun ${serviceType.toUpperCase()}*
│ ├ ${ringkasan}
│ └ 💰 Total Harga: ${formatRp(hargaNormal)}${diskonLabel}
╰───────────────────╯

💰 *Saldo Anda:* ${formatRp(getSaldo(userId))}
${isReseller(userId) ? '👑 *Harga Reseller berlaku*\n' : ''}
Lanjutkan pembuatan akun?`;
        
        await sendPoll(chatId, userId, confirmText, ['✅ Ya, Lanjutkan', '❌ Batal'], 'create_confirm', {
            serviceType: serviceType,
            server: server,
            parsed: { 
                username: data.username, 
                password: password, 
                days: days, 
                iplimit: iplimit,
                quota: CONFIG.DEFAULT_QUOTA
            },
            totalHarga: totalHarga
        });
        return true;
    }
    
    return false;
}

// ==================== CREATE ACCOUNT ====================
async function handleCreate(chatId, userId, serviceType) {
    const server = await selectServer(chatId, userId, serviceType, 'CREATE');
    if (!server) return;

    // Mulai proses step by step
    processState[userId] = { 
        action: 'create_step_username',
        serviceType: serviceType,
        server: server,
        step: 1,
        data: {},
        waitingForInput: true
    };
    
    let stepText = '';
    
    if (serviceType === 'zivpn') {
        stepText = '📝 *Langkah 1/3: Buat Password*\n\nSilakan kirim *password* untuk akun ZiVPN Anda.\n\nContoh: *mypass123*';
    } else if (serviceType === 'ssh') {
        stepText = '📝 *Langkah 1/4: Buat Username*\n\nSilakan kirim *username* untuk akun SSH Anda.\n\nContoh: *user123*';
    } else {
        stepText = '📝 *Langkah 1/4: Buat Username*\n\nSilakan kirim *username* untuk akun Anda.\n\nContoh: *user123*';
    }

    const hargaNormal  = getServerHargaPerHari(server);
    const isResellerUser = isReseller(userId);
    const hargaLine    = isResellerUser
        ? `~~${formatRp(hargaNormal)}~~ → ${formatRp(hitungHargaReseller(hargaNormal))}/hari 👑`
        : `${formatHarga(server)}`;
    const resellerNote = isResellerUser ? `\n│ 👑 *Status: Reseller (Diskon 50%)*` : '';

    await client.sendMessage(chatId, 
        `${getHeader(`✨ CREATE ${serviceType.toUpperCase()} (Step by Step)`)}
╭───────────────────╮
│ ├ *Server :* ${server.name}
│ ├ 💰 *Harga:* ${hargaLine}
│ ├ 💳 *Saldo:* ${formatRp(getSaldo(userId))}${resellerNote}
╰───────────────────╯

${stepText}

Ketik *cancel* untuk membatalkan`);
}

async function processCreate(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'create' || !state.waitingForInput) return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }

    const parts = input.split('.').map(p => p.trim());
    const { serviceType, server } = state;

    let parsed = null;
    
    if (serviceType === 'zivpn') {
        if (parts.length < 2) { 
            await sendAutoDelete(chatId, '❌ Format: password.hari\nContoh: mypass123.30'); 
            return false; 
        }
        parsed = { password: parts[0], days: parseInt(parts[1]), iplimit: CONFIG.MAX_IP_LIMIT };
        
    } else if (serviceType === 'ssh') {
        if (parts.length < 3) { 
            await sendAutoDelete(chatId, '❌ Format: username.hari.password\nContoh: user123.30.random'); 
            return false; 
        }
        parsed = { username: parts[0], days: parseInt(parts[1]), iplimit: CONFIG.MAX_IP_LIMIT, password: parts[2] };
        
    } else {
        if (parts.length < 3) { 
            await sendAutoDelete(chatId, '❌ Format: username.hari.password\nContoh: user123.30.random\n\nIP Limit & Quota otomatis dari server'); 
            return false; 
        }
        parsed = { username: parts[0], days: parseInt(parts[1]), iplimit: CONFIG.MAX_IP_LIMIT, quota: CONFIG.DEFAULT_QUOTA, password: parts[2] };
    }

    if (!parsed || isNaN(parsed.days) || parsed.days < 1) {
        await sendAutoDelete(chatId, '❌ Data tidak valid. Cek kembali formatnya.');
        return false;
    }

    const totalHarga = hitungHarga(parsed.days, parsed.iplimit);
    const saldoUser = getSaldo(userId);

    if (saldoUser < totalHarga) {
        await sendAutoDelete(chatId,
            `❌ *Saldo tidak cukup!*\n\n` +
            `💰 Harga  : *${formatRp(totalHarga)}* (${parsed.days}hr × ${parsed.iplimit}IP)\n` +
            `💳 Saldo  : *${formatRp(saldoUser)}*\n` +
            `📉 Kurang : *${formatRp(totalHarga - saldoUser)}*\n\n` +
            `Gunakan menu *Topup Saldo* untuk mengisi saldo.`);
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }

    processState[userId] = { ...state, action: 'create_confirm', parsed, totalHarga, waitingForInput: false };

    const confirmText = `${getHeader('💳 KONFIRMASI PEMBAYARAN')}\n\n${serviceType.toUpperCase()} ${parsed.days} hari × ${parsed.iplimit} IP = ${formatRp(totalHarga)}${serviceType !== 'zivpn' && serviceType !== 'ssh' ? `\n📦 Quota: ${parsed.quota} GB` : ''}`;
    
    await sendPoll(chatId, userId, confirmText, ['✅ Bayar dengan Saldo', '❌ Batal'], 'create_confirm', { serviceType, server, parsed, totalHarga });

    return true;
}

async function eksekusiCreate(chatId, userId, serviceType, server, parsed, totalHarga) {
    console.log(`🚀 Eksekusi create: ${serviceType} untuk ${userId}, total: ${totalHarga}`);
    
    const userName = await getUserName(userId);
    
    // Kurangi saldo
    if (!kurangiSaldo(userId, totalHarga)) {
        await sendAutoDelete(chatId, '❌ Saldo tidak cukup!');
        await showMainMenu(chatId, userId);
        return;
    }

    // Update aktivitas reseller jika user adalah reseller
    if (isReseller(userId)) updateResellerActivity(userId);
    
    // Catat transaksi
    simpanTransaksi({
        txId: generateTxId(), 
        userId, 
        userName: userName,
        type: 'create', 
        amount: totalHarga,
        keterangan: `${userName} create ${serviceType.toUpperCase()} ${parsed.username || parsed.password} ${parsed.days}hr ${parsed.iplimit}IP`,
        waktu: new Date().toISOString(), 
        status: 'success'
    });
    
    const loading = await client.sendMessage(chatId, '⏳ Memproses pembuatan akun...');
    const module = getModule(serviceType);
    const domain = server.apiUrl.split('/')[2]?.split(':')[0] || server.name;
    
    try {
        let result;
        const expiredDate = new Date();
        expiredDate.setDate(expiredDate.getDate() + parsed.days);
        const expiredDisplay = expiredDate.toLocaleDateString('id-ID', { day:'numeric', month:'short', year:'numeric' });
        
        let password = parsed.password;
        let username = parsed.username;
        
        // Untuk ZiVPN, password adalah username yang diinput
        if (serviceType === 'zivpn') {
            password = parsed.password || parsed.username;
            username = password;
        }
        
        if (password === 'random') {
            password = Math.random().toString(36).substring(2, 12);
        }
        
        // Panggil API sesuai service type
        if (serviceType === 'zivpn') {
            result = await module.zivpnCreate(server, password, parsed.days, parsed.iplimit);
        } else if (serviceType === 'ssh') {
            result = await module.createSSH(server, username, password, parsed.days, parsed.iplimit);
        } else if (serviceType === 'trojan') {
            result = await module.createTrojan(server, username, password, parsed.days, parsed.iplimit, parsed.quota || CONFIG.DEFAULT_QUOTA);
        } else if (serviceType === 'vless') {
            result = await module.createVless(server, username, password, parsed.days, parsed.iplimit, parsed.quota || CONFIG.DEFAULT_QUOTA);
        } else if (serviceType === 'vmess') {
            result = await module.createVmess(server, username, password, parsed.days, parsed.iplimit, parsed.quota || CONFIG.DEFAULT_QUOTA);
        }
        
        try { await loading.delete(true); } catch(e) {}
        
        if (result && result.success) {
            const akunData = {
                username: username || password,
                password: password,
                uuid: password,
                expired: expiredDisplay,
                iplimit: parsed.iplimit,
                quota: parsed.quota || CONFIG.DEFAULT_QUOTA,
                domain: domain,
                serviceType: serviceType,
                serverName: server.name
            };
            
            tambahAkun(userId, akunData);
            
            const kodeOrder = getKodeAkun(userId, false, false, serviceType, parsed.days);
            await kirimNotifikasiOrderCreate({
                userId, userName,
                serviceType,
                username: akunData.username,
                password: akunData.password,
                serverName: server.name,
                iplimit: parsed.iplimit,
                days: parsed.days,
                isPayg: false,
                isTrial: false,
                kode: kodeOrder
            });

            const msg = formatCreateMessage(serviceType, akunData, server.name);
            await client.sendMessage(chatId, msg + `\n\n💰 *Sisa Saldo:* ${formatRp(getSaldo(userId))}`);
        } else {
            // Gagal, kembalikan saldo
            tambahSaldo(userId, totalHarga);
            await sendAutoDelete(chatId, `❌ Gagal membuat akun: ${result?.message || 'Unknown error'}\n💰 Saldo telah dikembalikan.`);
        }
    } catch(err) {
        try { await loading.delete(true); } catch(e) {}
        tambahSaldo(userId, totalHarga);
        await sendAutoDelete(chatId, `❌ Error: ${err.message}\n💰 Saldo telah dikembalikan.`);
    }
    
    delete processState[userId];
    await showMainMenu(chatId, userId);
}

// ==================== TRIAL ACCOUNT ====================
async function handleTrial(chatId, userId, serviceType) {
    // Admin mendapat trial unlimited (bypass batas harian)
    const isAdminUser = await isAdminAsync(userId);
    if (!isAdminUser && !cekBisaTrial(userId)) {
        await sendAutoDelete(chatId, `❌ Batas trial hari ini sudah habis (max ${CONFIG.MAX_TRIAL_PER_USER}x/hari)`);
        return;
    }

    const server = await selectServer(chatId, userId, serviceType, 'TRIAL');
    if (!server) return;

    await eksekusiTrial(chatId, userId, serviceType, server, CONFIG.MAX_TRIAL_MENIT);
}

async function eksekusiTrial(chatId, userId, serviceType, server, duration) {
    const module = getModule(serviceType);
    const loading = await client.sendMessage(chatId, '⏳ Membuat trial...');
    const timestamp = Date.now().toString().slice(-6);
    const username = `trial${timestamp}`;
    const domain = server.apiUrl.split('/')[2]?.split(':')[0] || server.name;

    try {
        let result;
        
        if (serviceType === 'ssh') {
            result = await module.trialSSH(server, username, duration);
        } else if (serviceType === 'trojan') {
            result = await module.trialTrojan(server, username, duration);
        } else if (serviceType === 'vless') {
            result = await module.trialVless(server, username, duration);
        } else if (serviceType === 'vmess') {
            result = await module.trialVmess(server, username, duration);
        } else if (serviceType === 'zivpn') {
            const pw = `trial${Math.random().toString(36).substring(2, 10)}`;
            result = await module.zivpnCreate(server, pw, 1, 1);
            if (result?.success) result.data = { password: pw, username: pw };
        }

        try { await loading.delete(true); } catch(e) {}

        if (result && result.success) {
            catatTrial(userId);

            // Hitung waktu expired dalam ms (untuk auto-delete scheduler)
            const expiredAt = Date.now() + (duration * 60 * 1000);
            const expiredDate = new Date(expiredAt);
            const expiredDisplay = expiredDate.toLocaleString('id-ID', { timeZone:'Asia/Jakarta', day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });

            const apiData = result.data || result;
            let uuid = apiData.uuid || apiData.password;
            
            if ((serviceType === 'vless' || serviceType === 'vmess') && !uuid) {
                const { randomUUID } = require('crypto');
                uuid = randomUUID();
            }
            
            let password = apiData.password || apiData.uuid || username;
            
            const akunData = {
                username: username,
                password: password,
                uuid: uuid,
                expired: expiredDisplay,
                iplimit: 1,
                quota: 1,
                duration_minutes: duration,
                domain: domain,
                serviceType: serviceType,
                serverName: server.name
            };
            
            if (serviceType === 'zivpn') {
                akunData.username = password;
                akunData.password = password;
                akunData.uuid = password;
            }

            tambahAkun(userId, { ...akunData, isTrial: true });

            // ===== AUTO-DELETE SCHEDULER =====
            // Simpan ke trial_active.json dan jadwalkan penghapusan otomatis
            const trialIdentifier = serviceType === 'zivpn' ? password : username;
            const trialEntry = {
                username: trialIdentifier,
                serviceType: serviceType,
                serverId: server.id,
                serverName: server.name,
                expiredAt: expiredAt,
                userId: userId,
                chatId: chatId,
                createdAt: new Date().toISOString()
            };
            addTrialActive(trialEntry);
            scheduleTrialAutoDelete(trialEntry);
            console.log(`⏰ [Trial] Auto-delete dijadwalkan: "${trialIdentifier}" (${serviceType}) dalam ${duration} menit`);
            // =================================

            const kodeTrialOrder = getKodeAkun(userId, false, true, serviceType);
            await kirimNotifikasiOrderCreate({
                userId,
                userName: await getUserName(userId),
                serviceType,
                username: akunData.username,
                password: akunData.password,
                serverName: server.name,
                iplimit: 1,
                days: 0,
                isPayg: false,
                isTrial: true,
                kode: kodeTrialOrder
            });

            await client.sendMessage(chatId, formatTrialMessage(serviceType, akunData, server.name));
        } else {
            await sendAutoDelete(chatId, `❌ Gagal trial: ${result?.message || 'Unknown'}`);
        }
    } catch(err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
    }

    delete processState[userId];
    await showMainMenu(chatId, userId);
}

// ==================== RENEW ACCOUNT STEP BY STEP ====================
async function processRenewStepByStep(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || !state.action || !state.action.startsWith('renew_step_')) return false;
    
    const input = msg.body.trim();
    
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Perpanjangan akun dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }
    
    const action = state.action;
    const serviceType = state.serviceType;
    const server = state.server;
    const data = state.data || {};
    
    // ========== STEP 1: Input Username/Password ==========
    if (action === 'renew_step_username') {
        if (!input || input.length < 3) {
            await sendAutoDelete(chatId, '❌ Username/Password terlalu pendek (minimal 3 karakter). Silakan coba lagi.\nKetik *cancel* untuk batal.');
            return false;
        }
        
        data.target = input;
        
        processState[userId] = {
            action: 'renew_step_days',
            serviceType: serviceType,
            server: server,
            step: 2,
            data: data,
            waitingForInput: true
        };
        
        await sendAutoDelete(chatId, 
            `✅ Target: *${input}*\n\n` +
            `📝 *Langkah 2/2: Tambah berapa hari?*\n\n` +
            `Masukkan durasi tambahan (dalam hari).\n\n` +
            `Contoh: *30* (untuk menambah 30 hari)\n\n` +
            `💰 Harga: ${formatHarga()}\n` +
            `🔗 IP Limit: ${CONFIG.MAX_IP_LIMIT} IP (otomatis)\n\n` +
            `Ketik *cancel* untuk batal`);
        return true;
    }
    
    // ========== STEP 2: Input Hari ==========
    if (action === 'renew_step_days') {
        const days = parseInt(input);
        if (isNaN(days) || days < 1 || days > 365) {
            await sendAutoDelete(chatId, '❌ Jumlah hari tidak valid. Masukkan angka 1-365.\nKetik *cancel* untuk batal.');
            return false;
        }
        
        data.days = days;
        // Simpan state, totalHarga dihitung setelah IP dipilih
        processState[userId] = {
            action: 'renew_step_iplimit',
            serviceType: serviceType,
            server: server,
            step: 2.5,
            data: data,
            waitingForInput: false
        };
        
        // Tampilkan poll pilih IP
        await sendIpLimitPoll(chatId, userId, 'renew_ip_select', {
            serviceType, server, data: { ...data }
        }, days);
        return true;
    }
    
    return false;
}

// ==================== RENEW ACCOUNT ====================
async function handleRenew(chatId, userId, serviceType) {
    const server = await selectServer(chatId, userId, serviceType, 'RENEW');
    if (!server) return;

    // Mulai proses renew step by step
    processState[userId] = { 
        action: 'renew_step_username',
        serviceType: serviceType,
        server: server,
        step: 1,
        data: {},
        waitingForInput: true
    };
    
    let stepText = '';
    if (serviceType === 'zivpn') {
        stepText = '📝 *Langkah 1/2: Masukkan Password*\n\nSilakan kirim *password* akun ZiVPN yang ingin diperpanjang.\n\nContoh: *mypass123*';
    } else {
        stepText = '📝 *Langkah 1/2: Masukkan Username*\n\nSilakan kirim *username* akun yang ingin diperpanjang.\n\nContoh: *user123*';
    }

    const hargaNormal    = getServerHargaPerHari(server);
    const isResellerUser = isReseller(userId);
    const hargaLine      = isResellerUser
        ? `~~${formatRp(hargaNormal)}~~ → ${formatRp(hitungHargaReseller(hargaNormal))}/hari 👑`
        : `${formatHarga(server)}`;
    const resellerNote   = isResellerUser ? `\n│ 👑 *Status: Reseller (Diskon 50%)*` : '';

    await client.sendMessage(chatId, 
        `${getHeader(`🔄 RENEW ${serviceType.toUpperCase()} (Step by Step)`)}
╭───────────────────╮
│ ├ *Server :* ${server.name}
│ ├ 💰 *Harga:* ${hargaLine}
│ ├ 💳 *Saldo:* ${formatRp(getSaldo(userId))}${resellerNote}
╰───────────────────╯

${stepText}

Ketik *cancel* untuk membatalkan`);
}

async function processRenew(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'renew' || !state.waitingForInput) return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }

    const parts = input.split('.').map(p => p.trim());
    const { serviceType, server } = state;

    let parsed = null;
    if (serviceType === 'zivpn') {
        if (parts.length < 2) { 
            await sendAutoDelete(chatId, '❌ Format: password.tambah_hari\nContoh: *mypass123.30*'); 
            return false; 
        }
        parsed = { target: parts[0], days: parseInt(parts[1]) };
    } else {
        if (parts.length < 2) { 
            await sendAutoDelete(chatId, '❌ Format: username.tambah_hari\nContoh: *user123.30*'); 
            return false; 
        }
        parsed = { target: parts[0], days: parseInt(parts[1]) };
    }

    if (!parsed || isNaN(parsed.days) || parsed.days < 1) {
        await sendAutoDelete(chatId, '❌ Data tidak valid.');
        return false;
    }

    const hargaNormal = hitungHarga(parsed.days, CONFIG.MAX_IP_LIMIT, server);
    const totalHarga  = isReseller(userId) ? hitungHargaReseller(hargaNormal) : hargaNormal;
    const saldoUser   = getSaldo(userId);

    if (saldoUser < totalHarga) {
        await sendAutoDelete(chatId,
            `❌ *Saldo tidak cukup!*\n\n` +
            `💰 Harga  : *${formatRp(totalHarga)}* (${parsed.days}hr × ${CONFIG.MAX_IP_LIMIT}IP)\n` +
            `💳 Saldo  : *${formatRp(saldoUser)}*\n` +
            `📉 Kurang : *${formatRp(totalHarga - saldoUser)}*`);
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }

    processState[userId] = { ...state, action: 'renew_confirm', parsed, totalHarga, waitingForInput: false };

    const diskonLabel  = isReseller(userId)
        ? `\n🏷️ *Harga Reseller (50% off):* ${formatRp(totalHarga)}`
        : '';
    const confirmText = `${getHeader('💳 KONFIRMASI RENEW')}\n\n${serviceType.toUpperCase()} _"${parsed.target}"_ +${parsed.days} hari = ${formatRp(hargaNormal)}${diskonLabel}\n\n💳 *Saldo:* ${formatRp(saldoUser)}`;
    
    await sendPoll(chatId, userId, confirmText, ['✅ Bayar dengan Saldo', '❌ Batal'], 'renew_confirm', { serviceType, server, parsed, totalHarga });

    return true;
}

async function eksekusiRenew(chatId, userId, serviceType, server, parsed, totalHarga) {
    console.log(`🚀 Eksekusi renew: ${serviceType} untuk ${userId}, target: ${parsed.target}, days: ${parsed.days}`);
    
    const userName = await getUserName(userId);
    
    // Kurangi saldo
    if (!kurangiSaldo(userId, totalHarga)) {
        await sendAutoDelete(chatId, '❌ Saldo tidak cukup!');
        await showMainMenu(chatId, userId);
        return;
    }

    // Update aktivitas reseller jika user adalah reseller
    if (isReseller(userId)) updateResellerActivity(userId);
    
    // Catat transaksi
    simpanTransaksi({
        txId: generateTxId(),
        userId: userId,
        userName: userName,
        type: 'renew',
        amount: totalHarga,
        keterangan: `Renew ${serviceType.toUpperCase()} ${parsed.target} +${parsed.days}hr (${parsed.iplimit || CONFIG.MAX_IP_LIMIT}IP)`,
        waktu: new Date().toISOString(),
        status: 'success'
    });
    
    const loading = await client.sendMessage(chatId, '⏳ Memproses perpanjangan...');
    const module = getModule(serviceType);
    
    try {
        let result;
        
        if (serviceType === 'ssh') {
            result = await module.renewSSH(server, parsed.target, parsed.days);
        } else if (serviceType === 'trojan') {
            result = await module.renewTrojan(server, parsed.target, parsed.days);
        } else if (serviceType === 'vless') {
            result = await module.renewVless(server, parsed.target, parsed.days);
        } else if (serviceType === 'vmess') {
            result = await module.renewVmess(server, parsed.target, parsed.days);
        } else if (serviceType === 'zivpn') {
            result = await module.zivpnRenew(server, parsed.target, parsed.days);
        }
        
        try { await loading.delete(true); } catch(e) {}
        
        if (result && result.success) {
            const oldExpired = result.data?.old_expired || '-';
            const newExpired = result.data?.new_expired || '-';
            const daysAdded = result.data?.days_added || parsed.days;
            const ipLimit = result.data?.ip_limit || CONFIG.MAX_IP_LIMIT;
            
            const serviceUpper = serviceType.toUpperCase();
            const renewMessage = `
🔄 *${serviceUpper} ACCOUNT RENEWED*
━━━━━━━━━━━━━━━━━━━━━
*${serviceType === 'zivpn' ? 'Password' : 'Username'}: ${parsed.target}*
*IP Limit:* ${ipLimit}
*Expired Sebelum:* ${oldExpired}
*Expired Baru:* ${newExpired}
*Durasi Tambahan:* ${daysAdded} hari
━━━━━━━━━━━━━━━━━━━━━
📅 *Waktu:* ${formatTimestamp()}
*Status:* ✅ Berhasil diperpanjang`;
            
            await client.sendMessage(chatId, renewMessage + `\n\n💰 *Sisa Saldo:* ${formatRp(getSaldo(userId))}`);

            const kodeRenewOrder = getKodeRenew(userId);
            await kirimNotifikasiRenew({
                userId,
                userName,
                serviceType,
                username: parsed.target,
                serverName: server.name,
                iplimit: ipLimit,
                days: daysAdded,
                kode: kodeRenewOrder
            });

            // Update akun di database lokal
            const akun = loadAkun();
            if (akun[userId]) {
                for (let i = 0; i < akun[userId].length; i++) {
                    if (akun[userId][i].username === parsed.target || akun[userId][i].password === parsed.target) {
                        akun[userId][i].expired = newExpired;
                        break;
                    }
                }
                saveAkun(akun);
            }
        } else {
            // Gagal, kembalikan saldo
            tambahSaldo(userId, totalHarga);
            await sendAutoDelete(chatId, `❌ Gagal memperpanjang: ${result?.message || 'Unknown error'}\n💰 Saldo telah dikembalikan.`);
        }
    } catch(err) {
        try { await loading.delete(true); } catch(e) {}
        tambahSaldo(userId, totalHarga);
        await sendAutoDelete(chatId, `❌ Error: ${err.message}\n💰 Saldo telah dikembalikan.`);
    }
    
    delete processState[userId];
    await showMainMenu(chatId, userId);
}

// ==================== FORMAT MESSAGES ====================
function formatCreateMessage(service, data, serverName) {
    const domain = data.domain || serverName;
    const timestamp = formatTimestamp();
    
    if (service === 'ssh') {
        const payloadWS = "GET / HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]";
        const payloadTLS = `GET wss://${domain}/ HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]`;
        
        return `
*🔔 SSH ACCOUNT CREATED*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*Password:* ${data.password}
*IP Limit:* ${data.iplimit}
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 SSH WebSocket:*
${domain}:80@${data.username}:${data.password}
━━━━━━━━━━━━━━━━━━━━━
*🔗 SSH SSL:*
${domain}:443@${data.username}:${data.password}
━━━━━━━━━━━━━━━━━━━━━
*🔗 SSH UDP:*
${domain}:1-65535@${data.username}:${data.password}
━━━━━━━━━━━━━━━━━━━━━
*📋 Payload WS:*
${payloadWS}
━━━━━━━━━━━━━━━━━━━━━
*📋 Payload TLS:*
${payloadTLS}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
✅ Status: Berhasil dibuat`;
    }
    else if (service === 'trojan') {
        const trojanTLS = `trojan://${data.password}@${domain}:443?security=tls&type=ws&path=/trojan&host=${domain}&sni=${domain}#${data.username}`;
        const trojanHTTP = `trojan://${data.password}@${domain}:80?security=none&type=ws&path=/trojan&host=${domain}#${data.username}`;
        const trojanGRPC = `trojan://${data.password}@${domain}:443?security=tls&type=grpc&serviceName=trojan-grpc&host=${domain}&sni=${domain}#${data.username}`;
        
        return `
*🔔 TROJAN ACCOUNT CREATED*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*Password:* ${data.password}
*Quota:* ${data.quota || 0} GB
*IP Limit:* ${data.iplimit}
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 TLS (443):*
${trojanTLS}
━━━━━━━━━━━━━━━━━━━━━
*🔗 HTTP (80):*
${trojanHTTP}
━━━━━━━━━━━━━━━━━━━━━
*🔗 GRPC:*
${trojanGRPC}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
✅ Status: Berhasil dibuat`;
    }
    else if (service === 'vless') {
        const vlessTLS = `vless://${data.uuid || data.password}@${domain}:443?encryption=none&security=tls&type=ws&host=${domain}&path=/vless&sni=${domain}#${data.username}`;
        const vlessHTTP = `vless://${data.uuid || data.password}@${domain}:80?encryption=none&security=none&type=ws&host=${domain}&path=/vless#${data.username}`;
        const vlessGRPC = `vless://${data.uuid || data.password}@${domain}:443?encryption=none&security=tls&type=grpc&serviceName=vless-grpc&sni=${domain}#${data.username}`;
        
        return `
*🔔 VLESS ACCOUNT CREATED*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*UUID:* ${data.uuid || data.password}
*Quota:* ${data.quota || 0} GB
*IP Limit:* ${data.iplimit}
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 TLS (443):*
${vlessTLS}
━━━━━━━━━━━━━━━━━━━━━
*🔗 HTTP (80):*
${vlessHTTP}
━━━━━━━━━━━━━━━━━━━━━
*🔗 GRPC:*
${vlessGRPC}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
✅ Status: Berhasil dibuat`;
    }
    else if (service === 'vmess') {
        const vmessTLS = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: data.username, add: domain, port: "443",
            id: data.uuid || data.password, aid: "0", net: "ws", path: "/vmess",
            host: domain, tls: "tls"
        })).toString('base64')}`;
        
        const vmessHTTP = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: data.username, add: domain, port: "80",
            id: data.uuid || data.password, aid: "0", net: "ws", path: "/vmess",
            host: domain, tls: "none"
        })).toString('base64')}`;
        
        const vmessGRPC = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: data.username, add: domain, port: "443",
            id: data.uuid || data.password, aid: "0", net: "grpc", path: "vmess-grpc",
            host: domain, tls: "tls"
        })).toString('base64')}`;
        
        return `
*🔔 VMESS ACCOUNT CREATED*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*UUID:* ${data.uuid || data.password}
*Quota:* ${data.quota || 0} GB
*IP Limit:* ${data.iplimit}
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 TLS (443):*
${vmessTLS}
━━━━━━━━━━━━━━━━━━━━━
*🔗 HTTP (80):*
${vmessHTTP}
━━━━━━━━━━━━━━━━━━━━━
*🔗 GRPC:*
${vmessGRPC}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
✅ Status: Berhasil dibuat`;
    }
    else if (service === 'zivpn') {
        return `
*🔔 ZIVPN ACCOUNT CREATED*
━━━━━━━━━━━━━━━━━━━━━
*Password:* ${data.password}
*IP Limit:* ${data.iplimit}
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
✅ Status: Berhasil dibuat`;
    }
    return '';
}

function formatTrialMessage(service, data, serverName) {
    const domain = data.domain || serverName;
    const timestamp = formatTimestamp();
    
    if (service === 'ssh') {
        const payloadWS = "GET / HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]";
        const payloadTLS = `GET wss://${domain}/ HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]`;
        
        return `
*⏰ TRIAL SSH ACCOUNT*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*Password:* ${data.password}
*IP Limit:* ${data.iplimit || 1}
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 SSH WebSocket:*
${domain}:80@${data.username}:${data.password}
━━━━━━━━━━━━━━━━━━━━━
*🔗 SSH SSL:*
${domain}:443@${data.username}:${data.password}
━━━━━━━━━━━━━━━━━━━━━
*🔗 SSH UDP:*
${domain}:1-65535@${data.username}:${data.password}
━━━━━━━━━━━━━━━━━━━━━
*📋 Payload WS:*
${payloadWS}
━━━━━━━━━━━━━━━━━━━━━
*📋 Payload TLS:*
${payloadTLS}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
📌 Catatan: Trial berlaku ${data.duration_minutes} menit`;
    }
    else if (service === 'trojan') {
        const trojanTLS = `trojan://${data.password}@${domain}:443?security=tls&type=ws&path=/trojan&host=${domain}&sni=${domain}#${data.username}`;
        const trojanHTTP = `trojan://${data.password}@${domain}:80?security=none&type=ws&path=/trojan&host=${domain}#${data.username}`;
        const trojanGRPC = `trojan://${data.password}@${domain}:443?security=tls&type=grpc&serviceName=trojan-grpc&host=${domain}&sni=${domain}#${data.username}`;
        
        return `
*⏰ TRIAL TROJAN ACCOUNT*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*Password:* ${data.password}
*Quota:* 1 GB
*IP Limit:* 1
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 TLS (443):*
${trojanTLS}
━━━━━━━━━━━━━━━━━━━━━
*🔗 HTTP (80):*
${trojanHTTP}
━━━━━━━━━━━━━━━━━━━━━
*🔗 GRPC:*
${trojanGRPC}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
📌 Catatan: Trial berlaku ${data.duration_minutes} menit`;
    }
    else if (service === 'vless') {
        const vlessTLS = `vless://${data.uuid || data.password}@${domain}:443?encryption=none&security=tls&type=ws&host=${domain}&path=/vless&sni=${domain}#${data.username}`;
        const vlessHTTP = `vless://${data.uuid || data.password}@${domain}:80?encryption=none&security=none&type=ws&host=${domain}&path=/vless#${data.username}`;
        const vlessGRPC = `vless://${data.uuid || data.password}@${domain}:443?encryption=none&security=tls&type=grpc&serviceName=vless-grpc&sni=${domain}#${data.username}`;
        
        return `
*⏰ TRIAL VLESS ACCOUNT*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*UUID:* ${data.uuid || data.password}
*Quota:* 1 GB
*IP Limit:* 1
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 TLS (443):*
${vlessTLS}
━━━━━━━━━━━━━━━━━━━━━
*🔗 HTTP (80):*
${vlessHTTP}
━━━━━━━━━━━━━━━━━━━━━
*🔗 GRPC:*
${vlessGRPC}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
📌 Catatan: Trial berlaku ${data.duration_minutes} menit`;
    }
    else if (service === 'vmess') {
        const vmessTLS = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: data.username, add: domain, port: "443",
            id: data.uuid || data.password, aid: "0", net: "ws", path: "/vmess",
            host: domain, tls: "tls"
        })).toString('base64')}`;
        
        const vmessHTTP = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: data.username, add: domain, port: "80",
            id: data.uuid || data.password, aid: "0", net: "ws", path: "/vmess",
            host: domain, tls: "none"
        })).toString('base64')}`;
        
        const vmessGRPC = `vmess://${Buffer.from(JSON.stringify({
            v: "2", ps: data.username, add: domain, port: "443",
            id: data.uuid || data.password, aid: "0", net: "grpc", path: "vmess-grpc",
            host: domain, tls: "tls"
        })).toString('base64')}`;
        
        return `
*⏰ TRIAL VMESS ACCOUNT*
━━━━━━━━━━━━━━━━━━━━━
*Username:* ${data.username}
*UUID:* ${data.uuid || data.password}
*Quota:* 1 GB
*IP Limit:* 1
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
*🔗 TLS (443):*
${vmessTLS}
━━━━━━━━━━━━━━━━━━━━━
*🔗 HTTP (80):*
${vmessHTTP}
━━━━━━━━━━━━━━━━━━━━━
*🔗 GRPC:*
${vmessGRPC}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
📌 Catatan: Trial berlaku ${data.duration_minutes} menit`;
    }
    else if (service === 'zivpn') {
        return `
*⏰ TRIAL ZIVPN ACCOUNT*
━━━━━━━━━━━━━━━━━━━━━
*Password:* ${data.password}
*IP Limit:* 1
*Expired:* ${data.expired}
*Domain:* ${domain}
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${timestamp}
📌 Catatan: Trial berlaku ${data.duration_minutes} menit`;
    }
    return '';
}

// ==================== GET ALL USERS FROM ALL SOURCES ====================
// ==================== GET ALL USERS FROM ALL SOURCES ====================
function getAllUserIds() {
    const allUsers = new Set();
    
    // Ambil dari saldo.json
    const saldo = loadSaldo();
    console.log(`📂 Saldo.json users: ${Object.keys(saldo).length}`);
    Object.keys(saldo).forEach(id => allUsers.add(id));
    
    // Ambil dari akun.json
    const akun = loadAkun();
    console.log(`📂 Akun.json users: ${Object.keys(akun).length}`);
    Object.keys(akun).forEach(id => allUsers.add(id));
    
    // Ambil dari transaksi.json
    const transaksi = loadTransaksi();
    const transaksiUsers = new Set();
    transaksi.forEach(tx => {
        if (tx.userId) transaksiUsers.add(tx.userId);
    });
    console.log(`📂 Transaksi.json users: ${transaksiUsers.size}`);
    transaksiUsers.forEach(id => allUsers.add(id));
    
    // Ambil dari usernames.json
    const usernames = loadUserNames();
    console.log(`📂 Usernames.json users: ${Object.keys(usernames).length}`);
    Object.keys(usernames).forEach(id => allUsers.add(id));
    
    // Ambil dari trial.json
    const trial = loadTrialData();
    console.log(`📂 Trial.json users: ${Object.keys(trial).length}`);
    Object.keys(trial).forEach(id => allUsers.add(id));
    
    console.log(`📊 Total unique users from all sources: ${allUsers.size}`);
    
    // Log semua user ID untuk debug
    console.log(`📋 User IDs: ${Array.from(allUsers).join(', ')}`);
    
    return allUsers;
}

// ==================== GET ALL USERS WITH DETAILS ====================
function getAllUsersWithDetails() {
    const allUserIds = getAllUserIds();
    const saldo = loadSaldo();
    const akun = loadAkun();
    const result = [];
    
    for (const userId of allUserIds) {
        result.push({
            userId: userId,
            saldo: saldo[userId] || 0,
            totalAkun: akun[userId] ? akun[userId].length : 0
        });
    }
    
    // Urutkan berdasarkan saldo tertinggi
    result.sort((a, b) => b.saldo - a.saldo);
    
    return result;
}

// ==================== DASHBOARD & STATS ====================
// ==================== USER STATS (UPDATED) ====================
function getUserStats() {
    const saldo = loadSaldo();
    const transaksi = loadTransaksi();
    const akun = loadAkun();
    
    // Gunakan getAllUserIds untuk jumlah user sebenarnya
    const allUsers = getAllUserIds();
    const jumlahUser = allUsers.size;
    
    const totalSaldo = Object.values(saldo).reduce((a, b) => a + b, 0);
    const totalAkun = getAllAkunCount();
    const totalTransaksi = transaksi.length;
    
    // Transaksi hari ini
    const today = new Date().toDateString();
    const txHariIni = transaksi.filter(t => new Date(t.waktu).toDateString() === today);
    const totalTxHariIni = txHariIni.reduce((a, t) => a + (t.amount || 0), 0);
    
    // Hitung user yang pernah topup
    const usersWithTopup = new Set();
    transaksi.forEach(tx => {
        if (tx.type === 'topup' && tx.userId) {
            usersWithTopup.add(tx.userId);
        }
    });
    
    return { 
        jumlahUser, 
        totalSaldo, 
        totalAkun,
        totalTransaksi,
        txHariIni: txHariIni.length,
        totalTxHariIni,
        usersWithTopup: usersWithTopup.size
    };
}

// ==================== SHOW MAIN MENU (TEKS + POLLING JADI SATU) ====================
async function showMainMenu(chatId, userId) {
    SERVERS = loadServers();
    const saldo = getSaldo(userId);
    const totalAkunDibuat = getJumlahAkun(userId);
    let fullName = await getUserName(userId);

    // Jika masih 'User', coba cara lain
    if (fullName === 'User') {
        try {
            const contact = await client.getContactById(userId + '@c.us');
            if (contact && contact.pushname) {
                fullName = contact.pushname;
                const savedNames = loadUserNames();
                savedNames[userId] = fullName;
                saveUserNames(savedNames);
                userNamesCache.set(userId, fullName);
            }
        } catch(e) {}
    }
    
    // ==================== CEK ADMIN ====================
    let isAdmin = false;
    let displayNumber = '';
    try {
        const phoneNumber = await getPhoneNumberFromId(userId);
        // Tampilkan nomor yang readable
        if (phoneNumber && !isLID(phoneNumber)) {
            displayNumber = '+' + phoneNumber;
        } else {
            // Fallback ke userId jika nomor belum bisa di-resolve
            displayNumber = userId;
        }
        isAdmin = await isAdminAsync(userId);
    } catch(e) {
        console.log('Gagal cek admin:', e.message);
        displayNumber = userId;
    }
    // ===================================================
    
    // Hitung total transaksi user
    const transaksi = loadTransaksi();
    let totalTransaksiUser = 0;
    let totalNominalTransaksi = 0;
    
    for (const tx of transaksi) {
        if (tx.userId === userId || tx.userId === userId.toString()) {
            totalTransaksiUser++;
            if (tx.amount) totalNominalTransaksi += tx.amount;
        }
    }
    
    const trialData = loadTrialData();
    const today = new Date().toDateString();
    const userTrials = trialData[userId] || [];
    const trialsToday = userTrials.filter(t => new Date(t).toDateString() === today);
    const sisaTrial = Math.max(0, CONFIG.MAX_TRIAL_PER_USER - trialsToday.length);
    
    const serverCount = Object.keys(SERVERS).length;
    const greeting = getGreeting();
    
    // Tampilkan badge admin jika user adalah admin
    const adminBadge = isAdmin ? ' 👑 ADMIN' : '';

    // ── Info reseller ──
    const labelStatus   = getLabelStatus(userId);
    const resellerInfo  = formatInfoReseller(userId);
    const resellerLine  = resellerInfo
        ? `│  ├ 🏷️ *Status:* ${labelStatus}\n│  ├ 💎 *Diskon:* 50% (Reseller)\n│  └ ⏳ *Aktif s/d:* ${resellerInfo.sisaHariSebelumExpire} hari lagi`
        : `│  └ 🏷️ *Status:* ${labelStatus}`;
    
    // Gabungkan semua teks menu ke dalam satu string untuk pertanyaan polling
    const menuText = `${getHeader('           𝐏 𝐗  𝐒 𝐓 𝐎 𝐑 𝐄  𝐁 𝐎 𝐓')}
╭─────────────────────╮
│  ${greeting}, *${fullName}*
│  📞 *Nomor:* ${displayNumber}
│  ╰───────────────────╯
│
│  📊 *STATISTIK USER*
│  ├ 💰 *Saldo:* ${formatRp(saldo)}
│  ├ 📝 *Total Transaksi:* ${totalTransaksiUser}
│  └ 📦 *Total Akun:* ${totalAkunDibuat}
│
│  🎫 *LAYANAN*
│  ├ 🎟️ *Sisa Trial:* ${sisaTrial}/${CONFIG.MAX_TRIAL_PER_USER}
│  ├ 🌐 *Server:* ${serverCount}
${resellerLine}
╰─────────────────────╯
${adminBadge}`;

    const menuOptions = ['▸ Create Akun 🚀', '▸ Trial Akun ⏱️', '▸ Renew Akun ♻️', '▸ Topup Saldo 💵', '▸ Akun Saya 📋', '▸ Riwayat Transaksi 📜', '▸ Hubungi Admin 📞'];
    
    // Tombol reseller: jika sudah reseller tampil "Status Reseller", jika belum tampil "Join Reseller"
    if (isReseller(userId)) {
        menuOptions.push('👑 Status Reseller Saya');
    } else {
        menuOptions.push('💎 Join Reseller (Diskon 50%)');
    }

    // Tambahkan menu Dashboard jika user adalah admin
    if (isAdmin) {
        menuOptions.push('▸ Dashboard ⚙️');
    }
    
    // Kirim polling dengan teks menu sebagai pertanyaan
    await sendPoll(chatId, userId, menuText, menuOptions, 'main_menu', {});
}

// ==================== AKUN SAYA ====================
async function showAkunSaya(chatId, userId) {
    const cleanUserId = getCleanUserId(userId);
    const akun = loadAkun();
    const akunUser = akun[cleanUserId] || [];

    const nama = await getUserName(cleanUserId);
    const saldo = getSaldo(cleanUserId);

    // Filter akun aktif (bukan yang sudah dihapus)
    const akunAktif = akunUser.filter(a => a.status !== 'deleted');

    if (akunAktif.length === 0) {
        const emptyText = `${getHeader('📋 AKUN SAYA')}\n\n` +
            `╭─────────────────────╮\n` +
            `│ 👤 *${nama}*\n` +
            `│ 💳 Saldo: ${formatRp(saldo)}\n` +
            `│ 📦 Total Akun: 0\n` +
            `╰─────────────────────╯\n\n` +
            `❌ Anda belum memiliki akun aktif.\n\n` +
            `Pilih *Buat Akun Baru* di menu utama untuk mulai.`;
        await sendPoll(chatId, userId, emptyText,
            ['ℹ️ Lihat Detail Akun', '◂ Kembali 🔙'],
            'akun_saya_menu', {});
        return;
    }

    // Pisahkan akun PAYG dan biasa
    const akunPayg = akunAktif.filter(a => a.payAsYouGo);
    const akunBiasa = akunAktif.filter(a => !a.payAsYouGo);

    let infoText = `${getHeader('📋 AKUN SAYA')}\n`;
    infoText += `╭─────────────────────╮\n`;
    infoText += `│ 👤 *${nama}*\n`;
    infoText += `│ 💳 Saldo: ${formatRp(saldo)}\n`;
    infoText += `│ 📦 Total Akun: ${akunAktif.length}\n`;
    infoText += `╰─────────────────────╯\n`;

    if (akunPayg.length > 0) {
        infoText += `\n⚡ *AKUN PAY AS YOU GO (${akunPayg.length})*\n`;
        for (let i = 0; i < akunPayg.length; i++) {
            const a = akunPayg[i];
            const perJam = a.hargaPerJam || Math.ceil(CONFIG.HARGA_PER_HARI_PER_IP * (a.iplimit || CONFIG.MAX_IP_LIMIT) / 24);
            const sisaJam = Math.floor(saldo / perJam);
            const identifier = a.username || a.password || '-';
            infoText += `┣ ${i + 1}. *${(a.serviceType || '').toUpperCase()}* | ${identifier}\n`;
            infoText += `┃    🌐 Server: ${a.serverName || '-'}\n`;
            infoText += `┃    ⏱️ Tarif: ${formatRp(perJam)}/jam\n`;
        }
    }

    if (akunBiasa.length > 0) {
        infoText += `\n📦 *AKUN BIASA (${akunBiasa.length})*\n`;
        for (let i = 0; i < akunBiasa.length; i++) {
            const a = akunBiasa[i];
            const identifier = a.username || a.password || '-';
            const isTrial = a.isTrial ? ' *(Trial)*' : '';
            infoText += `┣ ${i + 1}. *${(a.serviceType || '').toUpperCase()}*${isTrial} | ${identifier}\n`;
            infoText += `┃    🌐 Server: ${a.serverName || '-'}\n`;
            infoText += `┃    📅 Expired: ${a.expired || '-'}\n`;
        }
    }

    infoText += `\n📅 ${formatTimestamp()}`;

    // Buat opsi poll: tombol Stop PAYG untuk setiap akun PAYG + Kembali
    const options = [];
    for (const a of akunPayg) {
        const identifier = a.username || a.password || '-';
        options.push(`🛑 Stop PAYG: ${identifier}`);
    }
    // Jika tidak ada akun PAYG, tambahkan opsi info agar poll tetap valid (min 2 opsi)
    if (akunPayg.length === 0) {
        options.push('ℹ️ Lihat Detail Akun');
    }
    options.push('◂ Kembali 🔙');

    await sendPoll(chatId, userId, infoText, options, 'akun_saya_menu', {});
}

// ==================== RIWAYAT TRANSAKSI USER ====================
function buildTxDetailBlock(tx, nomor) {
    let icon = '💳';
    let jenis = tx.type || 'transaksi';
    let isCredit = false;
    if (tx.type === 'topup')                   { icon = '💰'; jenis = 'Topup Saldo';    isCredit = true; }
    else if (tx.type === 'purchase' || tx.type === 'create') { icon = '🛍️'; jenis = 'Beli Akun'; }
    else if (tx.type === 'renew')              { icon = '♻️'; jenis = 'Renew Akun'; }
    else if (tx.type === 'trial')              { icon = '⏱️'; jenis = 'Trial Akun'; }
    else if (tx.type === 'debit')              { icon = '🔻'; jenis = 'Debit'; }
    else if (tx.type === 'credit')             { icon = '🔺'; jenis = 'Kredit';         isCredit = true; }
    else if (tx.type === 'payg_create')        { icon = '⚡'; jenis = 'Aktif PAYG'; }
    else if (tx.type === 'payg_deduct')        { icon = '⏰'; jenis = 'PAYG per Jam'; }
    else if (tx.type === 'payg_delete')        { icon = '🚫'; jenis = 'PAYG Dihapus'; }
    else if (tx.type === 'payg_stop')          { icon = '🛑'; jenis = 'PAYG Berhenti'; }
    else if (tx.type === 'admin_add')          { icon = '✅'; jenis = 'Admin Tambah';   isCredit = true; }
    else if (tx.type === 'admin_reduce')       { icon = '➖'; jenis = 'Admin Kurangi'; }

    const waktu = tx.waktu
        ? new Date(tx.waktu).toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta',
            day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
          })
        : '-';
    const nominal   = tx.amount ? formatRp(tx.amount) : '-';
    const nominalFmt = isCredit ? `+${nominal}` : `-${nominal}`;
    const status    = tx.status === 'success' ? '✅' : tx.status === 'failed' ? '❌' : '⏳';
    const nomorStr  = nomor !== undefined ? `${nomor}. ` : '';
    const txIdStr   = tx.txId ? `\n│   🔖 ID: \`${tx.txId}\`` : '';
    const ketStr    = tx.keterangan ? `\n│   📝 ${tx.keterangan}` : '';

    return `├─────────────────────\n` +
           `│ ${nomorStr}${icon} *${jenis}* ${status}\n` +
           `│   💵 *${nominalFmt}*\n` +
           `│   🕐 ${waktu}` +
           txIdStr + ketStr + `\n`;
}

async function showRiwayatTransaksiUser(chatId, userId, page = 0) {
    const cleanUserId = getCleanUserId(userId);
    const semua = loadTransaksi();
    const txUser = semua.filter(tx =>
        tx.userId === cleanUserId || tx.userId === cleanUserId.toString()
    );

    if (txUser.length === 0) {
        await sendPoll(chatId, userId,
            `${getHeader('📜 RIWAYAT TRANSAKSI')}\n\n❌ Belum ada riwayat transaksi.`,
            ['◂ Kembali 🔙'], 'riwayat_tx_user_menu', { page: 0 });
        return;
    }

    const itemsPerPage = 5;
    const totalPages = Math.ceil(txUser.length / itemsPerPage);
    const startIdx = page * itemsPerPage;
    const endIdx = Math.min(startIdx + itemsPerPage, txUser.length);
    const pageItems = txUser.slice(startIdx, endIdx);

    const nama = await getUserName(cleanUserId);
    const saldo = getSaldo(cleanUserId);

    let totalTopup = 0, totalBelanja = 0;
    for (const tx of txUser) {
        if (tx.type === 'topup') totalTopup += (tx.amount || 0);
        else if (tx.type === 'purchase' || tx.type === 'create' || tx.type === 'renew') totalBelanja += (tx.amount || 0);
    }

    let detail = '';
    for (const tx of pageItems) {
        detail += buildTxDetailBlock(tx);
    }

    const pollText = `${getHeader('📜 RIWAYAT TRANSAKSI')}
╔═════════════════════╗
║  👤 *${nama}*
║  💳 Saldo   : *${formatRp(saldo)}*
║  📊 Total Tx : *${txUser.length} transaksi*
║  🔺 Topup    : *${formatRp(totalTopup)}*
║  🔻 Belanja  : *${formatRp(totalBelanja)}*
╚═════════════════════╝

📋 *Transaksi ${startIdx + 1}–${endIdx} dari ${txUser.length}* _(Hal ${page + 1}/${totalPages})_
╭─────────────────────
${detail}╰─────────────────────`;

    const options = [];
    if (page > 0) options.push('◀️ Sebelumnya');
    if (page < totalPages - 1) options.push('Selanjutnya ▶️');
    options.push('◂ Kembali 🔙');

    await sendPoll(chatId, userId, pollText, options, 'riwayat_tx_user_menu', {
        page, txUser, totalPages, nama, saldo, totalTopup, totalBelanja
    });
}

async function showDashboard(chatId, userId) {
    const stats = getUserStats();
    
    const msg = `${getHeader('📊 *DASHBOARD*')}
╭─────────────────────╮
│ ├ *Total User Bot:* ${stats.jumlahUser}
│ ├ *User Pernah Topup:* ${stats.usersWithTopup}
│ ├ *User Tanpa Topup:* ${stats.jumlahUser - stats.usersWithTopup}
│ ├ *Total Akun:* ${stats.totalAkun}
│ ├ *Total Saldo:* ${formatRp(stats.totalSaldo)}
│ ├ *Total Transaksi:* ${stats.totalTransaksi}
│ ├ *Tx Hari Ini:* ${stats.txHariIni} (${formatRp(stats.totalTxHariIni)})
│ ├ *Server Aktif:* ${Object.keys(SERVERS).length}
│ ├ *Harga:* ${formatHarga()}
╰─────────────────────╯

📅 *Update:* ${formatTimestamp()}`;

    const dashboardOptions = [
    '▸ Lihat Semua User 👥',
    '▸ Lihat Semua Akun User 📦',
    '▸ Kelola Akun Server 🖥️',
    '▸ Riwayat Transaksi 📜',
    '▸ Server Management 🌐',
    '▸ Edit Data Bot ✏️',
    '▸ Kelola Admin 👑',
    '▸ Broadcast Pesan 📢',
    '▸ Backup & Restore 💾',
    '◂ Kembali 🔙'
];
    
    await sendPoll(chatId, userId, msg, dashboardOptions, 'dashboard_menu', {});
}

// ==================== ADMIN MANAGEMENT MENU ====================
async function showAdminManageMenu(chatId, userId) {
    const adminList = getAdminList();
    let listText = '';
    if (adminList.length === 0) {
        listText = '│  _(Belum ada admin)_\n';
    } else {
        adminList.forEach((num, i) => {
            const cleanNum = num.replace(/[^0-9]/g, '');
            // Jika LID, coba tampilkan nomor aslinya dari cache
            let display = '+' + cleanNum;
            if (isLID(cleanNum)) {
                const cached = lidPhoneCache.get(cleanNum);
                display = `LID:${cleanNum}` + (cached ? ` (+${cached})` : ' (nomor belum di-cache)');
            }
            listText += `│  ${i + 1}. ${display}\n`;
        });
    }
    
    const msg = `${getHeader('👑 KELOLA ADMIN')}
╭─────────────────────╮
│ 📋 *Daftar Admin Aktif:*
${listText}╰─────────────────────╯

Pilih aksi:`;

    const options = [
        '➕ Tambah Admin',
        '🗑️ Hapus Admin',
        '◀️ Kembali ke Dashboard'
    ];
    
    await sendPoll(chatId, userId, msg, options, 'admin_manage_menu', {});
}

async function handleTambahAdmin(chatId, userId) {
    processState[userId] = { action: 'input_tambah_admin', waitingForInput: true };
    await client.sendMessage(chatId,
        `👑 *TAMBAH ADMIN BARU*\n\n` +
        `Kirim *nomor WhatsApp* admin baru.\n\n` +
        `Format: *628xxxxxxxxxx* atau *08xxxxxxxxxx*\n\n` +
        `Ketik *cancel* untuk batal`);
}

async function handleHapusAdmin(chatId, userId) {
    const adminList = getAdminList();
    if (adminList.length === 0) {
        await sendAutoDelete(chatId, '❌ Tidak ada admin untuk dihapus.');
        await showAdminManageMenu(chatId, userId);
        return;
    }
    
    const options = adminList.map(num => {
        const cleanNum = num.replace(/[^0-9]/g, '');
        if (isLID(cleanNum)) {
            const cached = lidPhoneCache.get(cleanNum);
            return `🗑️ ${cached ? '+' + cached : 'LID:' + cleanNum}`;
        }
        return `🗑️ +${cleanNum}`;
    });
    options.push('❌ Batal');
    
    await sendPoll(chatId, userId,
        `${getHeader('🗑️ HAPUS ADMIN')}\n\nPilih admin yang ingin dihapus:`,
        options, 'select_admin_to_delete', { adminList });
}

async function processInputTambahAdmin(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'input_tambah_admin') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        delete processState[userId];
        await sendAutoDelete(chatId, '❌ Dibatalkan.');
        await showAdminManageMenu(chatId, userId);
        return true;
    }
    
    // Bersihkan dan normalisasi nomor
    let clean = input.replace(/[^0-9]/g, '');
    if (clean.startsWith('0')) clean = '62' + clean.substring(1);
    if (!clean.startsWith('62') && clean.length >= 9 && !isLID(clean)) clean = '62' + clean;
    
    if (clean.length < 10) {
        await sendAutoDelete(chatId,
            '❌ Nomor tidak valid. Minimal 10 digit.\n' +
            'Contoh: *628123456789* atau *08123456789*\n\n' +
            'Ketik *cancel* untuk batal');
        return false;
    }
    
    delete processState[userId];
    const added = addAdmin(clean);
    
    if (!added) {
        await sendAutoDelete(chatId, `⚠️ Nomor *+${clean}* sudah ada di daftar admin.`);
    } else {
        await client.sendMessage(chatId,
            `✅ *Admin baru berhasil ditambahkan!*\n\n` +
            `📞 Nomor: *+${clean}*\n\n` +
            `_Perubahan langsung aktif tanpa restart._`);
        console.log(`👑 Admin baru ditambahkan: ${clean} oleh ${userId}`);
    }
    
    await showAdminManageMenu(chatId, userId);
    return true;
}

// ==================== BROADCAST FEATURE ====================
async function handleBroadcast(chatId, userId) {
    const allUserIds = getAllUserIds();
    const totalUser = allUserIds.size;

    processState[userId] = { action: 'input_broadcast_message', waitingForInput: true, chatId };

    await client.sendMessage(chatId,
        `${getHeader('📢 BROADCAST PESAN')}\n\n` +
        `📊 *Total penerima:* ${totalUser} user\n\n` +
        `✏️ Kirim pesan yang ingin di-broadcast ke semua user.\n\n` +
        `_Pesan dikirim dengan delay 1 detik per user agar tidak kena ban._\n\n` +
        `Ketik *cancel* untuk batal`);
}

async function processBroadcastMessage(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'input_broadcast_message') return false;

    const input = msg.body?.trim() || '';
    if (input.toLowerCase() === 'cancel') {
        delete processState[userId];
        await sendAutoDelete(chatId, '❌ Broadcast dibatalkan.');
        await showDashboard(chatId, userId);
        return true;
    }

    if (!input || input.length < 3) {
        await sendAutoDelete(chatId, '❌ Pesan terlalu pendek (minimal 3 karakter).');
        return false;
    }

    delete processState[userId];

    const allUserIds = getAllUserIds();
    const userList = [...allUserIds];
    const totalUser = userList.length;

    const statusMsg = await client.sendMessage(chatId,
        `📢 *Memulai broadcast...*\n\n` +
        `📊 Total: *${totalUser} user*\n` +
        `⏳ Mohon tunggu...`);

    let sukses = 0;
    let gagal = 0;

    for (let i = 0; i < userList.length; i++) {
        const targetId = userList[i];

        // Skip newsletter dan grup
        if (targetId.includes('@newsletter') || targetId.includes('@g.us')) {
            gagal++;
            continue;
        }

        // Skip admin sendiri (sudah baca pesan langsung)
        const cleanSelf = getCleanUserId(userId);
        if (targetId === cleanSelf) {
            sukses++;
            continue;
        }

        try {
            const broadcastText = `📢 *BROADCAST*\n\n${input}\n\n_— Admin PX STORE_`;
            const cleanTarget = targetId.replace(/[^0-9]/g, '');
            let terkirim = false;

            // Coba dari cache LID dulu
            const cachedPhone = lidPhoneCache.get(cleanTarget);
            
            // Susun daftar ID yang akan dicoba
            const tryIds = [];
            if (isLID(cleanTarget)) {
                tryIds.push(`${cleanTarget}@lid`);
                if (cachedPhone) tryIds.push(`${cachedPhone}@c.us`);
            } else {
                // Untuk nomor telepon: cari LID di cache dulu
                for (const [lid, phone] of lidPhoneCache.entries()) {
                    if (phone === cleanTarget) { tryIds.push(`${lid}@lid`); break; }
                }
                // Fallback ke @c.us
                tryIds.push(`${cleanTarget}@c.us`);
            }

            for (const waId of tryIds) {
                try {
                    await client.sendMessage(waId, broadcastText);
                    terkirim = true;
                    console.log(`📢 [Broadcast] Terkirim ke ${waId} (${i + 1}/${totalUser})`);
                    break;
                } catch(e2) {
                    // Jika gagal karena "No LID for user", coba resolve LID via getContactById
                    if (e2.message && e2.message.includes('No LID for user') && !isLID(cleanTarget)) {
                        try {
                            const contact = await client.getContactById(`${cleanTarget}@c.us`);
                            if (contact && contact.id && contact.id._serialized) {
                                const serial = contact.id._serialized;
                                // Jika WhatsApp return LID (format numerik panjang @lid)
                                if (serial.includes('@lid')) {
                                    const resolvedLid = serial.replace('@lid', '').replace(/[^0-9]/g, '');
                                    if (resolvedLid && isLID(resolvedLid)) {
                                        cacheLidPhone(resolvedLid, cleanTarget);
                                        try {
                                            await client.sendMessage(`${resolvedLid}@lid`, broadcastText);
                                            terkirim = true;
                                            console.log(`📢 [Broadcast] Terkirim via resolved LID ke ${resolvedLid}@lid (${i + 1}/${totalUser})`);
                                        } catch(e3) {
                                            console.log(`⚠️ [Broadcast] Coba resolved LID gagal: ${e3.message}`);
                                        }
                                    }
                                }
                            }
                        } catch(eContact) {
                            // getContactById gagal, lanjut saja
                        }
                        if (terkirim) break;
                    }
                    console.log(`⚠️ [Broadcast] Coba ${waId} gagal: ${e2.message}`);
                }
                if (terkirim) break;
            }

            if (terkirim) {
                sukses++;
            } else {
                gagal++;
                console.log(`❌ [Broadcast] Semua format gagal untuk ${targetId}`);
            }
        } catch (e) {
            gagal++;
            console.log(`❌ [Broadcast] Gagal ke ${targetId}: ${e.message}`);
        }

        // Delay 1 detik antar pengiriman agar tidak kena rate limit WhatsApp
        if (i < userList.length - 1) {
            await new Promise(r => setTimeout(r, 1000));
        }

        // Update progress setiap 10 user
        if ((i + 1) % 10 === 0 || i === userList.length - 1) {
            try {
                await statusMsg.edit(
                    `📢 *Broadcast berjalan...*\n\n` +
                    `📊 Progress: *${i + 1}/${totalUser}*\n` +
                    `✅ Sukses: ${sukses} | ❌ Gagal: ${gagal}`
                );
            } catch(e) {}
        }
    }

    await client.sendMessage(chatId,
        `${getHeader('✅ BROADCAST SELESAI')}\n\n` +
        `📊 *Hasil Pengiriman:*\n` +
        `├ Total User : ${totalUser}\n` +
        `├ ✅ Sukses  : ${sukses}\n` +
        `└ ❌ Gagal   : ${gagal}\n\n` +
        `📅 Selesai: ${formatTimestamp()}`);

    await showDashboard(chatId, userId);
    return true;
}

// ==================== EDIT DATA BOT MENU (SUB-MENU SYSTEM) ====================
// Menu utama hanya 7 opsi kategori → masing-masing punya sub-menu sendiri
async function showEditDataMenu(chatId, userId) {
    const qrisDinamisIcon = QRIS_DINAMIS_AKTIF ? '🟢' : '🔴';
    const pakasirIcon = PAKASIR_AKTIF ? '🟢' : '🔴';
    const danaIcon    = DANA_AKTIF    ? '🟢' : '🔴';
    const gopayIcon   = GOPAY_AKTIF   ? '🟢' : '🔴';

    const info =
        `${getHeader('⚙️ EDIT DATA BOT')}\n` +
        `╭─────────────────────╮\n` +
        `│ 💰 Harga/hari : Rp ${CONFIG.HARGA_PER_HARI_PER_IP}\n` +
        `│ ⏱️ Trial : ${CONFIG.MAX_TRIAL_MENIT}mnt, ${CONFIG.MAX_TRIAL_PER_USER}x/hr\n` +
        `│ 📷 QRIS Dinamis : ${qrisDinamisIcon}\n` +
        `│ 💳 Pakasir : ${pakasirIcon} ${PAKASIR_AKTIF ? 'Aktif' : 'Nonaktif'}\n` +
        `│ 🔵 DANA    : ${danaIcon} ${DANA_AKTIF ? DANA_NOMOR||'(nomor belum diset)' : 'Nonaktif'}\n` +
        `│ 🟢 GoPay   : ${gopayIcon} ${GOPAY_AKTIF ? GOPAY_NOMOR||'(nomor belum diset)' : 'Nonaktif'}\n` +
        `╰─────────────────────╯\n\n` +
        `Pilih kategori:`;

    await sendPoll(chatId, userId, info, [
        '💰 Harga & Paket',
        '📷 QRIS Dinamis',
        '💳 Pengaturan Pakasir',
        '🔵 Pengaturan DANA',
        '🟢 Pengaturan GoPay',
        '🐙 Data GitHub',
        '◀️ Kembali ke Dashboard'
    ], 'edit_data_menu', {});
}

// ── Sub-menu: Harga & Paket ──────────────────────────────
async function showEditHargaMenu(chatId, userId) {
    const info =
        `${getHeader('💰 HARGA & PAKET')}\n` +
        `╭─────────────────────╮\n` +
        `│ Harga/hari    : Rp ${CONFIG.HARGA_PER_HARI_PER_IP}\n` +
        `│ Harga +IP/bln : Rp ${CONFIG.HARGA_TAMBAH_IP_PER_BULAN}\n` +
        `│ Trial menit   : ${CONFIG.MAX_TRIAL_MENIT} mnt\n` +
        `│ Trial/hari    : ${CONFIG.MAX_TRIAL_PER_USER}x\n` +
        `│ Max IP Limit  : ${CONFIG.MAX_IP_LIMIT} IP\n` +
        `│ Min Topup     : ${formatRp(CONFIG.MIN_TOPUP)}\n` +
        `│ Fee QRIS      : ${CONFIG.QRIS_FEE_PERSEN > 0 ? CONFIG.QRIS_FEE_PERSEN + '%' : 'Tidak aktif'}\n` +
        `│ Quota default : ${CONFIG.DEFAULT_QUOTA === 0 ? '♾️ Unlimited' : CONFIG.DEFAULT_QUOTA + ' GB'}\n` +
        `│ Join Reseller : ${formatRp(BIAYA_DAFTAR_RESELLER)}\n` +
        `╰─────────────────────╯`;
    await sendPoll(chatId, userId, info, [
        '💰 Harga per Hari',
        '🔌 Harga Tambah IP',
        '⏱️ Max Trial (menit)',
        '🎫 Max Trial per Hari',
        '📶 Max IP Limit',
        '💵 Minimal Topup',
        '💸 Fee QRIS (%)',
        '💾 Default Quota',
        '💎 Biaya Join Reseller',
        '◀️ Kembali'
    ], 'edit_harga_menu', {});
}

// ── Sub-menu: QRIS Dinamis ───────────────────────────────
async function showEditQrisMenu(chatId, userId) {
    const status = QRIS_STATIS ? `✅ ${QRIS_STATIS.length} karakter` : `❌ Belum diatur`;
    const onoff  = QRIS_DINAMIS_AKTIF ? '🟢 ON' : '🔴 OFF';
    const info =
        `${getHeader('📷 QRIS DINAMIS')}\n` +
        `╭─────────────────────╮\n` +
        `│ Status   : ${onoff}\n` +
        `│ Merchant : ${CONFIG.MERCHANT_NAME}\n` +
        `│ String   : ${status}\n` +
        `╰─────────────────────╯`;
    await sendPoll(chatId, userId, info, [
        `${QRIS_DINAMIS_AKTIF ? '🔴 Nonaktifkan' : '🟢 Aktifkan'} QRIS Dinamis`,
        '📋 Edit QRIS String',
        '🏪 Nama Merchant',
        '◀️ Kembali'
    ], 'edit_qris_menu', {});
}

// ── Sub-menu: Pakasir ────────────────────────────────────
async function showEditPakasirMenu(chatId, userId) {
    const onoff   = PAKASIR_AKTIF ? '🟢 ON' : '🔴 OFF';
    const apiDisp = PAKASIR_API_KEY ? `✅ ${PAKASIR_API_KEY.substring(0,6)}...` : '❌ Belum diset';
    const info =
        `${getHeader('💳 PENGATURAN PAKASIR')}\n` +
        `╭─────────────────────╮\n` +
        `│ Status   : ${onoff}\n` +
        `│ API Key  : ${apiDisp}\n` +
        `│ Slug     : ${PAKASIR_SLUG || '❌ Belum diset'}\n` +
        `│ Merchant : ${PAKASIR_MERCHANT_NAME || '(pakai MERCHANT_NAME)'}\n` +
        `╰─────────────────────╯`;
    await sendPoll(chatId, userId, info, [
        `${PAKASIR_AKTIF ? '🔴 Nonaktifkan' : '🟢 Aktifkan'} Pakasir`,
        '🔑 Edit API Key',
        '🔗 Edit Slug',
        '🏪 Edit Nama Merchant',
        '◀️ Kembali'
    ], 'edit_pakasir_menu', {});
}

// ── Sub-menu: DANA ───────────────────────────────────────
async function showEditDanaMenu(chatId, userId) {
    const onoff = DANA_AKTIF ? '🟢 ON' : '🔴 OFF';
    const info =
        `${getHeader('🔵 PENGATURAN DANA')}\n` +
        `╭─────────────────────╮\n` +
        `│ Status : ${onoff}\n` +
        `│ Nomor  : ${DANA_NOMOR || '❌ Belum diset'}\n` +
        `│ Nama   : ${DANA_NAMA  || '❌ Belum diset'}\n` +
        `╰─────────────────────╯`;
    await sendPoll(chatId, userId, info, [
        `${DANA_AKTIF ? '🔴 Nonaktifkan' : '🟢 Aktifkan'} DANA`,
        '📱 Edit Nomor DANA',
        '👤 Edit Nama DANA',
        '◀️ Kembali'
    ], 'edit_dana_menu', {});
}

// ── Sub-menu: GoPay ──────────────────────────────────────
async function showEditGopayMenu(chatId, userId) {
    const onoff = GOPAY_AKTIF ? '🟢 ON' : '🔴 OFF';
    const info =
        `${getHeader('🟢 PENGATURAN GOPAY')}\n` +
        `╭─────────────────────╮\n` +
        `│ Status : ${onoff}\n` +
        `│ Nomor  : ${GOPAY_NOMOR || '❌ Belum diset'}\n` +
        `│ Nama   : ${GOPAY_NAMA  || '❌ Belum diset'}\n` +
        `╰─────────────────────╯`;
    await sendPoll(chatId, userId, info, [
        `${GOPAY_AKTIF ? '🔴 Nonaktifkan' : '🟢 Aktifkan'} GoPay`,
        '📱 Edit Nomor GoPay',
        '👤 Edit Nama GoPay',
        '◀️ Kembali'
    ], 'edit_gopay_menu', {});
}

// ==================== EDIT GITHUB DATA ====================
async function showEditGithubMenu(chatId, userId) {
    const ghStatus = GITHUB_TOKEN ? `✅ Terpasang` : `❌ Belum diatur`;
    const ghOwner  = GITHUB_OWNER  || '(belum diset)';
    const ghRepo   = GITHUB_REPO   || 'backup';
    const ghBranch = GITHUB_BRANCH || 'main';

    const text = `${getHeader('🐙 EDIT DATA GITHUB')}
╭─────────────────────╮
│ ├ *Token* : ${ghStatus}
│ ├ *Owner* : ${ghOwner}
│ ├ *Repo*  : ${ghRepo}
│ ├ *Branch*: ${ghBranch}
╰─────────────────────╯

Pilih yang ingin diedit:`;

    const opts = [
        '🔑 GitHub Token',
        '👤 GitHub Owner',
        '📦 GitHub Repo',
        '🌿 GitHub Branch',
        '◀️ Kembali ke Edit Bot'
    ];

    await sendPoll(chatId, userId, text, opts, 'edit_github_menu', {});
}

async function handleEditGithubToken(chatId, userId) {
    processState[userId] = { action: 'edit_github_token', waitingForInput: true };
    const cur = GITHUB_TOKEN ? `✅ Terpasang (${GITHUB_TOKEN.length} karakter)` : '❌ Belum diatur';
    await client.sendMessage(chatId,
        `🔑 *Edit GitHub Token*\n\n` +
        `Status saat ini: ${cur}\n\n` +
        `Kirim GitHub Personal Access Token baru.\n` +
        `_Contoh: ghp_xxxxxxxxxxxxxxxx_\n\n` +
        `Ketik *cancel* untuk batal`);
}

async function handleEditGithubOwner(chatId, userId) {
    processState[userId] = { action: 'edit_github_owner', waitingForInput: true };
    await client.sendMessage(chatId,
        `👤 *Edit GitHub Owner*\n\n` +
        `Saat ini: *${GITHUB_OWNER || '(belum diset)'}*\n\n` +
        `Kirim username/organisasi GitHub.\n` +
        `_Contoh: johndoe_\n\n` +
        `Ketik *cancel* untuk batal`);
}

async function handleEditGithubRepo(chatId, userId) {
    processState[userId] = { action: 'edit_github_repo', waitingForInput: true };
    await client.sendMessage(chatId,
        `📦 *Edit GitHub Repo*\n\n` +
        `Saat ini: *${GITHUB_REPO || 'backup'}*\n\n` +
        `Kirim nama repository GitHub.\n` +
        `_Contoh: backup_\n\n` +
        `Ketik *cancel* untuk batal`);
}

async function handleEditGithubBranch(chatId, userId) {
    processState[userId] = { action: 'edit_github_branch', waitingForInput: true };
    await client.sendMessage(chatId,
        `🌿 *Edit GitHub Branch*\n\n` +
        `Saat ini: *${GITHUB_BRANCH || 'main'}*\n\n` +
        `Kirim nama branch.\n` +
        `_Contoh: main_\n\n` +
        `Ketik *cancel* untuk batal`);
}

async function processEditGithubToken(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_github_token') return false;
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditGithubMenu(chatId, userId);
        return true;
    }
    if (!input || input.length < 10) {
        await sendAutoDelete(chatId, '❌ Token terlalu pendek (minimal 10 karakter)');
        return false;
    }
    GITHUB_TOKEN = input;
    updateEnvValue('GITHUB_TOKEN', input);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *GitHub Token berhasil diupdate!*\n\n🔑 Token: (tersimpan, ${input.length} karakter)\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditGithubMenu(chatId, userId);
    return true;
}

async function processEditGithubOwner(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_github_owner') return false;
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditGithubMenu(chatId, userId);
        return true;
    }
    if (!input || input.length < 2) {
        await sendAutoDelete(chatId, '❌ Owner tidak valid');
        return false;
    }
    GITHUB_OWNER = input;
    updateEnvValue('GITHUB_OWNER', input);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *GitHub Owner berhasil diupdate!*\n\n👤 Owner: *${input}*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditGithubMenu(chatId, userId);
    return true;
}

async function processEditGithubRepo(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_github_repo') return false;
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditGithubMenu(chatId, userId);
        return true;
    }
    if (!input || input.length < 1) {
        await sendAutoDelete(chatId, '❌ Nama repo tidak valid');
        return false;
    }
    GITHUB_REPO = input;
    updateEnvValue('GITHUB_REPO', input);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *GitHub Repo berhasil diupdate!*\n\n📦 Repo: *${input}*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditGithubMenu(chatId, userId);
    return true;
}

async function processEditGithubBranch(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_github_branch') return false;
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditGithubMenu(chatId, userId);
        return true;
    }
    if (!input || input.length < 1) {
        await sendAutoDelete(chatId, '❌ Nama branch tidak valid');
        return false;
    }
    GITHUB_BRANCH = input;
    updateEnvValue('GITHUB_BRANCH', input);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *GitHub Branch berhasil diupdate!*\n\n🌿 Branch: *${input}*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditGithubMenu(chatId, userId);
    return true;
}

// ==================== EDIT DATA BOT HANDLERS ====================
// Edit Harga
async function handleEditHarga(chatId, userId) {
    processState[userId] = { action: 'edit_harga', waitingForInput: true };
    await client.sendMessage(chatId, 
        `💰 *Edit Harga per Hari*\n\n` +
        `Harga saat ini: *Rp ${CONFIG.HARGA_PER_HARI_PER_IP}* /hari\n\n` +
        `Kirim harga baru (contoh: *500*):\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Max Trial (menit)
async function handleEditTrialMenit(chatId, userId) {
    processState[userId] = { action: 'edit_trial_menit', waitingForInput: true };
    await client.sendMessage(chatId, 
        `⏱️ *Edit Max Trial (menit)*\n\n` +
        `Saat ini: *${CONFIG.MAX_TRIAL_MENIT}* menit\n\n` +
        `Kirim durasi baru (contoh: *60*):\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Max Trial per Hari
async function handleEditTrialPerHari(chatId, userId) {
    processState[userId] = { action: 'edit_trial_per_hari', waitingForInput: true };
    await client.sendMessage(chatId, 
        `🎫 *Edit Max Trial per Hari*\n\n` +
        `Saat ini: *${CONFIG.MAX_TRIAL_PER_USER}* x/hari\n\n` +
        `Kirim batas baru (contoh: *3*):\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Max IP Limit
async function handleEditIpLimit(chatId, userId) {
    processState[userId] = { action: 'edit_ip_limit', waitingForInput: true };
    await client.sendMessage(chatId, 
        `🔌 *Edit Max IP Limit*\n\n` +
        `Saat ini: *${CONFIG.MAX_IP_LIMIT}* IP\n\n` +
        `Kirim batas baru (contoh: *3*):\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Minimal Topup
async function handleEditMinTopup(chatId, userId) {
    processState[userId] = { action: 'edit_min_topup', waitingForInput: true };
    await client.sendMessage(chatId, 
        `💵 *Edit Minimal Topup*\n\n` +
        `Saat ini: *${formatRp(CONFIG.MIN_TOPUP)}*\n\n` +
        `Kirim minimal baru (contoh: *20000*):\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Nama Merchant
async function handleEditMerchantName(chatId, userId) {
    processState[userId] = { action: 'edit_merchant_name', waitingForInput: true };
    await client.sendMessage(chatId, 
        `🏪 *Edit Nama Merchant*\n\n` +
        `Saat ini: *${CONFIG.MERCHANT_NAME}*\n\n` +
        `Kirim nama merchant baru:\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Fee QRIS
async function handleEditQrisFee(chatId, userId) {
    processState[userId] = { action: 'edit_qris_fee', waitingForInput: true };
    await client.sendMessage(chatId,
        `💸 *Edit Fee QRIS*\n\n` +
        `Fee saat ini: *${CONFIG.QRIS_FEE_PERSEN > 0 ? CONFIG.QRIS_FEE_PERSEN + '%' : 'Tidak aktif (0)'}*\n\n` +
        `Masukkan persentase fee dalam angka desimal:\n` +
        `• *0* = Tidak ada fee\n` +
        `• *0.7* = 0.7% (standar QRIS)\n` +
        `• *1* = 1%\n\n` +
        `Fee berlaku untuk *QRIS Dinamis* dan *QRIS Pakasir*.\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Default Quota
async function handleEditQuota(chatId, userId) {
    processState[userId] = { action: 'edit_quota', waitingForInput: true };
    const curDisplay = CONFIG.DEFAULT_QUOTA === 0 ? '♾️ Unlimited' : `${CONFIG.DEFAULT_QUOTA} GB`;
    await client.sendMessage(chatId, 
        `💾 *Edit Default Quota*\n\n` +
        `Quota saat ini: *${curDisplay}*\n\n` +
        `Kirim quota baru (contoh: *200*)\n` +
        `Ketik *0* untuk Unlimited (♾️)\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Harga Tambah IP
async function handleEditHargaTambahIp(chatId, userId) {
    processState[userId] = { action: 'edit_harga_tambah_ip', waitingForInput: true };
    await client.sendMessage(chatId,
        `🔌 *Edit Harga Tambah IP*\n\n` +
        `Saat ini: *Rp ${CONFIG.HARGA_TAMBAH_IP_PER_BULAN}/bulan*\n` +
        `≈ *Rp ${getHargaTambahIpPerHari()}/hari* per IP tambahan\n` +
        `≈ *Rp ${getHargaTambahIpPerJam()}/jam* per IP tambahan\n\n` +
        `Kirim harga baru dalam Rupiah per bulan (contoh: *3000*):\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit Biaya Join Reseller
async function handleEditBiayaJoinReseller(chatId, userId) {
    processState[userId] = { action: 'edit_biaya_join_reseller', waitingForInput: true };
    await client.sendMessage(chatId,
        `💎 *Edit Biaya Join Reseller*\n\n` +
        `Biaya saat ini: *${formatRp(BIAYA_DAFTAR_RESELLER)}*\n\n` +
        `Kirim biaya baru dalam Rupiah (contoh: *15000*):\n` +
        `Ketik *cancel* untuk batal`);
}

// Edit QRIS String
async function handleEditQrisString(chatId, userId) {
    processState[userId] = { action: 'edit_qris_string', waitingForInput: true };
    const currentInfo = QRIS_STATIS
        ? `✅ QRIS saat ini:\n_${QRIS_STATIS.substring(0, 60)}..._\n(${QRIS_STATIS.length} karakter)`
        : `❌ QRIS belum diatur`;
    await client.sendMessage(chatId,
        `📋 *Edit QRIS String*\n\n` +
        `${currentInfo}\n\n` +
        `Kirim string QRIS statis baru (teks panjang yang dimulai dengan *000201...*).\n\n` +
        `Ketik *cancel* untuk batal`);
}

// ==================== POLL VOTE HANDLER ====================
client.on('vote_update', async (vote) => {
    if (!isReady) return;
    try {
        const pollMsgId = vote.parentMessage.id._serialized;
        const state = pollState.get(pollMsgId);
        if (!state) return;

        const { userId, chatId, type, options, context } = state;
        
        // ✅ DEKLARASI SEL HANYA SEKALI DI SINI
        const sel = vote.selectedOptions[0]?.name;
        if (!sel) return;

        console.log(`🗳️ Poll [${type}] dari ${userId}: ${sel}`);
        pollState.delete(pollMsgId);
        savePollState(); // Simpan perubahan ke file

        // Hapus pesan poll setelah dipilih (untuk semua orang)
        try {
            const pollMsg = await client.getMessageById(pollMsgId);
            if (pollMsg) await pollMsg.delete(true);
        } catch(e) {
            console.log(`[Poll] Gagal hapus poll: ${e.message}`);
        }

        if (type === 'main_menu') {
    const map = {
        '▸ Create Akun 🚀': () => showCreateModeMenu(chatId, userId),
        '▸ Trial Akun ⏱️': () => showServiceMenuTrial(chatId, userId),
        '▸ Renew Akun ♻️': () => showServiceMenuRenew(chatId, userId),
        '▸ Topup Saldo 💵': () => handleTopup(chatId, userId),
        '▸ Akun Saya 📋': () => showAkunSaya(chatId, userId),
        '▸ Riwayat Transaksi 📜': () => showRiwayatTransaksiUser(chatId, userId),
    };
    
    // Jika ada menu Dashboard untuk admin
    if (map[sel]) {
        await map[sel]();
    } else if (sel === '▸ Dashboard ⚙️') {
        await showDashboard(chatId, userId);
    } else if (sel === '💎 Join Reseller (Diskon 50%)') {
        await showJoinReseller(chatId, userId);
    } else if (sel === '👑 Status Reseller Saya') {
        await showStatusReseller(chatId, userId);
    } else if (sel === '▸ Hubungi Admin 📞') {
        const adminList = getAdminList();
        if (adminList.length > 0) {
            const adminNumber = adminList[0].replace(/[^0-9]/g, '');
            const adminLink = `https://wa.me/${adminNumber}`;
            await client.sendMessage(chatId,
                `📞 *Hubungi Admin*\n\n` +
                `Klik link di bawah untuk langsung chat dengan admin:\n` +
                `👉 ${adminLink}\n\n` +
                `_Atau ketuk nomor admin: *+${adminNumber}*_`
            );
        } else {
            await client.sendMessage(chatId, '⚠️ Admin belum tersedia saat ini. Coba lagi nanti.');
        }
    } else {
        await showMainMenu(chatId, userId);
    }
}

// ==================== TOPUP PILIH METODE ====================
else if (type === 'topup_pilih_metode') {
    const cleanUserId = getCleanUserId(userId);
    if (sel === '❌ Batal') {
        await showMainMenu(chatId, userId);
        return;
    }
    const metodeMap = {
        '📷 QRIS Dinamis': 'qris',
        '💳 QRIS Pakasir': 'pakasir',
        '🔵 DANA': 'dana',
        '🟢 GoPay': 'gopay'
    };
    const metode = metodeMap[sel];
    if (!metode) { await showMainMenu(chatId, userId); return; }
    const userName = await getUserName(cleanUserId);
    const currentSaldo = getSaldo(cleanUserId);
    await mulaiInputTopup(chatId, cleanUserId, metode, userName, currentSaldo);
}

else if (type === 'view_server_detail') {
    
    if (sel === '◂ Kembali') {
        await showServerMenu(chatId, userId);
        return;
    }
    
    const servers = context.servers;
    let selectedServer = null;
    
    for (const s of servers) {
        let icon = '';
        if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        else if (s.type === 'zivpn') icon = '🔥';
        const optionText = `${icon} ${s.name} (${s.type.toUpperCase()})`;
        if (optionText === sel) {
            selectedServer = s;
            break;
        }
    }
    
    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    let typeIcon = '';
    let typeLabel = '';
    if (selectedServer.type === 'ssh') {
        typeIcon = '🔒';
        typeLabel = 'SSH';
    } else if (selectedServer.type === 'xray') {
        typeIcon = '📡';
        typeLabel = 'XRAY (VMess/VLess/Trojan)';
    } else if (selectedServer.type === 'zivpn') {
        typeIcon = '🔥';
        typeLabel = 'ZiVPN';
    }
    
    const detailText = `${getHeader('📡 DETAIL SERVER')}
${typeIcon} *${selectedServer.name}*
━━━━━━━━━━━━━━━━━━━━━
📋 Tipe    : ${typeLabel}
📡 API     : ${selectedServer.apiUrl}
🔑 Auth Key: \`${selectedServer.authKey}\`
🆔 ID      : \`${selectedServer.id}\`
━━━━━━━━━━━━━━━━━━━━━
📅 Waktu: ${formatTimestamp()}`;
    
    await client.sendMessage(chatId, detailText);
    await showServerMenu(chatId, userId);
}

else if (type === 'service_status_select') {
    if (sel === '◂ Kembali') {
        await showServerMenu(chatId, userId);
        return;
    }

    const servers = context.servers;
    let selectedServer = null;

    for (const s of servers) {
        const icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        const optionText = `${icon} ${s.name}`;
        if (optionText === sel) {
            selectedServer = s;
            break;
        }
    }

    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showServerMenu(chatId, userId);
        return;
    }

    const loadingMsg = await client.sendMessage(chatId, `⏳ Mengambil status service dari *${selectedServer.name}*...`);
    await handleViewServiceStatus(chatId, userId, selectedServer, loadingMsg);
}

else if (type === 'server_menu') {
    
    console.log(`📡 Server menu selected: ${sel}`);
    
    if (sel === '▸ Lihat Detail Server 👀') {
        await showServerDetailList(chatId, userId);
    }
    else if (sel === '▸ Status Service Server 🖥️') {
        await showServiceStatusSelect(chatId, userId);
    }
    else if (sel === '▸ Tambah Server ➕') {
        await handleAddServer(chatId, userId);
    }
    else if (sel === '▸ Edit Server ✏️') {
        await showServerEditList(chatId, userId);  // <-- sudah benar
    }
    else if (sel === '▸ Hapus Server 🗑️') {
        await showServerDeleteList(chatId, userId);  // <-- perlu ditambahkan
    }
    else if (sel === '◂ Kembali 🔙') {
        await showDashboard(chatId, userId);
    }
    else {
        await showServerMenu(chatId, userId);
    }
}
        // ==================== DASHBOARD MENU ====================
        else if (type === 'dashboard_menu') {
    const map = {
        '▸ Lihat Semua User 👥': () => showAllUserSaldo(chatId, userId),
        '▸ Lihat Semua Akun User 📦': () => showAllUserAkun(chatId),
        '▸ Kelola Akun Server 🖥️': () => showKelolaAkunServerMenu(chatId, userId),
        '▸ Riwayat Transaksi 📜': () => showRiwayatTransaksi(chatId),
        '▸ Server Management 🌐': () => showServerMenu(chatId, userId),
        '▸ Edit Data Bot ✏️': () => showEditDataMenu(chatId, userId),
        '▸ Kelola Admin 👑': () => showAdminManageMenu(chatId, userId),
        '▸ Broadcast Pesan 📢': () => handleBroadcast(chatId, userId),
        '▸ Backup & Restore 💾': () => showBackupMenu(chatId, userId),
        '◂ Kembali 🔙': () => showMainMenu(chatId, userId),
    };
    if (map[sel]) {
        await map[sel]();
    } else {
        await showDashboard(chatId, userId);
    }
}

else if (type === 'admin_manage_menu') {
    if (sel === '➕ Tambah Admin') {
        await handleTambahAdmin(chatId, userId);
    } else if (sel === '🗑️ Hapus Admin') {
        await handleHapusAdmin(chatId, userId);
    } else if (sel === '◀️ Kembali ke Dashboard') {
        await showDashboard(chatId, userId);
    } else {
        await showAdminManageMenu(chatId, userId);
    }
}

// ==================== BACKUP POLL HANDLERS ====================
else if (type === 'backup_menu') {
    await handleBackupMenuPoll(chatId, userId, sel);
}
else if (type === 'backup_list_nav') {
    await handleBackupListNavPoll(chatId, userId, sel, context);
}
else if (type === 'backup_restore_select') {
    await handleBackupRestoreSelectPoll(chatId, userId, sel, context);
}
else if (type === 'backup_restore_confirm') {
    await handleBackupRestoreConfirmPoll(chatId, userId, sel, context);
}
else if (type === 'backup_delete_select') {
    await handleBackupDeleteSelectPoll(chatId, userId, sel, context);
}
else if (type === 'backup_auto_setup') {
    await handleAutoBackupSetupPoll(chatId, userId, sel);
}

// ==================== RESELLER POLL HANDLERS ====================
else if (type === 'join_reseller_menu') {
    if (sel === '◂ Kembali') {
        await showMainMenu(chatId, userId);
        return;
    }
    if (sel.startsWith('✅ Daftar Reseller')) {
        if (isReseller(userId)) {
            await client.sendMessage(chatId, '✅ Anda sudah terdaftar sebagai Reseller!');
            await showMainMenu(chatId, userId);
            return;
        }
        const saldo = getSaldo(userId);
        if (saldo < BIAYA_DAFTAR_RESELLER) {
            await client.sendMessage(chatId,
                `❌ *Saldo tidak cukup!*\n\n` +
                `💰 *Biaya:* ${formatRp(BIAYA_DAFTAR_RESELLER)}\n` +
                `💳 *Saldo:* ${formatRp(saldo)}\n` +
                `📉 *Kurang:* ${formatRp(BIAYA_DAFTAR_RESELLER - saldo)}\n\n` +
                `Topup saldo terlebih dahulu.`
            );
            await showMainMenu(chatId, userId);
            return;
        }
        kurangiSaldo(userId, BIAYA_DAFTAR_RESELLER);
        const txId = generateTxId();
        daftarReseller(userId, txId);
        simpanTransaksi({
            txId,
            userId,
            userName: await getUserName(userId),
            type: 'reseller_join',
            amount: BIAYA_DAFTAR_RESELLER,
            keterangan: 'Daftar Reseller',
            waktu: new Date().toISOString(),
            status: 'success'
        });
        await client.sendMessage(chatId,
            `🎉 *SELAMAT! Anda kini menjadi Reseller!*\n\n` +
            `👑 *Status:* Reseller Aktif\n` +
            `💸 Diskon 50% berlaku untuk semua transaksi Create & Renew.\n` +
            `💳 *Saldo terpotong:* ${formatRp(BIAYA_DAFTAR_RESELLER)}\n\n` +
            `⚠️ Jaga status aktif dengan rutin bertransaksi minimal 1x per 30 hari.`
        );
        await showMainMenu(chatId, userId);
    }
}

else if (type === 'reseller_status_menu') {
    if (sel === '◂ Kembali ke Menu') {
        await showMainMenu(chatId, userId);
    } else {
        await showStatusReseller(chatId, userId);
    }
}
// ==================== END RESELLER POLL HANDLERS ====================

else if (type === 'select_admin_to_delete') {
    if (sel === '❌ Batal') {
        await showAdminManageMenu(chatId, userId);
        return;
    }
    
    // Cari admin yang dipilih berdasarkan opsi yang ditampilkan
    const adminList = context.adminList;
    let targetNum = null;
    
    for (const num of adminList) {
        const cleanNum = num.replace(/[^0-9]/g, '');
        let expectedOption = '';
        if (isLID(cleanNum)) {
            const cached = lidPhoneCache.get(cleanNum);
            expectedOption = `🗑️ ${cached ? '+' + cached : 'LID:' + cleanNum}`;
        } else {
            expectedOption = `🗑️ +${cleanNum}`;
        }
        if (expectedOption === sel) {
            targetNum = cleanNum;
            break;
        }
    }
    
    if (!targetNum) {
        await sendAutoDelete(chatId, '❌ Admin tidak ditemukan.');
        await showAdminManageMenu(chatId, userId);
        return;
    }
    
    // Cegah admin hapus dirinya sendiri
    const selfClean = getCleanUserId(userId).replace(/[^0-9]/g, '');
    const selfPhone = await getPhoneNumberFromId(userId);
    if (targetNum === selfClean || targetNum === selfPhone.replace(/[^0-9]/g, '')) {
        await sendAutoDelete(chatId, '❌ Anda tidak dapat menghapus diri sendiri dari daftar admin.');
        await showAdminManageMenu(chatId, userId);
        return;
    }
    
    const removed = removeAdmin(targetNum);
    if (removed) {
        const display = isLID(targetNum) ? `LID:${targetNum}` : `+${targetNum}`;
        await client.sendMessage(chatId, `✅ *Admin berhasil dihapus!*\n\n📞 Nomor: *${display}*\n\n_Perubahan langsung aktif._`);
        console.log(`👑 Admin dihapus: ${targetNum} oleh ${userId}`);
    } else {
        await sendAutoDelete(chatId, `❌ Admin tidak ditemukan di daftar.`);
    }
    await showAdminManageMenu(chatId, userId);
}

// ==================== EDIT DATA MENU — ROUTING KE SUB-MENU ====================
else if (type === 'edit_data_menu') {
    if (sel === '💰 Harga & Paket')          await showEditHargaMenu(chatId, userId);
    else if (sel === '📷 QRIS Dinamis')       await showEditQrisMenu(chatId, userId);
    else if (sel === '💳 Pengaturan Pakasir') await showEditPakasirMenu(chatId, userId);
    else if (sel === '🔵 Pengaturan DANA')    await showEditDanaMenu(chatId, userId);
    else if (sel === '🟢 Pengaturan GoPay')   await showEditGopayMenu(chatId, userId);
    else if (sel === '🐙 Data GitHub')        await showEditGithubMenu(chatId, userId);
    else if (sel === '◀️ Kembali ke Dashboard') await showDashboard(chatId, userId);
    else await showEditDataMenu(chatId, userId);
}

// ==================== SUB-MENU: HARGA & PAKET ====================
else if (type === 'edit_harga_menu') {
    if (!(await isAdminAsync(userId))) return;
    if (sel === '💰 Harga per Hari')      await handleEditHarga(chatId, userId);
    else if (sel === '🔌 Harga Tambah IP')  await handleEditHargaTambahIp(chatId, userId);
    else if (sel === '⏱️ Max Trial (menit)') await handleEditTrialMenit(chatId, userId);
    else if (sel === '🎫 Max Trial per Hari') await handleEditTrialPerHari(chatId, userId);
    else if (sel === '📶 Max IP Limit')    await handleEditIpLimit(chatId, userId);
    else if (sel === '💵 Minimal Topup')   await handleEditMinTopup(chatId, userId);
    else if (sel === '💸 Fee QRIS (%)')    await handleEditQrisFee(chatId, userId);
    else if (sel === '💾 Default Quota')   await handleEditQuota(chatId, userId);
    else if (sel === '💎 Biaya Join Reseller') await handleEditBiayaJoinReseller(chatId, userId);
    else await showEditDataMenu(chatId, userId); // ◀️ Kembali atau tidak dikenal
}

// ==================== SUB-MENU: QRIS DINAMIS ====================
else if (type === 'edit_qris_menu') {
    if (!(await isAdminAsync(userId))) return;
    if (sel.includes('Aktifkan') || sel.includes('Nonaktifkan')) {
        QRIS_DINAMIS_AKTIF = !QRIS_DINAMIS_AKTIF;
        updateEnvValue('QRIS_DINAMIS_AKTIF', QRIS_DINAMIS_AKTIF.toString());
        await sendAutoDelete(chatId, `✅ QRIS Dinamis: *${QRIS_DINAMIS_AKTIF ? '🟢 ON' : '🔴 OFF'}*\n\n_Perubahan langsung aktif._`);
        await showEditQrisMenu(chatId, userId);
    } else if (sel === '📋 Edit QRIS String') {
        await handleEditQrisString(chatId, userId);
    } else if (sel === '🏪 Nama Merchant') {
        await handleEditMerchantName(chatId, userId);
    } else {
        await showEditDataMenu(chatId, userId);
    }
}

// ==================== SUB-MENU: PAKASIR ====================
else if (type === 'edit_pakasir_menu') {
    if (!(await isAdminAsync(userId))) return;
    if (sel.includes('Aktifkan') || sel.includes('Nonaktifkan')) {
        PAKASIR_AKTIF = !PAKASIR_AKTIF;
        updateEnvValue('PAKASIR_AKTIF', PAKASIR_AKTIF.toString());
        await sendAutoDelete(chatId, `✅ Pakasir: *${PAKASIR_AKTIF ? '🟢 ON' : '🔴 OFF'}*\n\n_Perubahan langsung aktif._`);
        await showEditPakasirMenu(chatId, userId);
    } else if (sel === '🔑 Edit API Key') {
        processState[userId] = { action: 'edit_pakasir_apikey', waitingForInput: true };
        const cur = PAKASIR_API_KEY ? `✅ ${PAKASIR_API_KEY.substring(0,6)}...` : '❌ Belum diset';
        await client.sendMessage(chatId, `🔑 *Edit Pakasir API Key*\n\nSaat ini: ${cur}\n\nKirim API Key Pakasir baru.\nKetik *cancel* untuk batal`);
    } else if (sel === '🔗 Edit Slug') {
        processState[userId] = { action: 'edit_pakasir_slug', waitingForInput: true };
        await client.sendMessage(chatId, `🔗 *Edit Pakasir Slug*\n\nSaat ini: *${PAKASIR_SLUG || '(belum diset)'}*\n\nKirim slug proyek Pakasir.\nKetik *cancel* untuk batal`);
    } else if (sel === '🏪 Edit Nama Merchant') {
        processState[userId] = { action: 'edit_pakasir_merchant', waitingForInput: true };
        await client.sendMessage(chatId, `🏪 *Edit Nama Merchant Pakasir*\n\nSaat ini: *${PAKASIR_MERCHANT_NAME || '(sama dgn MERCHANT_NAME)'}*\n\nKirim nama merchant. Ketik *cancel* untuk batal`);
    } else {
        await showEditDataMenu(chatId, userId);
    }
}

// ==================== SUB-MENU: DANA ====================
else if (type === 'edit_dana_menu') {
    if (!(await isAdminAsync(userId))) return;
    if (sel.includes('Aktifkan') || sel.includes('Nonaktifkan')) {
        DANA_AKTIF = !DANA_AKTIF;
        updateEnvValue('DANA_AKTIF', DANA_AKTIF.toString());
        await sendAutoDelete(chatId, `✅ DANA: *${DANA_AKTIF ? '🟢 ON' : '🔴 OFF'}*\n\n_Perubahan langsung aktif._`);
        await showEditDanaMenu(chatId, userId);
    } else if (sel === '📱 Edit Nomor DANA') {
        processState[userId] = { action: 'edit_dana_nomor', waitingForInput: true };
        await client.sendMessage(chatId, `📱 *Edit Nomor DANA*\n\nSaat ini: *${DANA_NOMOR || '(belum diset)'}*\n\nKirim nomor HP DANA (contoh: *08123456789*).\nKetik *cancel* untuk batal`);
    } else if (sel === '👤 Edit Nama DANA') {
        processState[userId] = { action: 'edit_dana_nama', waitingForInput: true };
        await client.sendMessage(chatId, `👤 *Edit Nama Pemilik DANA*\n\nSaat ini: *${DANA_NAMA || '(belum diset)'}*\n\nKirim nama pemilik akun DANA.\nKetik *cancel* untuk batal`);
    } else {
        await showEditDataMenu(chatId, userId);
    }
}

// ==================== SUB-MENU: GOPAY ====================
else if (type === 'edit_gopay_menu') {
    if (!(await isAdminAsync(userId))) return;
    if (sel.includes('Aktifkan') || sel.includes('Nonaktifkan')) {
        GOPAY_AKTIF = !GOPAY_AKTIF;
        updateEnvValue('GOPAY_AKTIF', GOPAY_AKTIF.toString());
        await sendAutoDelete(chatId, `✅ GoPay: *${GOPAY_AKTIF ? '🟢 ON' : '🔴 OFF'}*\n\n_Perubahan langsung aktif._`);
        await showEditGopayMenu(chatId, userId);
    } else if (sel === '📱 Edit Nomor GoPay') {
        processState[userId] = { action: 'edit_gopay_nomor', waitingForInput: true };
        await client.sendMessage(chatId, `📱 *Edit Nomor GoPay*\n\nSaat ini: *${GOPAY_NOMOR || '(belum diset)'}*\n\nKirim nomor HP GoPay (contoh: *08123456789*).\nKetik *cancel* untuk batal`);
    } else if (sel === '👤 Edit Nama GoPay') {
        processState[userId] = { action: 'edit_gopay_nama', waitingForInput: true };
        await client.sendMessage(chatId, `👤 *Edit Nama Pemilik GoPay*\n\nSaat ini: *${GOPAY_NAMA || '(belum diset)'}*\n\nKirim nama pemilik akun GoPay.\nKetik *cancel* untuk batal`);
    } else {
        await showEditDataMenu(chatId, userId);
    }
}

// ==================== EDIT GITHUB MENU POLL HANDLER ====================
else if (type === 'edit_github_menu') {
    if (!(await isAdminAsync(userId))) return;
    if (sel === '🔑 GitHub Token') {
        await handleEditGithubToken(chatId, userId);
    } else if (sel === '👤 GitHub Owner') {
        await handleEditGithubOwner(chatId, userId);
    } else if (sel === '📦 GitHub Repo') {
        await handleEditGithubRepo(chatId, userId);
    } else if (sel === '🌿 GitHub Branch') {
        await handleEditGithubBranch(chatId, userId);
    } else if (sel === '◀️ Kembali ke Edit Bot') {
        await showEditDataMenu(chatId, userId);
    } else {
        await showEditGithubMenu(chatId, userId);
    }
}
        // ==================== KELOLA AKUN SERVER MENU ====================
        else if (type === 'kelola_akun_server_menu') {
    const map = {
        '▸ List Akun per Server 📋': () => showSelectServerForList(chatId, userId),
        '▸ Detail Akun per Server 🔍': () => showSelectServerForDetail(chatId, userId),
        '▸ Delete Akun per Server 🗑️': () => showSelectServerForDelete(chatId, userId),
        '▸ Lock Akun per Server 🔐': () => showSelectServerForLock(chatId, userId, 'lock'),
        '▸ Unlock Akun per Server 🔓': () => showSelectServerForLock(chatId, userId, 'unlock'),
        '◂ Kembali ke Dashboard 🔙': () => showDashboard(chatId, userId),
    };
    if (map[sel]) await map[sel]();
    else await showKelolaAkunServerMenu(chatId, userId);
}

        // ==================== CREATE MODE SELECT ====================
        else if (type === 'create_mode_select') {
            if (sel === '◂ Kembali') {
                await showMainMenu(chatId, userId);
            } else if (sel === '📦 Create Biasa') {
                await showServiceMenuCreate(chatId, userId);
            } else if (sel === '⚡ Pay As You Go (PAYG)') {
                await showServiceMenuPayg(chatId, userId);
            } else {
                await showCreateModeMenu(chatId, userId);
            }
        }
        // ==================== SERVICE SELECT PAYG ====================
        else if (type === 'service_select_payg') {
            const svcMap = {
                '▸ SSH': 'ssh', '▸ Trojan': 'trojan',
                '▸ VLess': 'vless', '▸ VMess': 'vmess', '▸ ZiVPN': 'zivpn'
            };
            if (sel === '◂ Kembali') {
                await showCreateModeMenu(chatId, userId);
                return;
            }
            const svc = svcMap[sel];
            if (svc) await handleCreatePayg(chatId, userId, svc);
        }
        // ==================== PAYG CONFIRM ====================
        else if (type === 'payg_confirm') {
            const { serviceType, server, data } = context;
            if (sel === '❌ Batal') {
                await sendAutoDelete(chatId, '❌ Pembuatan akun PAYG dibatalkan.');
                delete processState[userId];
                await showMainMenu(chatId, userId);
            } else if (sel === '✅ Ya, Aktifkan PAYG') {
                await eksekusiCreatePayg(chatId, userId, serviceType, server, data);
            }
        }
        // ==================== CREATE IP SELECT ====================
        else if (type === 'create_ip_select') {
            const { serviceType, server, data } = context;
            if (sel === '❌ Batal') {
                await sendAutoDelete(chatId, '❌ Pembuatan akun dibatalkan.');
                delete processState[userId];
                await showMainMenu(chatId, userId);
                return;
            }

            let iplimit = null;
            if (sel === '1️⃣ 1 IP') iplimit = 1;
            else if (sel === '2️⃣ 2 IP') iplimit = 2;
            else if (sel === '📝 Custom IP') {
                // Minta user input manual
                processState[userId] = {
                    action: 'create_step_custom_ip',
                    serviceType, server, data: { ...data },
                    waitingForInput: true
                };
                await sendAutoDelete(chatId,
                    `📝 *Masukkan jumlah IP/devices:*\n\n` +
                    `ℹ️ Harga tambah: +Rp ${getHargaTambahIpPerHari()}/hari per IP tambahan\n` +
                    `Contoh: *3*\n\nKetik *cancel* untuk batal`);
                return;
            }

            if (iplimit) {
                data.iplimit = iplimit;
                const days = data.days;
                // Harga: base per IP + tambah IP per hari jika > 1
                const totalHarga = hitungHarga(days, iplimit);
                data.totalHarga = totalHarga;

                processState[userId] = {
                    action: 'create_step_iplimit',
                    serviceType, server, data: { ...data }, waitingForInput: false
                };

                // Lanjut ke password atau konfirmasi (ZiVPN langsung konfirmasi)
                if (serviceType === 'zivpn') {
                    const confirmText = `${getHeader('💳 KONFIRMASI PEMBAYARAN')}
╭──────────────────╮
│ 📋 *Ringkasan Akun ZiVPN*
│ ├ 🔐 Password: ${data.username}
│ ├ 📅 Durasi: ${days} hari
│ ├ 🔗 IP Limit: ${iplimit} IP
│ └ 💰 Total Harga: ${formatRp(totalHarga)}
╰──────────────────╯

💰 *Saldo Anda:* ${formatRp(getSaldo(userId))}

Lanjutkan pembuatan akun?`;
                    await sendPoll(chatId, userId, confirmText, ['✅ Ya, Lanjutkan', '❌ Batal'], 'create_confirm', {
                        serviceType, server,
                        parsed: { password: data.username, days, iplimit },
                        totalHarga
                    });
                } else {
                    // Lanjut ke step password — tampilkan sebagai poll
                    processState[userId] = {
                        action: 'create_step_password',
                        serviceType, server, step: 3, data: { ...data, totalHarga }, waitingForInput: false
                    };
                    await sendPoll(chatId, userId,
                        `✅ IP Limit: *${iplimit} IP*\n💰 Total: *${formatRp(totalHarga)}*\n\n` +
                        `📝 *Langkah 3/4: Pilih Password*\n\n` +
                        `🎲 *Random* — dibuat otomatis\n` +
                        `✏️ *Custom* — ketik sendiri\n\n` +
                        `Pilih salah satu:`,
                        ['🎲 Password Random', '✏️ Ketik Sendiri', '❌ Batal'],
                        'password_choice',
                        { serviceType, server, data: { ...data, totalHarga } }
                    );
                }
            }
        }
        // ==================== RENEW IP SELECT ====================
        else if (type === 'renew_ip_select') {
            const { serviceType, server, data } = context;
            if (sel === '❌ Batal') {
                await sendAutoDelete(chatId, '❌ Perpanjangan dibatalkan.');
                delete processState[userId];
                await showMainMenu(chatId, userId);
                return;
            }

            let iplimit = null;
            if (sel === '1️⃣ 1 IP') iplimit = 1;
            else if (sel === '2️⃣ 2 IP') iplimit = 2;
            else if (sel === '📝 Custom IP') {
                processState[userId] = {
                    action: 'renew_step_custom_ip',
                    serviceType, server, data: { ...data }, waitingForInput: true
                };
                const isAdminRenewPrompt = await isAdminAsync(userId);
                await sendAutoDelete(chatId,
                    `📝 *Masukkan jumlah IP/devices:*\n\n` +
                    `ℹ️ Harga tambah: +Rp ${getHargaTambahIpPerHari()}/hari per IP tambahan\n` +
                    `Contoh: *3*\n\nKetik *cancel* untuk batal`);
                return;
            }

            if (iplimit) {
                const days = data.days;
                const totalHarga = hitungHarga(days, iplimit);
                data.iplimit = iplimit;
                data.totalHarga = totalHarga;

                const confirmText = `${getHeader('💳 KONFIRMASI RENEW')}
╭───────────────────╮
│ 📋 *Ringkasan Perpanjangan*
│ ├ ${serviceType === 'zivpn' ? '🔐 Password' : '👤 Username'}: ${data.target}
│ ├ 📅 Tambah: +${days} hari
│ ├ 🔗 IP Limit: ${iplimit} IP
│ └ 💰 Total Harga: ${formatRp(totalHarga)}
╰───────────────────╯

💰 *Saldo Anda:* ${formatRp(getSaldo(userId))}

Lanjutkan perpanjangan akun?`;

                await sendPoll(chatId, userId, confirmText, ['✅ Ya, Lanjutkan', '❌ Batal'], 'renew_confirm', {
                    serviceType, server,
                    parsed: { target: data.target, days, iplimit },
                    totalHarga
                });
            }
        }
        // ==================== PAYG IP SELECT ====================
        else if (type === 'payg_ip_select') {
            const { serviceType, server, data } = context;
            if (sel === '❌ Batal') {
                await sendAutoDelete(chatId, '❌ Pembuatan akun PAYG dibatalkan.');
                delete processState[userId];
                await showMainMenu(chatId, userId);
                return;
            }

            let iplimit = null;
            if (sel === '1️⃣ 1 IP') iplimit = 1;
            else if (sel === '2️⃣ 2 IP') iplimit = 2;
            else if (sel === '📝 Custom IP') {
                processState[userId] = {
                    action: 'payg_step_custom_ip',
                    serviceType, server, data: { ...data }, waitingForInput: true
                };
                const isAdminPaygPrompt = await isAdminAsync(userId);
                await sendAutoDelete(chatId,
                    `📝 *Masukkan jumlah IP/devices:*\n\n` +
                    `ℹ️ Harga tambah PAYG: +Rp ${getHargaTambahIpPerJam()}/jam per IP tambahan\n` +
                    `Contoh: *3*\n\nKetik *cancel* untuk batal`);
                return;
            }

            if (iplimit) {
                data.iplimit = iplimit;
                const perJamFinal = hitungPerJamPayg(iplimit);

                let ringkasan = '';
                if (serviceType === 'zivpn') {
                    ringkasan = `🔐 Password: ${data.password}\n│ ├ 🔗 IP Limit: ${iplimit} IP`;
                } else if (serviceType === 'ssh') {
                    ringkasan = `👤 Username: ${data.username}\n│ ├ 🔑 Password: ${data.password}\n│ ├ 🔗 IP Limit: ${iplimit} IP`;
                } else {
                    ringkasan = `👤 Username: ${data.username}\n│ ├ 🔑 Password: ${data.password}\n│ ├ 🔗 IP Limit: ${iplimit} IP\n│ ├ 💾 Quota: ${CONFIG.DEFAULT_QUOTA === 0 ? "♾️ Unlimited" : CONFIG.DEFAULT_QUOTA + " GB"}`;
                }

                const confirmText = `${getHeader('⚡ KONFIRMASI PAYG')}
╭───────────────────╮
│ 📋 *${serviceType.toUpperCase()} Pay As You Go*
│ ├ ${ringkasan}
│ ├ ⏱️ Tarif: ${formatRp(perJamFinal)}/jam
│ └ 🌐 Server: ${server.name}
╰───────────────────╯

💳 *Saldo:* ${formatRp(getSaldo(userId))}
⚠️ Akun aktif selama saldo mencukupi

Lanjutkan?`;
                await sendPoll(chatId, userId, confirmText,
                    ['✅ Ya, Aktifkan PAYG', '❌ Batal'],
                    'payg_confirm',
                    { serviceType, server, data: { ...data, iplimit, perJamFinal } });
            }
        }
        // ==================== SERVICE SELECT CREATE ====================
        else if (type === 'service_select_create') {
            const svcMap = { 
                '▸ SSH': 'ssh', 
                '▸ Trojan': 'trojan', 
                '▸ VLess': 'vless', 
                '▸ VMess': 'vmess', 
                '▸ ZiVPN': 'zivpn' 
            };
            if (sel === '◂ Kembali') { 
                await showMainMenu(chatId, userId); 
                return; 
            }
            const svc = svcMap[sel];
            if (svc) await handleCreate(chatId, userId, svc);
        }
        // ==================== SERVICE SELECT TRIAL ====================
        else if (type === 'service_select_trial') {
            const svcMap = { 
                '▸ SSH': 'ssh', 
                '▸ Trojan': 'trojan', 
                '▸ VLess': 'vless', 
                '▸ VMess': 'vmess', 
                '▸ ZiVPN': 'zivpn' 
            };
            if (sel === '◂ Kembali') { 
                await showMainMenu(chatId, userId); 
                return; 
            }
            const svc = svcMap[sel];
            if (svc) await handleTrial(chatId, userId, svc);
        }
        // ==================== SERVICE SELECT RENEW ====================
        else if (type === 'service_select_renew') {
            const svcMap = { 
                '▸ SSH': 'ssh', 
                '▸ Trojan': 'trojan', 
                '▸ VLess': 'vless', 
                '▸ VMess': 'vmess', 
                '▸ ZiVPN': 'zivpn' 
            };
            if (sel === '◂ Kembali') { 
                await showMainMenu(chatId, userId); 
                return; 
            }
            const svc = svcMap[sel];
            if (svc) await handleRenew(chatId, userId, svc);
        }
        // ==================== SERVER SELECT ====================
        else if (type === 'server_select') {
    // Ambil pilihan dari polling
    
    console.log(`📡 Server select: ${sel}`);
    
    // Handle Batal - PERBAIKI INI
    if (sel === '❌ Batal') {
        console.log(`❌ User ${userId} membatalkan pilihan server`);
        
        // Resolve promise dengan null
        if (serverSelState[userId] && serverSelState[userId].resolve) {
            clearTimeout(serverSelState[userId].timeout);
            serverSelState[userId].resolve(null);
            delete serverSelState[userId];
        }
        
        // Kirim pesan konfirmasi batal
        await sendAutoDelete(chatId, '❌ Pemilihan server dibatalkan.');
        
        // Kembali ke menu sebelumnya
        await showMainMenu(chatId, userId);
        return;
    }
    
    // Cari server yang dipilih
    const servers = context.servers;
    let selectedServer = null;
    
    // Cocokkan dengan opsi yang ada (tanpa tambahan teks)
    for (let i = 0; i < servers.length; i++) {
        const s = servers[i];
        let icon = '';
        if (s.type === 'zivpn') icon = '🔥';
        else if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        
        // Format opsi yang dikirim
        const optionText = `${icon} ${s.name}`;
        
        if (optionText === sel) {
            selectedServer = s;
            break;
        }
    }
    
    if (selectedServer) {
        console.log(`✅ Server dipilih: ${selectedServer.name}`);
        
        if (serverSelState[userId] && serverSelState[userId].resolve) {
            clearTimeout(serverSelState[userId].timeout);
            serverSelState[userId].resolve(selectedServer);
            delete serverSelState[userId];
        }
    } else {
        console.log(`❌ Server tidak ditemukan untuk pilihan: ${sel}`);
        
        if (serverSelState[userId] && serverSelState[userId].resolve) {
            clearTimeout(serverSelState[userId].timeout);
            serverSelState[userId].resolve(null);
            delete serverSelState[userId];
        }
        
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan. Silakan coba lagi.');
        await showMainMenu(chatId, userId);
    }
}
        // ==================== PASSWORD CHOICE POLL (Create Akun) ====================
        else if (type === 'password_choice') {
    const { serviceType, server, data } = context;
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Pembuatan akun dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return;
    }
    if (sel === '🎲 Password Random') {
        const password = Math.random().toString(36).substring(2, 12);
        data.password = password;
        // Langsung buat konfirmasi
        const days = data.days;
        const iplimit = data.iplimit || CONFIG.MAX_IP_LIMIT;
        const totalHarga = data.totalHarga || hitungHarga(days, iplimit, server);
        let ringkasan = '';
        if (serviceType === 'ssh') {
            ringkasan = `🔐 Username: ${data.username}\n🔑 Password: ${password}\n📅 Durasi: ${days} hari\n🔗 IP Limit: ${iplimit} IP`;
        } else {
            const quotaDisplay = CONFIG.DEFAULT_QUOTA === 0 ? '♾️ Unlimited' : `${CONFIG.DEFAULT_QUOTA} GB`;
            ringkasan = `🔐 Username: ${data.username}\n🔑 Password: ${password}\n📅 Durasi: ${days} hari\n🔗 IP Limit: ${iplimit} IP\n💾 Quota: ${quotaDisplay}`;
        }
        const confirmText = `${getHeader('💳 KONFIRMASI PEMBAYARAN')}\n╭───────────────────╮\n│ 📋 *Ringkasan Akun ${serviceType.toUpperCase()}*\n│ ├ ${ringkasan}\n│ └ 💰 Total Harga: ${formatRp(totalHarga)}\n╰───────────────────╯\n\n💰 *Saldo Anda:* ${formatRp(getSaldo(userId))}\n\nLanjutkan pembuatan akun?`;
        await sendPoll(chatId, userId, confirmText, ['✅ Ya, Lanjutkan', '❌ Batal'], 'create_confirm', {
            serviceType, server,
            parsed: { username: data.username, password, days, iplimit, quota: CONFIG.DEFAULT_QUOTA },
            totalHarga
        });
    } else if (sel === '✏️ Ketik Sendiri') {
        processState[userId] = {
            action: 'create_step_password',
            serviceType, server, step: 3, data: { ...data }, waitingForInput: true
        };
        await sendAutoDelete(chatId,
            `✏️ *Ketik password Anda:*\n\nMinimal 4 karakter.\nContoh: *mypass123*\n\nKetik *cancel* untuk batal`);
    }
}

        // ==================== PAYG PASSWORD CHOICE POLL ====================
        else if (type === 'payg_password_choice') {
    const { serviceType, server, data } = context;
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Pembuatan akun PAYG dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return;
    }
    if (sel === '🎲 Password Random') {
        const password = Math.random().toString(36).substring(2, 12);
        data.password = password;
        processState[userId] = {
            action: serviceType === 'zivpn' ? 'payg_step_iplimit' : 'payg_step_iplimit',
            serviceType, server, data: { ...data }, waitingForInput: false
        };
        await sendAutoDelete(chatId, `🔑 Password otomatis: *${password}*`);
        await sendIpLimitPoll(chatId, userId, 'payg_ip_select', {
            serviceType, server, data: { ...data }
        });
    } else if (sel === '✏️ Ketik Sendiri') {
        processState[userId] = {
            action: serviceType === 'zivpn' ? 'payg_step_password_only' : 'payg_step_password',
            serviceType, server, data: { ...data }, waitingForInput: true
        };
        await sendAutoDelete(chatId,
            `✏️ *Ketik password Anda:*\n\nMinimal 4 karakter.\nContoh: *mypass123*\n\nKetik *cancel* untuk batal`);
    }
}

        // ==================== CREATE CONFIRM ====================
        else if (type === 'create_confirm') {
    
    console.log(`💰 Create confirm: ${sel} untuk user ${userId}`);
    
    // Ambil data dari context
    const { serviceType, server, parsed, totalHarga } = context;
    
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Pembuatan akun dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return;
    }
    
    if (sel === '✅ Ya, Lanjutkan') {
        // Cek saldo sebelum eksekusi
        const saldoUser = getSaldo(userId);
        if (saldoUser < totalHarga) {
            await sendAutoDelete(chatId,
                `❌ *Saldo tidak cukup!*\n\n` +
                `💰 Harga  : *${formatRp(totalHarga)}*\n` +
                `💳 Saldo  : *${formatRp(saldoUser)}*\n` +
                `📉 Kurang : *${formatRp(totalHarga - saldoUser)}*\n\n` +
                `Silakan topup saldo terlebih dahulu.`);
            delete processState[userId];
            await showMainMenu(chatId, userId);
            return;
        }
        
        // Panggil eksekusiCreate
        await eksekusiCreate(chatId, userId, serviceType, server, parsed, totalHarga);
    }
}
        // ==================== RENEW CONFIRM ====================
        else if (type === 'renew_confirm') {
    
    console.log(`🔄 Renew confirm: ${sel} untuk user ${userId}`);
    
    // Ambil data dari context
    const { serviceType, server, parsed, totalHarga } = context;
    
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Perpanjangan akun dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return;
    }
    
    if (sel === '✅ Ya, Lanjutkan') {
        // Cek saldo sebelum eksekusi
        const saldoUser = getSaldo(userId);
        if (saldoUser < totalHarga) {
            await sendAutoDelete(chatId,
                `❌ *Saldo tidak cukup!*\n\n` +
                `💰 Harga  : *${formatRp(totalHarga)}*\n` +
                `💳 Saldo  : *${formatRp(saldoUser)}*\n` +
                `📉 Kurang : *${formatRp(totalHarga - saldoUser)}*\n\n` +
                `Silakan topup saldo terlebih dahulu.`);
            delete processState[userId];
            await showMainMenu(chatId, userId);
            return;
        }
        
        // Panggil eksekusiRenew
        await eksekusiRenew(chatId, userId, serviceType, server, parsed, totalHarga);
    }
}

// ==================== AKUN SAYA MENU ====================
else if (type === 'akun_saya_menu') {
    if (sel === '◂ Kembali 🔙') {
        await showMainMenu(chatId, userId);
        return;
    }

    // Opsi placeholder saat tidak ada akun PAYG
    if (sel === 'ℹ️ Lihat Detail Akun') {
        await showAkunSaya(chatId, userId);
        return;
    }

    // Cek apakah pilihan adalah berhenti berlangganan PAYG
    if (sel.startsWith('🛑 Stop PAYG: ')) {
        // Cari akun PAYG berdasarkan identifier di teks opsi
        const identifier = sel.replace('🛑 Stop PAYG: ', '').trim();
        const akun = loadAkun();
        const akunUser = akun[userId] || [];
        const targetAkun = akunUser.find(a =>
            a.payAsYouGo && (a.username === identifier || a.password === identifier)
        );

        if (!targetAkun) {
            await sendAutoDelete(chatId, '❌ Akun PAYG tidak ditemukan.');
            await showAkunSaya(chatId, userId);
            return;
        }

        const server = SERVERS[targetAkun.serverId];
        const perJam = targetAkun.hargaPerJam || Math.ceil(CONFIG.HARGA_PER_HARI_PER_IP * (targetAkun.iplimit || CONFIG.MAX_IP_LIMIT) / 24);

        const confirmText = `${getHeader('🛑 BERHENTI BERLANGGANAN PAYG')}
╭───────────────────╮
│ ⚠️ *Konfirmasi Stop PAYG*
│ ├ 🔐 Akun    : ${identifier}
│ ├ 📡 Tipe    : ${(targetAkun.serviceType || '').toUpperCase()}
│ ├ 🌐 Server  : ${targetAkun.serverName || '-'}
│ ├ ⏱️ Tarif   : ${formatRp(perJam)}/jam
│ └ 💳 Saldo   : ${formatRp(getSaldo(userId))}
╰───────────────────╯

⚠️ *Akun akan dihapus permanen dari server!*
Tindakan ini tidak dapat dibatalkan.`;

        await sendPoll(chatId, userId, confirmText,
            ['✅ Ya, Berhenti & Hapus Akun', '❌ Batal'],
            'payg_stop_confirm',
            { targetAkun, server: server || null }
        );
        return;
    }
}

// ==================== PAYG STOP CONFIRM ====================
else if (type === 'payg_stop_confirm') {
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Pembatalan dibatalkan. Akun PAYG masih aktif.');
        await showAkunSaya(chatId, userId);
        return;
    }

    if (sel === '✅ Ya, Berhenti & Hapus Akun') {
        const targetAkun = context.targetAkun;
        const server = context.server;
        const identifier = targetAkun.username || targetAkun.password;

        const loading = await client.sendMessage(chatId, `⏳ Menghapus akun PAYG *${identifier}*...`);

        try {
            // Hapus dari server via API
            let deleteResult = { success: false, message: 'Server tidak ditemukan' };
            if (server) {
                deleteResult = await deleteAkunFromServer(server, targetAkun);
            } else {
                // Coba cari server berdasarkan serverId
                const srv = SERVERS[targetAkun.serverId];
                if (srv) {
                    deleteResult = await deleteAkunFromServer(srv, targetAkun);
                }
            }

            // Hapus dari akun.json lokal regardless API result
            const akun = loadAkun();
            if (akun[userId]) {
                akun[userId] = akun[userId].filter(a =>
                    !(a.payAsYouGo && (a.username === identifier || a.password === identifier))
                );
                saveAkun(akun);
            }

            try { await loading.delete(true); } catch(e) {}

            if (deleteResult && deleteResult.success) {
                const stopUserName = await getUserName(userId);
                const stopSisaSaldo = getSaldo(userId);

                simpanTransaksi({
                    txId: generateTxId(),
                    userId,
                    userName: stopUserName,
                    type: 'payg_stop',
                    amount: 0,
                    keterangan: `User stop PAYG: ${identifier} (${(targetAkun.serviceType || '').toUpperCase()})`,
                    waktu: new Date().toISOString(),
                    status: 'success'
                });

                await client.sendMessage(chatId,
                    `✅ *PAYG BERHASIL DIHENTIKAN!*\n\n` +
                    `🔐 *Akun:* ${identifier}\n` +
                    `📡 *Tipe:* ${(targetAkun.serviceType || '').toUpperCase()}\n` +
                    `🌐 *Server:* ${targetAkun.serverName || '-'}\n` +
                    `🗑️ *Status:* Akun telah dihapus dari server\n\n` +
                    `💳 *Saldo:* ${formatRp(stopSisaSaldo)}`
                );

                // Kirim notif Stop PAYG ke Telegram grup & admin
                try {
                    await kirimNotifikasiStopPayg({
                        userId,
                        userName: stopUserName,
                        serviceType: targetAkun.serviceType || '',
                        identifier,
                        serverName: targetAkun.serverName || '-',
                        sisaSaldo: stopSisaSaldo
                    });
                } catch(e) {}
            } else {
                // API gagal tapi sudah dihapus dari lokal
                const stopUserName = await getUserName(userId);
                const stopSisaSaldo = getSaldo(userId);

                await client.sendMessage(chatId,
                    `⚠️ *PAYG dihentikan (data lokal dihapus)*\n\n` +
                    `🔐 *Akun:* ${identifier}\n` +
                    `⚠️ Gagal hapus dari server: ${deleteResult?.message || 'Unknown error'}\n\n` +
                    `Silakan hapus manual dari dashboard server jika diperlukan.\n` +
                    `💳 *Saldo:* ${formatRp(stopSisaSaldo)}`
                );

                // Tetap kirim notif meski API server gagal
                try {
                    await kirimNotifikasiStopPayg({
                        userId,
                        userName: stopUserName,
                        serviceType: targetAkun.serviceType || '',
                        identifier,
                        serverName: targetAkun.serverName || '-',
                        sisaSaldo: stopSisaSaldo
                    });
                } catch(e) {}
            }

        } catch(err) {
            try { await loading.delete(true); } catch(e) {}
            await sendAutoDelete(chatId, `❌ Error saat menghapus akun: ${err.message}`);
        }

        await showMainMenu(chatId, userId);
    }
}

else if (type === 'select_server_to_edit') {
    
    if (sel === '❌ Batal') {
        await showServerMenu(chatId, userId);
        return;
    }
    
    const servers = context.servers;
    let selectedServer = null;
    
    for (const s of servers) {
        let icon = '';
        if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        else if (s.type === 'zivpn') icon = '🔥';
        const optionText = `${icon} ${s.name} (${s.type.toUpperCase()})`;
        if (optionText === sel) {
            selectedServer = s;
            break;
        }
    }
    
    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    // Simpan server yang dipilih ke state
    processState[userId] = {
        action: 'edit_server_choose_field',
        serverId: selectedServer.id,
        serverName: selectedServer.name,
        serverType: selectedServer.type,
        serverApiUrl: selectedServer.apiUrl,
        serverAuthKey: selectedServer.authKey,
        waitingForInput: false
    };
    
    // Tampilkan pilihan komponen yang ingin diedit
    const editOptions = [
        '📛 Nama Server',
        '🏷️ Tipe Server',
        '🌐 Domain & Port',
        '🔑 Auth Key',
        '💰 Harga per Hari',
        '◂ Kembali ke Menu Server'
    ];
    
    const hargaServerDisplay = selectedServer.hargaPerHari
        ? `Rp ${selectedServer.hargaPerHari}/hari (custom)`
        : `Rp ${CONFIG.HARGA_PER_HARI_PER_IP}/hari (global)`;

    const currentData = `${getHeader(`✏️ EDIT SERVER: ${selectedServer.name}`)}
╭─────────────────╮
│ 📛 Nama    : ${selectedServer.name}
│ 🏷️ Tipe    : ${selectedServer.type.toUpperCase()}
│ 🌐 API     : ${selectedServer.apiUrl}
│ 🔑 Auth Key: \`${selectedServer.authKey}\`
│ 💰 Harga   : ${hargaServerDisplay}
╰─────────────────╯

Pilih komponen yang ingin diedit:`;
    
    await sendPoll(chatId, userId, currentData, editOptions, 'edit_server_choose_field', {});
}

else if (type === 'edit_server_choose_field') {
    
    if (sel === '◂ Kembali ke Menu Server') {
        await showServerMenu(chatId, userId);
        return;
    }
    
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_choose_field') return;
    
    if (sel === '📛 Nama Server') {
        processState[userId] = {
            action: 'edit_server_name',
            serverId: state.serverId,
            waitingForInput: true
        };
        await client.sendMessage(chatId, 
            `✏️ *Edit Nama Server*\n\n` +
            `Nama saat ini: *${state.serverName}*\n\n` +
            `Kirim nama baru:\n` +
            `Ketik *cancel* untuk batal`);
    }
    else if (sel === '🏷️ Tipe Server') {
        processState[userId] = {
            action: 'edit_server_type',
            serverId: state.serverId,
            waitingForInput: true
        };
        await client.sendMessage(chatId, 
            `✏️ *Edit Tipe Server*\n\n` +
            `Tipe saat ini: *${state.serverType.toUpperCase()}*\n\n` +
            `Pilih tipe baru:\n` +
            `1. 🔒 SSH\n` +
            `2. 📡 XRAY (VMess/VLess/Trojan)\n` +
            `3. 🔥 ZiVPN\n\n` +
            `Kirim nomor 1-3:\n` +
            `Ketik *cancel* untuk batal`);
    }
    else if (sel === '🌐 Domain & Port') {
        processState[userId] = {
            action: 'edit_server_domain',
            serverId: state.serverId,
            waitingForInput: true
        };
        // Parse domain dan port dari apiUrl
        const apiUrl = state.serverApiUrl;
        const domainPort = apiUrl.replace('http://', '');
        await client.sendMessage(chatId, 
            `✏️ *Edit Domain & Port*\n\n` +
            `Saat ini: *${domainPort}*\n\n` +
            `Kirim domain dan port baru (contoh: *cloud.peyx.site:8585*):\n` +
            `Ketik *cancel* untuk batal`);
    }
    else if (sel === '🔑 Auth Key') {
        processState[userId] = {
            action: 'edit_server_auth',
            serverId: state.serverId,
            waitingForInput: true
        };
        await client.sendMessage(chatId, 
            `✏️ *Edit Auth Key*\n\n` +
            `Auth Key saat ini: \`${state.serverAuthKey}\`\n\n` +
            `Kirim auth key baru (minimal 5 karakter):\n` +
            `Ketik *cancel* untuk batal`);
    }
    else if (sel === '💰 Harga per Hari') {
        const curServer = SERVERS[state.serverId];
        const curHarga = curServer && curServer.hargaPerHari
            ? curServer.hargaPerHari
            : CONFIG.HARGA_PER_HARI_PER_IP;
        processState[userId] = {
            action: 'edit_server_harga',
            serverId: state.serverId,
            waitingForInput: true
        };
        await client.sendMessage(chatId,
            `💰 *Edit Harga Server: ${state.serverName}*\n\n` +
            `Harga saat ini: *Rp ${curHarga}/hari*\n` +
            `Harga global   : *Rp ${CONFIG.HARGA_PER_HARI_PER_IP}/hari*\n\n` +
            `Kirim harga baru per hari (contoh: *500*)\n` +
            `Ketik *0* untuk reset ke harga global\n` +
            `Ketik *cancel* untuk batal`);
    }
}

else if (type === 'select_server_to_delete') {
    
    if (sel === '❌ Batal') {
        await showServerMenu(chatId, userId);
        return;
    }
    
    const servers = context.servers;
    let selectedServer = null;
    
    for (const s of servers) {
        let icon = '';
        if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        else if (s.type === 'zivpn') icon = '🔥';
        const optionText = `${icon} ${s.name} (${s.type.toUpperCase()})`;
        if (optionText === sel) {
            selectedServer = s;
            break;
        }
    }
    
    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    // Konfirmasi hapus
    await sendPoll(chatId, userId, 
        `⚠️ *KONFIRMASI HAPUS SERVER*\n\n` +
        `Apakah Anda yakin ingin menghapus server *${selectedServer.name}*?\n\n` +
        `🗑️ Tipe: ${selectedServer.type.toUpperCase()}\n` +
        `📡 API: ${selectedServer.apiUrl}\n\n` +
        `⚠️ Tindakan ini tidak dapat dibatalkan!`,
        ['✅ Ya, Hapus', '❌ Tidak, Batal'],
        'confirm_delete_server',
        { serverId: selectedServer.id, serverName: selectedServer.name }
    );
}

else if (type === 'confirm_delete_server') {
    
    if (sel === '❌ Tidak, Batal') {
        await sendAutoDelete(chatId, '❌ Penghapusan dibatalkan.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    if (sel === '✅ Ya, Hapus') {
        const serverId = context.serverId;
        const serverName = context.serverName;
        
        if (SERVERS[serverId]) {
            delete SERVERS[serverId];
            saveServers(SERVERS);
            await sendAutoDelete(chatId, `✅ Server *${serverName}* berhasil dihapus.`);
        } else {
            await sendAutoDelete(chatId, `❌ Server tidak ditemukan.`);
        }
        
        await showServerMenu(chatId, userId);
    }
}

// ==================== SELECT USER FOR SALDO (dari Lihat Semua User) ====================
else if (type === 'select_user_for_saldo_mode') {

    // WhatsApp max 12 opsi poll. 7 user + Next + Prev + Batal = 10 (aman)
    const itemsPerPage = 7;
    let currentPage = context.currentPage || 0;

    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }

    // Helper: load fresh userList dari SEMUA sumber, filter non-user (newsletter dll)
    async function loadFreshUserList() {
        const allUserIds = getAllUserIds();
        const saldoData = loadSaldo();
        const akunData = loadAkun();
        const list = [];
        for (const uid of allUserIds) {
            if (uid && uid.includes('@newsletter')) continue;
            let name = await getUserName(uid);
            if (!name || name === 'User' || name === uid) name = 'Unknown';

            // Resolve nomor HP
            let phone = '';
            const cleanUid = uid.replace(/[^0-9]/g, '');
            if (isLID(cleanUid)) {
                // LID: ambil dari cache dulu, lalu coba resolve
                const cached = lidPhoneCache.get(cleanUid);
                if (cached) {
                    phone = cached;
                } else {
                    try { phone = await getPhoneNumberFromId(uid); } catch(e) { phone = ''; }
                }
            } else {
                // Nomor biasa: pakai digit-nya langsung
                phone = cleanUid;
            }

            list.push({
                userId: uid,
                name: name,
                phone: phone,
                saldo: saldoData[uid] || 0,
                akunCount: akunData[uid] ? akunData[uid].length : 0
            });
        }
        list.sort((a, b) => b.saldo - a.saldo);
        return list;
    }

    // Helper: buat optKey dari data user (konsisten di semua tempat)
    function makeOptKey(user) {
        const shortName = sanitizeForPoll(user.name, 12);
        // Tampilkan 8 digit terakhir nomor, atau '-' jika tidak ada
        const phoneDigits = user.phone ? user.phone.toString().replace(/[^0-9]/g, '') : '';
        const shortPhone = phoneDigits.length >= 4 ? phoneDigits.slice(-8) : (phoneDigits || '-');
        const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
        return `${shortName} (${shortPhone}) | ${saldoShort}`;
    }

    // Helper: kirim poll halaman tertentu dengan try/catch
    async function sendSaldoModePage(page, freshList) {
        const startIdx = page * itemsPerPage;
        const endIdx = Math.min(startIdx + itemsPerPage, freshList.length);
        const options = [];
        const userMap = {};

        for (let i = startIdx; i < endIdx; i++) {
            const user = freshList[i];
            const optKey = makeOptKey(user);
            // Hindari duplikat optKey (WA akan reject jika ada opsi identik)
            let finalKey = optKey;
            let suffix = 1;
            while (userMap[finalKey]) {
                finalKey = `${optKey} #${++suffix}`;
            }
            options.push(finalKey);
            userMap[finalKey] = user;
        }

        if (freshList.length > endIdx) options.push('📄 Next Page ➡️');
        if (page > 0) options.push('◀️ Previous Page');
        options.push('🔍 Cari Nama/Nomor');
        options.push('❌ Batal');

        console.log(`[SaldoPage] Hal ${page+1}, ${options.length} opsi, user ${startIdx+1}-${endIdx} dari ${freshList.length}`);

        const totalPages = Math.ceil(freshList.length / itemsPerPage);
        const headerText = `${getHeader('💰 EDIT SALDO USER')}\n\n📋 Total: *${freshList.length} user* | Hal ${page + 1}/${totalPages}:\n\n`;
        try {
            await sendPoll(chatId, userId, headerText, options, 'select_user_for_saldo_mode', {
                currentPage: page,
                itemsPerPage,
                userMap
            });
        } catch(e) {
            console.error(`[SaldoPage] Gagal kirim poll: ${e.message}`);
            await sendAutoDelete(chatId, `❌ Gagal menampilkan halaman. Coba lagi.`);
        }
    }

    // Handle Cari Nama/Nomor
    if (sel === '🔍 Cari Nama/Nomor' || sel === '🔍 Cari Lagi') {
        processState[userId] = {
            action: 'search_user_saldo',
            waitingForInput: true
        };
        await client.sendMessage(chatId,
            `🔍 *Cari User*\n\n` +
            `Ketik nama atau nomor HP yang ingin dicari:\n` +
            `_(contoh: "budi" atau "08312345")_\n\n` +
            `Ketik *cancel* untuk batal`);
        return;
    }

    // Handle Next Page
    if (sel === '📄 Next Page ➡️') {
        const freshList = await loadFreshUserList();
        const totalPages = Math.ceil(freshList.length / itemsPerPage);
        currentPage++;
        if (currentPage >= totalPages) currentPage = 0;
        await sendSaldoModePage(currentPage, freshList);
        return;
    }

    // Handle Previous Page
    if (sel === '◀️ Previous Page') {
        const freshList = await loadFreshUserList();
        const totalPages = Math.ceil(freshList.length / itemsPerPage);
        currentPage--;
        if (currentPage < 0) currentPage = totalPages - 1;
        await sendSaldoModePage(currentPage, freshList);
        return;
    }

    // Cari user yang dipilih - pakai userMap dari context
    let selectedUser = null;
    if (context.userMap && context.userMap[sel]) {
        selectedUser = context.userMap[sel];
    }

    // Fallback: cari dari data fresh
    if (!selectedUser) {
        const freshList = await loadFreshUserList();
        for (const user of freshList) {
            if (makeOptKey(user) === sel || sel.startsWith(makeOptKey(user).substring(0, 20))) {
                selectedUser = user;
                break;
            }
        }
    }

    if (!selectedUser) {
        await sendAutoDelete(chatId, '❌ Gagal menemukan user yang dipilih.');
        await showDashboard(chatId, userId);
        return;
    }

    // Tampilkan pilihan mode: tambah atau kurang
    const phoneDisplay = selectedUser.phone && selectedUser.phone !== selectedUser.userId
        ? `+${selectedUser.phone.toString().replace(/[^0-9]/g, '')}`
        : selectedUser.userId;
    const confirmText = `${getHeader('💰 EDIT SALDO')}\n\n` +
        `👤 *User:* ${selectedUser.name}\n` +
        `📱 *Nomor:* ${phoneDisplay}\n` +
        `🆔 *ID:* ${selectedUser.userId}\n` +
        `💳 *Saldo Saat Ini:* ${formatRp(selectedUser.saldo)}\n\n` +
        `Pilih aksi:`;

    await sendPoll(chatId, userId, confirmText,
        ['➕ Tambah Saldo', '➖ Kurangi Saldo', '❌ Batal'],
        'select_saldo_action',
        { selectedUser }
    );
}

// ==================== SELECT SALDO ACTION (tambah/kurang setelah pilih user dari list) ====================
else if (type === 'select_saldo_action') {
    const selectedUser = context.selectedUser;

    if (sel === '❌ Batal' || !selectedUser) {
        await showDashboard(chatId, userId);
        return;
    }

    const mode = sel === '➕ Tambah Saldo' ? 'add' : 'reduce';
    const modeText = mode === 'add' ? 'TAMBAH' : 'KURANGI';

    processState[userId] = {
        action: 'input_saldo_amount',
        mode: mode,
        targetUserId: selectedUser.userId,
        targetName: selectedUser.name,
        waitingForInput: true
    };

    await client.sendMessage(chatId,
        `✅ *User Dipilih:* ${selectedUser.name}\n\n` +
        `💰 *${modeText} SALDO*\n\n` +
        `👤 *User:* ${selectedUser.name}\n` +
        `📱 *Nomor:* ${selectedUser.phone && selectedUser.phone !== selectedUser.userId ? '+' + selectedUser.phone.toString().replace(/[^0-9]/g, '') : selectedUser.userId}\n` +
        `🆔 *ID:* ${selectedUser.userId}\n` +
        `💳 *Saldo Saat Ini:* ${formatRp(selectedUser.saldo)}\n\n` +
        `📝 Kirim *nominal* (contoh: *50000*):\n` +
        `Ketik *cancel* untuk batal`);
}

// ==================== SELECT USER FOR SALDO ====================
// ==================== SELECT USER FOR SALDO (TAMBAH/KURANG) ====================
else if (type === 'select_user_for_saldo') {
    
    console.log(`📊 Poll select_user_for_saldo, selected: ${sel}`);
    
    const itemsPerPage = context.itemsPerPage || 10;
    let currentPage = context.currentPage || 0;
    const userList = context.userList;
    const mode = context.mode;
    
    // Handle Batal
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        await showDashboard(chatId, userId);
        return;
    }
    
    // Handle Next Page
    if (sel === '📄 Next Page ➡️') {
        currentPage++;
        if (currentPage >= Math.ceil(userList.length / itemsPerPage)) {
            currentPage = 0;
        }
        
        const startIdx = currentPage * itemsPerPage;
        const endIdx = Math.min(startIdx + itemsPerPage, userList.length);
        const options = [];
        const userMap = {};
        
        for (let i = startIdx; i < endIdx; i++) {
            const user = userList[i];
            const shortName = user.name.length > 15 ? user.name.substring(0, 15) + '..' : user.name;
            const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
            const optKey = `${shortName} | ${saldoShort} | ${user.akunCount}akun`;
            options.push(optKey);
            userMap[optKey] = user;
        }
        
        if (userList.length > itemsPerPage) {
            options.push('📄 Next Page ➡️');
        }
        if (currentPage > 0) {
            options.push('◀️ Previous Page');
        }
        options.push('❌ Batal');
        
        const modeText = mode === 'add' ? 'TAMBAH SALDO' : 'KURANGI SALDO';
        const headerText = `${getHeader(`💰 ${modeText}`)}\n\n📋 Klik pilihan user di bawah ini (Halaman ${currentPage + 1}):\n\n`;
        
        await sendPoll(chatId, userId, headerText, options, 'select_user_for_saldo', {
            mode: mode,
            userList: userList,
            currentPage: currentPage,
            itemsPerPage: itemsPerPage,
            userMap: userMap
        });
        return;
    }
    
    // Handle Previous Page
    if (sel === '◀️ Previous Page') {
        currentPage--;
        if (currentPage < 0) {
            currentPage = Math.ceil(userList.length / itemsPerPage) - 1;
        }
        
        const startIdx = currentPage * itemsPerPage;
        const endIdx = Math.min(startIdx + itemsPerPage, userList.length);
        const options = [];
        const userMap = {};
        
        for (let i = startIdx; i < endIdx; i++) {
            const user = userList[i];
            const shortName = user.name.length > 15 ? user.name.substring(0, 15) + '..' : user.name;
            const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
            const optKey = `${shortName} | ${saldoShort} | ${user.akunCount}akun`;
            options.push(optKey);
            userMap[optKey] = user;
        }
        
        if (userList.length > itemsPerPage) {
            options.push('📄 Next Page ➡️');
        }
        if (currentPage > 0) {
            options.push('◀️ Previous Page');
        }
        options.push('❌ Batal');
        
        const modeText = mode === 'add' ? 'TAMBAH SALDO' : 'KURANGI SALDO';
        const headerText = `${getHeader(`💰 ${modeText}`)}\n\n📋 Klik pilihan user di bawah ini (Halaman ${currentPage + 1}):\n\n`;
        
        await sendPoll(chatId, userId, headerText, options, 'select_user_for_saldo', {
            mode: mode,
            userList: userList,
            currentPage: currentPage,
            itemsPerPage: itemsPerPage,
            userMap: userMap
        });
        return;
    }
    
    // Cari user yang dipilih - pakai userMap dari context jika ada, fallback ke loop
    let selectedUser = null;
    let selectedIndex = -1;
    
    // Cara 1: pakai userMap (lebih akurat, tidak masalah panjang teks)
    if (context.userMap && context.userMap[sel]) {
        selectedUser = context.userMap[sel];
        selectedIndex = userList.findIndex(u => u.userId === selectedUser.userId);
    }
    
    // Cara 2: fallback - loop semua user, coba cocokkan dengan format baru maupun lama
    if (!selectedUser) {
        for (let i = 0; i < userList.length; i++) {
            const user = userList[i];
            // Format baru (pendek)
            const shortName = user.name.length > 15 ? user.name.substring(0, 15) + '..' : user.name;
            const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
            const newFmt = `${shortName} | ${saldoShort} | ${user.akunCount}akun`;
            // Format lama (panjang)
            const longName = user.name.length > 25 ? user.name.substring(0, 25) + '...' : user.name;
            const oldFmt = `👤 ${longName} | 💰 ${formatRp(user.saldo)} | 📦 ${user.akunCount} akun`;
            if (newFmt === sel || oldFmt === sel) {
                selectedUser = user;
                selectedIndex = i;
                break;
            }
        }
    }
    
    if (!selectedUser) {
        await sendAutoDelete(chatId, '❌ Gagal menemukan user yang dipilih.');
        await showDashboard(chatId, userId);
        return;
    }
    
    console.log(`✅ User selected: ${selectedUser.name} (${selectedUser.userId})`);
    
    // Simpan ke state untuk input nominal
    processState[userId] = {
        action: 'input_saldo_amount',
        mode: mode,
        targetUserId: selectedUser.userId,
        targetName: selectedUser.name,
        waitingForInput: true
    };
    
    const modeText = mode === 'add' ? 'TAMBAH' : 'KURANGI';
    await client.sendMessage(chatId, 
        `✅ *User Dipilih:* ${selectedUser.name}\n\n` +
        `💰 *${modeText} SALDO*\n\n` +
        `👤 *User:* ${selectedUser.name}\n` +
        `🆔 *ID:* ${selectedUser.userId}\n` +
        `💳 *Saldo Saat Ini:* ${formatRp(selectedUser.saldo)}\n\n` +
        `📝 Kirim *nominal* (contoh: *50000*):\n` +
        `Ketik *cancel* untuk batal`);
}

// ==================== SELECT SERVER FOR LIST AKUN ====================
else if (type === 'select_server_for_list') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }

    const servers = context.servers;
    let selectedServer = null;
    for (const s of servers) {
        let icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        if (`${icon} ${s.name} (${s.type.toUpperCase()})` === sel) {
            selectedServer = s;
            break;
        }
    }

    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showDashboard(chatId, userId);
        return;
    }

    // Jika server xray dan belum ada serviceType spesifik, minta pilih type
    if (selectedServer.type === 'xray' && !selectedServer.serviceType) {
        await sendPoll(chatId, userId,
            `${getHeader('📋 LIST AKUN - PILIH TYPE')}\n\n` +
            `🌐 Server: *${selectedServer.name}*\n\n` +
            `📡 Pilih tipe protokol XRAY:`,
            ['📦 VMess', '🔷 VLess', '🛡️ Trojan', '❌ Batal'],
            'select_xray_type_for_list',
            { server: selectedServer }
        );
        return;
    }

    await adminListAkunPerServer(chatId, userId, selectedServer);
}

// ==================== SELECT XRAY TYPE FOR LIST ====================
else if (type === 'select_xray_type_for_list') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }

    const server = context.server;
    let xrayType = null;
    if (sel === '📦 VMess') xrayType = 'vmess';
    else if (sel === '🔷 VLess') xrayType = 'vless';
    else if (sel === '🛡️ Trojan') xrayType = 'trojan';

    if (!xrayType) {
        await sendAutoDelete(chatId, '❌ Type tidak valid.');
        await showDashboard(chatId, userId);
        return;
    }

    // Set serviceType sesuai pilihan
    const serverWithType = { ...server, serviceType: xrayType };
    await adminListAkunPerServer(chatId, userId, serverWithType);
}

// ==================== SELECT SERVER FOR DETAIL AKUN ====================
else if (type === 'select_server_for_detail') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }

    const servers = context.servers;
    let selectedServer = null;
    for (const s of servers) {
        let icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        if (`${icon} ${s.name} (${s.type.toUpperCase()})` === sel) {
            selectedServer = s;
            break;
        }
    }

    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showDashboard(chatId, userId);
        return;
    }

    if (selectedServer.type === 'xray' && !selectedServer.serviceType) {
        await sendPoll(chatId, userId,
            `${getHeader('🔍 DETAIL AKUN - PILIH TYPE')}\n\n` +
            `🌐 Server: *${selectedServer.name}*\n\n` +
            `📡 Pilih tipe protokol XRAY:`,
            ['📦 VMess', '🔷 VLess', '🛡️ Trojan', '❌ Batal'],
            'select_xray_type_for_detail',
            { server: selectedServer }
        );
        return;
    }

    await showAkunListForDetail(chatId, userId, selectedServer);
}

// ==================== SELECT XRAY TYPE FOR DETAIL ====================
else if (type === 'select_xray_type_for_detail') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }

    const server = context.server;
    let xrayType = null;
    if (sel === '📦 VMess') xrayType = 'vmess';
    else if (sel === '🔷 VLess') xrayType = 'vless';
    else if (sel === '🛡️ Trojan') xrayType = 'trojan';

    if (!xrayType) {
        await sendAutoDelete(chatId, '❌ Type tidak valid.');
        await showDashboard(chatId, userId);
        return;
    }

    const serverWithType = { ...server, serviceType: xrayType };
    await showAkunListForDetail(chatId, userId, serverWithType);
}

// ==================== SELECT AKUN TO DETAIL ====================
else if (type === 'select_akun_to_detail') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }
    if (sel === '📄 Next Page ➡️') {
        const nextPage = (context.currentPage || 0) + 1;
        await showAkunListForDetailPage(chatId, userId, context.server, context.akunList, nextPage);
        return;
    }
    if (sel === '◀️ Previous Page') {
        const prevPage = Math.max(0, (context.currentPage || 1) - 1);
        await showAkunListForDetailPage(chatId, userId, context.server, context.akunList, prevPage);
        return;
    }

    const akunList = context.akunList;
    const server = context.server;
    let targetAkun = null;
    for (const akun of akunList) {
        const identifier = akun.username || akun.password || '-';
        const status = akun.status || 'active';
        const expired = akun.expiry_date || akun.expired || '-';
        const expShort = expired.length > 12 ? expired.substring(0, 12) : expired;
        const optText = `👤 ${identifier} | ${status} | exp: ${expShort}`;
        if (optText === sel) {
            targetAkun = akun;
            break;
        }
    }

    if (!targetAkun) {
        await sendAutoDelete(chatId, '❌ Akun tidak ditemukan.');
        await showDashboard(chatId, userId);
        return;
    }

    await adminDetailAkun(chatId, userId, server, targetAkun);
}

// ==================== SELECT SERVER FOR DELETE AKUN ====================
else if (type === 'select_server_for_delete') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }

    const servers = context.servers;
    let selectedServer = null;
    for (const s of servers) {
        let icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        if (`${icon} ${s.name} (${s.type.toUpperCase()})` === sel) {
            selectedServer = s;
            break;
        }
    }

    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showDashboard(chatId, userId);
        return;
    }

    // Jika server xray dan belum ada serviceType spesifik, minta pilih type
    if (selectedServer.type === 'xray' && !selectedServer.serviceType) {
        await sendPoll(chatId, userId,
            `${getHeader('🗑️ DELETE AKUN - PILIH TYPE')}\n\n` +
            `🌐 Server: *${selectedServer.name}*\n\n` +
            `📡 Pilih tipe protokol XRAY:`,
            ['📦 VMess', '🔷 VLess', '🛡️ Trojan', '❌ Batal'],
            'select_xray_type_for_delete',
            { server: selectedServer }
        );
        return;
    }

    await showAkunListForDelete(chatId, userId, selectedServer);
}

// ==================== SELECT XRAY TYPE FOR DELETE ====================
else if (type === 'select_xray_type_for_delete') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }

    const server = context.server;
    let xrayType = null;
    if (sel === '📦 VMess') xrayType = 'vmess';
    else if (sel === '🔷 VLess') xrayType = 'vless';
    else if (sel === '🛡️ Trojan') xrayType = 'trojan';

    if (!xrayType) {
        await sendAutoDelete(chatId, '❌ Type tidak valid.');
        await showDashboard(chatId, userId);
        return;
    }

    // Set serviceType sesuai pilihan
    const serverWithType = { ...server, serviceType: xrayType };
    await showAkunListForDelete(chatId, userId, serverWithType);
}

// ==================== SELECT AKUN TO DELETE ====================
else if (type === 'select_akun_to_delete') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }
    if (sel === '📄 Next Page ➡️') {
        const nextPage = (context.currentPage || 0) + 1;
        await showAkunListForDeletePage(chatId, userId, context.server, context.akunList, nextPage);
        return;
    }
    if (sel === '◀️ Previous Page') {
        const prevPage = Math.max(0, (context.currentPage || 1) - 1);
        await showAkunListForDeletePage(chatId, userId, context.server, context.akunList, prevPage);
        return;
    }

    // Cocokkan username dari teks opsi
    const akunList = context.akunList;
    let targetAkun = null;
    for (const akun of akunList) {
        const identifier = akun.username || akun.password || '-';
        const status = akun.status || 'active';
        const expired = akun.expiry_date || akun.expired || '-';
        const optText = `👤 ${identifier} | ${status} | exp: ${expired}`;
        if (optText === sel) {
            targetAkun = akun;
            break;
        }
    }

    if (!targetAkun) {
        await sendAutoDelete(chatId, '❌ Akun tidak ditemukan.');
        await showDashboard(chatId, userId);
        return;
    }

    const identifier = targetAkun.username || targetAkun.password || '-';
    const server = context.server;

    await sendPoll(chatId, userId,
        `⚠️ *KONFIRMASI HAPUS AKUN*\n\n` +
        `Server : *${server.name}*\n` +
        `Tipe   : *${(server.serviceType || server.type).toUpperCase()}*\n` +
        `Akun   : *${identifier}*\n\n` +
        `⚠️ Tindakan ini tidak dapat dibatalkan!`,
        ['✅ Ya, Hapus Akun', '❌ Batal'],
        'confirm_delete_akun_server',
        { server: server, akun: targetAkun }
    );
}

// ==================== CONFIRM DELETE AKUN SERVER ====================
else if (type === 'confirm_delete_akun_server') {
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Penghapusan dibatalkan.');
        await showDashboard(chatId, userId);
        return;
    }

    if (sel === '✅ Ya, Hapus Akun') {
        const server = context.server;
        const akun = context.akun;
        const identifier = akun.username || akun.password || '-';
        const serviceType = server.serviceType || server.type;

        const loading = await client.sendMessage(chatId, `⏳ Menghapus akun *${identifier}* dari server *${server.name}*...`);

        try {
            const mod = getModule(serviceType);
            let result;

            if (serviceType === 'ssh') {
                result = await mod.deleteSSH(server, identifier);
            } else if (serviceType === 'trojan') {
                result = await mod.deleteTrojan(server, identifier);
            } else if (serviceType === 'vless') {
                result = await mod.deleteVless(server, identifier);
            } else if (serviceType === 'vmess') {
                result = await mod.deleteVmess(server, identifier);
            } else if (serviceType === 'zivpn') {
                result = await mod.zivpnDelete(server, identifier);
            } else {
                result = { success: false, message: 'Tipe tidak dikenal' };
            }

            try { await loading.delete(true); } catch(e) {}

            if (result && result.success) {
                await sendAutoDelete(chatId,
                    `✅ *AKUN BERHASIL DIHAPUS*\n\n` +
                    `🗑️ Akun    : *${identifier}*\n` +
                    `🌐 Server  : *${server.name}*\n` +
                    `⚙️ Tipe    : *${serviceType.toUpperCase()}*\n\n` +
                    `📅 Waktu: ${formatTimestamp()}`,
                    30000
                );
            } else {
                await sendAutoDelete(chatId,
                    `❌ *Gagal menghapus akun!*\n\n` +
                    `Akun   : *${identifier}*\n` +
                    `Error  : ${result?.message || 'Unknown error'}`,
                    30000
                );
            }
        } catch (err) {
            try { await loading.delete(true); } catch(e) {}
            await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
        }

        await showDashboard(chatId, userId);
    }
}

// ==================== RIWAYAT TX USER MENU ====================
else if (type === 'riwayat_tx_user_menu') {
    const page = context.page || 0;
    if (sel === '◂ Kembali 🔙') {
        await showMainMenu(chatId, userId);
        return;
    }
    if (sel === 'Selanjutnya ▶️') {
        await showRiwayatTransaksiUser(chatId, userId, page + 1);
        return;
    }
    if (sel === '◀️ Sebelumnya') {
        await showRiwayatTransaksiUser(chatId, userId, Math.max(0, page - 1));
        return;
    }
    await showMainMenu(chatId, userId);
}

// ==================== SELECT SERVER FOR LOCK/UNLOCK ====================
else if (type === 'select_server_for_lock') {
    const lockMode = context.lockMode;
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }
    const servers = context.servers;
    let selectedServer = null;
    for (const s of servers) {
        let icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        if (`${icon} ${s.name} (${s.type.toUpperCase()})` === sel) {
            selectedServer = s;
            break;
        }
    }
    if (!selectedServer) {
        await sendAutoDelete(chatId, '❌ Server tidak ditemukan.');
        await showDashboard(chatId, userId);
        return;
    }
    if (selectedServer.type === 'xray' && !selectedServer.serviceType) {
        const modeLabel = lockMode === 'lock' ? 'LOCK' : 'UNLOCK';
        await sendPoll(chatId, userId,
            `${getHeader(`🔐 ${modeLabel} AKUN - PILIH TYPE`)}\n\n🌐 Server: *${selectedServer.name}*\n\n📡 Pilih tipe protokol XRAY:`,
            ['📦 VMess', '🔷 VLess', '🛡️ Trojan', '❌ Batal'],
            'select_xray_type_for_lock',
            { server: selectedServer, lockMode }
        );
        return;
    }
    await showAkunListForLock(chatId, userId, selectedServer, lockMode);
}

// ==================== SELECT XRAY TYPE FOR LOCK ====================
else if (type === 'select_xray_type_for_lock') {
    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }
    const server = context.server;
    const lockMode = context.lockMode;
    let xrayType = null;
    if (sel === '📦 VMess') xrayType = 'vmess';
    else if (sel === '🔷 VLess') xrayType = 'vless';
    else if (sel === '🛡️ Trojan') xrayType = 'trojan';
    if (!xrayType) {
        await sendAutoDelete(chatId, '❌ Type tidak valid.');
        await showDashboard(chatId, userId);
        return;
    }
    const serverWithType = { ...server, serviceType: xrayType };
    await showAkunListForLock(chatId, userId, serverWithType, lockMode);
}

// ==================== SELECT AKUN TO LOCK/UNLOCK ====================
else if (type === 'select_akun_to_lock') {
    const lockMode = context.lockMode;
    const modeLabel = lockMode === 'lock' ? '🔐 LOCK' : '🔓 UNLOCK';

    if (sel === '❌ Batal') {
        await showDashboard(chatId, userId);
        return;
    }
    if (sel === '📄 Next Page ➡️') {
        const nextPage = (context.currentPage || 0) + 1;
        await showAkunListForLockPage(chatId, userId, context.server, context.akunList, nextPage, lockMode);
        return;
    }
    if (sel === '◀️ Previous Page') {
        const prevPage = Math.max(0, (context.currentPage || 1) - 1);
        await showAkunListForLockPage(chatId, userId, context.server, context.akunList, prevPage, lockMode);
        return;
    }

    const akunList = context.akunList;
    const server = context.server;
    let targetAkun = null;
    for (const akun of akunList) {
        const identifier = akun.username || akun.password || '-';
        const status = akun.status || 'active';
        const expired = akun.expiry_date || akun.expired || '-';
        const expShort = expired.length > 12 ? expired.substring(0, 12) : expired;
        const optText = `👤 ${identifier} | ${status} | exp: ${expShort}`;
        if (optText === sel) { targetAkun = akun; break; }
    }

    if (!targetAkun) {
        await sendAutoDelete(chatId, '❌ Akun tidak ditemukan.');
        await showDashboard(chatId, userId);
        return;
    }

    const identifier = targetAkun.username || targetAkun.password || '-';
    const actionWord = lockMode === 'lock' ? 'mengunci' : 'membuka kunci';
    const actionIcon = lockMode === 'lock' ? '🔐' : '🔓';

    await sendPoll(chatId, userId,
        `⚠️ *KONFIRMASI ${modeLabel.toUpperCase()} AKUN*\n\n` +
        `Server : *${server.name}*\n` +
        `Tipe   : *${(server.serviceType || server.type).toUpperCase()}*\n` +
        `Akun   : *${identifier}*\n\n` +
        `Apakah Anda yakin ingin ${actionWord} akun ini?`,
        [`${actionIcon} Ya, Lanjutkan`, '❌ Batal'],
        'confirm_lock_akun_server',
        { server, akun: targetAkun, lockMode }
    );
}

// ==================== CONFIRM LOCK/UNLOCK AKUN SERVER ====================
else if (type === 'confirm_lock_akun_server') {
    if (sel === '❌ Batal') {
        await sendAutoDelete(chatId, '❌ Dibatalkan.');
        await showDashboard(chatId, userId);
        return;
    }

    const server = context.server;
    const akun = context.akun;
    const lockMode = context.lockMode;
    const identifier = akun.username || akun.password || '-';
    const serviceType = server.serviceType || server.type;
    const modeLabel = lockMode === 'lock' ? 'LOCK' : 'UNLOCK';

    if (sel === `🔐 Ya, Lanjutkan` || sel === `🔓 Ya, Lanjutkan`) {
        const loading = await client.sendMessage(chatId, `⏳ ${modeLabel} akun *${identifier}* dari server *${server.name}*...`);
        try {
            const mod = getModule(serviceType);
            let result;

            if (lockMode === 'lock') {
                if (serviceType === 'ssh') result = await mod.lockSSH(server, identifier);
                else if (serviceType === 'trojan') result = await mod.lockTrojan(server, identifier);
                else if (serviceType === 'vless') result = await mod.lockVless(server, identifier);
                else if (serviceType === 'vmess') result = await mod.lockVmess(server, identifier);
                else result = { success: false, message: 'Tipe tidak mendukung lock' };
            } else {
                if (serviceType === 'ssh') result = await mod.unlockSSH(server, identifier);
                else if (serviceType === 'trojan') result = await mod.unlockTrojan(server, identifier);
                else if (serviceType === 'vless') result = await mod.unlockVless(server, identifier);
                else if (serviceType === 'vmess') result = await mod.unlockVmess(server, identifier);
                else result = { success: false, message: 'Tipe tidak mendukung unlock' };
            }

            try { await loading.delete(true); } catch(e) {}

            const icon = lockMode === 'lock' ? '🔐' : '🔓';
            if (result && result.success) {
                await sendAutoDelete(chatId,
                    `✅ *AKUN BERHASIL DI-${modeLabel}*\n\n` +
                    `${icon} Akun   : *${identifier}*\n` +
                    `🌐 Server  : *${server.name}*\n` +
                    `⚙️ Tipe    : *${serviceType.toUpperCase()}*\n\n` +
                    `📅 Waktu: ${formatTimestamp()}`,
                    30000
                );
            } else {
                await sendAutoDelete(chatId,
                    `❌ *Gagal ${modeLabel} akun!*\n\nAkun   : *${identifier}*\nError  : ${result?.message || 'Unknown error'}`,
                    30000
                );
            }
        } catch (err) {
            try { await loading.delete(true); } catch(e) {}
            await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
        }
        await showDashboard(chatId, userId);
    }
}

    } catch(err) {
        console.error('❌ Poll error:', err);
    }
});

// ==================== ADMIN: KELOLA AKUN SERVER SUBMENU ====================
async function showKelolaAkunServerMenu(chatId, userId) {
    const menuText = `${getHeader('🖥️ KELOLA AKUN SERVER')}\n\nPilih aksi yang ingin dilakukan terhadap akun di server:`;
    const options = [
        '▸ List Akun per Server 📋',
        '▸ Detail Akun per Server 🔍',
        '▸ Delete Akun per Server 🗑️',
        '▸ Lock Akun per Server 🔐',
        '▸ Unlock Akun per Server 🔓',
        '◂ Kembali ke Dashboard 🔙'
    ];
    await sendPoll(chatId, userId, menuText, options, 'kelola_akun_server_menu', {});
}

// ==================== ADMIN: LIST AKUN PER SERVER ====================
async function showSelectServerForList(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server yang tersedia.');
        await showDashboard(chatId, userId);
        return;
    }

    const options = servers.map(s => {
        const icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        return `${icon} ${s.name} (${s.type.toUpperCase()})`;
    });
    options.push('❌ Batal');

    const headerText = `${getHeader('📋 LIST AKUN PER SERVER')}\n\n📌 Pilih server untuk melihat daftar akun:\n`;
    await sendPoll(chatId, userId, headerText, options, 'select_server_for_list', { servers });
}

async function showSelectServerForDelete(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server yang tersedia.');
        await showDashboard(chatId, userId);
        return;
    }

    const options = servers.map(s => {
        const icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        return `${icon} ${s.name} (${s.type.toUpperCase()})`;
    });
    options.push('❌ Batal');

    const headerText = `${getHeader('🗑️ DELETE AKUN PER SERVER')}\n\n⚠️ *Pilih server* untuk memilih akun yang akan dihapus:\n`;
    await sendPoll(chatId, userId, headerText, options, 'select_server_for_delete', { servers });
}

async function showSelectServerForDetail(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server yang tersedia.');
        await showDashboard(chatId, userId);
        return;
    }

    const options = servers.map(s => {
        const icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        return `${icon} ${s.name} (${s.type.toUpperCase()})`;
    });
    options.push('❌ Batal');

    const headerText = `${getHeader('🔍 DETAIL AKUN PER SERVER')}\n\n📌 Pilih server untuk melihat detail akun:\n`;
    await sendPoll(chatId, userId, headerText, options, 'select_server_for_detail', { servers });
}

async function showAkunListForDetail(chatId, userId, server) {
    const loading = await client.sendMessage(chatId, `⏳ Mengambil daftar akun dari *${server.name}*...`);

    try {
        const serviceType = server.serviceType || server.type;
        const mod = getModule(serviceType);
        let result;

        if (serviceType === 'ssh') {
            result = await mod.listAllSSH(server);
        } else if (serviceType === 'trojan') {
            result = await mod.listAllTrojan(server);
        } else if (serviceType === 'vless') {
            result = await mod.listAllVless(server);
        } else if (serviceType === 'vmess') {
            result = await mod.listAllVmess(server);
        } else if (serviceType === 'zivpn') {
            const raw = await mod.zivpnList(server);
            if (raw.success && raw.users) {
                result = {
                    status: 'success',
                    users: raw.users.map(u => ({
                        username: u.password || u.username || '-',
                        expiry_date: u.expired || u.expiry_date || '-',
                        status: u.status || 'active'
                    }))
                };
            } else {
                result = { status: 'error', users: [], message: raw.message || 'Gagal' };
            }
        } else {
            result = { status: 'error', users: [], message: 'Tipe server tidak dikenal.' };
        }

        try { await loading.delete(true); } catch(e) {}

        if (result.status !== 'success' || !result.users || result.users.length === 0) {
            const errMsg = result.status !== 'success'
                ? `❌ Gagal mengambil data: ${result.message || 'Unknown error'}`
                : `📭 Tidak ada akun di server *${server.name}*`;
            await sendAutoDelete(chatId, errMsg);
            await showDashboard(chatId, userId);
            return;
        }

        server.serviceType = serviceType;
        await showAkunListForDetailPage(chatId, userId, server, result.users, 0);

    } catch (err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
        await showDashboard(chatId, userId);
    }
}

async function showAkunListForDetailPage(chatId, userId, server, akunList, page) {
    const itemsPerPage = 8;
    const totalPages = Math.ceil(akunList.length / itemsPerPage);
    const startIdx = page * itemsPerPage;
    const endIdx = Math.min(startIdx + itemsPerPage, akunList.length);

    const options = [];
    for (let i = startIdx; i < endIdx; i++) {
        const akun = akunList[i];
        const identifier = akun.username || akun.password || '-';
        const status = akun.status || 'active';
        const expired = akun.expiry_date || akun.expired || '-';
        const expShort = expired.length > 12 ? expired.substring(0, 12) : expired;
        options.push(`👤 ${identifier} | ${status} | exp: ${expShort}`);
    }

    if (totalPages > 1 && page < totalPages - 1) options.push('📄 Next Page ➡️');
    if (page > 0) options.push('◀️ Previous Page');
    options.push('❌ Batal');

    const typeLabel = (server.serviceType || server.type).toUpperCase();
    const headerText = `${getHeader('🔍 DETAIL AKUN - ' + server.name)}\n\n` +
        `🌐 Server : *${server.name}*\n` +
        `⚙️ Tipe   : *${typeLabel}*\n` +
        `📊 Total  : ${akunList.length} akun | Hal ${page + 1}/${totalPages}\n\n` +
        `📌 *Pilih akun untuk melihat detail:*\n`;

    await sendPoll(chatId, userId, headerText, options, 'select_akun_to_detail', {
        server,
        akunList,
        currentPage: page,
        itemsPerPage
    });
}

async function adminDetailAkun(chatId, userId, server, akun) {
    const serviceType = server.serviceType || server.type;
    const identifier = akun.username || akun.password || '-';
    const loading = await client.sendMessage(chatId, `⏳ Mengambil detail *${identifier}* dari *${server.name}*...`);

    try {
        const mod = getModule(serviceType);
        let d = null;
        const host = server.apiUrl?.replace(/https?:\/\//, '').split(':')[0] || 'host';

        if (serviceType === 'ssh') {
            // SSH tidak punya endpoint /detail — ambil dari /list lalu filter
            const listResult = await mod.listSSH(server);
            if (listResult && listResult.success && listResult.data) {
                const found = listResult.data.find(u => u.username === identifier);
                if (found) {
                    d = {
                        username: found.username,
                        expired: found.expired,
                        status: found.status || 'active'
                    };
                }
            }
        } else if (serviceType === 'trojan') {
            const r = await mod.detailTrojan(server, identifier);
            if (r && r.success) d = r.data;
        } else if (serviceType === 'vless') {
            const r = await mod.detailVless(server, identifier);
            if (r && r.success) d = r.data;
        } else if (serviceType === 'vmess') {
            const r = await mod.detailVmess(server, identifier);
            if (r && r.success) d = r.data;
        } else if (serviceType === 'zivpn') {
            const r = await mod.zivpnDetail(server, identifier);
            if (r && r.success) d = r.data;
        }

        try { await loading.delete(true); } catch(e) {}

        if (!d) {
            await sendAutoDelete(chatId, `❌ Akun *${identifier}* tidak ditemukan di server *${server.name}*`);
            await showDashboard(chatId, userId);
            return;
        }

        let msg = '';

        if (serviceType === 'ssh') {
            msg = `${getHeader('🔒 DETAIL AKUN SSH')}
╭────────────────────╮
│ 🌐 Server   : ${server.name}
│ 👤 Username : ${d.username || identifier}
│ 📅 Expired  : ${d.expired || '-'}
│ 📋 Status   : ${d.status || 'active'}
╰────────────────────╯

🌐 *Server Info*
┣ Host : ${host}
┗ API  : ${server.apiUrl || '-'}

📅 Dicek: ${formatTimestamp()}`;

        } else if (serviceType === 'trojan') {
            // d.username = parts[1], d.password = parts[3], d.expired = parts[2]
            const pass = d.password || identifier;
            const trojanTLS = `trojan://${pass}@${host}:443?security=tls&type=ws&path=/trojan&host=${host}&sni=${host}#${d.username || identifier}`;
            const trojanHTTP = `trojan://${pass}@${host}:80?security=none&type=ws&path=/trojan&host=${host}#${d.username || identifier}`;
            msg = `${getHeader('🛡️ DETAIL AKUN TROJAN')}
╭────────────────────╮
│ 🌐 Server   : ${server.name}
│ 👤 Username : ${d.username || identifier}
│ 🔑 Password : ${pass}
│ 📅 Expired  : ${d.expired || '-'}
│ 🔗 IP Limit : ${d.ip_limit || '-'}
│ 💾 Quota    : ${d.quota || '-'} GB
│ 📋 Status   : ${d.status || 'active'}
╰────────────────────╯

🔗 *Link TLS (443)*
\`${trojanTLS}\`

🔗 *Link HTTP (80)*
\`${trojanHTTP}\`

📅 Dicek: ${formatTimestamp()}`;

        } else if (serviceType === 'vless') {
            // d.uuid = parts[3]
            const uuid = d.uuid || identifier;
            const vlessTLS = `vless://${uuid}@${host}:443?encryption=none&security=tls&type=ws&host=${host}&path=/vless&sni=${host}#${d.username || identifier}`;
            const vlessHTTP = `vless://${uuid}@${host}:80?encryption=none&security=none&type=ws&host=${host}&path=/vless#${d.username || identifier}`;
            msg = `${getHeader('🔷 DETAIL AKUN VLESS')}
╭────────────────────╮
│ 🌐 Server   : ${server.name}
│ 👤 Username : ${d.username || identifier}
│ 🆔 UUID     : ${uuid}
│ 📅 Expired  : ${d.expired || '-'}
│ 🔗 IP Limit : ${d.ip_limit || '-'}
│ 💾 Quota    : ${d.quota || '-'} GB
│ 📋 Status   : ${d.status || 'active'}
╰────────────────────╯

🔗 *Link TLS (443)*
\`${vlessTLS}\`

🔗 *Link HTTP (80)*
\`${vlessHTTP}\`

📅 Dicek: ${formatTimestamp()}`;

        } else if (serviceType === 'vmess') {
            // d.uuid = parts[3]
            const uuid = d.uuid || identifier;
            const vmessConfig = Buffer.from(JSON.stringify({
                v: '2', ps: d.username || identifier, add: host,
                port: '443', id: uuid, aid: '0',
                net: 'ws', type: 'none', host: host,
                path: '/vmess', tls: 'tls'
            })).toString('base64');
            msg = `${getHeader('📦 DETAIL AKUN VMESS')}
╭────────────────────╮
│ 🌐 Server   : ${server.name}
│ 👤 Username : ${d.username || identifier}
│ 🆔 UUID     : ${uuid}
│ 📅 Expired  : ${d.expired || '-'}
│ 🔗 IP Limit : ${d.ip_limit || '-'}
│ 💾 Quota    : ${d.quota || '-'} GB
│ 📋 Status   : ${d.status || 'active'}
╰────────────────────╯

🔗 *VMess Link*
\`vmess://${vmessConfig}\`

📅 Dicek: ${formatTimestamp()}`;

        } else if (serviceType === 'zivpn') {
            const pass = d.password || d.username || identifier;
            msg = `${getHeader('🔥 DETAIL AKUN ZIVPN')}
╭────────────────────╮
│ 🌐 Server   : ${server.name}
│ 🔑 Password : ${pass}
│ 📅 Expired  : ${d.expired || d.expiry_date || '-'}
│ 🔗 IP Limit : ${d.ip_limit || d.ipLimit || '-'}
│ 📋 Status   : ${d.status || 'active'}
╰────────────────────╯

📅 Dicek: ${formatTimestamp()}`;
        }

        await client.sendMessage(chatId, msg);

    } catch (err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
    }

    await showDashboard(chatId, userId);
}

async function adminListAkunPerServer(chatId, userId, server) {
    const loading = await client.sendMessage(chatId, `⏳ Mengambil daftar akun dari *${server.name}*...`);

    try {
        const serviceType = server.serviceType || server.type;
        const mod = getModule(serviceType);
        let result;

        if (serviceType === 'ssh') {
            result = await mod.listAllSSH(server);
        } else if (serviceType === 'trojan') {
            result = await mod.listAllTrojan(server);
        } else if (serviceType === 'vless') {
            result = await mod.listAllVless(server);
        } else if (serviceType === 'vmess') {
            result = await mod.listAllVmess(server);
        } else if (serviceType === 'zivpn') {
            const raw = await mod.zivpnList(server);
            if (raw.success && raw.users) {
                result = {
                    status: 'success',
                    users: raw.users.map(u => ({
                        username: u.password || u.username || '-',
                        expiry_date: u.expired || u.expiry_date || '-',
                        status: u.status || 'active'
                    }))
                };
            } else {
                result = { status: 'error', users: [], message: raw.message || 'Gagal' };
            }
        } else {
            result = { status: 'error', users: [], message: 'Tipe server tidak dikenal. Untuk XRAY, pilih vmess/vless/trojan.' };
        }

        try { await loading.delete(true); } catch(e) {}

        if (result.status !== 'success' || !result.users || result.users.length === 0) {
            const noAkunMsg = result.status !== 'success'
                ? `❌ Gagal mengambil data: ${result.message || 'Unknown error'}`
                : `📭 *Tidak ada akun* di server *${server.name}*`;
            await sendAutoDelete(chatId, noAkunMsg);
            await showDashboard(chatId, userId);
            return;
        }

        const users = result.users;
        const icon = serviceType === 'ssh' ? '🔒' : serviceType === 'zivpn' ? '🔥' : '📡';
        const typeLabel = serviceType.toUpperCase();

        let msg = `${getHeader(`📋 AKUN ${typeLabel} - ${server.name}`)}\n`;
        msg += `╭───────────────────╮\n`;
        msg += `│ 🌐 Server  : ${server.name}\n`;
        msg += `│ ⚙️ Tipe    : ${typeLabel}\n`;
        msg += `│ 👥 Total   : ${users.length} akun\n`;
        msg += `╰───────────────────╯\n\n`;
        msg += `┏━━━━━━━━━━━━━━━━━━━┓\n`;

        for (let i = 0; i < Math.min(50, users.length); i++) {
            const u = users[i];
            const identifier = u.username || u.password || '-';
            const expired = u.expiry_date || u.expired || '-';
            const status = u.status || 'active';
            const statusIcon = status === 'active' ? '🟢' : status === 'expired' ? '🔴' : '🟡';

            msg += `┃ ${i + 1}. ${icon} *${identifier}*\n`;
            msg += `┃    ${statusIcon} Status  : ${status}\n`;
            msg += `┃    📅 Expired : ${expired}\n`;
            msg += `┃    ─────────────────\n`;
        }

        msg += `┗━━━━━━━━━━━━━━━━━━━┛\n`;
        if (users.length > 50) {
            msg += `\n📌 *Catatan:* ${users.length - 50} akun lainnya tidak ditampilkan.\n`;
        }
        msg += `\n📅 Diperbarui: ${formatTimestamp()}`;

        await client.sendMessage(chatId, msg);

    } catch (err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
    }

    await showDashboard(chatId, userId);
}

async function showAkunListForDelete(chatId, userId, server) {
    const loading = await client.sendMessage(chatId, `⏳ Mengambil daftar akun dari *${server.name}*...`);

    try {
        const serviceType = server.serviceType || server.type;
        const mod = getModule(serviceType);
        let result;

        if (serviceType === 'ssh') {
            result = await mod.listAllSSH(server);
        } else if (serviceType === 'trojan') {
            result = await mod.listAllTrojan(server);
        } else if (serviceType === 'vless') {
            result = await mod.listAllVless(server);
        } else if (serviceType === 'vmess') {
            result = await mod.listAllVmess(server);
        } else if (serviceType === 'zivpn') {
            const raw = await mod.zivpnList(server);
            if (raw.success && raw.users) {
                result = {
                    status: 'success',
                    users: raw.users.map(u => ({
                        username: u.password || u.username || '-',
                        expiry_date: u.expired || u.expiry_date || '-',
                        status: u.status || 'active'
                    }))
                };
            } else {
                result = { status: 'error', users: [], message: raw.message || 'Gagal' };
            }
        } else {
            result = { status: 'error', users: [], message: 'Tipe tidak dikenal. Untuk XRAY, pilih vmess/vless/trojan.' };
        }

        try { await loading.delete(true); } catch(e) {}

        if (result.status !== 'success' || !result.users || result.users.length === 0) {
            const errMsg = result.status !== 'success'
                ? `❌ Gagal mengambil data: ${result.message || 'Unknown error'}`
                : `📭 Tidak ada akun di server *${server.name}*`;
            await sendAutoDelete(chatId, errMsg);
            await showDashboard(chatId, userId);
            return;
        }

        // Tambahkan serviceType ke server object agar tersedia di context
        server.serviceType = serviceType;
        await showAkunListForDeletePage(chatId, userId, server, result.users, 0);

    } catch (err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
        await showDashboard(chatId, userId);
    }
}

async function showAkunListForDeletePage(chatId, userId, server, akunList, page) {
    const itemsPerPage = 8; // Lebih kecil karena teks opsi lebih panjang
    const totalPages = Math.ceil(akunList.length / itemsPerPage);
    const startIdx = page * itemsPerPage;
    const endIdx = Math.min(startIdx + itemsPerPage, akunList.length);

    const options = [];
    for (let i = startIdx; i < endIdx; i++) {
        const akun = akunList[i];
        const identifier = akun.username || akun.password || '-';
        const status = akun.status || 'active';
        const expired = akun.expiry_date || akun.expired || '-';
        // Potong expired jika terlalu panjang
        const expShort = expired.length > 12 ? expired.substring(0, 12) : expired;
        options.push(`👤 ${identifier} | ${status} | exp: ${expShort}`);
    }

    if (totalPages > 1 && page < totalPages - 1) options.push('📄 Next Page ➡️');
    if (page > 0) options.push('◀️ Previous Page');
    options.push('❌ Batal');

    const headerText = `${getHeader('🗑️ DELETE AKUN - ' + server.name)}\n\n` +
        `🌐 Server : *${server.name}*\n` +
        `📊 Total  : ${akunList.length} akun | Hal ${page + 1}/${totalPages}\n\n` +
        `⚠️ *Pilih akun yang akan dihapus:*\n`;

    await sendPoll(chatId, userId, headerText, options, 'select_akun_to_delete', {
        server,
        akunList,
        currentPage: page,
        itemsPerPage
    });
}

// ==================== ADMIN: LOCK/UNLOCK AKUN PER SERVER ====================
async function showSelectServerForLock(chatId, userId, lockMode) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server yang tersedia.');
        await showDashboard(chatId, userId);
        return;
    }
    const options = servers.map(s => {
        const icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        return `${icon} ${s.name} (${s.type.toUpperCase()})`;
    });
    options.push('❌ Batal');
    const modeLabel = lockMode === 'lock' ? '🔐 LOCK' : '🔓 UNLOCK';
    const headerText = `${getHeader(`${modeLabel} AKUN PER SERVER`)}\n\n📌 Pilih server:\n`;
    await sendPoll(chatId, userId, headerText, options, 'select_server_for_lock', { servers, lockMode });
}

async function showAkunListForLock(chatId, userId, server, lockMode) {
    const loading = await client.sendMessage(chatId, `⏳ Mengambil daftar akun dari *${server.name}*...`);
    try {
        const serviceType = server.serviceType || server.type;
        const mod = getModule(serviceType);
        let result;
        if (serviceType === 'ssh') result = await mod.listAllSSH(server);
        else if (serviceType === 'trojan') result = await mod.listAllTrojan(server);
        else if (serviceType === 'vless') result = await mod.listAllVless(server);
        else if (serviceType === 'vmess') result = await mod.listAllVmess(server);
        else if (serviceType === 'zivpn') {
            const raw = await mod.zivpnList(server);
            result = raw.success && raw.users
                ? { status: 'success', users: raw.users.map(u => ({ username: u.password || u.username || '-', expiry_date: u.expired || '-', status: u.status || 'active' })) }
                : { status: 'error', users: [], message: raw.message || 'Gagal' };
        } else {
            result = { status: 'error', users: [], message: 'Tipe tidak dikenal.' };
        }
        try { await loading.delete(true); } catch(e) {}
        if (result.status !== 'success' || !result.users || result.users.length === 0) {
            await sendAutoDelete(chatId, result.status !== 'success'
                ? `❌ Gagal mengambil data: ${result.message || 'Unknown error'}`
                : `📭 Tidak ada akun di server *${server.name}*`);
            await showDashboard(chatId, userId);
            return;
        }
        server.serviceType = serviceType;
        await showAkunListForLockPage(chatId, userId, server, result.users, 0, lockMode);
    } catch (err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
        await showDashboard(chatId, userId);
    }
}

async function showAkunListForLockPage(chatId, userId, server, akunList, page, lockMode) {
    const itemsPerPage = 8;
    const totalPages = Math.ceil(akunList.length / itemsPerPage);
    const startIdx = page * itemsPerPage;
    const endIdx = Math.min(startIdx + itemsPerPage, akunList.length);
    const options = [];
    for (let i = startIdx; i < endIdx; i++) {
        const akun = akunList[i];
        const identifier = akun.username || akun.password || '-';
        const status = akun.status || 'active';
        const expired = akun.expiry_date || akun.expired || '-';
        const expShort = expired.length > 12 ? expired.substring(0, 12) : expired;
        options.push(`👤 ${identifier} | ${status} | exp: ${expShort}`);
    }
    if (totalPages > 1 && page < totalPages - 1) options.push('📄 Next Page ➡️');
    if (page > 0) options.push('◀️ Previous Page');
    options.push('❌ Batal');
    const modeLabel = lockMode === 'lock' ? '🔐 LOCK' : '🔓 UNLOCK';
    const typeLabel = (server.serviceType || server.type).toUpperCase();
    const headerText = `${getHeader(`${modeLabel} AKUN - ${server.name}`)}\n\n` +
        `🌐 Server : *${server.name}*\n` +
        `⚙️ Tipe   : *${typeLabel}*\n` +
        `📊 Total  : ${akunList.length} akun | Hal ${page + 1}/${totalPages}\n\n` +
        `📌 *Pilih akun yang akan di-${lockMode}:*\n`;
    await sendPoll(chatId, userId, headerText, options, 'select_akun_to_lock', {
        server, akunList, currentPage: page, itemsPerPage, lockMode
    });
}

// ==================== SERVICE MENUS ====================
// ==================== CREATE MODE MENU ====================
async function showCreateModeMenu(chatId, userId) {
    const perJam = Math.ceil(CONFIG.HARGA_PER_HARI_PER_IP * CONFIG.MAX_IP_LIMIT / 24);
    const isResellerUser = isReseller(userId);

    // Buat info layanan & harga
    const srvList = Object.values(SERVERS);
    let layananHarga = '';
    if (srvList.length === 0) {
        layananHarga = `│\n│  ⚙️ *LAYANAN & HARGA*\n│  ├ 💵 *Rp ${CONFIG.HARGA_PER_HARI_PER_IP}/hari*\n│  └ 🔗 *Tambah IP:* Rp ${getHargaTambahIpPerHari()}/hari\n`;
    } else {
        const lines = [];
        lines.push(`│\n│  ⚙️ *LAYANAN & HARGA*`);
        if (isResellerUser) lines.push(`│  👑 *Harga Reseller (Diskon 50%)*`);
        const typeMap = { ssh: [], xray: [], zivpn: [] };
        for (const s of srvList) {
            const t = s.type || 'xray';
            if (!typeMap[t]) typeMap[t] = [];
            typeMap[t].push(s);
        }
        const typeIcon = { ssh: '🔒', xray: '📡', zivpn: '🔥' };
        for (const [t, servers] of Object.entries(typeMap)) {
            if (!servers.length) continue;
            for (const s of servers) {
                const hargaNormal  = getServerHargaPerHari(s);
                const hargaFinal   = isResellerUser ? hitungHargaReseller(hargaNormal) : hargaNormal;
                const quotaStr     = CONFIG.DEFAULT_QUOTA === 0 ? 'Unlimited' : `${CONFIG.DEFAULT_QUOTA}GB`;
                lines.push(`│  ├ ${typeIcon[t] || '🌐'} *${s.name}*`);
                if (isResellerUser) {
                    lines.push(`│  │  ├ 💵 ~~Rp ${hargaNormal}~~ → ${formatRp(hargaFinal)}/hari 👑`);
                } else {
                    lines.push(`│  │  ├ 💵 ${formatRp(hargaFinal)}/hari`);
                }
                lines.push(`│  │  └ 💾 ${quotaStr} Bandwidth`);
            }
        }
        lines.push(`│  └ 🔗 *Tambah IP:* Rp ${getHargaTambahIpPerHari()}/hari`);
        layananHarga = lines.join('\n') + '\n';
    }

    const saldoLine = `💳 *Saldo:* ${formatRp(getSaldo(userId))}${isResellerUser ? '\n👑 *Status: Reseller (Diskon 50%)*' : ''}`;

    const menuText = `${getHeader('✨ CREATE AKUN')}
╭───────────────────╮
│  Pilih mode pembuatan akun:
│
│  📦 *Create Biasa*
│  ├ Bayar di muka sesuai hari
│  └ Akun expired sesuai masa aktif 
│  
│  ⚡ *Pay As You Go (PAYG)*
│  ├ Bayar per jam dari saldo
│  └ Akun expired jika saldo habis
${layananHarga}╰───────────────────╯

${saldoLine}`;
    await sendPoll(chatId, userId, menuText,
        ['📦 Create Biasa', '⚡ Pay As You Go (PAYG)', '◂ Kembali'],
        'create_mode_select', {});
}

// ==================== PAYG CREATE FLOW ====================
async function handleCreatePayg(chatId, userId, serviceType) {
    const server = await selectServer(chatId, userId, serviceType, 'CREATE PAYG');
    if (!server) return;

    const isResellerUser  = isReseller(userId);
    const perJamNormal    = hitungPerJamPayg(1, server);
    const perJam          = isResellerUser ? hitungHargaReseller(perJamNormal) : perJamNormal;
    const tarifLine       = isResellerUser
        ? `~~${formatRp(perJamNormal)}~~ → ${formatRp(perJam)}/jam 👑`
        : `${formatRp(perJam)}/jam`;
    const resellerNote    = isResellerUser ? `\n│ 👑 *Status: Reseller (Diskon 50%)*` : '';

    processState[userId] = {
        action: 'payg_step_username',
        serviceType,
        server,
        data: { perJamFinal: perJam },
        waitingForInput: true
    };

    let stepText = '';
    if (serviceType === 'zivpn') {
        processState[userId].action = 'payg_step_password_only';
        processState[userId].waitingForInput = false;
        await sendPoll(chatId, userId,
            `${getHeader(`⚡ CREATE PAYG ZIVPN`)}\n` +
            `╭───────────────────╮\n│ ├ *Server :* ${server.name}\n│ ├ ⏱️ *Tarif :* ${tarifLine}\n│ ├ 💳 *Saldo :* ${formatRp(getSaldo(userId))}${resellerNote}\n╰───────────────────╯\n\n` +
            `📝 *Pilih Password untuk akun ZiVPN PAYG:*\n\n🎲 *Random* — dibuat otomatis\n✏️ *Custom* — ketik sendiri`,
            ['🎲 Password Random', '✏️ Ketik Sendiri', '❌ Batal'],
            'payg_password_choice',
            { serviceType, server, data: { perJamFinal: perJam } }
        );
        return;
    } else if (serviceType === 'ssh') {
        stepText = '📝 *Langkah 1/2: Buat Username*\nContoh: *user123*';
    } else {
        stepText = '📝 *Langkah 1/2: Buat Username*\nContoh: *user123*';
    }

    await client.sendMessage(chatId,
        `${getHeader(`⚡ CREATE PAYG ${serviceType.toUpperCase()}`)}
╭───────────────────╮
│ ├ *Server :* ${server.name}
│ ├ ⏱️ *Tarif :* ${tarifLine}
│ ├ 💳 *Saldo :* ${formatRp(getSaldo(userId))}${resellerNote}
╰───────────────────╯

${stepText}

Ketik *cancel* untuk membatalkan`);
}

async function processCreatePayg(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || !state.action || !state.action.startsWith('payg_step_')) return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Pembuatan akun PAYG dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }

    const { serviceType, server, data } = state;
    const perJam = Math.ceil(CONFIG.HARGA_PER_HARI_PER_IP * CONFIG.MAX_IP_LIMIT / 24);

    // ===== ZiVPN: hanya password =====
    if (state.action === 'payg_step_password_only') {
        if (input.length < 4) {
            await sendAutoDelete(chatId, '❌ Password minimal 4 karakter.\nKetik *cancel* untuk batal.');
            return false;
        }
        data.password = input;
        processState[userId] = { ...state, action: 'payg_step_iplimit', data };

        await sendIpLimitPoll(chatId, userId, 'payg_ip_select', {
            serviceType, server, data: { ...data }
        });
        return true;
    }

    // ===== SSH/Trojan/VLess/VMess: username dulu =====
    if (state.action === 'payg_step_username') {
        if (!input || input.length < 3) {
            await sendAutoDelete(chatId, '❌ Username minimal 3 karakter.\nKetik *cancel* untuk batal.');
            return false;
        }
        data.username = input;
        processState[userId] = { ...state, action: 'payg_step_password', data, waitingForInput: false };
        await sendPoll(chatId, userId,
            `✅ Username: *${input}*\n\n📝 *Langkah 2/2: Pilih Password*\n\n🎲 *Random* — dibuat otomatis\n✏️ *Custom* — ketik sendiri`,
            ['🎲 Password Random', '✏️ Ketik Sendiri', '❌ Batal'],
            'payg_password_choice',
            { serviceType, server, data: { ...data } }
        );
        return true;
    }

    // ===== Step password (handler teks jika user ketik manual setelah poll Custom) =====
    if (state.action === 'payg_step_password') {
        let password = input;
        if (password.toLowerCase() === 'random') {
            password = Math.random().toString(36).substring(2, 12);
            await sendAutoDelete(chatId, `🔑 Password otomatis: *${password}*`);
        }
        if (password.length < 4) {
            await sendAutoDelete(chatId, '❌ Password minimal 4 karakter.\nKetik *cancel* untuk batal.');
            return false;
        }
        data.password = password;
        processState[userId] = { ...state, action: 'payg_step_iplimit', data };

        await sendIpLimitPoll(chatId, userId, 'payg_ip_select', {
            serviceType, server, data: { ...data }
        });
        return true;
    }

    return false;
}

async function eksekusiCreatePayg(chatId, userId, serviceType, server, data) {
    const userName = await getUserName(userId);
    const iplimit  = data.iplimit || CONFIG.MAX_IP_LIMIT;
    // Gunakan perJamFinal dari state jika ada (sudah diperhitungkan diskon reseller)
    const perJam   = data.perJamFinal || (isReseller(userId) ? hitungHargaReseller(hitungPerJamPayg(iplimit, server)) : hitungPerJamPayg(iplimit, server));

    // Cek minimal saldo: minimal 1 jam
    if (getSaldo(userId) < perJam) {
        await sendAutoDelete(chatId,
            `❌ *Saldo tidak cukup untuk PAYG!*\n\n` +
            `⏱️ Minimum: ${formatRp(perJam)} (untuk 1 jam)\n` +
            `💳 Saldo Anda: ${formatRp(getSaldo(userId))}\n\n` +
            `Silakan topup saldo terlebih dahulu.`);
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return;
    }

    const loading = await client.sendMessage(chatId, '⏳ Membuat akun PAYG...');
    const mod = getModule(serviceType);
    const domain = server.apiUrl.split('/')[2]?.split(':')[0] || server.name;

    try {
        let result;
        let username = data.username;
        let password = data.password;

        if (serviceType === 'zivpn') {
            password = data.password;
            username = password;
            // Buat akun dengan durasi 36500 hari (tidak terbatas, PAYG yang mengatur)
            result = await mod.zivpnCreate(server, password, 36500, iplimit);
        } else if (serviceType === 'ssh') {
            result = await mod.createSSH(server, username, password, 36500, iplimit);
        } else if (serviceType === 'trojan') {
            result = await mod.createTrojan(server, username, password, 36500, iplimit, CONFIG.DEFAULT_QUOTA);
        } else if (serviceType === 'vless') {
            result = await mod.createVless(server, username, password, 36500, iplimit, CONFIG.DEFAULT_QUOTA);
        } else if (serviceType === 'vmess') {
            result = await mod.createVmess(server, username, password, 36500, iplimit, CONFIG.DEFAULT_QUOTA);
        }

        try { await loading.delete(true); } catch(e) {}

        if (result && result.success) {
            const akunData = {
                username: username || password,
                password,
                uuid: password,
                expired: 'Pay As You Go',
                iplimit: iplimit,
                quota: CONFIG.DEFAULT_QUOTA,
                domain,
                serviceType,
                serverName: server.name,
                serverId: server.id,
                payAsYouGo: true,
                hargaPerJam: perJam,
                paygCreatedAt: new Date().toISOString(),
                paygLastDeduct: new Date().toISOString(),
                // Pemotongan pertama: 1 jam dari waktu order (bukan global interval)
                paygNextDeduct: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
                status: 'active'
            };

            tambahAkun(userId, akunData);

            simpanTransaksi({
                txId: generateTxId(),
                userId,
                userName,
                type: 'payg_create',
                amount: 0,
                keterangan: `Aktivasi PAYG ${serviceType.toUpperCase()} ${username || password} (${formatRp(perJam)}/jam)`,
                waktu: new Date().toISOString(),
                status: 'success'
            });

            const kodePaygOrder = getKodeAkun(userId, true, false, serviceType);
            await kirimNotifikasiOrderCreate({
                userId,
                userName,
                serviceType,
                username: akunData.username,
                password: akunData.password,
                serverName: server.name,
                iplimit: CONFIG.MAX_IP_LIMIT,
                days: 0,
                isPayg: true,
                isTrial: false,
                kode: kodePaygOrder
            });

            const msg = formatCreateMessage(serviceType, { ...akunData, expired: 'Pay As You Go (per jam)' }, server.name);
            await client.sendMessage(chatId,
                msg +
                `\n\n⚡ *Mode: Pay As You Go*` +
                `\n⏱️ *Tarif:* ${formatRp(perJam)}/jam` +
                `\n💳 *Saldo:* ${formatRp(getSaldo(userId))}` +
                `\n⚠️ Akun otomatis dihapus jika saldo habis`);

            // Update aktivitas reseller jika user adalah reseller
            if (isReseller(userId)) updateResellerActivity(userId);
        } else {
            await sendAutoDelete(chatId, `❌ Gagal membuat akun PAYG: ${result?.message || 'Unknown error'}`);
        }
    } catch(err) {
        try { await loading.delete(true); } catch(e) {}
        await sendAutoDelete(chatId, `❌ Error: ${err.message}`);
    }

    delete processState[userId];
    await showMainMenu(chatId, userId);
}

// ==================== PAYG ENGINE ====================
async function deleteAkunFromServer(server, akun) {
    try {
        const serviceType = akun.serviceType;
        const identifier = akun.username || akun.password;
        const mod = getModule(serviceType);
        let result;
        if (serviceType === 'ssh') result = await mod.deleteSSH(server, identifier);
        else if (serviceType === 'trojan') result = await mod.deleteTrojan(server, identifier);
        else if (serviceType === 'vless') result = await mod.deleteVless(server, identifier);
        else if (serviceType === 'vmess') result = await mod.deleteVmess(server, identifier);
        else if (serviceType === 'zivpn') result = await mod.zivpnDelete(server, identifier);
        else result = { success: false, message: 'Tipe tidak dikenal' };
        return result;
    } catch(e) {
        console.log(`[PAYG] Gagal hapus dari server: ${e.message}`);
        return { success: false, message: e.message };
    }
}

async function jalankanPayAsYouGo() {
    if (!isReady) return;

    const akun = loadAkun();
    const now = new Date();
    let totalPotong = 0, totalHapus = 0;

    // FIX: Proses satu user per satu (berurutan) agar tidak ada race condition
    // pada saldo.json saat banyak user diproses bersamaan
    for (const [userId, akunList] of Object.entries(akun)) {
        if (!Array.isArray(akunList)) continue;
        const akunToKeep = [];
        const akunDeleted = [];

        // Ambil saldo user sekali di awal, lalu update secara lokal
        // FIX: Jangan re-read file setelah kurangi (async write belum selesai)
        let saldoUser = getSaldo(userId);

        for (const a of akunList) {
            if (!a.payAsYouGo || a.status === 'deleted') {
                akunToKeep.push(a);
                continue;
            }

            // ===== SESSION PER AKUN =====
            // Setiap akun punya paygNextDeduct sendiri (1 jam dari order/pemotongan terakhir)
            // Migrasi akun lama yang belum punya paygNextDeduct:
            if (!a.paygNextDeduct) {
                const base = a.paygLastDeduct || a.paygCreatedAt || now.toISOString();
                a.paygNextDeduct = new Date(new Date(base).getTime() + 60 * 60 * 1000).toISOString();
            }

            // Belum waktunya potong? Lewati dulu
            if (now < new Date(a.paygNextDeduct)) {
                akunToKeep.push(a);
                continue;
            }

            console.log(`⏰ [PAYG] Jatuh tempo: ${userId} → ${a.username || a.password} (next: ${a.paygNextDeduct})`);

            const perJam = a.hargaPerJam || Math.ceil(CONFIG.HARGA_PER_HARI_PER_IP * (a.iplimit || 1) / 24);

            if (saldoUser >= perJam) {
                // Potong saldo — kurangi nilai lokal sekaligus tulis ke file
                kurangiSaldo(userId, perJam);
                saldoUser -= perJam; // FIX: update nilai lokal, tidak re-read file
                a.paygLastDeduct = now.toISOString();
                // Set sesi berikutnya: tepat 1 jam dari sekarang (bukan dari interval global)
                a.paygNextDeduct = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
                totalPotong++;

                simpanTransaksi({
                    txId: generateTxId(), userId,
                    type: 'payg_deduct', amount: perJam,
                    keterangan: `PAYG/jam: ${a.username || a.password} (${(a.serviceType || '').toUpperCase()})`,
                    waktu: now.toISOString(), status: 'success'
                });

                akunToKeep.push(a);

                // FIX: gunakan saldoUser lokal (sudah dikurangi), bukan re-read file
                const sisaSaldoDeduct = saldoUser;

                // Notif pemotongan saldo ke admin Telegram
                try {
                    const deductUserName = await getUserName(userId);
                    await kirimNotifikasiDeductPayg({
                        userId,
                        userName: deductUserName,
                        serviceType: a.serviceType || '',
                        identifier: a.username || a.password,
                        serverName: a.serverName || '-',
                        potongan: perJam,
                        sisaSaldo: sisaSaldoDeduct
                    });
                } catch(e) {}

                // Peringatan saldo tinggal ≤ 3 jam
                const sisaJam = Math.floor(sisaSaldoDeduct / perJam);
                if (sisaJam <= 3 && sisaJam > 0) {
                    try {
                        await client.sendMessage(userId + '@c.us',
                            `⚠️ *PERINGATAN SALDO PAYG!*\n\n` +
                            `Akun *${a.username || a.password}* (${(a.serviceType || '').toUpperCase()})\n` +
                            `💳 Sisa Saldo: ${formatRp(sisaSaldoDeduct)}\n` +
                            `⏳ Estimasi habis: *${sisaJam} jam lagi*\n\n` +
                            `Segera topup agar akun tidak dihapus!\n` +
                            `Ketik */menu* → Topup Saldo 💵`);
                    } catch(e) {}
                }
            } else {
                // Saldo habis → hapus akun
                console.log(`[PAYG] Saldo habis: ${userId} → hapus ${a.username || a.password}`);
                const server = a.serverId ? SERVERS[a.serverId] : Object.values(SERVERS).find(s => s.name === a.serverName);
                if (server) await deleteAkunFromServer(server, a);

                a.status = 'deleted';
                a.deletedAt = now.toISOString();
                a.deleteReason = 'PAYG saldo habis';
                akunDeleted.push(a);
                totalHapus++;

                simpanTransaksi({
                    txId: generateTxId(), userId,
                    type: 'payg_delete', amount: 0,
                    keterangan: `PAYG auto-hapus: ${a.username || a.password} (saldo habis)`,
                    waktu: now.toISOString(), status: 'success'
                });

                // FIX: gunakan saldoUser lokal, bukan re-read file
                const sisaSaldoHapus = saldoUser;

                try {
                    await client.sendMessage(userId + '@c.us',
                        `🚫 *AKUN PAYG DIHAPUS OTOMATIS*\n\n` +
                        `Akun dihapus karena *saldo habis*.\n\n` +
                        `🔐 *Akun:* ${a.username || a.password}\n` +
                        `📡 *Tipe:* ${(a.serviceType || '').toUpperCase()}\n` +
                        `🌐 *Server:* ${a.serverName || '-'}\n` +
                        `💳 *Saldo:* ${formatRp(sisaSaldoHapus)}\n\n` +
                        `Topup dan buat akun baru via */menu*`);
                } catch(e) {}

                // Kirim notif auto-hapus ke Telegram grup & admin
                try {
                    const hapusUserName = await getUserName(userId);
                    await kirimNotifikasiAutoHapusPayg({
                        userId,
                        userName: hapusUserName,
                        serviceType: a.serviceType || '',
                        identifier: a.username || a.password,
                        serverName: a.serverName || '-',
                        sisaSaldo: sisaSaldoHapus
                    });
                } catch(e) {}
            }
        }

        // Simpan hanya akun yang masih aktif (akunToKeep); akun deleted (akunDeleted) dibuang dari JSON
        // agar benar-benar terhapus, bukan hanya ditandai status='deleted'
        akun[userId] = akunToKeep;
        if (akun[userId].length === 0) delete akun[userId];

        // FIX: Jeda kecil antar user agar tidak semua diproses sekaligus
        // dan file saldo.json sempat ditulis sebelum user berikutnya dibaca
        await new Promise(resolve => setTimeout(resolve, 200));
    }

    saveAkun(akun);
    console.log(`✅ [PAYG] Selesai: ${totalPotong} dipotong, ${totalHapus} dihapus`);
}

let paygInterval = null;
function startPayAsYouGoInterval() {
    if (paygInterval) clearInterval(paygInterval);
    paygInterval = setInterval(async () => {
        try { await jalankanPayAsYouGo(); } catch(e) { console.error('[PAYG] Error:', e.message); }
    }, 60 * 1000); // Cek setiap 1 menit, pemotongan ditentukan paygNextDeduct per akun
    console.log('✅ [PAYG] Interval aktif (cek setiap menit, potong sesuai sesi per akun)');
}
// ==================== END PAYG ENGINE ====================

// ==================== AUTO-DELETE AKUN EXPIRED (NON-TRIAL & TRIAL) ====================
// Cek setiap 1 menit: hapus akun yang sudah melewati tanggal expired via API
// Berlaku untuk: akun biasa (non-PAYG) & akun trial (sebagai fallback jika scheduler mati)

let expiredCheckerInterval = null;

async function checkAndDeleteExpiredAccounts() {
    if (!isReady) return;

    const now = Date.now();
    const akun = loadAkun();
    const servers = loadServers();
    let totalHapus = 0;

    for (const [userId, akunList] of Object.entries(akun)) {
        if (!Array.isArray(akunList)) continue;

        for (const a of akunList) {
            // Skip: sudah dihapus, PAYG (ditangani engine lain), atau tidak ada expired
            if (a.status === 'deleted') continue;
            if (a.payAsYouGo) continue;

            // Tentukan apakah akun ini sudah expired
            let isExpired = false;

            if (a.isTrial) {
                // Trial: pakai expiredAt dari trial_active.json (sudah dijadwalkan via scheduleTrialAutoDelete)
                // Ini hanya fallback jika scheduler belum berjalan (misal: proses terpaksa restart mendadak)
                // Cek langsung dari akun.json: trial expired jika tidak ada di trial_active.json dan expired sudah lewat
                const activeTrials = loadTrialActive();
                const identifier = a.username || a.password;
                const stillActive = activeTrials.some(t =>
                    t.username === identifier && (!a.serverName || t.serverName === a.serverName)
                );
                if (!stillActive && a.expired && a.expired !== '-') {
                    // Sudah tidak ada di active list dan expired sudah ada → kemungkinan sudah dihapus scheduler
                    // Tandai sebagai deleted di akun.json saja (API sudah dihapus scheduler)
                    a.status = 'deleted';
                    a.deletedAt = new Date().toISOString();
                    a.deleteReason = 'Trial expired (cleanup)';
                    totalHapus++;
                    console.log(`🗑️ [ExpiredChecker] Cleanup trial orphan: ${identifier} (${userId})`);
                }
                continue; // Trial: scheduler utama, skip delete API di sini
            }

            // Akun biasa: cek expiredTimestamp (lebih akurat) atau parse dari string expired
            if (a.expiredTimestamp) {
                isExpired = now > a.expiredTimestamp;
            } else if (a.expired && a.expired !== '-' && a.expired !== 'Pay As You Go' && a.expired !== 'Pay As You Go (per jam)') {
                // Parse dari string display seperti "15 Jun 2025"
                try {
                    const bulanMap = {
                        'jan':0,'feb':1,'mar':2,'apr':3,'mei':4,'may':4,
                        'jun':5,'jul':6,'agu':7,'aug':7,'sep':8,'okt':9,'oct':9,'nov':10,'des':11,'dec':11
                    };
                    const parts = a.expired.trim().split(/\s+/);
                    if (parts.length >= 3) {
                        const day   = parseInt(parts[0]);
                        const month = bulanMap[parts[1].toLowerCase().slice(0,3)];
                        const year  = parseInt(parts[2]);
                        if (!isNaN(day) && month !== undefined && !isNaN(year)) {
                            // Expired tepat di akhir hari WIB
                            const expMs = new Date(year, month, day, 23, 59, 59).getTime() - (7 * 60 * 60 * 1000);
                            isExpired = now > expMs;
                            // Simpan expiredTimestamp agar next iteration langsung pakai ini
                            a.expiredTimestamp = expMs;
                        }
                    }
                } catch(e) {}
            }

            if (!isExpired) continue;

            // ── Hapus dari server via API ──
            const server = a.serverId
                ? servers[a.serverId]
                : Object.values(servers).find(s => s.name === a.serverName);

            if (server) {
                console.log(`🗑️ [ExpiredChecker] Hapus akun expired: ${a.username || a.password} (${a.serviceType}) @ ${server.name} | user: ${userId}`);
                try {
                    await deleteAkunFromServer(server, a);
                    console.log(`✅ [ExpiredChecker] Berhasil hapus dari server: ${a.username || a.password}`);
                } catch(e) {
                    console.log(`⚠️ [ExpiredChecker] Gagal hapus dari server: ${e.message}`);
                }
            } else {
                console.log(`⚠️ [ExpiredChecker] Server tidak ditemukan untuk akun: ${a.username || a.password} (serverName: ${a.serverName || '-'})`);
            }

            // ── Update status di akun.json ──
            a.status = 'deleted';
            a.deletedAt = new Date().toISOString();
            a.deleteReason = 'Expired otomatis';
            totalHapus++;

            simpanTransaksi({
                txId: generateTxId(), userId,
                type: 'auto_delete_expired',
                amount: 0,
                keterangan: `Auto-hapus expired: ${a.username || a.password} (${(a.serviceType || '').toUpperCase()})`,
                waktu: new Date().toISOString(),
                status: 'success'
            });

            // ── Notifikasi ke user via WhatsApp (hanya sekali, cek flag deletedNotifSent) ──
            if (!a.deletedNotifSent) {
                try {
                    const chatTarget = userId.includes('@') ? userId : userId + '@c.us';
                    const serverDisplayName = server ? server.name : (a.serverName || '-');
                    await client.sendMessage(chatTarget,
                        `⏰ *AKUN VPN EXPIRED & DIHAPUS*\n\n` +
                        `🔐 *Tipe   :* ${(a.serviceType || '').toUpperCase()}\n` +
                        `👤 *Akun   :* ${a.username || a.password || '-'}\n` +
                        `🌐 *Server :* ${serverDisplayName}\n` +
                        `📅 *Expired:* ${a.expired || '-'}\n\n` +
                        `❌ Akun Anda telah *dihapus otomatis* karena sudah melewati masa aktif.\n` +
                        `✅ Ketik */menu* untuk membuat akun baru atau perpanjang.`
                    );
                    a.deletedNotifSent = true;
                } catch(e) {
                    console.log(`[ExpiredChecker] Gagal kirim notif ke ${userId}: ${e.message}`);
                }
            }
        }

        // ── Hapus benar-benar entry yang sudah deleted dari akun.json ──
        // Simpan hanya akun yang belum dihapus (status !== 'deleted') ATAU yang baru saja dihapus
        // tapi belum disimpan. Akun dengan status 'deleted' dan deletedNotifSent = true dihapus dari array.
        if (akunList.some(a => a.status === 'deleted')) {
            akun[userId] = akunList.filter(a => a.status !== 'deleted');
            // Jika array kosong, hapus key userId dari object
            if (akun[userId].length === 0) delete akun[userId];
        }
    }

    if (totalHapus > 0) {
        saveAkun(akun);
        console.log(`✅ [ExpiredChecker] Selesai: ${totalHapus} akun expired dihapus & dihapus dari JSON`);
    }
}

function startExpiredAccountChecker() {
    if (expiredCheckerInterval) clearInterval(expiredCheckerInterval);
    expiredCheckerInterval = setInterval(async () => {
        try { await checkAndDeleteExpiredAccounts(); } catch(e) { console.error('[ExpiredChecker] Error:', e.message); }
    }, 60 * 1000); // cek setiap 1 menit
    console.log('✅ [ExpiredChecker] Interval aktif (cek expired akun setiap 1 menit)');
}
// ==================== END AUTO-DELETE AKUN EXPIRED ====================


async function showServiceMenuCreate(chatId, userId) {
    const menuText = `${getHeader('✨ CREATE AKUN')}\n\nPilih layanan yang ingin dibuat:`;
    await sendPoll(chatId, userId, menuText, ['▸ SSH', '▸ Trojan', '▸ VLess', '▸ VMess', '▸ ZiVPN', '◂ Kembali'], 'service_select_create', {});
}

async function showServiceMenuPayg(chatId, userId) {
    const srvList        = Object.values(SERVERS);
    const isResellerUser = isReseller(userId);
    const lines = [];
    lines.push(`│\n│  ⚙️ *LAYANAN & HARGA (per jam)*`);
    if (isResellerUser) lines.push(`│  👑 *Harga Reseller (Diskon 50%)*`);
    if (srvList.length === 0) {
        lines.push(`│  └ 💵 ≈${formatRp(Math.ceil(CONFIG.HARGA_PER_HARI_PER_IP / 24))}/jam`);
    } else {
        const typeMap = { ssh: [], xray: [], zivpn: [] };
        for (const s of srvList) {
            const t = s.type || 'xray';
            if (!typeMap[t]) typeMap[t] = [];
            typeMap[t].push(s);
        }
        const typeIcon = { ssh: '🔒', xray: '📡', zivpn: '🔥' };
        for (const [t, servers] of Object.entries(typeMap)) {
            if (!servers.length) continue;
            for (const s of servers) {
                const perJamNormal = hitungPerJamPayg(1, s);
                const perJamFinal  = isResellerUser ? hitungHargaReseller(perJamNormal) : perJamNormal;
                const quotaStr     = CONFIG.DEFAULT_QUOTA === 0 ? 'Unlimited' : `${CONFIG.DEFAULT_QUOTA}GB`;
                lines.push(`│  ├ ${typeIcon[t] || '🌐'} *${s.name}*`);
                if (isResellerUser) {
                    lines.push(`│  │  ├ ⏱️ ~~${formatRp(perJamNormal)}~~ → ${formatRp(perJamFinal)}/jam 👑`);
                } else {
                    lines.push(`│  │  ├ ⏱️ ${formatRp(perJamFinal)}/jam`);
                }
                lines.push(`│  │  └ 💾 ${quotaStr} Bandwidth`);
            }
        }
        lines.push(`│  └ 🔗 *Tambah IP:* +Rp ${getHargaTambahIpPerJam()}/jam`);
    }

    const saldoLine = `💳 *Saldo:* ${formatRp(getSaldo(userId))}${isResellerUser ? '\n👑 *Status: Reseller (Diskon 50%)*' : ''}`;
    const menuText = `${getHeader('⚡ CREATE PAYG')}\n╭───────────────────╮\n│  Pilih layanan PAYG:\n${lines.join('\n')}\n╰───────────────────╯\n\n${saldoLine}`;
    await sendPoll(chatId, userId, menuText, ['▸ SSH', '▸ Trojan', '▸ VLess', '▸ VMess', '▸ ZiVPN', '◂ Kembali'], 'service_select_payg', {});
}

async function showServiceMenuTrial(chatId, userId) {
    const menuText = `${getHeader('⏱️ TRIAL AKUN')}\n\nPilih layanan untuk trial (${CONFIG.MAX_TRIAL_MENIT} menit):`;
    await sendPoll(chatId, userId, menuText, ['▸ SSH', '▸ Trojan', '▸ VLess', '▸ VMess', '▸ ZiVPN', '◂ Kembali'], 'service_select_trial', {});
}

async function showServiceMenuRenew(chatId, userId) {
    const srvList        = Object.values(SERVERS);
    const isResellerUser = isReseller(userId);
    let layananHarga     = '';
    if (srvList.length > 0) {
        const lines = [];
        lines.push(`│\n│  ⚙️ *LAYANAN & HARGA*`);
        if (isResellerUser) lines.push(`│  👑 *Harga Reseller (Diskon 50%)*`);
        const typeMap  = { ssh: [], xray: [], zivpn: [] };
        for (const s of srvList) {
            const t = s.type || 'xray';
            if (!typeMap[t]) typeMap[t] = [];
            typeMap[t].push(s);
        }
        const typeIcon = { ssh: '🔒', xray: '📡', zivpn: '🔥' };
        for (const [t, servers] of Object.entries(typeMap)) {
            if (!servers.length) continue;
            for (const s of servers) {
                const hargaNormal = getServerHargaPerHari(s);
                const hargaFinal  = isResellerUser ? hitungHargaReseller(hargaNormal) : hargaNormal;
                lines.push(`│  ├ ${typeIcon[t] || '🌐'} *${s.name}*`);
                if (isResellerUser) {
                    lines.push(`│  │  └ 💵 ~~${formatRp(hargaNormal)}~~ → ${formatRp(hargaFinal)}/hari 👑`);
                } else {
                    lines.push(`│  │  └ 💵 ${formatRp(hargaFinal)}/hari`);
                }
            }
        }
        layananHarga = '\n' + lines.join('\n');
    }
    const saldoLine = `💳 *Saldo:* ${formatRp(getSaldo(userId))}${isResellerUser ? '\n👑 *Status: Reseller (Diskon 50%)*' : ''}`;
    const menuText = `${getHeader('🔄 RENEW AKUN')}\n╭───────────────────╮\n│  Pilih layanan yang akan diperpanjang:${layananHarga}\n╰───────────────────╯\n\n${saldoLine}`;
    await sendPoll(chatId, userId, menuText, ['▸ SSH', '▸ Trojan', '▸ VLess', '▸ VMess', '▸ ZiVPN', '◂ Kembali'], 'service_select_renew', {});
}

async function showServerList(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    let txt = `${getHeader('📡 DAFTAR SERVER')}\n`;
    txt += `━━━━━━━━━━━━━━━━━━━\n`;
    
    for (const s of servers) {
        let icon = '🛡️';
        let typeLabel = '';
        
        if (s.type === 'zivpn') {
            icon = '🔥';
            typeLabel = 'ZiVPN';
        } else if (s.type === 'ssh') {
            icon = '🔒';
            typeLabel = 'SSH';
        } else if (s.type === 'xray') {
            icon = '📡';
            typeLabel = 'XRAY (VMess/VLess/Trojan)';
        }
        
        txt += `\n${icon} *${s.name}*\n`;
        txt += `   📋 Tipe: ${typeLabel}\n`;
        txt += `   📡 API: ${s.apiUrl}\n`;
        txt += `   🔑 Auth: ${s.authKey}\n`;
        txt += `   ━━━━━━━━━━━━━━━━━━━\n`;
    }
    
    await client.sendMessage(chatId, txt);
    await showServerMenu(chatId, userId);
}

// ==================== PROCESS EDIT FUNCTIONS ====================
async function processEditHarga(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_harga') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }
    
    const newHarga = parseInt(input);
    if (isNaN(newHarga) || newHarga < 100) {
        await sendAutoDelete(chatId, '❌ Harga tidak valid. Minimal Rp 100');
        return false;
    }
    
    updateConfig('HARGA_PER_HARI_PER_IP', newHarga);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *Harga berhasil diubah!*\n\n💰 Harga baru: *Rp ${newHarga}/hari*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditTrialMenit(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_trial_menit') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }
    
    const newTrial = parseInt(input);
    if (isNaN(newTrial) || newTrial < 1) {
        await sendAutoDelete(chatId, '❌ Durasi tidak valid');
        return false;
    }
    
    updateConfig('MAX_TRIAL_MENIT', newTrial);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *Max Trial berhasil diubah!*\n\n⏱️ Max Trial baru: *${newTrial} menit*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditTrialPerHari(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_trial_per_hari') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }
    
    const newLimit = parseInt(input);
    if (isNaN(newLimit) || newLimit < 1) {
        await sendAutoDelete(chatId, '❌ Batas tidak valid');
        return false;
    }
    
    updateConfig('MAX_TRIAL_PER_USER', newLimit);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *Max Trial/Hari berhasil diubah!*\n\n🎫 Max Trial baru: *${newLimit}x/hari*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditIpLimit(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_ip_limit') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }
    
    const newIpLimit = parseInt(input);
    if (isNaN(newIpLimit) || newIpLimit < 1) {
        await sendAutoDelete(chatId, '❌ IP Limit tidak valid');
        return false;
    }
    
    updateConfig('MAX_IP_LIMIT', newIpLimit);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *Max IP Limit berhasil diubah!*\n\n🔌 IP Limit baru: *${newIpLimit} IP*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditMinTopup(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_min_topup') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }
    
    const newMinTopup = parseInt(input);
    if (isNaN(newMinTopup) || newMinTopup < 1000) {
        await sendAutoDelete(chatId, '❌ Minimal Topup tidak valid (min Rp 1.000)');
        return false;
    }
    
    updateConfig('MIN_TOPUP', newMinTopup);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *Minimal Topup berhasil diubah!*\n\n💵 Min Topup baru: *${formatRp(newMinTopup)}*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditMerchantName(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_merchant_name') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }
    
    if (!input || input.length < 3) {
        await sendAutoDelete(chatId, '❌ Nama merchant terlalu pendek');
        return false;
    }
    
    updateConfig('MERCHANT_NAME', input);
    delete processState[userId];
    await client.sendMessage(chatId, `✅ *Nama Merchant berhasil diubah!*\n\n🏪 Merchant baru: *${input}*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditQrisFee(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_qris_fee') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditHargaMenu(chatId, userId);
        return true;
    }

    const newFee = parseFloat(input);
    if (isNaN(newFee) || newFee < 0 || newFee > 10) {
        await sendAutoDelete(chatId, '❌ Fee tidak valid. Masukkan angka 0–10\nContoh: *0.7* untuk 0.7%');
        return false;
    }

    updateConfig('QRIS_FEE_PERSEN', newFee);
    delete processState[userId];
    const feeText = newFee === 0 ? 'Tidak aktif (0%)' : `${newFee}%`;
    await client.sendMessage(chatId, `✅ *Fee QRIS berhasil diubah!*\n\n💸 Fee baru: *${feeText}*\n\nBerlaku untuk QRIS Dinamis dan QRIS Pakasir.\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditHargaMenu(chatId, userId);
    return true;
}

async function processEditQuota(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_quota') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }
    
    const newQuota = parseInt(input);
    if (isNaN(newQuota) || newQuota < 0) {
        await sendAutoDelete(chatId, '❌ Quota tidak valid. Masukkan angka (0 = Unlimited, atau minimal 1 GB)');
        return false;
    }
    
    updateConfig('DEFAULT_QUOTA', newQuota);
    delete processState[userId];
    const quotaDisplay = newQuota === 0 ? '♾️ Unlimited' : `${newQuota} GB`;
    await client.sendMessage(chatId, `✅ *Default Quota berhasil diubah!*\n\n💾 Quota baru: *${quotaDisplay}*\n\n_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditHargaTambahIp(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_harga_tambah_ip') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }

    const newHarga = parseInt(input);
    if (isNaN(newHarga) || newHarga < 0) {
        await sendAutoDelete(chatId, '❌ Harga tidak valid. Masukkan angka positif (Rupiah per bulan)');
        return false;
    }

    updateConfig('HARGA_TAMBAH_IP_PER_BULAN', newHarga);
    delete processState[userId];
    await client.sendMessage(chatId,
        `✅ *Harga Tambah IP berhasil diubah!*\n\n` +
        `🔌 Harga baru: *Rp ${newHarga.toLocaleString('id-ID')}/bulan*\n` +
        `≈ *Rp ${getHargaTambahIpPerHari()}/hari* per IP tambahan\n` +
        `≈ *Rp ${getHargaTambahIpPerJam()}/jam* per IP tambahan\n\n` +
        `_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function processEditBiayaJoinReseller(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_biaya_join_reseller') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditHargaMenu(chatId, userId);
        return true;
    }

    const newBiaya = parseInt(input);
    if (isNaN(newBiaya) || newBiaya < 0) {
        await sendAutoDelete(chatId, '❌ Biaya tidak valid. Masukkan angka positif dalam Rupiah (contoh: 15000)');
        return false;
    }

    BIAYA_DAFTAR_RESELLER = newBiaya;
    updateEnvValue('BIAYA_DAFTAR_RESELLER', newBiaya.toString());
    delete processState[userId];
    await client.sendMessage(chatId,
        `✅ *Biaya Join Reseller berhasil diubah!*\n\n` +
        `💎 Biaya baru: *${formatRp(newBiaya)}*\n\n` +
        `_Perubahan langsung aktif tanpa restart._`);
    await showEditHargaMenu(chatId, userId);
    return true;
}

async function processEditQrisString(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_qris_string') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showEditDataMenu(chatId, userId);
        return true;
    }

    if (input.length < 20) {
        await sendAutoDelete(chatId, '❌ String QRIS terlalu pendek. Pastikan Anda mengirim string QRIS yang lengkap.');
        return false;
    }

    // Simpan ke runtime dan .env
    QRIS_STATIS = input;
    updateEnvValue('QRIS_STATIS', input);

    delete processState[userId];
    const preview = input.substring(0, 50) + (input.length > 50 ? '...' : '');
    await client.sendMessage(chatId,
        `✅ *QRIS Statis berhasil diupdate!*\n\n` +
        `📋 Preview:\n_${preview}_\n\n` +
        `📏 Panjang: ${input.length} karakter\n\n` +
        `_Perubahan langsung aktif tanpa restart._`);
    await showEditDataMenu(chatId, userId);
    return true;
}

async function showServerDetailList(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    const options = servers.map((s, i) => {
        let icon = '';
        if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        else if (s.type === 'zivpn') icon = '🔥';
        return `${icon} ${s.name} (${s.type.toUpperCase()})`;
    });
    options.push('◂ Kembali');
    
    const headerText = `${getHeader('📡 LIHAT DETAIL SERVER')}\n\n📋 Pilih server yang ingin dilihat:\n`;
    
    await sendPoll(chatId, userId, headerText, options, 'view_server_detail', { servers: servers });
}

async function showServiceStatusSelect(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server.');
        await showServerMenu(chatId, userId);
        return;
    }

    const options = servers.map(s => {
        const icon = s.type === 'ssh' ? '🔒' : s.type === 'xray' ? '📡' : '🔥';
        return `${icon} ${s.name}`;
    });
    options.push('◂ Kembali');

    const headerText = `${getHeader('🖥️ STATUS SERVICE SERVER')}\n\n📋 Pilih server untuk cek status service:\n`;

    await sendPoll(chatId, userId, headerText, options, 'service_status_select', { servers });
}

async function handleViewServiceStatus(chatId, userId, server, loadingMsg = null) {
    try {
        const response = await axios.post(
            `${server.apiUrl}/api/services/status`,
            {},
            { headers: { 'x-api-key': server.authKey }, timeout: 30000 }
        );

        // Hapus pesan loading
        if (loadingMsg) {
            try { await loadingMsg.delete(true); } catch(e) {}
        }

        const data = response.data;
        if (!data.success) {
            await sendAutoDelete(chatId, `❌ Gagal ambil status: ${data.message || 'Unknown error'}`, 10000);
            await showServerMenu(chatId, userId);
            return;
        }

        const sys = data.data.system;
        const svc = data.data.services;
        const icon = server.type === 'ssh' ? '🔒' : server.type === 'xray' ? '📡' : '🔥';

        const st = (v) => v ? '✅ Running' : '❌ Stopped';

        const msg = `${getHeader('🖥️ STATUS SERVICE')}
${icon} *${server.name}*
━━━━━━━━━━━━━━━━━━━━━
🖥️ *OS*       : ${sys.os}
🌐 *IP*       : \`${sys.ip}\`
🔗 *Domain*   : \`${sys.domain}\`
💻 *CPU*      : ${sys.cpu}
🔢 *Cores*    : ${sys.cores}
🧠 *RAM*      : ${sys.ram_used} / ${sys.ram_total} (${sys.ram_percent})
━━━━━━━━━━━━━━━━━━━━━
📋 *SERVICE STATUS*
━━━━━━━━━━━━━━━━━━━━━
🔄 WS: ${st(svc.ws)}
🔒 SSH: ${st(svc.ssh)}
📡 Xray: ${st(svc.xray)}
⏰ Cron: ${st(svc.cron)}
🌐 Nginx: ${st(svc.nginx)}
🔥 ZiVPN: ${st(svc.zivpn)}
🛡️ OpenVPN: ${st(svc.openvpn)}
⚖️ HAProxy: ${st(svc.haproxy)}
🚫 Fail2Ban: ${st(svc.fail2ban)}
🔐 IPTables: ${st(svc.iptables)}
🔁 RC-Local: ${st(svc.rcLocal)}
💧 Dropbear: ${st(svc.dropbear)}
📶 UDP Custom: ${st(svc.udp)}
🎮 BadVPN 7100: ${st(svc.badvpn1)}
🎮 BadVPN 7200: ${st(svc.badvpn2)}
🎮 BadVPN 7300: ${st(svc.badvpn3)}
━━━━━━━━━━━━━━━━━━━━━
📅 *Waktu*: ${formatTimestamp()}`;

        await sendAutoDelete(chatId, msg, 10000);

    } catch (err) {
        // Hapus pesan loading jika error
        if (loadingMsg) {
            try { await loadingMsg.delete(true); } catch(e) {}
        }
        await sendAutoDelete(chatId, `❌ Gagal koneksi ke server *${server.name}*\n\n_${err.message}_`, 10000);
    }

    await showServerMenu(chatId, userId);
}

async function showServerEditList(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server untuk diedit.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    const options = servers.map((s, i) => {
        let icon = '';
        if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        else if (s.type === 'zivpn') icon = '🔥';
        return `${icon} ${s.name} (${s.type.toUpperCase()})`;
    });
    options.push('❌ Batal');
    
    const headerText = `${getHeader('✏️ EDIT SERVER')}\n\n📋 Pilih server yang akan diedit:\n`;
    
    await sendPoll(chatId, userId, headerText, options, 'select_server_to_edit', { servers: servers });
}

async function showServerDeleteList(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server untuk dihapus.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    const options = servers.map((s, i) => {
        let icon = '';
        if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        else if (s.type === 'zivpn') icon = '🔥';
        return `${icon} ${s.name} (${s.type.toUpperCase()})`;
    });
    options.push('❌ Batal');
    
    const headerText = `${getHeader('🗑️ HAPUS SERVER')}\n\n⚠️ *Peringatan!* Server yang dihapus tidak dapat dikembalikan.\n\n📋 Pilih server yang akan dihapus:\n`;
    
    await sendPoll(chatId, userId, headerText, options, 'select_server_to_delete', { servers: servers });
}

// ==================== PROCESS EDIT SERVER COMPONENTS ====================
async function processEditServerName(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_name') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }
    
    if (!input || input.length < 3) {
        await sendAutoDelete(chatId, '❌ Nama terlalu pendek (minimal 3 karakter)');
        return false;
    }
    
    const serverId = state.serverId;
    const oldName = SERVERS[serverId].name;
    
    SERVERS[serverId].name = input;
    saveServers(SERVERS);
    
    await sendAutoDelete(chatId, `✅ Nama server berhasil diubah dari *${oldName}* menjadi *${input}*`);
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

async function processEditServerType(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_type') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }
    
    const typeMap = {
        '1': 'ssh',
        '2': 'xray',
        '3': 'zivpn'
    };
    
    let newType = typeMap[input];
    if (!newType) {
        await sendAutoDelete(chatId, '❌ Pilihan tidak valid. Kirim nomor 1-3');
        return false;
    }
    
    const serverId = state.serverId;
    const oldType = SERVERS[serverId].type;
    
    SERVERS[serverId].type = newType;
    saveServers(SERVERS);
    
    let typeIcon = '';
    if (newType === 'ssh') typeIcon = '🔒';
    else if (newType === 'xray') typeIcon = '📡';
    else if (newType === 'zivpn') typeIcon = '🔥';
    
    await sendAutoDelete(chatId, `✅ Tipe server berhasil diubah dari *${oldType.toUpperCase()}* menjadi ${typeIcon} *${newType.toUpperCase()}*`);
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

async function processEditServerDomain(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_domain') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }
    
    // Format: domain:port
    const parts = input.split(':');
    if (parts.length !== 2) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan: *domain:port*\nContoh: *cloud.peyx.site:8585*');
        return false;
    }
    
    const domain = parts[0];
    const port = parseInt(parts[1]);
    
    if (isNaN(port)) {
        await sendAutoDelete(chatId, '❌ Port harus berupa angka!');
        return false;
    }
    
    if (!domain || domain.length < 3) {
        await sendAutoDelete(chatId, '❌ Domain tidak valid!');
        return false;
    }
    
    const serverId = state.serverId;
    const oldApiUrl = SERVERS[serverId].apiUrl;
    
    SERVERS[serverId].apiUrl = `http://${domain}:${port}`;
    saveServers(SERVERS);
    
    await sendAutoDelete(chatId, `✅ Domain & port berhasil diubah dari *${oldApiUrl}* menjadi *http://${domain}:${port}*`);
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

async function processEditServerAuth(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_auth') return false;
    
    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }
    
    if (!input || input.length < 5) {
        await sendAutoDelete(chatId, '❌ Auth key terlalu pendek (minimal 5 karakter)');
        return false;
    }
    
    const serverId = state.serverId;
    const oldAuth = SERVERS[serverId].authKey;
    
    SERVERS[serverId].authKey = input;
    saveServers(SERVERS);
    
    await sendAutoDelete(chatId, `✅ Auth key berhasil diubah dari \`${oldAuth}\` menjadi \`${input}\``);
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

async function processEditServerHarga(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_harga') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }

    const newHarga = parseInt(input);
    if (isNaN(newHarga) || newHarga < 0) {
        await sendAutoDelete(chatId, '❌ Harga tidak valid. Masukkan angka (minimal 0 untuk reset ke global).');
        return false;
    }

    const serverId = state.serverId;
    if (newHarga === 0) {
        // Reset ke harga global
        SERVERS[serverId].hargaPerHari = null;
        saveServers(SERVERS);
        await client.sendMessage(chatId,
            `✅ *Harga server direset ke global!*\n\n` +
            `🌐 Server: *${SERVERS[serverId].name}*\n` +
            `💰 Harga : *Rp ${CONFIG.HARGA_PER_HARI_PER_IP}/hari* (global)\n\n` +
            `_Perubahan langsung aktif._`);
    } else {
        SERVERS[serverId].hargaPerHari = newHarga;
        saveServers(SERVERS);
        await client.sendMessage(chatId,
            `✅ *Harga server berhasil diubah!*\n\n` +
            `🌐 Server: *${SERVERS[serverId].name}*\n` +
            `💰 Harga : *Rp ${newHarga}/hari* (custom)\n\n` +
            `_Perubahan langsung aktif._`);
    }
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

// ==================== SERVER MANAGEMENT ====================
async function showServerMenu(chatId, userId) {
    const servers = Object.values(SERVERS);
    
    // Hitung statistik server per tipe
    const sshCount = servers.filter(s => s.type === 'ssh').length;
    const xrayCount = servers.filter(s => s.type === 'xray').length;
    const zivpnCount = servers.filter(s => s.type === 'zivpn').length;

    // Buat daftar server untuk ditampilkan
    let serverList = '';
    for (let i = 0; i < servers.length; i++) {
        const s = servers[i];
        let icon = '';
        if (s.type === 'ssh') icon = '🔒';
        else if (s.type === 'xray') icon = '📡';
        else if (s.type === 'zivpn') icon = '🔥';
        serverList += `\n${icon} ${i+1}. *${s.name}* (${s.type.toUpperCase()})`;
    }

    const menuText = `${getHeader('⚙️ SERVER MANAGEMENT')}
╭───────────────────╮
│ ├ *Total Server:* ${servers.length}
│ ├ ├ 🔒 SSH Server   : ${sshCount}
│ ├ ├ 📡 XRAY Server  : ${xrayCount}
│ ├ └ 🔥 ZiVPN Server : ${zivpnCount}
╰───────────────────╯
${servers.length > 0 ? `\n📋 *Daftar Server:*${serverList}` : '\n📭 Belum ada server'}

📌 Pilih aksi di bawah ini:`;

    const serverOptions = [
        '▸ Lihat Detail Server 👀',
        '▸ Status Service Server 🖥️',
        '▸ Tambah Server ➕',
        '▸ Edit Server ✏️',
        '▸ Hapus Server 🗑️',
        '◂ Kembali 🔙'
    ];
    
    await sendPoll(chatId, userId, menuText, serverOptions, 'server_menu', {});
}

async function handleAddServer(chatId, userId) {
    processState[userId] = { action: 'add_server', waitingForInput: true };
    await client.sendMessage(chatId,
        `${getHeader('➕ TAMBAH SERVER')}

📝 Format:
\`nama.tipe.domain:port.auth_key\`

*Tipe server (pilih salah satu):*
┌─────────────────────┐
│ 🔒 \`ssh\`   → Untuk SSH         
│ 📡 \`xray\`  → Untuk VMess/VLess/Trojan 
│ 🔥 \`zivpn\` → Untuk ZiVPN        
└─────────────────────┘

*Contoh:*
▸ SSH:   \`server1.ssh.example.com:22.key123\`
▸ XRAY:  \`server2.xray.example.com:8585.key456\`
▸ ZiVPN: \`server3.zivpn.example.com:8080.key789\`

Ketik *cancel* untuk batal`);
}

async function processAddServer(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'add_server') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }

    // Cari titik pertama (pemisah nama dan tipe)
    const firstDotIndex = input.indexOf('.');
    if (firstDotIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah!\n\nGunakan: *nama.tipe.domain:port.auth_key*\nContoh: *server1.ssh.example.com:22.key123*');
        return false;
    }
    
    const name = input.substring(0, firstDotIndex).trim();
    const remaining = input.substring(firstDotIndex + 1).trim();
    
    // Cari titik kedua (pemisah tipe dan domain)
    const secondDotIndex = remaining.indexOf('.');
    if (secondDotIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Tipe server tidak ditemukan.\n\nGunakan: *nama.tipe.domain:port.auth_key*');
        return false;
    }
    
    const type = remaining.substring(0, secondDotIndex).toLowerCase();
    const rest = remaining.substring(secondDotIndex + 1);
    
    // Validasi tipe server
    const validTypes = ['ssh', 'xray', 'zivpn'];
    if (!validTypes.includes(type)) {
        await sendAutoDelete(chatId, `❌ Tipe server *${type}* tidak dikenal!\n\nTipe yang tersedia:\n🔒 ssh\n📡 xray\n🔥 zivpn\n\nContoh: *server1.ssh.example.com:22.key123*`);
        return false;
    }
    
    // Cari titik terakhir atau colon untuk auth_key
    const lastColonIndex = rest.lastIndexOf(':');
    if (lastColonIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan domain:port.auth_key\nContoh: *example.com:8585.key123*');
        return false;
    }
    
    // Pisahkan domain:port dan auth_key
    const domainPortPart = rest.substring(0, lastColonIndex);
    const authKey = rest.substring(lastColonIndex + 1);
    
    // Pisahkan domain dan port
    const portColonIndex = domainPortPart.lastIndexOf(':');
    if (portColonIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan domain:port\nContoh: *example.com:8585*');
        return false;
    }
    
    const domain = domainPortPart.substring(0, portColonIndex);
    const port = parseInt(domainPortPart.substring(portColonIndex + 1));
    
    if (isNaN(port)) {
        await sendAutoDelete(chatId, '❌ Port harus berupa angka!');
        return false;
    }
    
    if (!authKey || authKey.length < 5) {
        await sendAutoDelete(chatId, '❌ Auth key terlalu pendek (minimal 5 karakter)!');
        return false;
    }

    // Buat server baru
    const newId = generateServerId();
    SERVERS[newId] = { 
        id: newId, 
        name: name, 
        apiUrl: `http://${domain}:${port}`,
        authKey: authKey, 
        type: type
    };
    saveServers(SERVERS);

    // Pesan sukses dengan informasi tipe
    let typeIcon = '';
    let typeLabel = '';
    if (type === 'ssh') {
        typeIcon = '🔒';
        typeLabel = 'SSH';
    } else if (type === 'xray') {
        typeIcon = '📡';
        typeLabel = 'XRAY (VMess/VLess/Trojan)';
    } else if (type === 'zivpn') {
        typeIcon = '🔥';
        typeLabel = 'ZiVPN';
    }

    await client.sendMessage(chatId, 
        `✅ *Server berhasil ditambahkan!*\n\n` +
        `${typeIcon} *${name}*\n` +
        `📋 Tipe: ${typeLabel}\n` +
        `📡 API: http://${domain}:${port}\n` +
        `🔑 Auth: ${authKey}`);
    
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}async function processAddServer(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'add_server') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }

    // ==================== PARSING DARI BELAKANG ====================
    // Format: NAMA.TIPE.DOMAIN:PORT.AUTH_KEY
    // Contoh: ID NEVACLOUD.ssh.cloud.peyx.site:8585.PX-LxwmRU46fI
    
    // Step 1: Cari titik terakhir (pemisah auth_key)
    const lastDotIndex = input.lastIndexOf('.');
    if (lastDotIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan: *nama.tipe.domain:port.auth_key*');
        return false;
    }
    
    const authKey = input.substring(lastDotIndex + 1);
    const beforeAuth = input.substring(0, lastDotIndex);
    
    // Step 2: Cari colon (pemisah domain:port)
    const colonIndex = beforeAuth.lastIndexOf(':');
    if (colonIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan: *domain:port*\nContoh: *cloud.peyx.site:8585*');
        return false;
    }
    
    const domainPort = beforeAuth.substring(0, colonIndex);
    const portStr = beforeAuth.substring(colonIndex + 1);
    const port = parseInt(portStr);
    
    if (isNaN(port)) {
        await sendAutoDelete(chatId, '❌ Port harus berupa angka!');
        return false;
    }
    
    // Step 3: Cari titik pertama dan kedua di domainPort untuk pisahkan nama dan tipe
    // domainPort berisi: NAMA.TIPE.DOMAIN
    const firstDotInDomain = domainPort.indexOf('.');
    if (firstDotInDomain === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan: *nama.tipe.domain*');
        return false;
    }
    
    const name = domainPort.substring(0, firstDotInDomain);
    const remaining = domainPort.substring(firstDotInDomain + 1);
    
    // Step 4: Cari titik berikutnya untuk pisahkan tipe dan domain
    const secondDotInRemaining = remaining.indexOf('.');
    if (secondDotInRemaining === -1) {
        // Format: nama.tipe.domain (tanpa titik tambahan)
        const type = remaining;
        const domain = '';
        await sendAutoDelete(chatId, '❌ Format domain salah! Gunakan: *nama.tipe.domain.com*');
        return false;
    }
    
    const type = remaining.substring(0, secondDotInRemaining);
    const domain = remaining.substring(secondDotInRemaining + 1);
    
    // Validasi
    const validTypes = ['ssh', 'xray', 'zivpn'];
    if (!validTypes.includes(type.toLowerCase())) {
        await sendAutoDelete(chatId, `❌ Tipe server *${type}* tidak dikenal!\n\nTipe yang tersedia:\n🔒 ssh\n📡 xray\n🔥 zivpn`);
        return false;
    }
    
    if (!domain || domain.length < 3) {
        await sendAutoDelete(chatId, '❌ Domain tidak valid!');
        return false;
    }
    
    if (!authKey || authKey.length < 5) {
        await sendAutoDelete(chatId, '❌ Auth key terlalu pendek (minimal 5 karakter)!');
        return false;
    }

    // Buat server baru
    const newId = generateServerId();
    SERVERS[newId] = { 
        id: newId, 
        name: name, 
        apiUrl: `http://${domain}:${port}`,
        authKey: authKey, 
        type: type.toLowerCase()
    };
    saveServers(SERVERS);

    // Pesan sukses
    let typeIcon = '';
    let typeLabel = '';
    if (type === 'ssh') {
        typeIcon = '🔒';
        typeLabel = 'SSH';
    } else if (type === 'xray') {
        typeIcon = '📡';
        typeLabel = 'XRAY';
    } else if (type === 'zivpn') {
        typeIcon = '🔥';
        typeLabel = 'ZiVPN';
    }

    await client.sendMessage(chatId, 
        `✅ *Server berhasil ditambahkan!*\n\n` +
        `${typeIcon} *${name}*\n` +
        `📋 Tipe: ${typeLabel}\n` +
        `🌐 Domain: ${domain}\n` +
        `🔌 Port: ${port}\n` +
        `🔑 Auth: ${authKey}`);
    
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

async function handleEditServer(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await sendAutoDelete(chatId, '📭 Tidak ada server untuk diedit.');
        await showServerMenu(chatId, userId);
        return;
    }
    
    let serverList = `${getHeader('✏️ EDIT SERVER')}\n\n`;
    serverList += `📋 *Daftar Server:*\n`;
    serverList += `━━━━━━━━━━━━━━━━━━━━\n\n`;
    
    for (let i = 0; i < servers.length; i++) {
        const s = servers[i];
        let typeIcon = '';
        if (s.type === 'ssh') typeIcon = '🔒';
        else if (s.type === 'xray') typeIcon = '📡';
        else if (s.type === 'zivpn') typeIcon = '🔥';
        
        serverList += `${i+1}. ${typeIcon} *${s.name}*\n`;
        serverList += `   📋 Tipe: ${s.type.toUpperCase()}\n`;
        serverList += `   📡 ${s.apiUrl}\n\n`;
    }
    
    serverList += `━━━━━━━━━━━━━━━━━━━━\n`;
    serverList += `📌 Kirim *NOMOR* server yang akan diedit (1-${servers.length})\n`;
    serverList += `📌 Ketik *cancel* untuk batal\n\n`;
    serverList += `*Format data baru:*\n`;
    serverList += `\`nama.tipe.domain:port.auth_key\`\n\n`;
    serverList += `*Contoh:*\n`;
    serverList += `▸ SSH:   \`server1.ssh.example.com:22.key123\`\n`;
    serverList += `▸ XRAY:  \`server2.xray.example.com:8585.key456\`\n`;
    serverList += `▸ ZiVPN: \`server3.zivpn.example.com:8080.key789\``;
    
    await client.sendMessage(chatId, serverList);
    
    processState[userId] = { 
        action: 'edit_server_select', 
        servers: servers,
        waitingForInput: true 
    };
}

async function processEditServerSelect(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_select') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }

    const choice = parseInt(input);
    if (isNaN(choice) || choice < 1 || choice > state.servers.length) {
        await sendAutoDelete(chatId, `❌ Pilihan tidak valid. Kirim angka 1-${state.servers.length}`);
        return false;
    }

    const selectedServer = state.servers[choice - 1];
    
    await client.sendMessage(chatId, 
        `✏️ *EDIT SERVER: ${selectedServer.name}*\n\n` +
        `📋 *Data Saat Ini:*\n` +
        `📛 Nama: ${selectedServer.name}\n` +
        `🏷️ Tipe: ${selectedServer.type}\n` +
        `🌐 API: ${selectedServer.apiUrl}\n` +
        `🔑 Auth Key: ${selectedServer.authKey}\n\n` +
        `📝 *Kirim data baru dengan FORMAT SAMA:*\n` +
        `\`nama.tipe.domain:port.auth_key\`\n\n` +
        `Ketik *cancel* untuk batal`);
    
    processState[userId] = { 
        action: 'edit_server_data', 
        serverId: selectedServer.id,
        waitingForInput: true 
    };
    
    return true;
}

async function processEditServerData(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'edit_server_data') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }

    // Parse input sama seperti add server
    const firstDotIndex = input.indexOf('.');
    if (firstDotIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan: *nama.tipe.domain:port.auth_key*');
        return false;
    }
    
    const name = input.substring(0, firstDotIndex).trim();
    const remaining = input.substring(firstDotIndex + 1).trim();
    
    const secondDotIndex = remaining.indexOf('.');
    if (secondDotIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Tipe server tidak ditemukan.');
        return false;
    }
    
    const type = remaining.substring(0, secondDotIndex).toLowerCase();
    const rest = remaining.substring(secondDotIndex + 1);
    
    // Validasi tipe
    const validTypes = ['ssh', 'xray', 'zivpn'];
    if (!validTypes.includes(type)) {
        await sendAutoDelete(chatId, `❌ Tipe server *${type}* tidak dikenal!\n\nTipe yang tersedia: ssh, xray, zivpn`);
        return false;
    }
    
    const lastColonIndex = rest.lastIndexOf(':');
    if (lastColonIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan domain:port.auth_key');
        return false;
    }
    
    const domainPortPart = rest.substring(0, lastColonIndex);
    const authKey = rest.substring(lastColonIndex + 1);
    
    const portColonIndex = domainPortPart.lastIndexOf(':');
    if (portColonIndex === -1) {
        await sendAutoDelete(chatId, '❌ Format salah! Gunakan domain:port');
        return false;
    }
    
    const domain = domainPortPart.substring(0, portColonIndex);
    const port = parseInt(domainPortPart.substring(portColonIndex + 1));
    
    if (isNaN(port)) {
        await sendAutoDelete(chatId, '❌ Port harus berupa angka!');
        return false;
    }
    
    if (!authKey || authKey.length < 5) {
        await sendAutoDelete(chatId, '❌ Auth key terlalu pendek (minimal 5 karakter)!');
        return false;
    }

    // Update server
    const serverId = state.serverId;
    const oldName = SERVERS[serverId].name;
    const oldType = SERVERS[serverId].type;
    
    SERVERS[serverId] = { 
        ...SERVERS[serverId],
        id: serverId,
        name: name, 
        apiUrl: `http://${domain}:${port}`, 
        authKey: authKey, 
        type: type
    };
    saveServers(SERVERS);

    let typeIcon = '';
    let typeLabel = '';
    if (type === 'ssh') {
        typeIcon = '🔒';
        typeLabel = 'SSH';
    } else if (type === 'xray') {
        typeIcon = '📡';
        typeLabel = 'XRAY';
    } else if (type === 'zivpn') {
        typeIcon = '🔥';
        typeLabel = 'ZiVPN';
    }

    await client.sendMessage(chatId, 
        `✅ *Server berhasil diupdate!*\n\n` +
        `📛 Nama: ${oldName} → *${name}*\n` +
        `🏷️ Tipe: ${oldType.toUpperCase()} → ${typeIcon} *${typeLabel}*\n` +
        `🌐 API: http://${domain}:${port}\n` +
        `🔑 Auth Key: ${authKey}`);
    
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

async function handleDeleteServer(chatId, userId) {
    processState[userId] = { action: 'delete_server', waitingForInput: true };
    await client.sendMessage(chatId, `${getHeader('🗑️ HAPUS SERVER')}\n\nKirim nama server:\nKetik *cancel* untuk batal`);
}

async function processDeleteServer(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'delete_server') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showServerMenu(chatId, userId);
        return true;
    }

    let found = null;
    for (const [id, s] of Object.entries(SERVERS)) {
        if (s.name.toLowerCase() === input.toLowerCase()) { found = id; break; }
    }

    if (!found) {
        await sendAutoDelete(chatId, `❌ Server "${input}" tidak ditemukan.`);
        return false;
    }

    const name = SERVERS[found].name;
    delete SERVERS[found];
    saveServers(SERVERS);

    await sendAutoDelete(chatId, `✅ Server *${name}* dihapus.`);
    delete processState[userId];
    await showServerMenu(chatId, userId);
    return true;
}

// ==================== GET ALL USERS FOR SELECTION ====================
async function getAllUsersForSelection() {
    const allUserIds = getAllUserIds();
    const userList = [];
    
    console.log(`📊 Getting users for selection, total unique users: ${allUserIds.size}`);
    
    for (const userId of allUserIds) {
        try {
            const name = await getUserName(userId);
            const saldo = getSaldo(userId);
            const akunCount = getJumlahAkun(userId);
            
            userList.push({
                userId: userId,
                name: name || 'Unknown',
                saldo: saldo || 0,
                akunCount: akunCount || 0
            });
        } catch(e) {
            userList.push({
                userId: userId,
                name: 'User',
                saldo: getSaldo(userId) || 0,
                akunCount: getJumlahAkun(userId) || 0
            });
        }
    }
    
    userList.sort((a, b) => a.name.localeCompare(b.name));
    return userList;
}

// ==================== ADMIN FUNCTIONS ====================
async function showAllUserSaldo(chatId, adminId) {
    // Ambil SEMUA user dari semua sumber (saldo, akun, transaksi, usernames, trial)
    const allUserIds = getAllUserIds();

    if (allUserIds.size === 0) {
        await sendAutoDelete(chatId, '📭 Belum ada user yang terdaftar.');
        return;
    }

    const saldoData = loadSaldo();
    const akunData = loadAkun();

    const userList = [];
    for (const uid of allUserIds) {
        if (uid && uid.includes('@newsletter')) continue;

        let name = await getUserName(uid);
        if (!name || name === 'User' || name === uid) name = 'Unknown';

        // Resolve nomor HP
        let phone = '';
        const cleanUid = uid.replace(/[^0-9]/g, '');
        if (isLID(cleanUid)) {
            const cached = lidPhoneCache.get(cleanUid);
            if (cached) {
                phone = cached;
            } else {
                try { phone = await getPhoneNumberFromId(uid); } catch(e) { phone = ''; }
            }
        } else {
            phone = cleanUid;
        }

        userList.push({
            userId: uid,
            name: name,
            phone: phone,
            saldo: saldoData[uid] || 0,
            akunCount: akunData[uid] ? akunData[uid].length : 0
        });
    }

    userList.sort((a, b) => b.saldo - a.saldo);

    // Helper optKey (konsisten dengan handler)
    function makeOptKey(user) {
        const shortName = sanitizeForPoll(user.name, 12);
        const phoneDigits = user.phone ? user.phone.toString().replace(/[^0-9]/g, '') : '';
        const shortPhone = phoneDigits.length >= 4 ? phoneDigits.slice(-8) : (phoneDigits || '-');
        const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
        return `${shortName} (${shortPhone}) | ${saldoShort}`;
    }

    // WhatsApp max 12 opsi. 7 user + Next + Batal = 9 (aman)
    const itemsPerPage = 7;
    const options = [];
    const userMap = {};

    for (let i = 0; i < Math.min(itemsPerPage, userList.length); i++) {
        const user = userList[i];
        let optKey = makeOptKey(user);
        let suffix = 1;
        while (userMap[optKey]) optKey = `${makeOptKey(user)} #${++suffix}`;
        options.push(optKey);
        userMap[optKey] = user;
    }

    if (userList.length > itemsPerPage) options.push('📄 Next Page ➡️');
    options.push('🔍 Cari Nama/Nomor');
    options.push('❌ Batal');

    const totalPages = Math.ceil(userList.length / itemsPerPage);
    const headerText = `${getHeader('💰 EDIT SALDO USER')}\n\n` +
        `📋 Total: *${userList.length} user* | Hal 1/${totalPages}\n` +
        `Klik user untuk *Tambah/Kurang Saldo*:\n\n`;

    await sendPoll(chatId, adminId, headerText, options, 'select_user_for_saldo_mode', {
        userList: userList,
        currentPage: 0,
        itemsPerPage: itemsPerPage,
        userMap: userMap
    });
}

async function showAllUserAkun(chatId) {
    const akun = loadAkun();
    const allUsers = getAllUserIds();
    
    // Buat array dari semua user yang memiliki akun
    const usersWithAkun = [];
    for (const userId of allUsers) {
        const userAkun = akun[userId] || [];
        if (userAkun.length > 0) {
            usersWithAkun.push({
                userId: userId,
                akun: userAkun
            });
        }
    }
    
    usersWithAkun.sort((a, b) => b.akun.length - a.akun.length);

    if (usersWithAkun.length === 0) {
        await sendAutoDelete(chatId, '📭 Belum ada akun yang dibuat.');
        return;
    }

    let msg = `${getHeader('📋 SEMUA AKUN USER')}\n`;
    msg += `╭───────────────────╮\n`;
    msg += `│ 📊 Total User : ${usersWithAkun.length} user\n`;
    msg += `│ 📦 Total Akun : ${getAllAkunCount()}\n`;
    msg += `╰───────────────────╯\n\n`;
    
    msg += `┏━━━━━━━━━━━━━━━━━━━┓\n`;

    for (let i = 0; i < Math.min(20, usersWithAkun.length); i++) {
        const user = usersWithAkun[i];
        const name = await getUserName(user.userId);
        
        msg += `┃ 👤 *${i+1}. ${name}*\n`;
        msg += `┃    🆔 \`${user.userId}\`\n`;
        msg += `┃    📦 ${user.akun.length} akun\n`;
        msg += `┃    ─────────────────\n`;
        
        for (let idx = 0; idx < Math.min(3, user.akun.length); idx++) {
            const ak = user.akun[idx];
            const type = ak.serviceType?.toUpperCase() || 'VPN';
            const identifier = ak.username || ak.password || '-';
            const expired = ak.expired || '-';
            
            msg += `┃    ${idx+1}. ${type} │ ${identifier}\n`;
            msg += `┃       📅 ${expired}\n`;
        }
        
        if (user.akun.length > 3) {
            msg += `┃    └── +${user.akun.length - 3} akun lain\n`;
        }
        msg += `┃\n`;
    }
    
    msg += `┗━━━━━━━━━━━━━━━━━━━━┛\n\n`;
    msg += `📅 Diperbarui: ${formatTimestamp()}`;

    await client.sendMessage(chatId, msg);
}

async function showRiwayatTransaksi(chatId) {
    const transaksi = loadTransaksi();
    if (transaksi.length === 0) {
        await sendAutoDelete(chatId, '📭 Belum ada transaksi.');
        return;
    }

    // Statistik
    const totalTopup    = transaksi.filter(t => t.type === 'topup').reduce((s, t) => s + (t.amount||0), 0);
    const totalBelanja  = transaksi.filter(t => ['purchase','create','renew'].includes(t.type)).reduce((s, t) => s + (t.amount||0), 0);
    const totalAdminAdd = transaksi.filter(t => t.type === 'admin_add').reduce((s, t) => s + (t.amount||0), 0);
    const uniqueUsers   = new Set(transaksi.map(t => t.userId)).size;

    let msg = `${getHeader('📊 RIWAYAT TRANSAKSI')}\n`;
    msg += `╔═════════════════════╗\n`;
    msg += `║  📊 Total Tx    : *${transaksi.length} transaksi*\n`;
    msg += `║  👥 User Aktif  : *${uniqueUsers} user*\n`;
    msg += `║  🔺 Total Topup : *${formatRp(totalTopup)}*\n`;
    msg += `║  🛍️ Total Beli  : *${formatRp(totalBelanja)}*\n`;
    msg += `║  ✅ Admin Tambah: *${formatRp(totalAdminAdd)}*\n`;
    msg += `╚═════════════════════╝\n\n`;
    msg += `📋 *20 Transaksi Terbaru:*\n`;
    msg += `╭─────────────────────\n`;

    const recent = transaksi.slice(-20).reverse();
    for (let i = 0; i < recent.length; i++) {
        const t = recent[i];
        const userName = t.userName || await getUserName(t.userId) || t.userId;
        msg += buildTxDetailBlock(t, i + 1);
        msg += `│   👤 ${userName}\n`;
    }

    msg += `╰─────────────────────\n`;
    msg += `\n📅 *Update:* ${formatTimestamp()}`;

    await client.sendMessage(chatId, msg);
}

// ==================== HANDLE EDIT SALDO ADMIN ====================
async function handleEditSaldoAdmin(chatId, userId, mode) {
    const userList = await getAllUsersForSelection();
    
    if (userList.length === 0) {
        await sendAutoDelete(chatId, '📭 Belum ada user yang terdaftar.\n\nUser akan muncul setelah berinteraksi dengan bot.');
        return;
    }
    
    // Batasi maksimal 10 user per halaman agar polling tidak terlalu panjang
    const itemsPerPage = 10;
    const totalPages = Math.ceil(userList.length / itemsPerPage);
    const currentPage = 0;
    const startIdx = 0;
    const endIdx = Math.min(itemsPerPage, userList.length);
    
    // Buat opsi polling (max ~90 char agar tidak terpotong WhatsApp)
    const options = [];
    for (let i = startIdx; i < endIdx; i++) {
        const user = userList[i];
        const shortName = user.name.length > 15 ? user.name.substring(0, 15) + '..' : user.name;
        const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
        options.push(`${shortName} | ${saldoShort} | ${user.akunCount}akun`);
    }
    
    // Tambahkan navigasi jika perlu
    if (userList.length > itemsPerPage) {
        options.push('📄 Next Page ➡️');
    }
    options.push('❌ Batal');
    
    const modeText = mode === 'add' ? 'TAMBAH SALDO' : 'KURANGI SALDO';
    const headerText = `${getHeader(`💰 ${modeText}`)}\n\n📋 Klik pilihan user di bawah ini:\n\n`;
    
    // Simpan ke state
    processState[userId] = { 
        action: 'select_user_for_saldo', 
        mode: mode,
        userList: userList,
        currentPage: 0,
        itemsPerPage: itemsPerPage,
        totalPages: totalPages
    };
    
    // Buat userMap: opsi teks -> userId untuk matching akurat
    const userMap = {};
    for (let i = startIdx; i < endIdx; i++) {
        const user = userList[i];
        const shortName = user.name.length > 15 ? user.name.substring(0, 15) + '..' : user.name;
        const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
        const optKey = `${shortName} | ${saldoShort} | ${user.akunCount}akun`;
        userMap[optKey] = user;
    }
    
    // Kirim polling
    await sendPoll(chatId, userId, headerText, options, 'select_user_for_saldo', {
        mode: mode,
        userList: userList,
        currentPage: 0,
        itemsPerPage: itemsPerPage,
        userMap: userMap
    });
}

async function showUserListPage(chatId, userId, page, mode, userList) {
    const itemsPerPage = 10;
    const startIdx = page * itemsPerPage;
    const endIdx = Math.min(startIdx + itemsPerPage, userList.length);
    const totalPages = Math.ceil(userList.length / itemsPerPage);
    
    // Buat teks daftar user
    let userListText = `${getHeader(`💰 ${mode === 'add' ? 'TAMBAH SALDO' : 'KURANGI SALDO'}`)}\n\n`;
    userListText += `📋 Daftar User (Halaman ${page + 1} dari ${totalPages}):\n`;
    userListText += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    
    for (let i = startIdx; i < endIdx; i++) {
        const user = userList[i];
        const displayNum = i + 1;
        userListText += `${displayNum}. *${user.name}*\n`;
        userListText += `   💰 Saldo: ${formatRp(user.saldo)}\n`;
        userListText += `   📦 Akun: ${user.akunCount} akun\n`;
        userListText += `   🆔 ID: \`${user.userId}\`\n\n`;
    }
    
    userListText += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
    userListText += `📌 Kirim *NOMOR* user yang dipilih (contoh: *1*)\n`;
    userListText += `📌 Ketik *cancel* untuk membatalkan\n`;
    
    if (totalPages > 1) {
        userListText += `\n📌 Untuk halaman berikutnya, ketik *next* atau *prev*`;
    }
    
    await client.sendMessage(chatId, userListText);
}

async function showUserSelectionPage(chatId, userId, page, mode, userList) {
    const itemsPerPage = 10;
    const startIdx = page * itemsPerPage;
    const endIdx = Math.min(startIdx + itemsPerPage, userList.length);
    const options = [];
    
    for (let i = startIdx; i < endIdx; i++) {
        const user = userList[i];
        const shortName = user.name.length > 25 ? user.name.substring(0, 25) + '...' : user.name;
        // Format sederhana tanpa titik setelah nomor
        options.push(`${user.userId}|${shortName}|${formatRp(user.saldo)}|${user.akunCount}`);
    }
    
    if (userList.length > itemsPerPage) {
        options.push('NEXT_PAGE');
    }
    if (page > 0) {
        options.push('PREV_PAGE');
    }
    options.push('CANCEL');
    
    const modeText = mode === 'add' ? 'TAMBAH SALDO' : 'KURANGI SALDO';
    const totalPages = Math.ceil(userList.length / itemsPerPage);
    
    // Buat teks daftar user yang rapi
    let userListText = '';
    for (let i = startIdx; i < endIdx; i++) {
        const user = userList[i];
        const displayNum = i + 1;
        userListText += `\n${displayNum}. ${user.name}\n   💰 ${formatRp(user.saldo)} | 📦 ${user.akunCount} akun | 🆔 \`${user.userId}\`\n`;
    }
    
    const headerText = `${getHeader(`💰 ${modeText}`)}\n\n📋 Pilih user yang akan diedit (Halaman ${page + 1} dari ${totalPages}):\n${userListText}\n📌 Kirim *NOMOR* user yang dipilih (contoh: *1*)\n\nKetik *cancel* untuk batal`;
    
    await client.sendMessage(chatId, headerText);
    
    processState[userId] = {
        action: 'select_user_for_saldo',
        mode: mode,
        userList: userList,
        currentPage: page,
        itemsPerPage: itemsPerPage,
        waitingForInput: true
    };
}

async function processAdminEditSaldo(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'input_saldo_amount') return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showDashboard(chatId, userId);
        return true;
    }

    const amount = parseInt(input.replace(/\D/g, ''));
    if (isNaN(amount) || amount <= 0) {
        await sendAutoDelete(chatId, '❌ Jumlah tidak valid. Masukkan angka positif.\nContoh: *50000*');
        return false;
    }

    const targetUserId = state.targetUserId;
    const targetName = state.targetName;
    const mode = state.mode;

    if (mode === 'add') {
        const currentSaldo = getSaldo(targetUserId);
        const newBal = tambahSaldo(targetUserId, amount);
        
        if (newBal === currentSaldo) {
            await sendAutoDelete(chatId, `❌ Gagal menambah saldo.`);
            delete processState[userId];
            await showDashboard(chatId, userId);
            return true;
        }
        
        simpanTransaksi({ 
            txId: generateTxId(), 
            userId: targetUserId, 
            userName: targetName,
            type: 'admin_add', 
            amount, 
            keterangan: `Admin tambah saldo dari ${userId}`, 
            waktu: new Date().toISOString(), 
            status: 'success' 
        });
        
        await client.sendMessage(chatId, 
            `✅ *TAMBAH SALDO BERHASIL!*\n\n` +
            `👤 *User:* ${targetName}\n` +
            `💰 *Nominal:* +${formatRp(amount)}\n` +
            `💳 *Saldo Baru:* ${formatRp(newBal)}`);
            
    } else {
        const currentSaldo = getSaldo(targetUserId);
        if (currentSaldo < amount) {
            await sendAutoDelete(chatId, 
                `❌ *Saldo tidak cukup!*\n\n` +
                `👤 *User:* ${targetName}\n` +
                `💰 *Saldo Saat Ini:* ${formatRp(currentSaldo)}\n` +
                `📉 *Dikurangi:* ${formatRp(amount)}\n\n` +
                `Saldo tidak mencukupi untuk pengurangan tersebut.`);
            delete processState[userId];
            await showDashboard(chatId, userId);
            return true;
        }
        
        const newBal = kurangiSaldo(targetUserId, amount);
        
        if (newBal === currentSaldo) {
            await sendAutoDelete(chatId, `❌ Gagal mengurangi saldo.`);
            delete processState[userId];
            await showDashboard(chatId, userId);
            return true;
        }
        
        simpanTransaksi({ 
            txId: generateTxId(), 
            userId: targetUserId, 
            userName: targetName,
            type: 'admin_reduce', 
            amount, 
            keterangan: `Admin kurangi saldo dari ${userId}`, 
            waktu: new Date().toISOString(), 
            status: 'success' 
        });
        
        await client.sendMessage(chatId, 
            `✅ *KURANGI SALDO BERHASIL!*\n\n` +
            `👤 *User:* ${targetName}\n` +
            `💰 *Nominal:* -${formatRp(amount)}\n` +
            `💳 *Saldo Baru:* ${formatRp(newBal)}`);
    }

    delete processState[userId];
    await showDashboard(chatId, userId);
    return true;
}

// ==================== PROCESS INPUT SALDO AMOUNT ====================
// ==================== PROCESS INPUT SALDO AMOUNT ====================
async function processInputSaldoAmount(chatId, userId, msg) {
    const state = processState[userId];
    if (!state || state.action !== 'input_saldo_amount') return false;
    
    const input = msg.body.trim();
    
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan');
        delete processState[userId];
        await showDashboard(chatId, userId);
        return true;
    }
    
    const amount = parseInt(input.replace(/\D/g, ''));
    if (isNaN(amount) || amount <= 0) {
        await sendAutoDelete(chatId, '❌ Jumlah tidak valid. Masukkan angka positif.\nContoh: *50000*');
        return false;
    }
    
    const targetUserId = state.targetUserId;
    const targetName = state.targetName;
    const mode = state.mode;
    
    if (mode === 'add') {
        const currentSaldo = getSaldo(targetUserId);
        const newBal = tambahSaldo(targetUserId, amount);
        
        simpanTransaksi({ 
            txId: generateTxId(), 
            userId: targetUserId, 
            userName: targetName,
            type: 'admin_add', 
            amount, 
            keterangan: `Admin tambah saldo dari ${userId}`, 
            waktu: new Date().toISOString(), 
            status: 'success' 
        });
        
        await client.sendMessage(chatId, 
            `✅ *TAMBAH SALDO BERHASIL!*\n\n` +
            `👤 *User:* ${targetName}\n` +
            `💰 *Nominal:* +${formatRp(amount)}\n` +
            `💳 *Saldo Lama:* ${formatRp(currentSaldo)}\n` +
            `💚 *Saldo Baru:* ${formatRp(newBal)}`);
            
    } else {
        const currentSaldo = getSaldo(targetUserId);
        if (currentSaldo < amount) {
            await sendAutoDelete(chatId, 
                `❌ *Saldo tidak cukup!*\n\n` +
                `👤 *User:* ${targetName}\n` +
                `💰 *Saldo Saat Ini:* ${formatRp(currentSaldo)}\n` +
                `📉 *Dikurangi:* ${formatRp(amount)}\n\n` +
                `Saldo tidak mencukupi untuk pengurangan tersebut.`);
            delete processState[userId];
            await showDashboard(chatId, userId);
            return true;
        }
        
        const newBal = kurangiSaldo(targetUserId, amount);
        
        simpanTransaksi({ 
            txId: generateTxId(), 
            userId: targetUserId, 
            userName: targetName,
            type: 'admin_reduce', 
            amount, 
            keterangan: `Admin kurangi saldo dari ${userId}`, 
            waktu: new Date().toISOString(), 
            status: 'success' 
        });
        
        await client.sendMessage(chatId, 
            `✅ *KURANGI SALDO BERHASIL!*\n\n` +
            `👤 *User:* ${targetName}\n` +
            `💰 *Nominal:* -${formatRp(amount)}\n` +
            `💳 *Saldo Lama:* ${formatRp(currentSaldo)}\n` +
            `💚 *Saldo Baru:* ${formatRp(newBal)}`);
    }
    
    delete processState[userId];
    await showDashboard(chatId, userId);
    return true;
}

// ==================== CUSTOM IP INPUT HANDLER ====================
async function processCustomIpInput(chatId, userId, msg) {
    const state = processState[userId];
    if (!state) return false;

    const input = msg.body.trim();
    if (input.toLowerCase() === 'cancel') {
        await sendAutoDelete(chatId, '❌ Dibatalkan.');
        delete processState[userId];
        await showMainMenu(chatId, userId);
        return true;
    }

    const iplimit = parseInt(input);
    if (isNaN(iplimit) || iplimit < 1) {
        await sendAutoDelete(chatId,
            `❌ Jumlah IP tidak valid. Masukkan angka minimal 1.\nKetik *cancel* untuk batal.`);
        return false;
    }

    const { action, serviceType, server, data } = state;

    if (action === 'create_step_custom_ip') {
        data.iplimit = iplimit;
        const days = data.days;
        const totalHarga = hitungHarga(days, iplimit);
        data.totalHarga = totalHarga;

        if (serviceType === 'zivpn') {
            const confirmText = `${getHeader('💳 KONFIRMASI PEMBAYARAN')}
╭──────────────────╮
│ 📋 *Ringkasan Akun ZiVPN*
│ ├ 🔐 Password: ${data.username}
│ ├ 📅 Durasi: ${days} hari
│ ├ 🔗 IP Limit: ${iplimit} IP
│ └ 💰 Total Harga: ${formatRp(totalHarga)}
╰──────────────────╯

💰 *Saldo Anda:* ${formatRp(getSaldo(userId))}
Lanjutkan pembuatan akun?`;
            await sendPoll(chatId, userId, confirmText, ['✅ Ya, Lanjutkan', '❌ Batal'], 'create_confirm', {
                serviceType, server, parsed: { password: data.username, days, iplimit }, totalHarga
            });
        } else {
            processState[userId] = {
                action: 'create_step_password',
                serviceType, server, step: 3, data: { ...data, totalHarga }, waitingForInput: false
            };
            await sendPoll(chatId, userId,
                `✅ IP Limit: *${iplimit} IP*\n💰 Total: *${formatRp(totalHarga)}*\n\n` +
                `📝 *Langkah 3/4: Pilih Password*\n\n` +
                `🎲 *Random* — dibuat otomatis\n✏️ *Custom* — ketik sendiri`,
                ['🎲 Password Random', '✏️ Ketik Sendiri', '❌ Batal'],
                'password_choice',
                { serviceType, server, data: { ...data, totalHarga } }
            );
        }
        return true;
    }

    if (action === 'renew_step_custom_ip') {
        const days = data.days;
        const totalHarga = hitungHarga(days, iplimit);
        data.iplimit = iplimit;
        data.totalHarga = totalHarga;

        const confirmText = `${getHeader('💳 KONFIRMASI RENEW')}
╭───────────────────╮
│ 📋 *Ringkasan Perpanjangan*
│ ├ ${serviceType === 'zivpn' ? '🔐 Password' : '👤 Username'}: ${data.target}
│ ├ 📅 Tambah: +${days} hari
│ ├ 🔗 IP Limit: ${iplimit} IP
│ └ 💰 Total Harga: ${formatRp(totalHarga)}
╰───────────────────╯

💰 *Saldo Anda:* ${formatRp(getSaldo(userId))}
Lanjutkan perpanjangan akun?`;

        await sendPoll(chatId, userId, confirmText, ['✅ Ya, Lanjutkan', '❌ Batal'], 'renew_confirm', {
            serviceType, server,
            parsed: { target: data.target, days, iplimit },
            totalHarga
        });
        return true;
    }

    if (action === 'payg_step_custom_ip') {
        data.iplimit = iplimit;
        const perJamFinal = hitungPerJamPayg(iplimit);

        let ringkasan = '';
        if (serviceType === 'zivpn') {
            ringkasan = `🔐 Password: ${data.password}\n│ ├ 🔗 IP Limit: ${iplimit} IP`;
        } else if (serviceType === 'ssh') {
            ringkasan = `👤 Username: ${data.username}\n│ ├ 🔑 Password: ${data.password}\n│ ├ 🔗 IP Limit: ${iplimit} IP`;
        } else {
            ringkasan = `👤 Username: ${data.username}\n│ ├ 🔑 Password: ${data.password}\n│ ├ 🔗 IP Limit: ${iplimit} IP\n│ ├ 💾 Quota: ${CONFIG.DEFAULT_QUOTA === 0 ? "♾️ Unlimited" : CONFIG.DEFAULT_QUOTA + " GB"}`;
        }

        const confirmText = `${getHeader('⚡ KONFIRMASI PAYG')}
╭───────────────────╮
│ 📋 *${serviceType.toUpperCase()} Pay As You Go*
│ ├ ${ringkasan}
│ ├ ⏱️ Tarif: ${formatRp(perJamFinal)}/jam
│ └ 🌐 Server: ${server.name}
╰───────────────────╯

💳 *Saldo:* ${formatRp(getSaldo(userId))}
⚠️ Akun aktif selama saldo mencukupi
Lanjutkan?`;
        await sendPoll(chatId, userId, confirmText,
            ['✅ Ya, Aktifkan PAYG', '❌ Batal'],
            'payg_confirm',
            { serviceType, server, data: { ...data, iplimit, perJamFinal } });
        return true;
    }

    return false;
}

// ==================== MAIN MESSAGE HANDLER ====================
async function handleMessageWithLock(msg) {
    const messageId = msg.id._serialized;
    const chatId = msg.from;
    // Untuk self-chat (fromMe), msg.author bisa null — pakai nomor bot sendiri
    const rawUserId = msg.fromMe
        ? (client.info?.wid?._serialized || msg.from)
        : (msg.author || msg.from);
    const userId = getCleanUserId(rawUserId);
    const body = msg.body?.trim() || '';

    // Kirim reaction untuk setiap pesan yang masuk
    await sendReaction(msg, '⚡');

    // Update username dari pesan
    try {
        if (msg._data && msg._data.sender && msg._data.sender.pushname) {
            const name = msg._data.sender.pushname.replace(/[^\w\s\-\.]/gi, '').trim();
            if (name && name.length > 0 && name !== 'User') {
                userNamesCache.set(userId, name);
                const savedNames = loadUserNames();
                savedNames[userId] = name;
                saveUserNames(savedNames);
            }
        }
    } catch(e) {}

    // ==================== CEK STATE AKTIF ====================
    const state = processState[userId];
    
    if (state) {
        const action = state.action;  // <-- action didefinisikan DI SINI
        
        // Topup amount
        if (action === 'topup_amount') { 
            await processTopupAmount(chatId, userId, msg); 
            return; 
        }
        
        // Create account
        if (action === 'create') { 
            await processCreate(chatId, userId, msg); 
            return; 
        }
        
        // Renew account
        if (action === 'renew') { 
            await processRenew(chatId, userId, msg); 
            return; 
        }
        
        // Add server
        if (action === 'add_server') { 
            await processAddServer(chatId, userId, msg); 
            return; 
        }
        
        // Edit server select
        if (action === 'edit_server_select') { 
            await processEditServerSelect(chatId, userId, msg); 
            return; 
        }
        
        // Edit server data
        if (action === 'edit_server_data') { 
            await processEditServerData(chatId, userId, msg); 
            return; 
        }
        
        // Delete server
        if (action === 'delete_server') { 
            await processDeleteServer(chatId, userId, msg); 
            return; 
        }

        // Di dalam handleMessageWithLock, setelah pengecekan action lainnya
if (action === 'create_step_username' || action === 'create_step_days' || 
    action === 'create_step_password' || action === 'create_step_confirm') {
    await processCreateStepByStep(chatId, userId, msg);
    return;
}

// ==================== PAYG CREATE STEPS ====================
if (action === 'payg_step_username' || action === 'payg_step_password' || action === 'payg_step_password_only') {
    await processCreatePayg(chatId, userId, msg);
    return;
}

// Di dalam handleMessageWithLock, setelah pengecekan action lainnya
if (action === 'renew_step_username' || action === 'renew_step_days' || action === 'renew_step_confirm') {
    await processRenewStepByStep(chatId, userId, msg);
    return;
}

// ==================== CUSTOM IP INPUT ====================
if (action === 'create_step_custom_ip' || action === 'renew_step_custom_ip' || action === 'payg_step_custom_ip') {
    await processCustomIpInput(chatId, userId, msg);
    return;
}

        // Di dalam handleMessageWithLock, setelah pengecekan action lainnya

if (action === 'edit_server_name') {
    await processEditServerName(chatId, userId, msg);
    return;
}
if (action === 'edit_server_type') {
    await processEditServerType(chatId, userId, msg);
    return;
}
if (action === 'edit_server_domain') {
    await processEditServerDomain(chatId, userId, msg);
    return;
}
if (action === 'edit_server_auth') {
    await processEditServerAuth(chatId, userId, msg);
    return;
}
if (action === 'edit_server_harga') {
    await processEditServerHarga(chatId, userId, msg);
    return;
}
        
        // ==================== EDIT DATA BOT ====================
        if (action === 'edit_harga') {
            await processEditHarga(chatId, userId, msg);
            return;
        }
        if (action === 'edit_trial_menit') {
            await processEditTrialMenit(chatId, userId, msg);
            return;
        }
        if (action === 'edit_trial_per_hari') {
            await processEditTrialPerHari(chatId, userId, msg);
            return;
        }
        if (action === 'edit_ip_limit') {
            await processEditIpLimit(chatId, userId, msg);
            return;
        }
        if (action === 'edit_min_topup') {
            await processEditMinTopup(chatId, userId, msg);
            return;
        }
        if (action === 'edit_merchant_name') {
            await processEditMerchantName(chatId, userId, msg);
            return;
        }
        if (action === 'edit_qris_fee') {
            await processEditQrisFee(chatId, userId, msg);
            return;
        }
        if (action === 'edit_quota') {
            await processEditQuota(chatId, userId, msg);
            return;
        }
        if (action === 'edit_harga_tambah_ip') {
            await processEditHargaTambahIp(chatId, userId, msg);
            return;
        }
        if (action === 'edit_biaya_join_reseller') {
            await processEditBiayaJoinReseller(chatId, userId, msg);
            return;
        }
        if (action === 'edit_qris_string') {
            await processEditQrisString(chatId, userId, msg);
            return;
        }
        if (action === 'edit_github_token') {
            await processEditGithubToken(chatId, userId, msg);
            return;
        }
        if (action === 'edit_github_owner') {
            await processEditGithubOwner(chatId, userId, msg);
            return;
        }
        if (action === 'edit_github_repo') {
            await processEditGithubRepo(chatId, userId, msg);
            return;
        }
        if (action === 'edit_github_branch') {
            await processEditGithubBranch(chatId, userId, msg);
            return;
        }
        // ── Pakasir edit handlers ──
        if (action === 'edit_pakasir_apikey') {
            const input = msg.body.trim();
            if (input.toLowerCase() === 'cancel') { delete processState[userId]; await showEditDataMenu(chatId, userId); return; }
            if (input.length < 5) { await sendAutoDelete(chatId, '❌ API Key terlalu pendek.'); return; }
            PAKASIR_API_KEY = input;
            updateEnvValue('PAKASIR_API_KEY', input);
            delete processState[userId];
            await client.sendMessage(chatId, `✅ *Pakasir API Key berhasil diupdate!*\n\n_Perubahan langsung aktif._`);
            await showEditDataMenu(chatId, userId);
            return;
        }
        if (action === 'edit_pakasir_slug') {
            const input = msg.body.trim();
            if (input.toLowerCase() === 'cancel') { delete processState[userId]; await showEditDataMenu(chatId, userId); return; }
            if (input.length < 2) { await sendAutoDelete(chatId, '❌ Slug terlalu pendek.'); return; }
            PAKASIR_SLUG = input;
            updateEnvValue('PAKASIR_SLUG', input);
            delete processState[userId];
            await client.sendMessage(chatId, `✅ *Pakasir Slug berhasil diupdate!*\n\n🔗 Slug: *${input}*\n\n_Perubahan langsung aktif._`);
            await showEditDataMenu(chatId, userId);
            return;
        }
        if (action === 'edit_pakasir_merchant') {
            const input = msg.body.trim();
            if (input.toLowerCase() === 'cancel') { delete processState[userId]; await showEditDataMenu(chatId, userId); return; }
            PAKASIR_MERCHANT_NAME = input.toLowerCase() === 'kosong' ? '' : input;
            updateEnvValue('PAKASIR_MERCHANT_NAME', PAKASIR_MERCHANT_NAME);
            delete processState[userId];
            await client.sendMessage(chatId, `✅ *Nama Merchant Pakasir berhasil diupdate!*\n\n🏪 Merchant: *${PAKASIR_MERCHANT_NAME || '(sama dgn MERCHANT_NAME)'}*\n\n_Perubahan langsung aktif._`);
            await showEditDataMenu(chatId, userId);
            return;
        }
        // ── DANA edit handlers ──
        if (action === 'edit_dana_nomor') {
            const input = msg.body.trim();
            if (input.toLowerCase() === 'cancel') { delete processState[userId]; await showEditDataMenu(chatId, userId); return; }
            if (!/^[\d+\-\s()]+$/.test(input) || input.replace(/\D/g,'').length < 8) { await sendAutoDelete(chatId, '❌ Nomor tidak valid.'); return; }
            DANA_NOMOR = input;
            updateEnvValue('DANA_NOMOR', input);
            delete processState[userId];
            await client.sendMessage(chatId, `✅ *Nomor DANA berhasil diupdate!*\n\n📱 Nomor: *${input}*\n\n_Perubahan langsung aktif._`);
            await showEditDataMenu(chatId, userId);
            return;
        }
        if (action === 'edit_dana_nama') {
            const input = msg.body.trim();
            if (input.toLowerCase() === 'cancel') { delete processState[userId]; await showEditDataMenu(chatId, userId); return; }
            if (input.length < 2) { await sendAutoDelete(chatId, '❌ Nama terlalu pendek.'); return; }
            DANA_NAMA = input;
            updateEnvValue('DANA_NAMA', input);
            delete processState[userId];
            await client.sendMessage(chatId, `✅ *Nama DANA berhasil diupdate!*\n\n👤 Nama: *${input}*\n\n_Perubahan langsung aktif._`);
            await showEditDataMenu(chatId, userId);
            return;
        }
        // ── GoPay edit handlers ──
        if (action === 'edit_gopay_nomor') {
            const input = msg.body.trim();
            if (input.toLowerCase() === 'cancel') { delete processState[userId]; await showEditDataMenu(chatId, userId); return; }
            if (!/^[\d+\-\s()]+$/.test(input) || input.replace(/\D/g,'').length < 8) { await sendAutoDelete(chatId, '❌ Nomor tidak valid.'); return; }
            GOPAY_NOMOR = input;
            updateEnvValue('GOPAY_NOMOR', input);
            delete processState[userId];
            await client.sendMessage(chatId, `✅ *Nomor GoPay berhasil diupdate!*\n\n📱 Nomor: *${input}*\n\n_Perubahan langsung aktif._`);
            await showEditDataMenu(chatId, userId);
            return;
        }
        if (action === 'edit_gopay_nama') {
            const input = msg.body.trim();
            if (input.toLowerCase() === 'cancel') { delete processState[userId]; await showEditDataMenu(chatId, userId); return; }
            if (input.length < 2) { await sendAutoDelete(chatId, '❌ Nama terlalu pendek.'); return; }
            GOPAY_NAMA = input;
            updateEnvValue('GOPAY_NAMA', input);
            delete processState[userId];
            await client.sendMessage(chatId, `✅ *Nama GoPay berhasil diupdate!*\n\n👤 Nama: *${input}*\n\n_Perubahan langsung aktif._`);
            await showEditDataMenu(chatId, userId);
            return;
        }
        
        // ==================== SEARCH USER SALDO ====================
        if (action === 'search_user_saldo' && state.waitingForInput) {
            delete processState[userId];
            const keyword = body.trim().toLowerCase();

            if (keyword === 'cancel') {
                await showAllUserSaldo(chatId, userId);
                return;
            }

            // Load semua user dan filter berdasarkan keyword
            const allUserIds = getAllUserIds();
            const saldoData = loadSaldo();
            const akunData = loadAkun();
            const results = [];

            for (const uid of allUserIds) {
                if (uid && uid.includes('@newsletter')) continue;
                let name = await getUserName(uid);
                if (!name || name === 'User' || name === uid) name = 'Unknown';
                let phone = '';
                const cleanUid = uid.replace(/[^0-9]/g, '');
                if (isLID(cleanUid)) {
                    const cached = lidPhoneCache.get(cleanUid);
                    phone = cached || '';
                    if (!phone) { try { phone = await getPhoneNumberFromId(uid); } catch(e) {} }
                } else {
                    phone = cleanUid;
                }

                const nameMatch  = name.toLowerCase().includes(keyword);
                const phoneMatch = phone.toString().includes(keyword.replace(/[^0-9]/g, ''));
                const uidMatch   = uid.includes(keyword);

                if (nameMatch || phoneMatch || uidMatch) {
                    results.push({
                        userId: uid,
                        name: name,
                        phone: phone,
                        saldo: saldoData[uid] || 0,
                        akunCount: akunData[uid] ? akunData[uid].length : 0
                    });
                }
            }

            if (results.length === 0) {
                await client.sendMessage(chatId, `❌ Tidak ada user dengan nama/nomor *"${body.trim()}"*.\n\nKetik kata kunci lain atau buka menu lagi.`);
                await showAllUserSaldo(chatId, userId);
                return;
            }

            results.sort((a, b) => b.saldo - a.saldo);

            // Buat poll dari hasil pencarian (max 9 hasil + Batal = 10 opsi)
            function makeOptKey(user) {
                const shortName = sanitizeForPoll(user.name, 12);
                const phoneDigits = user.phone ? user.phone.toString().replace(/[^0-9]/g, '') : '';
                const shortPhone = phoneDigits.length >= 4 ? phoneDigits.slice(-8) : (phoneDigits || '-');
                const saldoShort = formatRp(user.saldo).replace('Rp ', '').replace(/\./g, ',');
                return `${shortName} (${shortPhone}) | ${saldoShort}`;
            }

            const options = [];
            const userMap = {};
            const maxResult = Math.min(9, results.length);
            for (let i = 0; i < maxResult; i++) {
                const user = results[i];
                let optKey = makeOptKey(user);
                let suffix = 1;
                while (userMap[optKey]) optKey = `${makeOptKey(user)} #${++suffix}`;
                options.push(optKey);
                userMap[optKey] = user;
            }
            options.push('🔍 Cari Lagi');
            options.push('❌ Batal');

            const headerText = `${getHeader('🔍 HASIL PENCARIAN')}\n\n` +
                `Keyword: *"${body.trim()}"*\n` +
                `Ditemukan: *${results.length} user*\n\n` +
                `Klik untuk edit saldo:\n\n`;

            await sendPoll(chatId, userId, headerText, options, 'select_user_for_saldo_mode', {
                currentPage: 0,
                itemsPerPage: 7,
                userMap
            });
            return;
        }

        // ==================== INPUT SALDO AMOUNT ====================
        if (action === 'input_saldo_amount' && state.waitingForInput) {
            await processInputSaldoAmount(chatId, userId, msg);
            return;
        }
        
        // ==================== INPUT TAMBAH ADMIN ====================
        if (action === 'input_tambah_admin' && state.waitingForInput) {
            await processInputTambahAdmin(chatId, userId, msg);
            return;
        }

        // ==================== INPUT BROADCAST ====================
        if (action === 'input_broadcast_message' && state.waitingForInput) {
            await processBroadcastMessage(chatId, userId, msg);
            return;
        }
    }

    // ==================== CEK BUKTI PEMBAYARAN ====================
    const isImage = msg.type === 'image' || (msg.hasMedia === true && msg.type !== 'document');
    const cleanUserIdForQRIS = getCleanUserId(userId);

    if (isImage) {
        if (pendingQRIS[cleanUserIdForQRIS]) {
            // Ada proses topup QRIS aktif → proses bukti pembayaran dengan validasi lengkap
            await handleBuktiPembayaran(chatId, userId, msg);
        } else if (pendingDANA[cleanUserIdForQRIS]) {
            // Ada proses topup DANA aktif
            await handleBuktiDanaGopay(chatId, userId, msg, 'dana');
        } else if (pendingGOPAY[cleanUserIdForQRIS]) {
            // Ada proses topup GoPay aktif
            await handleBuktiDanaGopay(chatId, userId, msg, 'gopay');
        } else {
            // TIDAK ada proses topup aktif → tolak gambar diam-diam (hapus gambarnya)
            console.log(`[AntiSpam] 🚫 Gambar sembarangan dari ${cleanUserIdForQRIS} ditolak (tidak ada pending payment)`);
            try { await msg.delete(true); } catch(e) {}
        }
        return;
    }

    // ==================== COMMANDS ====================
    if (body === '/menu' || body === 'menu' || body === '.menu' || body === '/start') {
        await showMainMenu(chatId, userId);
        return;
    }

    // Shortcut reseller
    if (body === 'reseller' || body === '/reseller') {
        if (isReseller(userId)) {
            await showStatusReseller(chatId, userId);
        } else {
            await showJoinReseller(chatId, userId);
        }
        return;
    }
    
    if (body === '/saldo') {
        const saldo = getSaldo(userId);
        const jumlahAkun = getJumlahAkun(userId);
        const nama = await getUserName(userId);
        await client.sendMessage(chatId, 
            `💰 *INFORMASI SALDO*\n\n👤 *User:* ${nama}\n💳 *Saldo:* ${formatRp(saldo)}\n📦 *Total Akun:* ${jumlahAkun}`);
        return;
    }
    
    if (body === '/help') {
        await client.sendMessage(chatId, `${getHeader('📖 BANTUAN')}
╭─────────────────╮
│ ├ /menu   - Menu utama
│ ├ /saldo  - Cek saldo
│ ├ /help   - Bantuan ini
╰─────────────────╯

💵 *Harga:* ${formatHarga()}
⏱️ *Trial:* ${CONFIG.MAX_TRIAL_MENIT} menit, ${CONFIG.MAX_TRIAL_PER_USER}x/hari

📝 *Format Create:*
SSH: username.hari.password
Trojan/VLess/VMess: username.hari.password
ZiVPN: password.hari

📝 *Format Renew:*
SSH/Trojan/VLess/VMess: username.tambah_hari
ZiVPN: password.tambah_hari`);
        return;
    }
    
    if (body === '/dashboard' || body === '/admin') {
        await showDashboard(chatId, userId);
        return;
    }

    if (body === '/myname') {
        const name = await getUserName(userId);
        await client.sendMessage(chatId, `📛 *Nama Anda:* ${name}\n🆔 *User ID:* ${userId}`);
        return;
    }
    
    if (pendingQRIS[getCleanUserId(userId)]) {
        await sendAutoDelete(chatId, '📸 Silakan kirim *screenshot bukti pembayaran*.');
        return;
    }
    
    if (body && !body.startsWith('/')) {
        await sendAutoDelete(chatId, '❌ Perintah tidak dikenal.\n\nKetik */menu* untuk melihat menu utama');
    }
}

// ==================== CLIENT EVENTS ====================
client.on('message_create', async (msg) => {
    if (!isReady) return;

    // Izinkan pesan dari nomor sendiri HANYA jika dikirim ke diri sendiri (self-chat)
    // Caranya: msg.fromMe = true dan msg.from == nomor bot sendiri
    if (msg.fromMe) {
        // msg.from pada self-chat berisi nomor bot itu sendiri
        // Kita proses jika pesan dikirim ke chat diri sendiri (bukan ke user lain)
        const selfNumber = client.info?.wid?.user || '';
        const fromNumber = (msg.from || '').replace('@c.us', '').replace('@lid', '');
        const toNumber   = (msg.to   || '').replace('@c.us', '').replace('@lid', '');

        // Self-chat: from == nomor bot ATAU to == nomor bot (pesan saved messages)
        const isSelfChat = selfNumber && (fromNumber === selfNumber || toNumber === selfNumber);
        if (!isSelfChat) return; // pesan keluar biasa, abaikan
    }
    
    // TANGKAP NAMA USER DARI PESAN
    // Untuk self-chat (fromMe), author bisa null — pakai nomor bot sendiri sebagai userId
    const rawUserId = msg.fromMe
        ? (client.info?.wid?._serialized || msg.from)
        : (msg.author || msg.from);
    const userId = getCleanUserId(rawUserId);
    let userName = null;
    
    // ========== AUTO CACHE LID -> NOMOR TELEPON ==========
    // WhatsApp terbaru pakai LID. Coba ambil nomor asli dari data pesan
    if (isLID(userId)) {
        let resolvedPhone = null;
        
        // Cara 1: dari msg._data.sender atau msg._data.author (format 628xxx@c.us)
        try {
            const senderRaw = (msg._data && (msg._data.sender?.id?._serialized || msg._data.author)) || '';
            if (senderRaw && senderRaw.includes('@c.us')) {
                const fromSerial = senderRaw.replace('@c.us', '').replace(/[^0-9]/g, '');
                if (fromSerial && !isLID(fromSerial) && fromSerial.length >= 10) {
                    resolvedPhone = fromSerial;
                    console.log(`📞 LID resolved from _data.sender: ${userId} -> ${resolvedPhone}`);
                }
            }
        } catch(e) {}
        
        // Cara 2: dari msg.getContact()
        if (!resolvedPhone) {
            try {
                const contact = await msg.getContact();
                // Coba dari id._serialized yang berformat 628xxx@c.us
                if (contact.id && contact.id._serialized && contact.id._serialized.includes('@c.us')) {
                    const fromSerial = contact.id._serialized.replace('@c.us', '').replace(/[^0-9]/g, '');
                    if (fromSerial && !isLID(fromSerial) && fromSerial.length >= 10) {
                        resolvedPhone = fromSerial;
                        console.log(`📞 LID resolved from contact.id: ${userId} -> ${resolvedPhone}`);
                    }
                }
                // Atau dari contact.number
                if (!resolvedPhone && contact.number && !isLID(contact.number)) {
                    resolvedPhone = contact.number.replace(/[^0-9]/g, '');
                    console.log(`📞 LID resolved from contact.number: ${userId} -> ${resolvedPhone}`);
                }
            } catch(e) {}
        }
        
        // Normalisasi dan cache
        if (resolvedPhone) {
            if (resolvedPhone.startsWith('0')) resolvedPhone = '62' + resolvedPhone.substring(1);
            if (!resolvedPhone.startsWith('62') && resolvedPhone.length >= 9) resolvedPhone = '62' + resolvedPhone;
            cacheLidPhone(userId, resolvedPhone);
        }
    }
    // ========== END AUTO CACHE ==========
    
    // Cara 1: Dari _data
    if (msg._data) {
        if (msg._data.sender && msg._data.sender.pushname) {
            userName = msg._data.sender.pushname;
            console.log(`📝 Captured from _data.sender.pushname: ${userName}`);
        } else if (msg._data.pushName) {
            userName = msg._data.pushName;
            console.log(`📝 Captured from _data.pushName: ${userName}`);
        } else if (msg._data.notifyName) {
            userName = msg._data.notifyName;
            console.log(`📝 Captured from _data.notifyName: ${userName}`);
        }
    }
    
    // Cara 2: Dari contact
    if (!userName) {
        try {
            const contact = await msg.getContact();
            if (contact.pushname) {
                userName = contact.pushname;
                console.log(`📝 Captured from contact.pushname: ${userName}`);
            } else if (contact.name) {
                userName = contact.name;
                console.log(`📝 Captured from contact.name: ${userName}`);
            }
        } catch(e) {}
    }
    
    // Simpan nama jika berhasil
    if (userName && userName !== 'undefined' && userName.trim().length > 0) {
        userName = userName.replace(/[^\w\s\-\.]/gi, '').trim();
        if (userName.length > 0 && userName !== 'User') {
            userNamesCache.set(userId, userName);
            const savedNames = loadUserNames();
            savedNames[userId] = userName;
            saveUserNames(savedNames);
            console.log(`💾 SAVED USERNAME: ${userId} -> "${userName}"`);
        }
    }
    
    // Cek duplicate, rate limit, dll
    if (isDuplicate(msg.id._serialized)) return;
    if (!checkRateLimit(userId)) {
        await sendReaction(msg, '⏳');
        return;
    }
    
    await addToQueue(msg);
});

client.on('qr', (qr) => {
    console.log('📱 Scan QR:');
    qrcodeTerminal.generate(qr, { small: true });
});

client.on('ready', async () => {
    SERVERS = loadServers();
    const stats = getUserStats();
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('🚀 VPN BOT STARTED');
    console.log(`🌐 Servers: ${Object.keys(SERVERS).length}`);
    console.log(`👥 Users: ${stats.jumlahUser}`);
    console.log(`📦 Akun: ${stats.totalAkun}`);
    console.log(`⚡ Max Concurrent: ${MAX_CONCURRENT}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    // ==================== KONVERSI NOMOR ADMIN PERTAMA KALI ====================
    // Pastikan admins.json ada dan nomor sudah dalam format yang benar
    if (!fs.existsSync(ADMIN_FILE)) {
        console.log('🔄 admins.json belum ada, melakukan konversi nomor admin dari .env...');
        const converted = [];
        for (const num of ADMIN_NUMBERS) {
            const clean = num.toString().replace(/[^0-9]/g, '');
            if (!clean) continue;
            
            let normalized = clean;
            if (isLID(clean)) {
                // LID: simpan apa adanya, cocokkan saat cek admin
                console.log(`⚠️ Admin berformat LID: ${clean} (akan di-resolve ke nomor saat pertama pesan masuk)`);
            } else {
                // Nomor telepon: normalisasi ke 62xxx
                if (normalized.startsWith('0')) normalized = '62' + normalized.substring(1);
                if (!normalized.startsWith('62') && normalized.length >= 9) normalized = '62' + normalized;
                console.log(`✅ Admin nomor: ${num} → ${normalized}`);
            }
            
            if (!converted.includes(normalized)) {
                converted.push(normalized);
            }
        }
        fs.writeFileSync(ADMIN_FILE, JSON.stringify({ admins: converted }, null, 2));
        console.log(`✅ admins.json dibuat dengan ${converted.length} admin: ${converted.join(', ')}`);
    } else {
        const existing = getAdminList();
        console.log(`📋 Admin aktif (${existing.length}): ${existing.join(', ')}`);
    }

    isReady = true;

    // Restore auto-delete scheduler untuk trial yang masih aktif (survive restart)
    restoreTrialSchedulers();
    console.log('⏰ [Trial] Auto-delete scheduler restored');

    // Auto backup setiap 6 jam (default, bisa diubah via menu)
    if (process.env.AUTO_BACKUP_INTERVAL_MINUTES) {
        const mins = parseInt(process.env.AUTO_BACKUP_INTERVAL_MINUTES);
        if (!isNaN(mins) && mins > 0) {
            startAutoBackup(mins);
        }
    }

    // Mulai Pay As You Go engine
    startPayAsYouGoInterval();
    console.log(`⚡ [PAYG] Tarif per jam: ${Math.ceil(CONFIG.HARGA_PER_HARI_PER_IP * CONFIG.MAX_IP_LIMIT / 24)}`);

    // Mulai auto-delete akun expired (trial & non-trial) — cek setiap 1 menit
    startExpiredAccountChecker();
    // Langsung jalankan sekali saat bot start untuk bersihkan yang sudah expired saat bot mati
    setTimeout(async () => { try { await checkAndDeleteExpiredAccounts(); } catch(e) {} }, 5000);
});

client.on('disconnected', (reason) => {
    console.log('❌ Disconnected:', reason);
    isReady = false;
    setTimeout(() => {
        console.log('🔄 Reconnecting...');
        client.initialize();
    }, 5000);
});

client.on('change_state', async (state) => {
    console.log(`📡 State changed: ${state}`);
    if (state === 'CONFLICT') {
        console.log('⚠️ Conflict detected, reinitializing...');
        setTimeout(() => client.initialize(), 3000);
    }
});

process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught Error:', err);
});

// ==================== BACKUP & RESTORE (GitHub Integration) ====================
const BACKUP_DIR        = path.join(__dirname, 'backups');
const BACKUP_INDEX_FILE = path.join(__dirname, 'backup_index.json');
let autoBackupInterval        = null;
let autoBackupEnabled         = false;
let autoBackupIntervalMinutes = 60;

// GitHub config — isi di .env
let GITHUB_TOKEN  = process.env.GITHUB_TOKEN  || '';
let GITHUB_OWNER  = process.env.GITHUB_OWNER  || '';
let GITHUB_REPO   = process.env.GITHUB_REPO   || 'backup';
let GITHUB_BRANCH = process.env.GITHUB_BRANCH || 'main';

if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function generateBackupId() {
    const ts = Date.now().toString(36);
    const rnd = require('crypto').randomBytes(3).toString('hex');
    return `wa_${ts}_${rnd}`;
}

function loadBackupIndex() {
    try {
        if (fs.existsSync(BACKUP_INDEX_FILE)) return JSON.parse(fs.readFileSync(BACKUP_INDEX_FILE, 'utf8'));
    } catch(e) {}
    return {};
}

function saveBackupIndex(index) {
    fs.writeFileSync(BACKUP_INDEX_FILE, JSON.stringify(index, null, 2), 'utf8');
}

async function uploadToGitHub(filename, contentBuffer, existingSha = null) {
    if (!GITHUB_TOKEN) throw new Error('GITHUB_TOKEN belum diset di .env');
    const base64Content = contentBuffer.toString('base64');
    const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/bot-wa/${filename}`;
    const body = { message: `backup: bot-wa/${filename}`, content: base64Content, branch: GITHUB_BRANCH };
    if (existingSha) body.sha = existingSha;
    const resp = await axios.put(url, body, {
        headers: { Authorization: `token ${GITHUB_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/vnd.github+json' }
    });
    return resp.data.content.sha;
}

async function downloadFromGitHub(filename) {
    if (!GITHUB_TOKEN) throw new Error('GITHUB_TOKEN belum diset di .env');
    const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/bot-wa/${filename}`;
    const resp = await axios.get(url, {
        headers: { Authorization: `token ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
        params: { ref: GITHUB_BRANCH }
    });
    const content = Buffer.from(resp.data.content, 'base64').toString('utf8');
    return { data: JSON.parse(content), sha: resp.data.sha };
}

async function listGitHubBackups() {
    if (!GITHUB_TOKEN) throw new Error('GITHUB_TOKEN belum diset di .env');
    const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/bot-wa/`;
    try {
        const resp = await axios.get(url, {
            headers: { Authorization: `token ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
            params: { ref: GITHUB_BRANCH }
        });
        return resp.data.filter(f => f.name.endsWith('.json'));
    } catch(e) {
        if (e.response && e.response.status === 404) return [];
        throw e;
    }
}

async function createBackup(label = 'manual') {
    const backupId  = generateBackupId();
    const filename  = `${backupId}.json`;
    const localPath = path.join(BACKUP_DIR, filename);

    const backupData = {
        meta: { createdAt: new Date().toISOString(), label, version: '2.0', id: backupId },
        servers:   (() => { try { return fs.existsSync(CONFIG_FILE)       ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))       : {}; } catch(e) { return {}; } })(),
        saldo:     (() => { try { return fs.existsSync(SALDO_FILE)        ? JSON.parse(fs.readFileSync(SALDO_FILE, 'utf8'))        : {}; } catch(e) { return {}; } })(),
        akun:      (() => { try { return fs.existsSync(AKUN_FILE)         ? JSON.parse(fs.readFileSync(AKUN_FILE, 'utf8'))         : {}; } catch(e) { return {}; } })(),
        transaksi: (() => { try { return fs.existsSync(TRANSAKSI_FILE)    ? JSON.parse(fs.readFileSync(TRANSAKSI_FILE, 'utf8'))    : []; } catch(e) { return []; } })(),
        trial:     (() => { try { return fs.existsSync(TRIAL_FILE)        ? JSON.parse(fs.readFileSync(TRIAL_FILE, 'utf8'))        : {}; } catch(e) { return {}; } })(),
        admins:    (() => { try { return fs.existsSync(ADMIN_FILE)        ? JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'))        : {}; } catch(e) { return {}; } })(),
    };

    const jsonBuffer = Buffer.from(JSON.stringify(backupData, null, 2), 'utf8');
    fs.writeFileSync(localPath, jsonBuffer);
    console.log(`✅ Backup lokal: ${filename}`);

    let githubSha = null;
    if (GITHUB_TOKEN) {
        try {
            githubSha = await uploadToGitHub(filename, jsonBuffer);
            console.log(`☁️  Upload GitHub OK: ${filename}`);
        } catch(ghErr) {
            console.error(`⚠️  Upload GitHub gagal: ${ghErr.message}`);
        }
    }

    const index = loadBackupIndex();
    index[backupId] = { id: backupId, label, createdAt: backupData.meta.createdAt, filename, githubSha, githubUploaded: !!githubSha };
    saveBackupIndex(index);

    // Hapus backup lokal lama (simpan maks 10)
    const allIds = Object.values(index).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (allIds.length > 10) {
        const toDelete = allIds.slice(10);
        for (const entry of toDelete) {
            try { fs.unlinkSync(path.join(BACKUP_DIR, entry.filename)); } catch(e) {}
            delete index[entry.id];
        }
        saveBackupIndex(index);
    }

    return { backupId, filename, localPath, githubSha };
}

async function restoreBackupById(backupId) {
    const index = loadBackupIndex();
    const entry = index[backupId];
    let data;

    // Coba lokal dulu
    if (entry) {
        const localPath = path.join(BACKUP_DIR, entry.filename);
        if (fs.existsSync(localPath)) {
            data = JSON.parse(fs.readFileSync(localPath, 'utf8'));
        }
    }

    // Fallback GitHub
    if (!data) {
        const filename = entry ? entry.filename : `${backupId}.json`;
        const result = await downloadFromGitHub(filename);
        data = result.data;
        fs.writeFileSync(path.join(BACKUP_DIR, filename), JSON.stringify(data, null, 2), 'utf8');
    }

    if (!data) throw new Error('Data backup tidak ditemukan di lokal maupun GitHub.');

    if (data.servers)   fs.writeFileSync(CONFIG_FILE,    JSON.stringify(data.servers,   null, 2), 'utf8');
    if (data.saldo)     fs.writeFileSync(SALDO_FILE,     JSON.stringify(data.saldo,     null, 2), 'utf8');
    if (data.akun)      fs.writeFileSync(AKUN_FILE,      JSON.stringify(data.akun,      null, 2), 'utf8');
    if (data.transaksi) fs.writeFileSync(TRANSAKSI_FILE, JSON.stringify(data.transaksi, null, 2), 'utf8');
    if (data.trial)     fs.writeFileSync(TRIAL_FILE,     JSON.stringify(data.trial,     null, 2), 'utf8');
    if (data.admins)    fs.writeFileSync(ADMIN_FILE,     JSON.stringify(data.admins,    null, 2), 'utf8');
    SERVERS = loadServers();
    return data.meta || {};
}

async function getBackupList() {
    const index = loadBackupIndex();
    const list  = Object.values(index).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    if (GITHUB_TOKEN) {
        try {
            const ghFiles = await listGitHubBackups();
            for (const f of ghFiles) {
                const id = f.name.replace('.json', '');
                if (!index[id]) {
                    // Coba parse tanggal dari nama file format: wa_<timestamp_base36>_<random>.json
                    let createdAt = null;
                    const nameParts = f.name.replace('.json', '').split('_');
                    if (nameParts.length >= 2) {
                        const tsBase36 = nameParts[1];
                        const tsMs = parseInt(tsBase36, 36);
                        if (!isNaN(tsMs) && tsMs > 1000000000000) {
                            createdAt = new Date(tsMs).toISOString();
                        }
                    }
                    if (!createdAt) createdAt = new Date().toISOString(); // fallback
                    list.push({ id, label: 'github', createdAt, filename: f.name, githubUploaded: true, remoteOnly: true });
                }
            }
        } catch(e) {}
    }

    return list;
}

function startAutoBackup(intervalMinutes) {
    if (autoBackupInterval) clearInterval(autoBackupInterval);
    autoBackupEnabled = true;
    autoBackupIntervalMinutes = intervalMinutes;
    autoBackupInterval = setInterval(async () => {
        try { await createBackup('auto'); console.log(`🔄 Auto backup selesai (${intervalMinutes} menit)`); }
        catch(e) { console.error('❌ Auto backup gagal:', e.message); }
    }, intervalMinutes * 60 * 1000);
    console.log(`✅ Auto backup aktif: setiap ${intervalMinutes} menit`);
}

function stopAutoBackup() {
    if (autoBackupInterval) { clearInterval(autoBackupInterval); autoBackupInterval = null; }
    autoBackupEnabled = false;
    console.log('🛑 Auto backup dinonaktifkan');
}

// ── Backup Menu Functions ──────────────────────────────────

async function showBackupMenu(chatId, userId) {
    if (!(await isAdminAsync(userId))) return;
    const index      = loadBackupIndex();
    const totalBackup = Object.keys(index).length;
    const ghStatus   = GITHUB_TOKEN ? `✅ ${GITHUB_OWNER}/${GITHUB_REPO}` : '❌ Belum diset';
    const autoStatus = autoBackupEnabled ? `✅ Setiap ${autoBackupIntervalMinutes} mnt` : '❌ Tidak aktif';

    const msg = `${getHeader('💾 BACKUP & RESTORE')}
╭─────────────────────╮
│ ├ *Total Backup:* ${totalBackup} file
│ ├ *Auto Backup:* ${autoStatus}
│ ├ *GitHub:* ${ghStatus}
│ ├ *Folder:* ./backups/
╰─────────────────────╯

📌 Backup menyimpan: server, saldo, akun, transaksi, trial, admin.`;

    const options = [
        '💾 Backup Manual Sekarang',
        '📂 Lihat Daftar Backup',
        '♻️ Restore Backup',
        '🗑️ Hapus Backup',
        autoBackupEnabled ? '🛑 Matikan Auto Backup' : '⏰ Aktifkan Auto Backup',
        '◀️ Kembali ke Dashboard'
    ];

    await sendPoll(chatId, userId, msg, options, 'backup_menu', {});
}

async function showBackupList(chatId, userId, page = 0) {
    if (!(await isAdminAsync(userId))) return;
    let list = [];
    try { list = await getBackupList(); } catch(e) { list = Object.values(loadBackupIndex()).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); }

    if (list.length === 0) {
        await client.sendMessage(chatId, `📭 *Belum ada backup.*\n\nGunakan _Backup Manual_ untuk membuat backup pertama.`);
        await showBackupMenu(chatId, userId);
        return;
    }

    const perPage   = 8;
    const totalPage = Math.ceil(list.length / perPage);
    const start     = page * perPage;
    const items     = list.slice(start, start + perPage);

    // Kirim daftar sebagai pesan teks biasa (bukan poll question) agar tidak terpotong
    let text = `${getHeader('📂 DAFTAR BACKUP')}\n`;
    text += `📊 Total: ${list.length} | Hal: ${page + 1}/${totalPage}\n\n`;

    items.forEach((e, i) => {
        const icon    = e.label === 'auto' ? '🔄' : (e.remoteOnly ? '☁️' : '💾');
        const ghBadge = e.githubUploaded ? ' ☁️' : '';
        let dateStr   = '-';
        try { dateStr = new Date(e.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch(_) {}
        text += `${start + i + 1}. ${icon} *${e.label || '-'}*${ghBadge}\n    \`${e.id}\`  📅 ${dateStr}\n\n`;
    });

    // Kirim daftar sebagai pesan biasa
    await client.sendMessage(chatId, text);

    // Poll hanya untuk navigasi (opsi sedikit agar tidak gagal tampil)
    const navQuestion = `📂 Navigasi Halaman ${page + 1}/${totalPage}`;
    const navOpts = [];
    if (page > 0) navOpts.push('◀️ Sebelumnya');
    if (page < totalPage - 1) navOpts.push('Selanjutnya ▶️');
    navOpts.push('◀️ Kembali ke Backup');

    await sendPoll(chatId, userId, navQuestion, navOpts, 'backup_list_nav', { page, totalPage });
}

async function showBackupRestoreList(chatId, userId) {
    if (!(await isAdminAsync(userId))) return;
    let list = [];
    try { list = await getBackupList(); } catch(e) { list = Object.values(loadBackupIndex()).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); }

    if (list.length === 0) {
        await client.sendMessage(chatId, `📭 *Tidak ada backup tersedia untuk direstore.*`);
        await showBackupMenu(chatId, userId);
        return;
    }

    const top10 = list.slice(0, 10);
    let text = `${getHeader('♻️ PILIH BACKUP UNTUK RESTORE')}

⚠️ *Perhatian!* Restore akan *menimpa data saat ini*.

Pilih nomor backup:\n\n`;

    top10.forEach((e, i) => {
        const icon = e.githubUploaded ? '☁️' : '💾';
        let dateStr = '-';
        try { dateStr = new Date(e.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch(_) {}
        text += `${i + 1}. ${icon} *${e.label || 'manual'}* | ${dateStr}\n    ID: \`${e.id}\`\n`;
    });

    // Gunakan opsi nomor singkat agar poll tidak melebihi batas WhatsApp
    const opts = top10.map((e, i) => `${i + 1}. ${e.label || 'manual'}`);
    opts.push('❌ Batal');

    await sendPoll(chatId, userId, text, opts, 'backup_restore_select', { backupList: top10 });
}

async function showBackupDeleteList(chatId, userId) {
    if (!(await isAdminAsync(userId))) return;
    const index = loadBackupIndex();
    const list  = Object.values(index).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    if (list.length === 0) {
        await client.sendMessage(chatId, `📭 *Tidak ada backup untuk dihapus.*`);
        await showBackupMenu(chatId, userId);
        return;
    }

    const top10 = list.slice(0, 10);
    let text = `${getHeader('🗑️ HAPUS BACKUP')}\n\nPilih backup yang ingin dihapus:\n\n`;
    top10.forEach((e, i) => {
        let dateStr = '-';
        try { dateStr = new Date(e.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch(_) {}
        text += `${i + 1}. *${e.label || 'manual'}* | ${dateStr}\n    ID: \`${e.id}\`\n`;
    });

    // Opsi singkat agar tidak melebihi batas poll WhatsApp
    const opts = top10.map((e, i) => `${i + 1}. ${e.label || 'manual'}`);
    opts.push('❌ Batal');

    await sendPoll(chatId, userId, text, opts, 'backup_delete_select', { backupList: top10 });
}

async function showAutoBackupSetup(chatId, userId) {
    if (!(await isAdminAsync(userId))) return;
    const text = `${getHeader('⏰ SETUP AUTO BACKUP')}
╭─────────────────────╮
│ ├ *Status:* ${autoBackupEnabled ? `✅ Aktif (${autoBackupIntervalMinutes} mnt)` : '❌ Tidak aktif'}
╰─────────────────────╯

Pilih interval auto backup:`;

    const opts = [
        '⏱️ Setiap 30 Menit',
        '⏱️ Setiap 1 Jam',
        '⏱️ Setiap 3 Jam',
        '⏱️ Setiap 6 Jam',
        '⏱️ Setiap 12 Jam',
        '⏱️ Setiap 24 Jam',
        '◀️ Batal'
    ];

    await sendPoll(chatId, userId, text, opts, 'backup_auto_setup', {});
}

// ── Backup Poll Handlers ──────────────────────────────────

async function handleBackupMenuPoll(chatId, userId, sel) {
    if (!(await isAdminAsync(userId))) return;

    if (sel === '💾 Backup Manual Sekarang') {
        await client.sendMessage(chatId, '⏳ Membuat backup...');
        try {
            const result = await createBackup('manual');
            const ghInfo = result.githubSha ? `\n☁️ Upload GitHub: ✅` : (GITHUB_TOKEN ? `\n☁️ Upload GitHub: ❌ Gagal` : '');
            await client.sendMessage(chatId, `✅ *Backup berhasil!*\n\n🆔 ID: \`${result.backupId}\`\n📁 File: ${result.filename}${ghInfo}`);
        } catch(e) {
            await client.sendMessage(chatId, `❌ Backup gagal: ${e.message}`);
        }
        await showBackupMenu(chatId, userId);
    }
    else if (sel === '📂 Lihat Daftar Backup') {
        await showBackupList(chatId, userId, 0);
    }
    else if (sel === '♻️ Restore Backup') {
        await showBackupRestoreList(chatId, userId);
    }
    else if (sel === '🗑️ Hapus Backup') {
        await showBackupDeleteList(chatId, userId);
    }
    else if (sel === '⏰ Aktifkan Auto Backup') {
        await showAutoBackupSetup(chatId, userId);
    }
    else if (sel === '🛑 Matikan Auto Backup') {
        stopAutoBackup();
        await client.sendMessage(chatId, '🛑 *Auto backup dinonaktifkan.*');
        await showBackupMenu(chatId, userId);
    }
    else if (sel === '◀️ Kembali ke Dashboard') {
        await showDashboard(chatId, userId);
    }
    else {
        await showBackupMenu(chatId, userId);
    }
}

async function handleBackupListNavPoll(chatId, userId, sel, context) {
    if (!(await isAdminAsync(userId))) return;
    let { page, totalPage } = context;
    if (sel === '◀️ Sebelumnya') { page = Math.max(0, page - 1); await showBackupList(chatId, userId, page); }
    else if (sel === 'Selanjutnya ▶️') { page = Math.min(totalPage - 1, page + 1); await showBackupList(chatId, userId, page); }
    else { await showBackupMenu(chatId, userId); }
}

async function handleBackupRestoreSelectPoll(chatId, userId, sel, context) {
    if (!(await isAdminAsync(userId))) return;
    if (sel === '❌ Batal') { await showBackupMenu(chatId, userId); return; }

    const { backupList } = context;
    // Format opsi: "1. label" → ambil nomor di depan
    const match = sel.match(/^(\d+)\./);
    if (!match) { await showBackupMenu(chatId, userId); return; }
    const idx   = parseInt(match[1]) - 1;
    const entry = backupList[idx];
    if (!entry) { await client.sendMessage(chatId, '❌ Backup tidak ditemukan.'); await showBackupMenu(chatId, userId); return; }

    // Konfirmasi
    const dateStr = (() => { try { return new Date(entry.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }); } catch(_) { return '-'; } })();
    const confirmText = `${getHeader('⚠️ KONFIRMASI RESTORE')}

🆔 ID: \`${entry.id}\`
🏷️ Label: ${entry.label || '-'}
📅 Waktu: ${dateStr}

⚠️ *Semua data saat ini akan ditimpa!*
Yakin ingin restore backup ini?`;

    await sendPoll(chatId, userId, confirmText, ['✅ Ya, Restore Sekarang', '❌ Batal'], 'backup_restore_confirm', { backupId: entry.id });
}

async function handleBackupRestoreConfirmPoll(chatId, userId, sel, context) {
    if (!(await isAdminAsync(userId))) return;
    if (sel !== '✅ Ya, Restore Sekarang') { await showBackupMenu(chatId, userId); return; }

    const { backupId } = context;
    await client.sendMessage(chatId, '⏳ Sedang merestore backup...');
    try {
        const meta = await restoreBackupById(backupId);
        const dateStr = meta.createdAt ? new Date(meta.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '-';
        await client.sendMessage(chatId, `✅ *Restore berhasil!*\n\n🆔 ID: \`${backupId}\`\n📅 Dibuat: ${dateStr}\n🏷️ Label: ${meta.label || '-'}\n\n♻️ Data server, saldo, akun, transaksi, trial, dan admin telah dipulihkan.`);
    } catch(e) {
        await client.sendMessage(chatId, `❌ Restore gagal: ${e.message}`);
    }
    await showBackupMenu(chatId, userId);
}

async function handleBackupDeleteSelectPoll(chatId, userId, sel, context) {
    if (!(await isAdminAsync(userId))) return;
    if (sel === '❌ Batal') { await showBackupMenu(chatId, userId); return; }

    const { backupList } = context;
    // Format opsi: "1. label" → ambil nomor di depan
    const match = sel.match(/^(\d+)\./);
    if (!match) { await showBackupMenu(chatId, userId); return; }
    const idx   = parseInt(match[1]) - 1;
    const entry = backupList[idx];
    if (!entry) { await client.sendMessage(chatId, '❌ Backup tidak ditemukan.'); await showBackupMenu(chatId, userId); return; }

    // Hapus dari disk dan index
    try {
        const localPath = path.join(BACKUP_DIR, entry.filename);
        if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
        const index = loadBackupIndex();
        delete index[entry.id];
        saveBackupIndex(index);
        await client.sendMessage(chatId, `✅ Backup \`${entry.id}\` berhasil dihapus.`);
    } catch(e) {
        await client.sendMessage(chatId, `❌ Gagal hapus: ${e.message}`);
    }
    await showBackupMenu(chatId, userId);
}

async function handleAutoBackupSetupPoll(chatId, userId, sel) {
    if (!(await isAdminAsync(userId))) return;
    const map = {
        '⏱️ Setiap 30 Menit': 30,
        '⏱️ Setiap 1 Jam':    60,
        '⏱️ Setiap 3 Jam':    180,
        '⏱️ Setiap 6 Jam':    360,
        '⏱️ Setiap 12 Jam':   720,
        '⏱️ Setiap 24 Jam':   1440
    };
    if (map[sel]) {
        startAutoBackup(map[sel]);
        await client.sendMessage(chatId, `✅ *Auto backup aktif!*\nInterval: setiap *${sel.replace('⏱️ Setiap ', '')}*`);
    }
    await showBackupMenu(chatId, userId);
}

// ==================== CLEANUP EXPIRED PENDING DANA/GOPAY ====================
setInterval(() => {
    const now = Date.now();
    for (const [uid, p] of Object.entries(pendingDANA)) {
        if (p.expiresAt && now > p.expiresAt) {
            delete pendingDANA[uid];
            console.log(`🗑️ Expired pendingDANA: ${uid}`);
        }
    }
    for (const [uid, p] of Object.entries(pendingGOPAY)) {
        if (p.expiresAt && now > p.expiresAt) {
            delete pendingGOPAY[uid];
            console.log(`🗑️ Expired pendingGOPAY: ${uid}`);
        }
    }
}, 60 * 1000);

// ==================== RESELLER HANDLERS ====================
async function showJoinReseller(chatId, userId) {
    if (isReseller(userId)) {
        await client.sendMessage(chatId, '✅ Anda sudah terdaftar sebagai Reseller!');
        await showMainMenu(chatId, userId);
        return;
    }
    const saldo = getSaldo(userId);
    const menuText = `${getHeader('💎 JOIN RESELLER')}
╭──────────────────╮
│  🏷️ *PROGRAM RESELLER*
│
│  ✅ *Keuntungan Reseller:*
│  ├ 💸 Diskon 50% semua harga
│  ├ ✨ Create & Renew lebih hemat
│  ├ 👑 Badge Reseller di profil
│  └ 🔄 Status aktif selama bertransaksi
│
│  ⚠️ *Ketentuan:*
│  ├ 📅 Status aktif selama ada transaksi
│  └ ❌ Non-aktif otomatis jika 30 hari
│     tidak ada transaksi
│
│  💰 *Biaya Daftar:* ${formatRp(BIAYA_DAFTAR_RESELLER)}
│  💳 *Saldo Kamu :* ${formatRp(saldo)}
╰──────────────────╯`;
    await sendPoll(chatId, userId, menuText,
        [`✅ Daftar Reseller (${formatRp(BIAYA_DAFTAR_RESELLER)})`, '◂ Kembali'],
        'join_reseller_menu', {});
}

async function showStatusReseller(chatId, userId) {
    const info = formatInfoReseller(userId);
    if (!info || !info.aktif) {
        await client.sendMessage(chatId, '❌ Anda bukan reseller aktif.\n\nKetik *reseller* untuk mendaftar dan dapatkan diskon 50%.');
        await showMainMenu(chatId, userId);
        return;
    }
    const saldo = getSaldo(userId);
    // Teks ringkas agar muat dalam batas 255 karakter WhatsApp Poll
    // WhatsApp butuh minimal 2 opsi agar poll berhasil terkirim
    const menuText = `${getHeader('👑 STATUS RESELLER')}
👑 AKTIF | ⏳ ${info.sisaHariSebelumExpire} hari | 💸 Diskon 50%
📅 Daftar: ${info.daftarAt}
🔄 Transaksi: ${info.lastTransaksi}
💳 Saldo: ${formatRp(saldo)}`;
    await sendPoll(chatId, userId, menuText, ['◂ Kembali ke Menu', '🔄 Refresh Status'], 'reseller_status_menu', {});
}

// ==================== AUTO CLEAN RESELLER (setiap 6 jam) ====================
setInterval(async () => {
    try {
        const adminList = getAdminList();
        await checkAndCleanReseller(client, adminList);
    } catch(e) { console.error('[Reseller] Error auto-clean:', e.message); }
}, 6 * 60 * 60 * 1000);

// Jalankan sekali saat bot start (10 detik delay)
setTimeout(async () => {
    try {
        const adminList = getAdminList();
        await checkAndCleanReseller(client, adminList);
    } catch(e) {}
}, 10000);

// ==================== OTP HTTP SERVER ====================
// Dipindahkan ke module terpisah: ./otp.js
const otpModule = require('./otp.js');
const otpServer = otpModule.createOTPServer(client, () => isReady);

// ==================== START ====================
async function start() {
    console.log('🔄 Starting VPN Bot...');
    SERVERS = loadServers();
    try {
        await client.initialize();
    } catch(err) {
        console.error('❌ Start error:', err.message);
        setTimeout(() => start(), 5000);
    }
}

start();