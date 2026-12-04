// reseller.js - Modul Reseller untuk WA Bot
const fs   = require('fs');
const path = require('path');

const RESELLER_FILE          = path.join(__dirname, 'reseller.json');
const BIAYA_DAFTAR_RESELLER  = parseInt(process.env.BIAYA_DAFTAR_RESELLER)  || 30000;
const RESELLER_DISKON_PERSEN = parseFloat(process.env.RESELLER_DISKON_PERSEN) || 50;
const RESELLER_AKTIF_HARI    = parseInt(process.env.RESELLER_AKTIF_HARI)     || 30;

function loadReseller() {
    try {
        if (fs.existsSync(RESELLER_FILE)) return JSON.parse(fs.readFileSync(RESELLER_FILE, 'utf8'));
    } catch(e) { console.error('[Reseller] load error:', e.message); }
    return {};
}

function saveReseller(data) {
    try { fs.writeFileSync(RESELLER_FILE, JSON.stringify(data, null, 2)); }
    catch(e) { console.error('[Reseller] save error:', e.message); }
}

function isReseller(userId) {
    const data  = loadReseller();
    const entry = data[userId];
    if (!entry || !entry.aktif) return false;
    const last     = new Date(entry.lastTransaksi || entry.daftarAt);
    const diffHari = (Date.now() - last.getTime()) / (1000 * 60 * 60 * 24);
    return diffHari <= RESELLER_AKTIF_HARI;
}

function getLabelStatus(userId) {
    return isReseller(userId) ? '👑 Reseller Aktif' : '👤 Regular User';
}

function formatInfoReseller(userId) {
    const data  = loadReseller();
    const entry = data[userId];
    if (!entry) return null;
    const last     = new Date(entry.lastTransaksi || entry.daftarAt);
    const diffHari = (Date.now() - last.getTime()) / (1000 * 60 * 60 * 24);
    const sisaHari = Math.max(0, Math.ceil(RESELLER_AKTIF_HARI - diffHari));
    const fmt = (iso) => {
        try { return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }); }
        catch(e) { return '-'; }
    };
    return {
        daftarAt:              fmt(entry.daftarAt),
        lastTransaksi:         fmt(entry.lastTransaksi || entry.daftarAt),
        sisaHariSebelumExpire: sisaHari,
        aktif:                 isReseller(userId),
    };
}

function hitungHargaReseller(hargaNormal) {
    return Math.ceil(hargaNormal * (1 - RESELLER_DISKON_PERSEN / 100));
}

function daftarReseller(userId, txId) {
    const data = loadReseller();
    const now  = new Date().toISOString();
    data[userId] = {
        aktif:         true,
        daftarAt:      data[userId]?.daftarAt || now,
        lastTransaksi: now,
        txIdDaftar:    txId,
    };
    saveReseller(data);
}

function updateResellerActivity(userId) {
    const data = loadReseller();
    if (!data[userId]) return;
    data[userId].lastTransaksi = new Date().toISOString();
    data[userId].aktif = true;
    saveReseller(data);
}

async function checkAndCleanReseller(client, adminNumbers) {
    const data    = loadReseller();
    let changed   = false;
    const expired = [];
    for (const [uid, entry] of Object.entries(data)) {
        if (!entry.aktif) continue;
        const last     = new Date(entry.lastTransaksi || entry.daftarAt);
        const diffHari = (Date.now() - last.getTime()) / (1000 * 60 * 60 * 24);
        if (diffHari > RESELLER_AKTIF_HARI) {
            data[uid].aktif = false;
            expired.push(uid);
            changed = true;
            try {
                await client.sendMessage(uid + '@c.us',
                    `⚠️ *Status Reseller Non-Aktif*\n\n` +
                    `Status reseller Anda non-aktif karena tidak ada transaksi selama ${RESELLER_AKTIF_HARI} hari.\n\n` +
                    `Ketik *reseller* untuk daftar ulang dan dapatkan kembali diskon 50%.`
                );
            } catch(e) {}
        }
    }
    if (changed) {
        saveReseller(data);
        if (adminNumbers && adminNumbers.length > 0 && expired.length > 0) {
            const msg = `🔄 *Auto Clean Reseller*\n\n${expired.length} reseller non-aktif:\n${expired.map((u,i) => `${i+1}. ${u}`).join('\n')}`;
            for (const adm of adminNumbers) {
                try { await client.sendMessage(adm + '@c.us', msg); } catch(e) {}
            }
        }
        console.log(`[Reseller] Auto-clean: ${expired.length} reseller non-aktif`);
    }
}

module.exports = {
    BIAYA_DAFTAR_RESELLER,
    RESELLER_DISKON_PERSEN,
    isReseller,
    getLabelStatus,
    formatInfoReseller,
    hitungHargaReseller,
    daftarReseller,
    updateResellerActivity,
    checkAndCleanReseller,
};
