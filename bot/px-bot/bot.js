require('dotenv').config();
const TelegramBotApi = require('node-telegram-bot-api');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Import modules
const sshModule = require('./ssh.js');
const trojanModule = require('./trojan.js');
const vlessModule = require('./vless.js');
const vmessModule = require('./vmess.js');
const zivpnModule = require('./zivpn.js');

// ==================== KONFIGURASI ====================
const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = parseInt(process.env.ADMIN_ID);
const CONFIG_FILE = path.join(__dirname, 'server.json');
const AKUN_FILE = path.join(__dirname, 'akun.json');

const bot = new TelegramBotApi(BOT_TOKEN, { polling: true });
const BOT_START_TIME = Date.now();

let SERVERS = {};
let userStates = {};
let editStates = {};
let addServerStates = {};
let zivpnStates = {};
let serviceStates = {};

// ==================== HELPER FUNCTIONS ====================
function isAdmin(userId) { return userId === ADMIN_ID; }
function generateId() {
    let num = 1;
    while (Object.keys(SERVERS).includes(`server${num}`)) num++;
    return `server${num}`;
}

function loadServers() {
    try {
        if (fs.existsSync(CONFIG_FILE)) {
            const data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
            const servers = data.servers || {};
            const formatted = {};
            for (const [id, info] of Object.entries(servers)) {
                formatted[id] = {
                    id: id,
                    name: info.name || `Server ${id}`,
                    apiUrl: (info.api_url || '').replace(/\/$/, ''),
                    authKey: info.auth_key || '',
                    type: info.type || 'ssh'  // bisa ssh, xray, zivpn
                };
            }
            return formatted;
        }
        return {};
    } catch (error) { return {}; }
}

function saveServers(servers) {
    try {
        const data = { servers: {} };
        for (const [id, info] of Object.entries(servers)) {
            data.servers[id] = {
                name: info.name,
                api_url: info.apiUrl,
                auth_key: info.authKey,
                type: info.type
            };
        }
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2));
        return true;
    } catch (error) { return false; }
}

function getAccountStats() {
    try {
        if (fs.existsSync(AKUN_FILE)) {
            const data = JSON.parse(fs.readFileSync(AKUN_FILE, 'utf8'));
            const services = data.services || {};
            const counts = { ssh: 0, vmess: 0, vless: 0, trojan: 0, zivpn: 0, total: 0 };
            for (const [service, servers] of Object.entries(services)) {
                if (counts.hasOwnProperty(service)) {
                    for (const serverData of Object.values(servers || {})) {
                        counts[service] += Object.keys(serverData || {}).length;
                    }
                }
            }
            counts.total = counts.ssh + counts.vmess + counts.vless + counts.trojan + counts.zivpn;
            return counts;
        }
        return { ssh: 0, vmess: 0, vless: 0, trojan: 0, zivpn: 0, total: 0 };
    } catch (error) { return { ssh: 0, vmess: 0, vless: 0, trojan: 0, zivpn: 0, total: 0 }; }
}

async function sendMenu(chatId, userId, text, buttons) {
    try {
        if (userStates[userId]?.lastMessageId) {
            try { await bot.deleteMessage(chatId, userStates[userId].lastMessageId); } catch (e) {}
        }
        const message = await bot.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } });
        userStates[userId] = { lastMessageId: message.message_id };
        return message;
    } catch (error) { return null; }
}

async function deleteMsg(chatId, messageId) {
    try { await bot.deleteMessage(chatId, messageId); } catch (e) {}
}

// ==================== FULL SYNC HANDLER ====================
async function handleFullSync(chatId, userId) {
    const loading = await bot.sendMessage(chatId, '🔄 Syncing accounts...', { parse_mode: 'HTML' });
    
    const allAccounts = {
        services: { ssh: {}, vmess: {}, vless: {}, trojan: {}, zivpn: {} }
    };
    let totalAccounts = 0;
    let syncResults = [];
    
    for (const [serverId, server] of Object.entries(SERVERS)) {
        try {
            if (!server.authKey || !server.apiUrl) {
                syncResults.push(`⚠️ ${server.name}: Auth Key atau API URL tidak lengkap`);
                continue;
            }
            
            // ==================== SSH ====================
            try {
                const sshResult = await sshModule.listAllSSH(server);
                if (sshResult.status === 'success' && sshResult.users && sshResult.users.length > 0) {
                    allAccounts.services.ssh[server.name] = {};
                    for (const user of sshResult.users) {
                        allAccounts.services.ssh[server.name][user.username] = { 
                            username: user.username, 
                            data: { expiry_date: user.expiry_date, server: server.name } 
                        };
                        totalAccounts++;
                    }
                    syncResults.push(`✅ SSH from ${server.name}: ${sshResult.users.length} accounts`);
                } else if (sshResult.status === 'success') {
                    syncResults.push(`✅ SSH from ${server.name}: 0 accounts`);
                } else {
                    syncResults.push(`⚠️ SSH from ${server.name}: ${sshResult.message || 'No data'}`);
                }
            } catch (e) { 
                syncResults.push(`❌ SSH from ${server.name}: ${e.message}`); 
            }
            
            // ==================== TROJAN ====================
            try {
                const trojanResult = await trojanModule.listAllTrojan(server);
                if (trojanResult.status === 'success' && trojanResult.users && trojanResult.users.length > 0) {
                    allAccounts.services.trojan[server.name] = {};
                    for (const user of trojanResult.users) {
                        allAccounts.services.trojan[server.name][user.username] = { 
                            username: user.username, 
                            data: { expiry_date: user.expiry_date, server: server.name } 
                        };
                        totalAccounts++;
                    }
                    syncResults.push(`✅ Trojan from ${server.name}: ${trojanResult.users.length} accounts`);
                } else if (trojanResult.status === 'success') {
                    syncResults.push(`✅ Trojan from ${server.name}: 0 accounts`);
                } else {
                    syncResults.push(`⚠️ Trojan from ${server.name}: ${trojanResult.message || 'No data'}`);
                }
            } catch (e) { 
                syncResults.push(`❌ Trojan from ${server.name}: ${e.message}`); 
            }
            
            // ==================== VLESS ====================
            try {
                const vlessResult = await vlessModule.listAllVless(server);
                if (vlessResult.status === 'success' && vlessResult.users && vlessResult.users.length > 0) {
                    allAccounts.services.vless[server.name] = {};
                    for (const user of vlessResult.users) {
                        allAccounts.services.vless[server.name][user.username] = { 
                            username: user.username, 
                            data: { expiry_date: user.expiry_date, server: server.name } 
                        };
                        totalAccounts++;
                    }
                    syncResults.push(`✅ Vless from ${server.name}: ${vlessResult.users.length} accounts`);
                } else if (vlessResult.status === 'success') {
                    syncResults.push(`✅ Vless from ${server.name}: 0 accounts`);
                } else {
                    syncResults.push(`⚠️ Vless from ${server.name}: ${vlessResult.message || 'No data'}`);
                }
            } catch (e) { 
                syncResults.push(`❌ Vless from ${server.name}: ${e.message}`); 
            }
            
            // ==================== VMESS ====================
            try {
                const vmessResult = await vmessModule.listAllVmess(server);
                if (vmessResult.status === 'success' && vmessResult.users && vmessResult.users.length > 0) {
                    allAccounts.services.vmess[server.name] = {};
                    for (const user of vmessResult.users) {
                        allAccounts.services.vmess[server.name][user.username] = { 
                            username: user.username, 
                            data: { expiry_date: user.expiry_date, server: server.name } 
                        };
                        totalAccounts++;
                    }
                    syncResults.push(`✅ Vmess from ${server.name}: ${vmessResult.users.length} accounts`);
                } else if (vmessResult.status === 'success') {
                    syncResults.push(`✅ Vmess from ${server.name}: 0 accounts`);
                } else {
                    syncResults.push(`⚠️ Vmess from ${server.name}: ${vmessResult.message || 'No data'}`);
                }
            } catch (e) { 
                syncResults.push(`❌ Vmess from ${server.name}: ${e.message}`); 
            }
            
            // ==================== ZIVPN ====================
            if (server.type === 'zivpn') {
                try {
                    const zivpnResult = await zivpnModule.zivpnList(server);
                    if (zivpnResult.success && zivpnResult.users && zivpnResult.users.length > 0) {
                        allAccounts.services.zivpn[server.name] = {};
                        for (const user of zivpnResult.users) {
                            allAccounts.services.zivpn[server.name][user.password || user.username] = { 
                                data: { 
                                    limit_ip: user.ip_limit || 0, 
                                    expired: user.expired || '-', 
                                    status: user.status || 'active', 
                                    server: server.name 
                                } 
                            };
                            totalAccounts++;
                        }
                        syncResults.push(`✅ ZiVPN from ${server.name}: ${zivpnResult.users.length} accounts`);
                    } else if (zivpnResult.success) {
                        syncResults.push(`✅ ZiVPN from ${server.name}: 0 accounts`);
                    } else {
                        syncResults.push(`⚠️ ZiVPN from ${server.name}: ${zivpnResult.message || 'No data'}`);
                    }
                } catch (e) { 
                    syncResults.push(`❌ ZiVPN from ${server.name}: ${e.message}`); 
                }
            }
        } catch (error) { 
            syncResults.push(`❌ Error syncing ${server.name}: ${error.message}`); 
        }
    }
    
    try {
        fs.writeFileSync(AKUN_FILE, JSON.stringify(allAccounts, null, 2));
        syncResults.unshift(`📊 Total accounts synced: ${totalAccounts}`);
    } catch (err) { 
        syncResults.push(`❌ Failed to save akun.json: ${err.message}`); 
    }
    
    await deleteMsg(chatId, loading.message_id);
    await bot.sendMessage(chatId, `✅ SYNC COMPLETED!\n\n📊 Total: ${totalAccounts}\n\n${syncResults.map(r => `  ${r}`).join('\n')}`, { 
        parse_mode: 'HTML', 
        reply_markup: { inline_keyboard: [[{ text: '◀️ Menu', callback_data: 'menu' }]] } 
    });
}

