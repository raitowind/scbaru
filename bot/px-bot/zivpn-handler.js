// ==================== ZIVPN HANDLER ====================
const zivpnModule = require('./zivpn.js');

// Global state untuk ZiVPN
let zivpnStates = {};

// ==================== MENU ZIVPN ====================
async function showZivpnMenu(bot, chatId, userId, SERVERS) {
    const zivpnServers = Object.values(SERVERS).filter(s => s.type === 'zivpn');
    
    const text = `
<b>🔥 ZIVPN MANAGER</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>🌐 Server ZiVPN Tersedia:</b> <code>${zivpnServers.length}</code>
<b>📡 Total Server:</b> <code>${Object.keys(SERVERS).length}</code>

<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>
<b>🔰 Pilih perintah untuk mengelola ZiVPN:</b>
`;
    
    const buttons = [
        [{ text: '🎯 TRIAL', callback_data: 'zivpn-trial' }, { text: '✨ CREATE', callback_data: 'zivpn-create' }],
        [{ text: '🎲 RANDOM', callback_data: 'zivpn-random' }, { text: '🔄 RENEW', callback_data: 'zivpn-renew' }],
        [{ text: '🗑️ DELETE', callback_data: 'zivpn-delete' }, { text: '📊 DETAIL', callback_data: 'zivpn-detail' }],
        [{ text: '👥 LIST USER', callback_data: 'zivpn-list' }],
        [{ text: '◀️ Kembali ke Menu Utama', callback_data: 'menu' }]
    ];
    
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

// ==================== PILIH SERVER ZIVPN ====================
async function selectZivpnServer(bot, chatId, userId, action, SERVERS) {
    const servers = Object.values(SERVERS).filter(s => s.type === 'zivpn');
    
    if (servers.length === 0) {
        await bot.sendMessage(chatId, '❌ <b>Tidak ada server ZiVPN yang tersedia</b>\n\nSilakan tambah server dengan tipe ZIVPN terlebih dahulu.', { parse_mode: 'HTML' });
        return null;
    }
    
    const buttons = servers.map(server => [
        { text: `🔥 ${server.name}`, callback_data: `zivpn-srv-${server.id}-${action}` }
    ]);
    buttons.push([{ text: '❌ Batal', callback_data: `back-zivpn-menu` }]);
    
    const text = `🌐 <b>Pilih Server ZiVPN untuk ${action.toUpperCase()}</b>:`;
    
    const msg = await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
    
    return new Promise((resolve) => {
        const handler = (callbackQuery) => {
            const data = callbackQuery.data;
            if (data.startsWith(`zivpn-srv-`) && data.includes(action)) {
                const parts = data.split('-');
                const serverId = parts[2];
                const server = SERVERS[serverId];
                if (server) {
                    bot.removeListener('callback_query', handler);
                    resolve(server);
                } else {
                    resolve(null);
                }
            } else if (data === `back-zivpn-menu`) {
                bot.removeListener('callback_query', handler);
                resolve(null);
            }
        };
        
        bot.on('callback_query', handler);
        
        setTimeout(() => {
            bot.removeListener('callback_query', handler);
            resolve(null);
        }, 60000);
    });
}

// ==================== HANDLER ZIVPN TRIAL ====================
async function handleZivpnTrial(bot, chatId, userId, SERVERS) {
    const server = await selectZivpnServer(bot, chatId, userId, 'trial', SERVERS);
    if (!server) {
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return;
    }
    
    zivpnStates[userId] = { action: 'trial', server: server };
    
    const buttons = [
        [{ text: '⏰ 30 Menit', callback_data: 'zivpn-dur-30' }, { text: '⏰ 60 Menit', callback_data: 'zivpn-dur-60' }],
        [{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]
    ];
    
    const text = `✅ <b>Server dipilih:</b> <code>${server.name}</code>\n\n<b>Pilih durasi trial:</b>`;
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function processZivpnTrial(bot, chatId, userId, duration, SERVERS) {
    const state = zivpnStates[userId];
    if (!state || state.action !== 'trial') return;
    
    const server = state.server;
    const password = zivpnModule.generateRandomPassword();
    
    const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Membuat trial account...</b>', { parse_mode: 'HTML' });
    
    const result = await zivpnModule.zivpnCreate(server, password, 1, 1);
    
    await bot.deleteMessage(chatId, loadingMsg.message_id);
    
    if (result.success) {
        const expiredDate = new Date();
        expiredDate.setMinutes(expiredDate.getMinutes() + duration);
        
        const successMsg = `
🎯 <b>TRIAL ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

🌐 <b>Server:</b> <code>${server.name}</code>

✅ <b>Trial account berhasil dibuat</b>
🔑 <b>Password:</b> <code>${password}</code>
⏰ <b>Durasi:</b> <code>${duration} menit</code>
📅 <b>Expired:</b> <code>${expiredDate.toLocaleString()}</code>

🤖 <b>» @PeyxDev</b>
`;
        await bot.sendMessage(chatId, successMsg, { parse_mode: 'HTML' });
        
        // Save to akun.json
        zivpnModule.saveZivpnAccount(server.name, password, {
            is_trial: true,
            duration: duration,
            expired_date: expiredDate.toISOString()
        });
    } else {
        await bot.sendMessage(chatId, `❌ <b>Gagal membuat trial:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
    }
    
    delete zivpnStates[userId];
    await showZivpnMenu(bot, chatId, userId, SERVERS);
}

// ==================== HANDLER ZIVPN CREATE ====================
async function handleZivpnCreate(bot, chatId, userId, SERVERS) {
    const server = await selectZivpnServer(bot, chatId, userId, 'create', SERVERS);
    if (!server) {
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return;
    }
    
    zivpnStates[userId] = { action: 'create', server: server, step: 1, data: {} };
    
    const text = `
<b>✨ CREATE ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 1/3 - Masukkan Password / Username</b>
✅ <b>Server:</b> <code>${server.name}</code>

Contoh: <code>user123</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

// ==================== HANDLER ZIVPN RANDOM ====================
async function handleZivpnRandom(bot, chatId, userId, SERVERS) {
    const server = await selectZivpnServer(bot, chatId, userId, 'random', SERVERS);
    if (!server) {
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return;
    }
    
    zivpnStates[userId] = { action: 'random', server: server, step: 1, data: {} };
    
    const text = `
<b>🎲 RANDOM ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 1/2 - Masukkan Masa Aktif (hari)</b>
✅ <b>Server:</b> <code>${server.name}</code>

Contoh: <code>30</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

// ==================== HANDLER ZIVPN RENEW ====================
async function handleZivpnRenew(bot, chatId, userId, SERVERS) {
    const server = await selectZivpnServer(bot, chatId, userId, 'renew', SERVERS);
    if (!server) {
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return;
    }
    
    zivpnStates[userId] = { action: 'renew', server: server, step: 1, data: {} };
    
    const text = `
<b>🔄 RENEW ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 1/2 - Masukkan Password</b>
✅ <b>Server:</b> <code>${server.name}</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

// ==================== HANDLER ZIVPN DELETE ====================
async function handleZivpnDelete(bot, chatId, userId, SERVERS) {
    const server = await selectZivpnServer(bot, chatId, userId, 'delete', SERVERS);
    if (!server) {
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return;
    }
    
    zivpnStates[userId] = { action: 'delete', server: server, data: {} };
    
    const text = `
<b>🗑️ DELETE ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Masukkan Password yang akan dihapus</b>
✅ <b>Server:</b> <code>${server.name}</code>

⚠️ <b>Peringatan:</b> Tindakan ini TIDAK DAPAT DIBATALKAN!
`;
    const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

// ==================== HANDLER ZIVPN DETAIL ====================
async function handleZivpnDetail(bot, chatId, userId, SERVERS) {
    const server = await selectZivpnServer(bot, chatId, userId, 'detail', SERVERS);
    if (!server) {
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return;
    }
    
    zivpnStates[userId] = { action: 'detail', server: server, data: {} };
    
    const text = `
<b>📊 DETAIL ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Masukkan Password</b>
✅ <b>Server:</b> <code>${server.name}</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

// ==================== HANDLER ZIVPN LIST ====================
async function handleZivpnList(bot, chatId, userId, SERVERS) {
    const server = await selectZivpnServer(bot, chatId, userId, 'list', SERVERS);
    if (!server) {
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return;
    }
    
    const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Memuat daftar akun...</b>', { parse_mode: 'HTML' });
    
    const result = await zivpnModule.zivpnList(server);
    
    await bot.deleteMessage(chatId, loadingMsg.message_id);
    
    if (result.success && result.users) {
        const users = result.users;
        if (!users || users.length === 0) {
            await bot.sendMessage(chatId, `📭 <b>Tidak ada akun ZiVPN di server</b> <code>${server.name}</code>\n\n💡 Tips: Buat akun baru dengan menu CREATE atau RANDOM`, { parse_mode: 'HTML' });
        } else {
            let listText = `📋 <b>DAFTAR AKUN ZIVPN - ${server.name}</b>\n<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>\n\n`;
            for (let i = 0; i < Math.min(users.length, 30); i++) {
                const user = users[i];
                listText += `🔑 <b>Password:</b> <code>${user.password || user.username || '-'}</code>\n`;
                listText += `   🌐 <b>Limit IP:</b> <code>${user.ip_limit || user.ipLimit || 0}</code>\n`;
                listText += `   📅 <b>Expired:</b> <code>${user.expired || user.expiry_date || '-'}</code>\n`;
                listText += `   📋 <b>Status:</b> <code>${user.status || 'active'}</code>\n\n`;
            }
            if (users.length > 30) {
                listText += `\n<code>...dan ${users.length - 30} akun lainnya</code>`;
            }
            await bot.sendMessage(chatId, listText, { parse_mode: 'HTML' });
        }
    } else {
        await bot.sendMessage(chatId, `❌ <b>Gagal mengambil daftar akun:</b>\n<code>${result.message || 'Unknown error'}</code>\n\n💡 Pastikan API server ZiVPN berjalan dengan benar.`, { parse_mode: 'HTML' });
    }
    
    await showZivpnMenu(bot, chatId, userId, SERVERS);
}

// ==================== PROCESS ZIVPN INPUT ====================
async function processZivpnInput(bot, chatId, userId, message, SERVERS) {
    const state = zivpnStates[userId];
    if (!state) return false;
    
    const input = message.text.trim();
    
    if (state.action === 'create') {
        if (state.step === 1) {
            if (input.length < 3) {
                await bot.sendMessage(chatId, '❌ <b>Password terlalu pendek! Minimal 3 karakter.</b>', { parse_mode: 'HTML' });
                return false;
            }
            state.data.password = input;
            state.step = 2;
            
            const text = `
<b>✨ CREATE ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 2/3 - Masukkan Masa Aktif (hari)</b>
✅ <b>Server:</b> <code>${state.server.name}</code>
🔑 <b>Password:</b> <code>${state.data.password}</code>

Contoh: <code>30</code>
`;
            const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
            await bot.sendMessage(chatId, text, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: buttons }
            });
            return false;
            
        } else if (state.step === 2) {
            const days = parseInt(input);
            if (isNaN(days) || days < 1) {
                await bot.sendMessage(chatId, '❌ <b>Masa aktif harus berupa angka positif!</b>', { parse_mode: 'HTML' });
                return false;
            }
            state.data.days = days;
            state.step = 3;
            
            const text = `
<b>✨ CREATE ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 3/3 - Masukkan Limit IP</b>
✅ <b>Server:</b> <code>${state.server.name}</code>
🔑 <b>Password:</b> <code>${state.data.password}</code>
📅 <b>Masa Aktif:</b> <code>${days} hari</code>

Contoh: <code>2</code> (0 = unlimited)
`;
            const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
            await bot.sendMessage(chatId, text, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: buttons }
            });
            return false;
            
        } else if (state.step === 3) {
            const iplimit = parseInt(input);
            if (isNaN(iplimit) || iplimit < 0) {
                await bot.sendMessage(chatId, '❌ <b>Limit IP harus berupa angka!</b>', { parse_mode: 'HTML' });
                return false;
            }
            
            const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Membuat akun...</b>', { parse_mode: 'HTML' });
            
            const result = await zivpnModule.zivpnCreate(state.server, state.data.password, state.data.days, iplimit);
            
            await bot.deleteMessage(chatId, loadingMsg.message_id);
            
            if (result.success) {
                const expiredDate = new Date();
                expiredDate.setDate(expiredDate.getDate() + state.data.days);
                
                const successMsg = `
✅ <b>AKUN ZIVPN BERHASIL DIBUAT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

🌐 <b>Server:</b> <code>${state.server.name}</code>

┌─ <b>ACCOUNT DETAILS</b>
├─ <b>Password:</b> <code>${state.data.password}</code>
├─ <b>Limit IP:</b> <code>${iplimit}</code>
├─ <b>Masa Aktif:</b> <code>${state.data.days} hari</code>
└─ <b>Expired:</b> <code>${expiredDate.toISOString().split('T')[0]}</code>

🤖 <b>» @PeyxDev</b>
`;
                await bot.sendMessage(chatId, successMsg, { parse_mode: 'HTML' });
                zivpnModule.saveZivpnAccount(state.server.name, state.data.password, {
                    limit_ip: iplimit,
                    expired: state.data.days,
                    expired_date: expiredDate.toISOString().split('T')[0]
                });
            } else {
                await bot.sendMessage(chatId, `❌ <b>Gagal membuat akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
            }
            
            delete zivpnStates[userId];
            await showZivpnMenu(bot, chatId, userId, SERVERS);
            return true;
        }
        
    } else if (state.action === 'random') {
        if (state.step === 1) {
            const days = parseInt(input);
            if (isNaN(days) || days < 1) {
                await bot.sendMessage(chatId, '❌ <b>Masa aktif harus berupa angka positif!</b>', { parse_mode: 'HTML' });
                return false;
            }
            state.data.days = days;
            state.step = 2;
            
            const text = `
<b>🎲 RANDOM ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 2/2 - Masukkan Limit IP</b>
✅ <b>Server:</b> <code>${state.server.name}</code>
📅 <b>Masa Aktif:</b> <code>${days} hari</code>

Contoh: <code>2</code> (0 = unlimited)
`;
            const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
            await bot.sendMessage(chatId, text, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: buttons }
            });
            return false;
            
        } else if (state.step === 2) {
            const iplimit = parseInt(input);
            if (isNaN(iplimit) || iplimit < 0) {
                await bot.sendMessage(chatId, '❌ <b>Limit IP harus berupa angka!</b>', { parse_mode: 'HTML' });
                return false;
            }
            
            const password = zivpnModule.generateRandomPassword();
            const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Membuat akun random...</b>', { parse_mode: 'HTML' });
            
            const result = await zivpnModule.zivpnCreate(state.server, password, state.data.days, iplimit);
            
            await bot.deleteMessage(chatId, loadingMsg.message_id);
            
            if (result.success) {
                const expiredDate = new Date();
                expiredDate.setDate(expiredDate.getDate() + state.data.days);
                
                const successMsg = `
🎲 <b>RANDOM ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

🌐 <b>Server:</b> <code>${state.server.name}</code>

✅ <b>Random account berhasil dibuat</b>
🔑 <b>Password:</b> <code>${password}</code>
🌐 <b>Limit IP:</b> <code>${iplimit}</code>
📅 <b>Expired:</b> <code>${expiredDate.toISOString().split('T')[0]}</code>

🤖 <b>» @PeyxDev</b>
`;
                await bot.sendMessage(chatId, successMsg, { parse_mode: 'HTML' });
                zivpnModule.saveZivpnAccount(state.server.name, password, {
                    limit_ip: iplimit,
                    expired: state.data.days,
                    expired_date: expiredDate.toISOString().split('T')[0]
                });
            } else {
                await bot.sendMessage(chatId, `❌ <b>Gagal membuat akun random:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
            }
            
            delete zivpnStates[userId];
            await showZivpnMenu(bot, chatId, userId, SERVERS);
            return true;
        }
        
    } else if (state.action === 'renew') {
        if (state.step === 1) {
            state.data.password = input;
            state.step = 2;
            
            const text = `
<b>🔄 RENEW ZIVPN ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 2/2 - Masukkan Tambahan Hari</b>
✅ <b>Server:</b> <code>${state.server.name}</code>
🔑 <b>Password:</b> <code>${state.data.password}</code>

Contoh: <code>30</code>
`;
            const buttons = [[{ text: '❌ Batal', callback_data: 'back-zivpn-menu' }]];
            await bot.sendMessage(chatId, text, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: buttons }
            });
            return false;
            
        } else if (state.step === 2) {
            const days = parseInt(input);
            if (isNaN(days) || days < 1) {
                await bot.sendMessage(chatId, '❌ <b>Jumlah hari harus berupa angka positif!</b>', { parse_mode: 'HTML' });
                return false;
            }
            
            const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Renew akun...</b>', { parse_mode: 'HTML' });
            
            const result = await zivpnModule.zivpnRenew(state.server, state.data.password, days);
            
            await bot.deleteMessage(chatId, loadingMsg.message_id);
            
            if (result.success) {
                await bot.sendMessage(chatId, `🔄 <b>Akun dengan password</b> <code>${state.data.password}</code> <b>berhasil direnew!</b>\n📅 <b>Tambahan:</b> <code>${days} hari</code>`, { parse_mode: 'HTML' });
            } else {
                await bot.sendMessage(chatId, `❌ <b>Gagal renew akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
            }
            
            delete zivpnStates[userId];
            await showZivpnMenu(bot, chatId, userId, SERVERS);
            return true;
        }
        
    } else if (state.action === 'delete') {
        const password = input;
        
        const confirmMsg = await bot.sendMessage(chatId, `⚠️ <b>Apakah Anda yakin ingin menghapus akun dengan password</b> <code>${password}</code> <b>?</b>\nTindakan ini TIDAK DAPAT DIBATALKAN!`, {
            parse_mode: 'HTML',
            reply_markup: {
                inline_keyboard: [
                    [{ text: '✅ Ya, Hapus', callback_data: `zivpn-confirm-delete` }, { text: '❌ Tidak', callback_data: 'back-zivpn-menu' }]
                ]
            }
        });
        
        zivpnStates[userId].data = { password: password };
        zivpnStates[userId].confirmMsgId = confirmMsg.message_id;
        return false;
        
    } else if (state.action === 'detail') {
        const password = input;
        const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Mengambil detail akun...</b>', { parse_mode: 'HTML' });
        
        const result = await zivpnModule.zivpnDetail(state.server, password);
        
        await bot.deleteMessage(chatId, loadingMsg.message_id);
        
        if (result.success && result.data) {
            const data = result.data;
            const detailMsg = `
📊 <b>DETAIL AKUN ZIVPN</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

🌐 <b>Server:</b> <code>${state.server.name}</code>
🔑 <b>Password:</b> <code>${data.password || password}</code>
🌐 <b>Limit IP:</b> <code>${data.ip_limit || data.ipLimit || 0}</code>
📅 <b>Expired:</b> <code>${data.expired || data.expiry_date || '-'}</code>
📋 <b>Status:</b> <code>${data.status || 'active'}</code>

🤖 <b>» @PeyxDev</b>
`;
            await bot.sendMessage(chatId, detailMsg, { parse_mode: 'HTML' });
        } else {
            await bot.sendMessage(chatId, `❌ <b>Gagal mengambil detail:</b> <code>${result.message || 'User tidak ditemukan'}</code>`, { parse_mode: 'HTML' });
        }
        
        delete zivpnStates[userId];
        await showZivpnMenu(bot, chatId, userId, SERVERS);
        return true;
    }
    
    return false;
}

async function confirmZivpnDelete(bot, chatId, userId, SERVERS) {
    const state = zivpnStates[userId];
    if (!state || state.action !== 'delete') return;
    
    const password = state.data.password;
    const server = state.server;
    
    if (state.confirmMsgId) {
        try {
            await bot.deleteMessage(chatId, state.confirmMsgId);
        } catch (e) {}
    }
    
    const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Menghapus akun...</b>', { parse_mode: 'HTML' });
    
    const result = await zivpnModule.zivpnDelete(server, password);
    
    await bot.deleteMessage(chatId, loadingMsg.message_id);
    
    if (result.success) {
        zivpnModule.deleteZivpnAccount(server.name, password);
        await bot.sendMessage(chatId, `✅ <b>Akun dengan password</b> <code>${password}</code> <b>berhasil dihapus!</b>`, { parse_mode: 'HTML' });
    } else {
        await bot.sendMessage(chatId, `❌ <b>Gagal menghapus akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
    }
    
    delete zivpnStates[userId];
    await showZivpnMenu(bot, chatId, userId, SERVERS);
}

// ==================== EKSPOR ====================
module.exports = {
    showZivpnMenu,
    handleZivpnTrial,
    handleZivpnCreate,
    handleZivpnRandom,
    handleZivpnRenew,
    handleZivpnDelete,
    handleZivpnDetail,
    handleZivpnList,
    processZivpnInput,
    confirmZivpnDelete,
    zivpnStates
};
