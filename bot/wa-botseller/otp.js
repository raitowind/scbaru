// otp.js - Module OTP HTTP Server untuk PX Store Bot
// Endpoint internal untuk send-otp.php (PHP → bot WA)
// Port default: 3099 (samakan dengan BOT_API_URL di send-otp.php)

'use strict';

require('dotenv').config();
const http = require('http');

// ==================== KONFIGURASI ====================
const OTP_SECRET = process.env.OTP_SECRET || 'pxstore_otp_secret_2024'; // samakan dengan send-otp.php
const OTP_PORT   = parseInt(process.env.OTP_PORT) || 3099;
const OTP_TTL_MS = 5 * 60 * 1000; // 5 menit

// Storage OTP sementara: key = nomor WA, value = { otp, expiry }
const otpStore = new Map();

// ==================== HELPERS ====================

function generateOTP() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

function normalizeWA(nomor) {
    let clean = nomor.toString().replace(/\D/g, '');
    if (clean.startsWith('0'))      clean = '62' + clean.substring(1);
    else if (clean.startsWith('8')) clean = '62' + clean;
    return clean;
}

function parseBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => { body += chunk.toString(); });
        req.on('end', () => {
            try { resolve(JSON.parse(body)); }
            catch (e) { resolve({}); }
        });
        req.on('error', reject);
    });
}

function sendJSON(res, code, data) {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
}

// ==================== OTP STORE API ====================
// (dipakai oleh bot.js jika perlu cek OTP secara internal)

function getOTP(nomor) {
    return otpStore.get(normalizeWA(nomor)) || null;
}

function deleteOTP(nomor) {
    otpStore.delete(normalizeWA(nomor));
}

// ==================== SERVER ====================

/**
 * Buat dan jalankan OTP HTTP server.
 * @param {object} waClient  - instance whatsapp-web.js Client
 * @param {function} isReady - fungsi/getter yang mengembalikan boolean apakah bot WA siap
 * @returns {http.Server}
 */
function createOTPServer(waClient, isReadyFn) {
    const server = http.createServer(async (req, res) => {
        // CORS untuk request internal
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }
        if (req.method !== 'POST')    { sendJSON(res, 405, { success: false, error: 'Method not allowed' }); return; }

        const body = await parseBody(req);

        // ===== VALIDASI SECRET =====
        if (!body.secret || body.secret !== OTP_SECRET) {
            sendJSON(res, 403, { success: false, error: 'Unauthorized' });
            return;
        }

        // ===== KIRIM OTP =====
        if (req.url === '/send-otp') {
            const nomor = body.nomor;
            if (!nomor) {
                sendJSON(res, 400, { success: false, error: 'Nomor WA tidak boleh kosong' });
                return;
            }

            const waId   = normalizeWA(nomor) + '@c.us';
            const otp    = generateOTP();
            const expiry = Date.now() + OTP_TTL_MS;

            otpStore.set(normalizeWA(nomor), { otp, expiry });

            const pesan =
`🔐 *PX STORE – Kode Verifikasi OTP*

Kode OTP kamu: *${otp}*

⏳ Berlaku selama *5 menit*.
🚫 JANGAN berikan kode ini kepada siapapun, termasuk yang mengaku admin.

© PX STORE – Layanan Premium`;

            try {
                if (!isReadyFn()) throw new Error('Bot WA belum siap');
                await waClient.sendMessage(waId, pesan);
                console.log(`✅ [OTP] Terkirim ke ${normalizeWA(nomor)} — OTP: ${otp}`);
                sendJSON(res, 200, { success: true, message: 'OTP terkirim via WhatsApp' });
            } catch (e) {
                console.error(`❌ [OTP] Gagal kirim ke ${nomor}:`, e.message);
                sendJSON(res, 500, { success: false, error: 'Gagal kirim pesan WA: ' + e.message });
            }
            return;
        }

        // ===== VERIFIKASI OTP =====
        if (req.url === '/verify-otp') {
            const nomor = body.nomor;
            const otp   = body.otp ? String(body.otp).trim() : '';

            if (!nomor || !otp) {
                sendJSON(res, 400, { success: false, error: 'Nomor dan OTP wajib diisi' });
                return;
            }

            const key    = normalizeWA(nomor);
            const stored = otpStore.get(key);

            if (!stored) {
                sendJSON(res, 400, { success: false, error: 'OTP tidak ditemukan atau sudah kadaluarsa' });
                return;
            }
            if (Date.now() > stored.expiry) {
                otpStore.delete(key);
                sendJSON(res, 400, { success: false, error: 'OTP sudah kadaluarsa' });
                return;
            }
            if (stored.otp !== otp) {
                sendJSON(res, 400, { success: false, error: 'Kode OTP salah' });
                return;
            }

            otpStore.delete(key); // hapus setelah berhasil dipakai
            console.log(`✅ [OTP] Verifikasi sukses untuk ${key}`);
            sendJSON(res, 200, { success: true, message: 'OTP valid' });
            return;
        }

        sendJSON(res, 404, { success: false, error: 'Endpoint tidak ditemukan' });
    });

    server.listen(OTP_PORT, '127.0.0.1', () => {
        console.log(`🔐 OTP Server berjalan di http://127.0.0.1:${OTP_PORT}`);
    });

    return server;
}

// ==================== EXPORTS ====================
module.exports = {
    createOTPServer,
    getOTP,
    deleteOTP,
    normalizeWA,
};