// ==================== MENU UTAMA ====================
async function showMainMenu(chatId, userId, userFullName, userUsername) {
    if (!isAdmin(userId)) {
        await bot.sendMessage(chatId, '🔒 Akses Ditolak', { parse_mode: 'HTML' });
        return;
    }
    SERVERS = loadServers();
    const stats = getAccountStats();
    let ip = 'Unknown';
    try { const res = await axios.get('https://api.ipify.org?format=json', { timeout: 5000 }); ip = res.data.ip; } catch(e) {}
    
    const text = `<b>🔥 PX STORE BOT</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 Hallo <b>${userFullName || 'Tidak Ada'}</b>\n\n` +
        `<b>📊 STATISTIK AKUN</b>\n• Total: <code>${stats.total}</code>\n• SSH: <code>${stats.ssh}</code>\n• VMESS: <code>${stats.vmess}</code>\n• VLESS: <code>${stats.vless}</code>\n• TROJAN: <code>${stats.trojan}</code>\n• ZIVPN: <code>${stats.zivpn}</code>\n\n` +
        `<b>🕐 Uptime:</b> <code>${Math.floor((Date.now() - BOT_START_TIME) / 1000 / 60)} menit</code>\n<b>🌐 IP Server:</b> <code>${ip}</code>\n<b>📡 Total Server:</b> <code>${Object.keys(SERVERS).length}</code>\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━\n<b>🔰 Pilih layanan:</b>`;
    
    const buttons = [
        [{ text: '🌐 MANAGE SERVERS', callback_data: 'manage-server' }],
        [{ text: '🛡️ SSH OVPN', callback_data: 'menu-ssh' }, { text: '🔒 TROJAN', callback_data: 'menu-trojan' }],
        [{ text: '⚡ VMESS', callback_data: 'menu-vmess' }, { text: '🚀 VLESS', callback_data: 'menu-vless' }],
        [{ text: '🔥 ZIVPN', callback_data: 'menu-zivpn' }, { text: '📈 INFO VPS', callback_data: 'vps-info' }],
        [{ text: '🔄 SYNC', callback_data: 'full-sync' }]
    ];
    await sendMenu(chatId, userId, text, buttons);
}

// ==================== MENU SERVICE ====================
async function showServiceMenu(chatId, userId, serviceName) {
    const text = `<b>🔥 ${serviceName.toUpperCase()} MANAGER</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n<b>🌐 Server Tersedia:</b> <code>${Object.keys(SERVERS).length}</code>\n\n━━━━━━━━━━━━━━━━━━━━━━━\n<b>🔰 Pilih perintah:</b>`;
    const buttons = [
        [{ text: '🎯 TRIAL', callback_data: `${serviceName}-trial` }, { text: '✨ CREATE', callback_data: `${serviceName}-create` }],
        [{ text: '🔄 RENEW', callback_data: `${serviceName}-renew` }, { text: '📊 DETAIL', callback_data: `${serviceName}-detail` }],
        [{ text: '🗑️ DELETE', callback_data: `${serviceName}-delete` }, { text: '🔒 LOCK', callback_data: `${serviceName}-lock` }],
        [{ text: '🔓 UNLOCK', callback_data: `${serviceName}-unlock` }, { text: '👥 LIST', callback_data: `${serviceName}-list` }],
        [{ text: '◀️ Kembali', callback_data: 'menu' }]
    ];
    await sendMenu(chatId, userId, text, buttons);
}

// ==================== ZIVPN MENU ====================
async function showZivpnMenu(chatId, userId) {
    const zivpnServers = Object.values(SERVERS).filter(s => s.type === 'zivpn');
    const totalAccounts = await zivpnModule.getZivpnCount();
    const text = `<b>🔥 ZIVPN MANAGER</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n<b>🌐 Server ZiVPN:</b> <code>${zivpnServers.length}</code>\n<b>👥 Total Akun:</b> <code>${totalAccounts}</code>\n\n━━━━━━━━━━━━━━━━━━━━━━━\n<b>🔰 Pilih perintah:</b>`;
    const buttons = [
        [{ text: '🎯 TRIAL', callback_data: 'zivpn-trial' }, { text: '✨ CREATE', callback_data: 'zivpn-create' }],
        [{ text: '🎲 RANDOM', callback_data: 'zivpn-random' }, { text: '🔄 RENEW', callback_data: 'zivpn-renew' }],
        [{ text: '🗑️ DELETE', callback_data: 'zivpn-delete' }, { text: '📊 DETAIL', callback_data: 'zivpn-detail' }],
        [{ text: '👥 LIST', callback_data: 'zivpn-list' }],
        [{ text: '◀️ Kembali', callback_data: 'menu' }]
    ];
    await sendMenu(chatId, userId, text, buttons);
}

// ==================== PILIH SERVER ====================
async function selectServer(chatId, userId, service, action) {
    const servers = Object.values(SERVERS);
    if (servers.length === 0) {
        await bot.sendMessage(chatId, '❌ Tidak ada server', { parse_mode: 'HTML' });
        return null;
    }
    
    const buttons = servers.map(s => {
        let icon = '🛡️';
        if (s.type === 'zivpn') icon = '🔥';
        if (s.type === 'xray') icon = '✨';
        return [{ text: `${icon} ${s.name}`, callback_data: `srv-${s.id}-${service}-${action}` }];
    });
    buttons.push([{ text: '❌ Batal', callback_data: `back-${service}-menu` }]);
    
    const msg = await bot.sendMessage(chatId, '<b>🌐 Pilih Server:</b>', { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } });
    
    return new Promise((resolve) => {
        const handler = async (cq) => {
            const d = cq.data;
            if (d.startsWith('srv-') && d.includes(service) && d.includes(action)) {
                await deleteMsg(chatId, msg.message_id);
                const sid = d.split('-')[1];
                resolve(SERVERS[sid]);
                bot.removeListener('callback_query', handler);
            } else if (d === `back-${service}-menu`) {
                await deleteMsg(chatId, msg.message_id);
                resolve(null);
                bot.removeListener('callback_query', handler);
            }
        };
        bot.on('callback_query', handler);
        setTimeout(async () => { 
            bot.removeListener('callback_query', handler); 
            await deleteMsg(chatId, msg.message_id); 
            resolve(null); 
        }, 60000);
    });
}

async function selectZivpnServer(chatId, userId, action) {
    const servers = Object.values(SERVERS).filter(s => s.type === 'zivpn');
    if (servers.length === 0) { await bot.sendMessage(chatId, '❌ Tidak ada server ZiVPN', { parse_mode: 'HTML' }); return null; }
    const buttons = servers.map(s => [{ text: `🔥 ${s.name}`, callback_data: `zivpn-srv-${s.id}-${action}` }]);
    buttons.push([{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]);
    
    const msg = await bot.sendMessage(chatId, `<b>🌐 Pilih Server ZiVPN:</b>`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } });
    
    return new Promise((resolve) => {
        const handler = async (cq) => {
            const d = cq.data;
            if (d.startsWith(`zivpn-srv-`) && d.includes(action)) {
                await deleteMsg(chatId, msg.message_id);
                const sid = d.split('-')[2];
                resolve(SERVERS[sid]);
                bot.removeListener('callback_query', handler);
            } else if (d === 'back-zivpn-menu') {
                await deleteMsg(chatId, msg.message_id);
                resolve(null);
                bot.removeListener('callback_query', handler);
            }
        };
        bot.on('callback_query', handler);
        setTimeout(async () => { bot.removeListener('callback_query', handler); await deleteMsg(chatId, msg.message_id); resolve(null); }, 60000);
    });
}

// ==================== CREATE AKUN ====================
async function handleServiceCreate(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'create');
    if (!server) return;
    serviceStates[userId] = { action: 'create', service, server, module, step: 1, data: {} };
    await bot.sendMessage(chatId, `✨ CREATE ${service.toUpperCase()} ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\nStep 1/5 - Username:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function processCreateInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'create') return false;
    const input = message.text.trim();
    
    // Step 1: Username
    if (state.step === 1) {
        if (input.length < 3) { 
            await bot.sendMessage(chatId, '❌ Username minimal 3 karakter', { parse_mode: 'HTML' }); 
            return false; 
        }
        state.data.username = input; 
        state.step = 2;
        await bot.sendMessage(chatId, `Step 2/5 - Password:\nKetik random untuk auto-generate`, { parse_mode: 'HTML' });
        return false;
    } 
    // Step 2: Password
    else if (state.step === 2) {
        let pass = input;
        if (pass === 'random') pass = Math.random().toString(36).substring(2, 12);
        if (pass.length < 4) { 
            await bot.sendMessage(chatId, '❌ Password minimal 4 karakter', { parse_mode: 'HTML' }); 
            return false; 
        }
        state.data.password = pass; 
        state.step = 3;
        await bot.sendMessage(chatId, `Step 3/5 - Limit IP:\nContoh: 2`, { parse_mode: 'HTML' });
        return false;
    } 
    // Step 3: Limit IP
    else if (state.step === 3) {
        const ip = parseInt(input);
        if (isNaN(ip) || ip < 1) { 
            await bot.sendMessage(chatId, '❌ Limit IP harus angka positif', { parse_mode: 'HTML' }); 
            return false; 
        }
        state.data.iplimit = ip; 
        state.step = 4;
        await bot.sendMessage(chatId, `Step 4/5 - Quota (GB):\nContoh: 100 (0 = unlimited)`, { parse_mode: 'HTML' });
        return false;
    } 
    // Step 4: Quota
    else if (state.step === 4) {
        const quota = parseInt(input);
        if (isNaN(quota) || quota < 0) { 
            await bot.sendMessage(chatId, '❌ Quota harus angka positif atau 0', { parse_mode: 'HTML' }); 
            return false; 
        }
        state.data.quota = quota; 
        state.step = 5;
        await bot.sendMessage(chatId, `Step 5/5 - Masa Aktif (hari):\nContoh: 30`, { parse_mode: 'HTML' });
        return false;
    } 
    // Step 5: Days
    else if (state.step === 5) {
        const days = parseInt(input);
        if (isNaN(days) || days < 1) { 
            await bot.sendMessage(chatId, '❌ Hari harus angka positif', { parse_mode: 'HTML' }); 
            return false; 
        }
        
        const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
        const s = state.service, server = state.server, mod = state.module;
        
        if (s === 'ssh') {
            await mod.createSSH(server, state.data.username, state.data.password, days, state.data.iplimit, state.data.quota);
        } else if (s === 'trojan') {
            await mod.createTrojan(server, state.data.username, state.data.password, days, state.data.iplimit, state.data.quota);
        } else if (s === 'vless') {
            await mod.createVless(server, state.data.username, state.data.password, days, state.data.iplimit, state.data.quota);
        } else if (s === 'vmess') {
            await mod.createVmess(server, state.data.username, state.data.password, days, state.data.iplimit, state.data.quota);
        }
        
        await deleteMsg(chatId, loading.message_id);
        delete serviceStates[userId];
        await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
        await showServiceMenu(chatId, userId, s);
        return true;
    }
    return false;
}

// ==================== TRIAL ====================
async function handleServiceTrial(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'trial');
    if (!server) return;
    serviceStates[userId] = { action: 'trial', service, server, module };
    
    const buttons = [[{ text: '⏰ 30 Menit', callback_data: `${service}-dur-30` }, { text: '⏰ 60 Menit', callback_data: `${service}-dur-60` }], [{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
    const msg = await bot.sendMessage(chatId, `✅ Server: ${server.name}\n\nPilih durasi:`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } });
    
    const handler = async (cq) => {
        const d = cq.data;
        await deleteMsg(chatId, msg.message_id);
        if (d === `${service}-dur-30`) {
            bot.removeListener('callback_query', handler);
            await processServiceTrial(chatId, userId, service, module, 30);
        } else if (d === `${service}-dur-60`) {
            bot.removeListener('callback_query', handler);
            await processServiceTrial(chatId, userId, service, module, 60);
        } else if (d === `back-${service}-menu`) {
            bot.removeListener('callback_query', handler);
            await showServiceMenu(chatId, userId, service);
        }
    };
    bot.on('callback_query', handler);
    setTimeout(() => { bot.removeListener('callback_query', handler); deleteMsg(chatId, msg.message_id); }, 60000);
}

async function processServiceTrial(chatId, userId, service, module, duration) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'trial') return;
    const server = state.server;
    const username = `trial${Math.floor(Math.random() * 9000) + 1000}`;
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    
    if (service === 'ssh') await module.trialSSH(server, username, duration);
    else if (service === 'trojan') await module.trialTrojan(server, username, duration);
    else if (service === 'vless') await module.trialVless(server, username, duration);
    else await module.trialVmess(server, username, duration);
    
    await deleteMsg(chatId, loading.message_id);
    delete serviceStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showServiceMenu(chatId, userId, service);
}

// ==================== DETAIL ====================
async function handleServiceDetail(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'detail');
    if (!server) return;
    serviceStates[userId] = { action: 'detail', service, server, module };
    await bot.sendMessage(chatId, `📊 DETAIL ${service.toUpperCase()} ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nMasukkan Username:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function processDetailInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'detail') return false;
    const username = message.text.trim();
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    const s = state.service, server = state.server, mod = state.module;
    if (s === 'ssh') await mod.detailSSH(server, username);
    else if (s === 'trojan') await mod.detailTrojan(server, username);
    else if (s === 'vless') await mod.detailVless(server, username);
    else await mod.detailVmess(server, username);
    await deleteMsg(chatId, loading.message_id);
    delete serviceStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showServiceMenu(chatId, userId, s);
    return true;
}

// ==================== DELETE ====================
async function handleServiceDelete(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'delete');
    if (!server) return;
    serviceStates[userId] = { action: 'delete', service, server, module };
    await bot.sendMessage(chatId, `🗑️ DELETE ${service.toUpperCase()} ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nMasukkan Username:\n✅ Server: ${server.name}\n⚠️ Tindakan tidak bisa dibatalkan!`, { parse_mode: 'HTML' });
}

async function processDeleteInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'delete') return false;
    const username = message.text.trim();
    
    const confirmMsg = await bot.sendMessage(chatId, `⚠️ Hapus ${username}?`, { 
        parse_mode: 'HTML', 
        reply_markup: { inline_keyboard: [[{ text: '✅ Ya', callback_data: `${state.service}-confirm-delete` }, { text: '❌ Tidak', callback_data: `back-${state.service}-menu` }]] } 
    });
    serviceStates[userId].data = { username };
    serviceStates[userId].confirmMsgId = confirmMsg.message_id;
    return false;
}

async function confirmServiceDelete(chatId, userId, service, module) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'delete') return;
    const username = state.data.username, server = state.server;
    await deleteMsg(chatId, state.confirmMsgId);
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    if (service === 'ssh') await module.deleteSSH(server, username);
    else if (service === 'trojan') await module.deleteTrojan(server, username);
    else if (service === 'vless') await module.deleteVless(server, username);
    else await module.deleteVmess(server, username);
    await deleteMsg(chatId, loading.message_id);
    delete serviceStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showServiceMenu(chatId, userId, service);
}

// ==================== LOCK ====================
// ==================== LOCK ====================
async function handleServiceLock(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'lock');
    if (!server) return;
    serviceStates[userId] = { action: 'lock', service, server, module };
    await bot.sendMessage(chatId, `🔒 LOCK ${service.toUpperCase()} ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nMasukkan Username:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function processLockInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'lock') return false;
    const username = message.text.trim();
    
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    const s = state.service, server = state.server, mod = state.module;
    
    let result;
    if (s === 'ssh') {
        result = await mod.lockSSH(server, username);
    } else if (s === 'trojan') {
        result = await mod.lockTrojan(server, username);
    } else if (s === 'vless') {
        result = await mod.lockVless(server, username);
    } else if (s === 'vmess') {
        result = await mod.lockVmess(server, username);
    } else {
        result = { success: false, message: 'Service tidak dikenal' };
    }
    
    await deleteMsg(chatId, loading.message_id);
    
    if (result && result.success) {
        await bot.sendMessage(chatId, `✅ AKUN BERHASIL DI LOCK!\n━━━━━━━━━━━━━━━━━━━━━\n👤 Username: ${username}\n🔒 Status: Locked\n━━━━━━━━━━━━━━━━━━━━━`, { parse_mode: 'HTML' });
    } else {
        await bot.sendMessage(chatId, `❌ GAGAL LOCK AKUN!\n━━━━━━━━━━━━━━━━━━━━━\n❌ Error: ${result?.message || 'Unknown error'}\n━━━━━━━━━━━━━━━━━━━━━`, { parse_mode: 'HTML' });
    }
    
    delete serviceStates[userId];
    await showServiceMenu(chatId, userId, s);
    return true;
}

async function processLockInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'lock') return false;
    const username = message.text.trim();
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    const s = state.service, server = state.server, mod = state.module;
    if (s === 'ssh') await mod.lockSSH(server, username);
    else if (s === 'trojan') await mod.lockTrojan(server, username);
    else if (s === 'vless') await mod.lockVless(server, username);
    else await mod.lockVmess(server, username);
    await deleteMsg(chatId, loading.message_id);
    delete serviceStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showServiceMenu(chatId, userId, s);
    return true;
}

// ==================== UNLOCK ====================
// ==================== UNLOCK ====================
async function handleServiceUnlock(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'unlock');
    if (!server) return;
    serviceStates[userId] = { action: 'unlock', service, server, module };
    await bot.sendMessage(chatId, `🔓 UNLOCK ${service.toUpperCase()} ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nMasukkan Username:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function processUnlockInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'unlock') return false;
    const username = message.text.trim();
    
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    const s = state.service, server = state.server, mod = state.module;
    
    let result;
    if (s === 'ssh') {
        result = await mod.unlockSSH(server, username);
    } else if (s === 'trojan') {
        result = await mod.unlockTrojan(server, username);
    } else if (s === 'vless') {
        result = await mod.unlockVless(server, username);
    } else if (s === 'vmess') {
        result = await mod.unlockVmess(server, username);
    } else {
        result = { success: false, message: 'Service tidak dikenal' };
    }
    
    await deleteMsg(chatId, loading.message_id);
    
    if (result && result.success) {
        await bot.sendMessage(chatId, `✅ AKUN BERHASIL DI UNLOCK!\n━━━━━━━━━━━━━━━━━━━━━\n👤 Username: ${username}\n🔓 Status: Unlocked\n━━━━━━━━━━━━━━━━━━━━━`, { parse_mode: 'HTML' });
    } else {
        await bot.sendMessage(chatId, `❌ GAGAL UNLOCK AKUN!\n━━━━━━━━━━━━━━━━━━━━━\n❌ Error: ${result?.message || 'Unknown error'}\n━━━━━━━━━━━━━━━━━━━━━`, { parse_mode: 'HTML' });
    }
    
    delete serviceStates[userId];
    await showServiceMenu(chatId, userId, s);
    return true;
}

async function processUnlockInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'unlock') return false;
    const username = message.text.trim();
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    const s = state.service, server = state.server, mod = state.module;
    if (s === 'ssh') await mod.unlockSSH(server, username);
    else if (s === 'trojan') await mod.unlockTrojan(server, username);
    else if (s === 'vless') await mod.unlockVless(server, username);
    else await mod.unlockVmess(server, username);
    await deleteMsg(chatId, loading.message_id);
    delete serviceStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showServiceMenu(chatId, userId, s);
    return true;
}

// ==================== RENEW ====================
async function handleServiceRenew(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'renew');
    if (!server) return;
    serviceStates[userId] = { action: 'renew', service, server, module, step: 1, data: {} };
    await bot.sendMessage(chatId, `🔄 RENEW ${service.toUpperCase()} ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nStep 1/2 - Username:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function processRenewInput(chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'renew') return false;
    const input = message.text.trim();
    
    if (state.step === 1) {
        state.data.username = input; state.step = 2;
        await bot.sendMessage(chatId, `Step 2/2 - Tambahan Hari:\nContoh: 30`, { parse_mode: 'HTML' });
        return false;
    } else if (state.step === 2) {
        const days = parseInt(input);
        if (isNaN(days) || days < 1) { await bot.sendMessage(chatId, '❌ Hari harus angka positif'); return false; }
        const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
        const s = state.service, server = state.server, mod = state.module;
        if (s === 'ssh') await mod.renewSSH(server, state.data.username, days);
        else if (s === 'trojan') await mod.renewTrojan(server, state.data.username, days);
        else if (s === 'vless') await mod.renewVless(server, state.data.username, days);
        else await mod.renewVmess(server, state.data.username, days);
        await deleteMsg(chatId, loading.message_id);
        delete serviceStates[userId];
        await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
        await showServiceMenu(chatId, userId, s);
        return true;
    }
    return false;
}

// ==================== LIST ====================
async function handleServiceList(chatId, userId, service, module) {
    const server = await selectServer(chatId, userId, service, 'list');
    if (!server) return;
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    
    if (service === 'ssh') await module.listSSH(server);
    else if (service === 'trojan') await module.listTrojan(server);
    else if (service === 'vless') await module.listVless(server);
    else await module.listVmess(server);
    
    await deleteMsg(chatId, loading.message_id);
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showServiceMenu(chatId, userId, service);
}

// ==================== ZIVPN HANDLERS ====================
async function handleZivpnTrial(chatId, userId) {
    const server = await selectZivpnServer(chatId, userId, 'trial');
    if (!server) return;
    zivpnStates[userId] = { action: 'trial', server };
    
    const buttons = [[{ text: '⏰ 30 Menit', callback_data: 'zivpn-dur-30' }, { text: '⏰ 60 Menit', callback_data: 'zivpn-dur-60' }], [{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
    const msg = await bot.sendMessage(chatId, `✅ Server: ${server.name}\n\nPilih durasi:`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } });
    
    const handler = async (cq) => {
        const d = cq.data;
        await deleteMsg(chatId, msg.message_id);
        if (d === 'zivpn-dur-30') {
            bot.removeListener('callback_query', handler);
            await processZivpnTrial(chatId, userId, 30);
        } else if (d === 'zivpn-dur-60') {
            bot.removeListener('callback_query', handler);
            await processZivpnTrial(chatId, userId, 60);
        } else if (d === 'back-zivpn-menu') {
            bot.removeListener('callback_query', handler);
            await showZivpnMenu(chatId, userId);
        }
    };
    bot.on('callback_query', handler);
    setTimeout(() => { bot.removeListener('callback_query', handler); deleteMsg(chatId, msg.message_id); }, 60000);
}

async function processZivpnTrial(chatId, userId, duration) {
    const state = zivpnStates[userId];
    if (!state || state.action !== 'trial') return;
    const server = state.server;
    const password = zivpnModule.generateRandomPassword();
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    await zivpnModule.zivpnCreate(server, password, 1, 1);
    await deleteMsg(chatId, loading.message_id);
    delete zivpnStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showZivpnMenu(chatId, userId);
}

async function handleZivpnCreate(chatId, userId) {
    const server = await selectZivpnServer(chatId, userId, 'create');
    if (!server) return;
    zivpnStates[userId] = { action: 'create', server, step: 1, data: {} };
    await bot.sendMessage(chatId, `✨ CREATE ZIVPN ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nStep 1/3 - Password:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function handleZivpnRandom(chatId, userId) {
    const server = await selectZivpnServer(chatId, userId, 'random');
    if (!server) return;
    zivpnStates[userId] = { action: 'random', server, step: 1, data: {} };
    await bot.sendMessage(chatId, `🎲 RANDOM ZIVPN ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nStep 1/2 - Masa Aktif (hari):\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function handleZivpnRenew(chatId, userId) {
    const server = await selectZivpnServer(chatId, userId, 'renew');
    if (!server) return;
    zivpnStates[userId] = { action: 'renew', server, step: 1, data: {} };
    await bot.sendMessage(chatId, `🔄 RENEW ZIVPN ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nStep 1/2 - Password:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function handleZivpnDelete(chatId, userId) {
    const server = await selectZivpnServer(chatId, userId, 'delete');
    if (!server) return;
    zivpnStates[userId] = { action: 'delete', server, data: {} };
    await bot.sendMessage(chatId, `🗑️ DELETE ZIVPN ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nPassword:\n✅ Server: ${server.name}\n⚠️ Tindakan tidak bisa dibatalkan!`, { parse_mode: 'HTML' });
}

async function handleZivpnDetail(chatId, userId) {
    const server = await selectZivpnServer(chatId, userId, 'detail');
    if (!server) return;
    zivpnStates[userId] = { action: 'detail', server, data: {} };
    await bot.sendMessage(chatId, `📊 DETAIL ZIVPN ACCOUNT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nPassword:\n✅ Server: ${server.name}`, { parse_mode: 'HTML' });
}

async function handleZivpnList(chatId, userId) {
    const server = await selectZivpnServer(chatId, userId, 'list');
    if (!server) return;
    const loading = await bot.sendMessage(chatId, '⏳ Loading...', { parse_mode: 'HTML' });
    const result = await zivpnModule.zivpnList(server);
    await deleteMsg(chatId, loading.message_id);
    
    if (result.success && result.users && result.users.length > 0) {
        let text = `📋 LIST ZIVPN - ${server.name}\n━━━━━━━━━━━━━━━━━━━━━━━\n`;
        for (const user of result.users.slice(0, 30)) {
            text += `🔑 Password: ${user.password || user.username}\n   🌐 Limit IP: ${user.ip_limit || 0}\n   📅 Expired: ${user.expired}\n\n`;
        }
        await bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
    } else {
        await bot.sendMessage(chatId, `📭 Tidak ada akun`, { parse_mode: 'HTML' });
    }
    await showZivpnMenu(chatId, userId);
}

async function processZivpnInput(chatId, userId, message) {
    const state = zivpnStates[userId];
    if (!state) return false;
    const input = message.text.trim();
    
    if (state.action === 'create') {
        if (state.step === 1) {
            if (input.length < 3) { await bot.sendMessage(chatId, '❌ Password minimal 3 karakter'); return false; }
            state.data.password = input; state.step = 2;
            await bot.sendMessage(chatId, `Step 2/3 - Masa Aktif (hari):\nContoh: 30`, { parse_mode: 'HTML' });
            return false;
        } else if (state.step === 2) {
            const days = parseInt(input);
            if (isNaN(days) || days < 1) { await bot.sendMessage(chatId, '❌ Hari harus angka positif'); return false; }
            state.data.days = days; state.step = 3;
            await bot.sendMessage(chatId, `Step 3/3 - Limit IP:\nContoh: 2 (0=unlimited)`, { parse_mode: 'HTML' });
            return false;
        } else if (state.step === 3) {
            const iplimit = parseInt(input);
            if (isNaN(iplimit) || iplimit < 0) { await bot.sendMessage(chatId, '❌ Limit IP harus angka'); return false; }
            const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
            await zivpnModule.zivpnCreate(state.server, state.data.password, state.data.days, iplimit);
            await deleteMsg(chatId, loading.message_id);
            delete zivpnStates[userId];
            await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
            await showZivpnMenu(chatId, userId);
            return true;
        }
    }
    
    if (state.action === 'random') {
        if (state.step === 1) {
            const days = parseInt(input);
            if (isNaN(days) || days < 1) { await bot.sendMessage(chatId, '❌ Hari harus angka positif'); return false; }
            state.data.days = days; state.step = 2;
            await bot.sendMessage(chatId, `Step 2/2 - Limit IP:\nContoh: 2 (0=unlimited)`, { parse_mode: 'HTML' });
            return false;
        } else if (state.step === 2) {
            const iplimit = parseInt(input);
            if (isNaN(iplimit) || iplimit < 0) { await bot.sendMessage(chatId, '❌ Limit IP harus angka'); return false; }
            const password = zivpnModule.generateRandomPassword();
            const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
            await zivpnModule.zivpnCreate(state.server, password, state.data.days, iplimit);
            await deleteMsg(chatId, loading.message_id);
            delete zivpnStates[userId];
            await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
            await showZivpnMenu(chatId, userId);
            return true;
        }
    }
    
    if (state.action === 'renew') {
        if (state.step === 1) {
            state.data.password = input; state.step = 2;
            await bot.sendMessage(chatId, `Step 2/2 - Tambahan Hari:\nContoh: 30`, { parse_mode: 'HTML' });
            return false;
        } else if (state.step === 2) {
            const days = parseInt(input);
            if (isNaN(days) || days < 1) { await bot.sendMessage(chatId, '❌ Hari harus angka positif'); return false; }
            const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
            await zivpnModule.zivpnRenew(state.server, state.data.password, days);
            await deleteMsg(chatId, loading.message_id);
            delete zivpnStates[userId];
            await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
            await showZivpnMenu(chatId, userId);
            return true;
        }
    }
    
    if (state.action === 'delete') {
        const password = input;
        const confirmMsg = await bot.sendMessage(chatId, `⚠️ Hapus ${password}?`, { 
            parse_mode: 'HTML', 
            reply_markup: { inline_keyboard: [[{ text: '✅ Ya', callback_data: 'zivpn-confirm-delete' }, { text: '❌ Tidak', callback_data: 'back-zivpn-menu' }]] } 
        });
        zivpnStates[userId].data = { password };
        zivpnStates[userId].confirmMsgId = confirmMsg.message_id;
        return false;
    }
    
    if (state.action === 'detail') {
        const password = input;
        const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
        const result = await zivpnModule.zivpnDetail(state.server, password);
        await deleteMsg(chatId, loading.message_id);
        delete zivpnStates[userId];
        if (result.success && result.data) {
            const data = result.data;
            await bot.sendMessage(chatId, `📊 DETAIL ZIVPN\n━━━━━━━━━━━━━━━━━━━━━━━\n\n🔑 Password: ${data.password || password}\n🌐 Limit IP: ${data.ip_limit || 0}\n📅 Expired: ${data.expired || '-'}\n📋 Status: ${data.status || 'active'}`, { parse_mode: 'HTML' });
        } else {
            await bot.sendMessage(chatId, `❌ ${result.message || 'User tidak ditemukan'}`, { parse_mode: 'HTML' });
        }
        await showZivpnMenu(chatId, userId);
        return true;
    }
    return false;
}

async function confirmZivpnDelete(chatId, userId) {
    const state = zivpnStates[userId];
    if (!state || state.action !== 'delete') return;
    const password = state.data.password, server = state.server;
    await deleteMsg(chatId, state.confirmMsgId);
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    await zivpnModule.zivpnDelete(server, password);
    await deleteMsg(chatId, loading.message_id);
    delete zivpnStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showZivpnMenu(chatId, userId);
}

// ==================== MANAGE SERVERS ====================
async function showManageServersMenu(chatId, userId) {
    const servers = Object.values(SERVERS);
    let text = `<b>🌐 SERVER CONFIGURATION</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n<b>📊 Total:</b> ${servers.length}\n\n`;
    const buttons = [];
    for (const s of servers) {
        let domain = s.apiUrl.replace(/^https?:\/\//, '').split(':')[0];
        let port = s.apiUrl.includes(':') ? s.apiUrl.split(':').pop().split('/')[0] : '8585';
        let icon = '🛡️';
        if (s.type === 'zivpn') icon = '🔥';
        if (s.type === 'xray') icon = '✨';
        text += `<b>${icon} ${s.name}</b>\n   📡 ${domain}\n   🔌 ${port}\n   🔑 ${s.authKey.substring(0, 15)}...\n   🏷️ ${s.type}\n\n`;
        buttons.push([{ text: `✏️ Edit ${s.name}`, callback_data: `edit-server-${s.id}` }]);
        buttons.push([{ text: `🗑️ Hapus ${s.name}`, callback_data: `delete-server-${s.id}` }]);
    }
    buttons.push([{ text: '➕ Tambah Server', callback_data: 'add-server' }]);
    buttons.push([{ text: '🔄 Refresh', callback_data: 'refresh-servers' }]);
    buttons.push([{ text: '◀️ Kembali', callback_data: 'menu' }]);
    await sendMenu(chatId, userId, text, buttons);
}

async function handleAddServer(chatId, userId) {
    addServerStates[userId] = { step: 1, data: {} };
    await bot.sendMessage(chatId, `➕ TAMBAH SERVER\n━━━━━━━━━━━━━━━━━━━━━━━\n\nStep 1/5 - Nama Server:`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
}

async function processAddServerInput(chatId, userId, message) {
    const state = addServerStates[userId];
    if (!state) return false;
    const input = message.text.trim();
    if (state.step === 1) {
        if (input.length < 3) { await bot.sendMessage(chatId, '❌ Nama minimal 3 karakter'); return false; }
        state.data.name = input; state.step = 2;
        await bot.sendMessage(chatId, `Step 2/5 - Domain:\nContoh: vip.pxstore.web.id`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
        return false;
    } else if (state.step === 2) {
        let domain = input.replace(/^https?:\/\//, '').split('/')[0];
        if (!domain.includes('.') || domain.length < 3) { await bot.sendMessage(chatId, '❌ Domain tidak valid'); return false; }
        state.data.domain = domain; state.step = 3;
        await bot.sendMessage(chatId, `Step 3/5 - Port:\nContoh: 8585`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
        return false;
    } else if (state.step === 3) {
        const port = parseInt(input);
        if (isNaN(port) || port < 1 || port > 65535) { await bot.sendMessage(chatId, '❌ Port tidak valid'); return false; }
        state.data.port = port; state.step = 4;
        await bot.sendMessage(chatId, `Step 4/5 - Auth Key:\nContoh: PX-XqjgZhUz76`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
        return false;
    } else if (state.step === 4) {
        if (input.length < 5) { await bot.sendMessage(chatId, '❌ Auth Key terlalu pendek'); return false; }
        state.data.authKey = input; state.step = 5;
        await bot.sendMessage(chatId, `Step 5/5 - Pilih Tipe\n\nData:\n• Nama: ${state.data.name}\n• Domain: ${state.data.domain}\n• Port: ${state.data.port}\n• Auth: ${state.data.authKey.substring(0, 15)}...\n\nPilih Tipe:`, { 
    parse_mode: 'HTML', 
    reply_markup: { 
        inline_keyboard: [
            [{ text: '🛡️ SSH', callback_data: 'add-server-type-ssh' }, 
             { text: '✨ XRAY', callback_data: 'add-server-type-xray' }],
            [{ text: '🔥 ZIVPN', callback_data: 'add-server-type-zivpn' }],
            [{ text: '❌ Batal', callback_data: 'manage-server' }]
        ] 
    } 
});
        return true;
    }
    return true;
}

async function saveNewServer(chatId, userId, serverType) {
    const state = addServerStates[userId];
    if (!state) return;
    const newId = `server${Object.keys(SERVERS).length + 1}`;
    const apiUrl = `http://${state.data.domain}:${state.data.port}`;
    SERVERS[newId] = { id: newId, name: state.data.name, apiUrl, authKey: state.data.authKey, type: serverType };
    saveServers(SERVERS);
    delete addServerStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '◀️ Manage Servers', callback_data: 'manage-server' }]] } });
}

async function showEditServerMenu(chatId, userId, serverId) {
    const s = SERVERS[serverId];
    if (!s) return;
    let domain = s.apiUrl.replace(/^https?:\/\//, '').split(':')[0];
    let port = s.apiUrl.includes(':') ? s.apiUrl.split(':').pop().split('/')[0] : '8585';
    const text = `<b>✏️ EDIT ${s.name}</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n<b>📋 Current:</b>\n• Nama: ${s.name}\n• Domain: ${domain}\n• Port: ${port}\n• Auth: ${s.authKey.substring(0, 20)}...\n• Type: ${s.type}\n\n<b>🔰 Pilih:</b>`;
    const buttons = [
        [{ text: '✏️ Nama', callback_data: `edit-name-${serverId}` }, { text: '🌐 Domain', callback_data: `edit-domain-${serverId}` }],
        [{ text: '🔌 Port', callback_data: `edit-port-${serverId}` }, { text: '🔑 Auth Key', callback_data: `edit-auth-${serverId}` }],
        [{ text: '◀️ Kembali', callback_data: 'manage-server' }]
    ];
    await sendMenu(chatId, userId, text, buttons);
}

async function handleEditName(chatId, userId, serverId) {
    editStates[userId] = { action: 'edit-name', serverId };
    await bot.sendMessage(chatId, `✏️ EDIT NAMA\n━━━━━━━━━━━━━━━━━━━━━━━\n\nNama saat ini: ${SERVERS[serverId].name}\n\nMasukkan nama baru:`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
}

async function handleEditDomain(chatId, userId, serverId) {
    editStates[userId] = { action: 'edit-domain', serverId };
    const current = SERVERS[serverId].apiUrl.replace(/^https?:\/\//, '').split(':')[0];
    await bot.sendMessage(chatId, `✏️ EDIT DOMAIN\n━━━━━━━━━━━━━━━━━━━━━━━\n\nDomain saat ini: ${current}\n\nMasukkan domain baru:`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
}

async function handleEditPort(chatId, userId, serverId) {
    editStates[userId] = { action: 'edit-port', serverId };
    let current = '8585';
    const clean = SERVERS[serverId].apiUrl.replace(/^https?:\/\//, '');
    if (clean.includes(':')) current = clean.split(':')[1];
    await bot.sendMessage(chatId, `✏️ EDIT PORT\n━━━━━━━━━━━━━━━━━━━━━━━\n\nPort saat ini: ${current}\n\nMasukkan port baru:`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
}

async function handleEditAuth(chatId, userId, serverId) {
    editStates[userId] = { action: 'edit-auth', serverId };
    await bot.sendMessage(chatId, `✏️ EDIT AUTH KEY\n━━━━━━━━━━━━━━━━━━━━━━━\n\nAuth saat ini: ${SERVERS[serverId].authKey.substring(0, 20)}...\n\nMasukkan Auth Key baru:`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'manage-server' }]] } });
}

async function saveServerEdit(chatId, userId, input) {
    const state = editStates[userId];
    if (!state) return false;
    const server = SERVERS[state.serverId];
    if (!server) { delete editStates[userId]; return false; }
    if (state.action === 'edit-name') {
        if (input.length < 3) { await bot.sendMessage(chatId, '❌ Nama minimal 3 karakter'); return false; }
        server.name = input;
    } else if (state.action === 'edit-domain') {
        let domain = input.replace(/^https?:\/\//, '').split('/')[0];
        if (!domain.includes('.') || domain.length < 3) { await bot.sendMessage(chatId, '❌ Domain tidak valid'); return false; }
        let port = '8585';
        const clean = server.apiUrl.replace(/^https?:\/\//, '');
        if (clean.includes(':')) port = clean.split(':')[1];
        server.apiUrl = `http://${domain}:${port}`;
    } else if (state.action === 'edit-port') {
        let port = parseInt(input);
        if (isNaN(port) || port < 1 || port > 65535) { await bot.sendMessage(chatId, '❌ Port tidak valid'); return false; }
        let domain = server.apiUrl.replace(/^https?:\/\//, '').split(':')[0];
        server.apiUrl = `http://${domain}:${port}`;
    } else if (state.action === 'edit-auth') {
        if (input.length < 5) { await bot.sendMessage(chatId, '❌ Auth Key terlalu pendek'); return false; }
        server.authKey = input;
    }
    saveServers(SERVERS);
    delete editStates[userId];
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showManageServersMenu(chatId, userId);
    return true;
}

async function handleDeleteServer(chatId, userId, serverId) {
    const server = SERVERS[serverId];
    if (!server) return;
    await bot.sendMessage(chatId, `⚠️ Hapus server ${server.name}?\nTindakan tidak bisa dibatalkan!`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '✅ Ya', callback_data: `confirm-delete-${serverId}` }, { text: '❌ Tidak', callback_data: 'manage-server' }]] } });
}

async function confirmDeleteServer(chatId, userId, serverId) {
    const server = SERVERS[serverId];
    if (server) {
        delete SERVERS[serverId];
        saveServers(SERVERS);
    }
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
    await showManageServersMenu(chatId, userId);
}

async function handleVPSInfo(chatId, userId) {
    const servers = Object.values(SERVERS);
    if (!servers.length) { await bot.sendMessage(chatId, '❌ Tidak ada server'); return; }
    const buttons = servers.map(s => [{ text: `${s.type === 'zivpn' ? '🔥' : '🛡️'} ${s.name}`, callback_data: `vps-${s.id}` }]);
    buttons.push([{ text: '◀️ Kembali', callback_data: 'menu' }]);
    await bot.sendMessage(chatId, '📊 Pilih Server:', { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } });
}

async function handleVPSDetail(chatId, userId, serverId) {
    const server = SERVERS[serverId];
    if (!server) return;
    
    const loading = await bot.sendMessage(chatId, '⏳ Mengambil info VPS...', { parse_mode: 'HTML' });
    
    try {
        let result;
        if (server.type === 'ssh' || server.type === 'xray' || server.type === 'zivpn') {
            result = await sshModule.serviceStatus(server);
        } else {
            result = await sshModule.serviceStatus(server);
        }
        
        await deleteMsg(chatId, loading.message_id);
        
        if (result && result.success) {
            await bot.sendMessage(chatId, '✅ Info VPS telah dikirim ke Telegram!', { parse_mode: 'HTML' });
        } else {
            await bot.sendMessage(chatId, `❌ Gagal: ${result?.message || 'Unknown error'}`, { parse_mode: 'HTML' });
        }
    } catch (err) {
        await deleteMsg(chatId, loading.message_id);
        await bot.sendMessage(chatId, `❌ Error: ${err.message}`, { parse_mode: 'HTML' });
    }
    
    await showMainMenu(chatId, userId, '', '');
}

// ==================== GET ZIVPN SERVICE STATUS ====================
async function getZivpnServiceStatus(server) {
    try {
        const url = `${server.apiUrl}/api/services/status`;
        const headers = { 'x-api-key': server.authKey };
        const response = await axios.get(url, { headers, timeout: 10000 });
        return response.data;
    } catch (error) {
        console.error('Error getting ZIVPN service status:', error.message);
        return { success: false, message: error.message };
    }
}

// ==================== MESSAGE HANDLER ====================
bot.on('message', async (msg) => {
    const chatId = msg.chat.id, userId = msg.from.id;
    if (!isAdmin(userId)) return;
    
    if (serviceStates[userId]) {
        const state = serviceStates[userId];
        if (state.action === 'create') await processCreateInput(chatId, userId, msg);
        else if (state.action === 'detail') await processDetailInput(chatId, userId, msg);
        else if (state.action === 'delete') await processDeleteInput(chatId, userId, msg);
        else if (state.action === 'lock') await processLockInput(chatId, userId, msg);
        else if (state.action === 'unlock') await processUnlockInput(chatId, userId, msg);
        else if (state.action === 'renew') await processRenewInput(chatId, userId, msg);
        return;
    }
    
    if (zivpnStates[userId]) {
        await processZivpnInput(chatId, userId, msg);
        return;
    }
    
    if (addServerStates[userId]) {
        await processAddServerInput(chatId, userId, msg);
        return;
    }
    
    if (editStates[userId]) {
        await saveServerEdit(chatId, userId, msg.text);
        return;
    }
});

// ==================== CALLBACK QUERY HANDLER ====================
bot.on('callback_query', async (cq) => {
    const chatId = cq.message.chat.id, userId = cq.from.id, data = cq.data;
    console.log(`📝 Callback: ${data}`);
    if (!isAdmin(userId)) { await bot.answerCallbackQuery(cq.id, { text: '🔒 Akses Ditolak', show_alert: true }); return; }
    await bot.answerCallbackQuery(cq.id);
    const fn = cq.from.first_name || '', un = cq.from.username || '';

    if (data === 'menu') await showMainMenu(chatId, userId, fn, un);
    else if (data === 'full-sync') await handleFullSync(chatId, userId);
    else if (data === 'vps-info') {
        // Pilih server untuk cek status
        const servers = Object.values(SERVERS);
        if (servers.length === 0) {
            await bot.sendMessage(chatId, '❌ Tidak ada server', { parse_mode: 'HTML' });
            return;
        }
        
        // Buat tombol pilih server
        const buttons = servers.map(s => {
            let icon = '🛡️';
            if (s.type === 'zivpn') icon = '🔥';
            if (s.type === 'xray') icon = '✨';
            return [{ text: `${icon} ${s.name}`, callback_data: `vps-srv-${s.id}` }];
        });
        buttons.push([{ text: '❌ Batal', callback_data: 'menu' }]);
        
        await bot.sendMessage(chatId, '<b>📊 Pilih Server untuk Info VPS:</b>', {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: buttons }
        });
    }
    else if (data.startsWith('vps-srv-')) {
        const serverId = data.replace('vps-srv-', '');
        await handleVPSDetail(chatId, userId, serverId);
    }
    else if (data === 'menu-ssh') await showServiceMenu(chatId, userId, 'ssh');
    else if (data === 'menu-trojan') await showServiceMenu(chatId, userId, 'trojan');
    else if (data === 'menu-vless') await showServiceMenu(chatId, userId, 'vless');
    else if (data === 'menu-vmess') await showServiceMenu(chatId, userId, 'vmess');
    
    else if (data === 'ssh-trial') await handleServiceTrial(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-create') await handleServiceCreate(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-list') await handleServiceList(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-detail') await handleServiceDetail(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-delete') await handleServiceDelete(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-lock') await handleServiceLock(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-unlock') await handleServiceUnlock(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-renew') await handleServiceRenew(chatId, userId, 'ssh', sshModule);
    else if (data === 'ssh-confirm-delete') await confirmServiceDelete(chatId, userId, 'ssh', sshModule);
    else if (data === 'back-ssh-menu') { delete serviceStates[userId]; await showServiceMenu(chatId, userId, 'ssh'); }
    
    else if (data === 'trojan-trial') await handleServiceTrial(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-create') await handleServiceCreate(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-list') await handleServiceList(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-detail') await handleServiceDetail(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-delete') await handleServiceDelete(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-lock') await handleServiceLock(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-unlock') await handleServiceUnlock(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-renew') await handleServiceRenew(chatId, userId, 'trojan', trojanModule);
    else if (data === 'trojan-confirm-delete') await confirmServiceDelete(chatId, userId, 'trojan', trojanModule);
    else if (data === 'back-trojan-menu') { delete serviceStates[userId]; await showServiceMenu(chatId, userId, 'trojan'); }
    
    else if (data === 'vless-trial') await handleServiceTrial(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-create') await handleServiceCreate(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-list') await handleServiceList(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-detail') await handleServiceDetail(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-delete') await handleServiceDelete(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-lock') await handleServiceLock(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-unlock') await handleServiceUnlock(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-renew') await handleServiceRenew(chatId, userId, 'vless', vlessModule);
    else if (data === 'vless-confirm-delete') await confirmServiceDelete(chatId, userId, 'vless', vlessModule);
    else if (data === 'back-vless-menu') { delete serviceStates[userId]; await showServiceMenu(chatId, userId, 'vless'); }
    
    else if (data === 'vmess-trial') await handleServiceTrial(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-create') await handleServiceCreate(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-list') await handleServiceList(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-detail') await handleServiceDetail(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-delete') await handleServiceDelete(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-lock') await handleServiceLock(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-unlock') await handleServiceUnlock(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-renew') await handleServiceRenew(chatId, userId, 'vmess', vmessModule);
    else if (data === 'vmess-confirm-delete') await confirmServiceDelete(chatId, userId, 'vmess', vmessModule);
    else if (data === 'back-vmess-menu') { delete serviceStates[userId]; await showServiceMenu(chatId, userId, 'vmess'); }
    
    else if (data === 'menu-zivpn') await showZivpnMenu(chatId, userId);
    else if (data === 'back-zivpn-menu') { delete zivpnStates[userId]; await showZivpnMenu(chatId, userId); }
    else if (data === 'zivpn-trial') await handleZivpnTrial(chatId, userId);
    else if (data === 'zivpn-create') await handleZivpnCreate(chatId, userId);
    else if (data === 'zivpn-random') await handleZivpnRandom(chatId, userId);
    else if (data === 'zivpn-renew') await handleZivpnRenew(chatId, userId);
    else if (data === 'zivpn-delete') await handleZivpnDelete(chatId, userId);
    else if (data === 'zivpn-detail') await handleZivpnDetail(chatId, userId);
    else if (data === 'zivpn-list') await handleZivpnList(chatId, userId);
    else if (data === 'zivpn-confirm-delete') await confirmZivpnDelete(chatId, userId);
    
    else if (data === 'manage-server') await showManageServersMenu(chatId, userId);
    else if (data === 'refresh-servers') { SERVERS = loadServers(); await showManageServersMenu(chatId, userId); }
    else if (data === 'add-server') await handleAddServer(chatId, userId);
    else if (data === 'add-server-type-ssh') await saveNewServer(chatId, userId, 'ssh');
    else if (data === 'add-server-type-zivpn') await saveNewServer(chatId, userId, 'zivpn');
    else if (data === 'add-server-type-xray') await saveNewServer(chatId, userId, 'xray');
    else if (data.startsWith('edit-server-')) await showEditServerMenu(chatId, userId, data.replace('edit-server-', ''));
    else if (data.startsWith('edit-name-')) await handleEditName(chatId, userId, data.replace('edit-name-', ''));
    else if (data.startsWith('edit-domain-')) await handleEditDomain(chatId, userId, data.replace('edit-domain-', ''));
    else if (data.startsWith('edit-port-')) await handleEditPort(chatId, userId, data.replace('edit-port-', ''));
    else if (data.startsWith('edit-auth-')) await handleEditAuth(chatId, userId, data.replace('edit-auth-', ''));
    else if (data.startsWith('delete-server-')) await handleDeleteServer(chatId, userId, data.replace('delete-server-', ''));
    else if (data.startsWith('confirm-delete-')) await confirmDeleteServer(chatId, userId, data.replace('confirm-delete-', ''));
});

bot.onText(/\/zivpn-status/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    
    if (!isAdmin(userId)) {
        await bot.sendMessage(chatId, '🔒 Akses Ditolak', { parse_mode: 'HTML' });
        return;
    }
    
    const zivpnServer = Object.values(SERVERS).find(s => s.type === 'zivpn');
    if (!zivpnServer) {
        await bot.sendMessage(chatId, '❌ Server ZiVPN tidak ditemukan', { parse_mode: 'HTML' });
        return;
    }
    
    const loading = await bot.sendMessage(chatId, '⏳ Processing...', { parse_mode: 'HTML' });
    await getZivpnServiceStatus(zivpnServer);
    await deleteMsg(chatId, loading.message_id);
    await bot.sendMessage(chatId, `✅ Sukses!`, { parse_mode: 'HTML' });
});

// ==================== COMMANDS ====================
bot.onText(/\/start/, async (msg) => {
    const chatId = msg.chat.id, userId = msg.from.id, fn = msg.from.first_name || '', un = msg.from.username || '';
    if (!isAdmin(userId)) { await bot.sendMessage(chatId, '🔒 Akses Ditolak', { parse_mode: 'HTML' }); return; }
    await showMainMenu(chatId, userId, fn, un);
});
bot.onText(/\/menu/, async (msg) => {
    const chatId = msg.chat.id, userId = msg.from.id, fn = msg.from.first_name || '', un = msg.from.username || '';
    if (!isAdmin(userId)) { await bot.sendMessage(chatId, '🔒 Akses Ditolak', { parse_mode: 'HTML' }); return; }
    await showMainMenu(chatId, userId, fn, un);
});
bot.onText(/\/sync/, async (msg) => {
    const chatId = msg.chat.id, userId = msg.from.id;
    if (!isAdmin(userId)) { await bot.sendMessage(chatId, '🔒 Akses Ditolak', { parse_mode: 'HTML' }); return; }
    await handleFullSync(chatId, userId);
});

// ==================== START ====================
async function start() {
    SERVERS = loadServers();
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('🚀 VPN BOT STARTED');
    console.log(`📡 Bot Token: ${BOT_TOKEN ? '✅' : '❌'}`);
    console.log(`👑 Admin ID: ${ADMIN_ID}`);
    console.log(`🌐 Servers: ${Object.keys(SERVERS).length}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('\n🤖 Bot is running...');
    console.log('📝 Commands: /start, /menu, /sync');
}
start();