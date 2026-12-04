// ==================== SERVICE HANDLER GENERIK ====================
// File ini berisi handler untuk SSH, Trojan, Vless, Vmess

let serviceStates = {};

async function selectServer(bot, chatId, userId, service, action, SERVERS) {
    const servers = Object.values(SERVERS);
    
    if (servers.length === 0) {
        await bot.sendMessage(chatId, '❌ <b>Tidak ada server yang tersedia</b>', { parse_mode: 'HTML' });
        return null;
    }
    
    const buttons = servers.map(server => [
        { text: `${server.type === 'zivpn' ? '🔥' : '🛡️'} ${server.name}`, callback_data: `srv-${server.id}-${service}-${action}` }
    ]);
    buttons.push([{ text: '❌ Batal', callback_data: `back-${service}-menu` }]);
    
    const text = `🌐 <b>Pilih Server untuk ${service.toUpperCase()} - ${action.toUpperCase()}</b>:`;
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
    
    return new Promise((resolve) => {
        const handler = async (callbackQuery) => {
            const data = callbackQuery.data;
            if (data.startsWith(`srv-`) && data.includes(service) && data.includes(action)) {
                const parts = data.split('-');
                const serverId = parts[1];
                const server = SERVERS[serverId];
                if (server) {
                    bot.removeListener('callback_query', handler);
                    resolve(server);
                } else {
                    resolve(null);
                }
            } else if (data === `back-${service}-menu`) {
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

async function handleServiceTrial(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'trial', SERVERS);
    if (!server) {
        return;
    }
    
    serviceStates[userId] = { action: 'trial', service: service, server: server, module: module };
    
    const buttons = [
        [{ text: '⏰ 30 Menit', callback_data: `${service}-dur-30` }, { text: '⏰ 60 Menit', callback_data: `${service}-dur-60` }],
        [{ text: '❌ Batal', callback_data: `back-${service}-menu` }]
    ];
    
    const text = `✅ <b>Server dipilih:</b> <code>${server.name}</code>\n\n<b>Pilih durasi trial:</b>`;
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function processServiceTrial(bot, chatId, userId, service, module, duration) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'trial') return;
    
    const server = state.server;
    const username = `trial${Math.floor(Math.random() * 9000) + 1000}`;
    
    const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Membuat trial account...</b>', { parse_mode: 'HTML' });
    
    let result;
    if (service === 'ssh') result = await module.trialSSH(server, username, duration);
    else if (service === 'trojan') result = await module.trialTrojan(server, username, duration);
    else if (service === 'vless') result = await module.trialVless(server, username, duration);
    else result = await module.trialVmess(server, username, duration);
    
    await bot.deleteMessage(chatId, loadingMsg.message_id);
    
    if (result.status === 'success') {
        const data = result.data || {};
        const expiredDate = data.expired_display || data.expired || new Date(Date.now() + duration * 60000).toLocaleString();
        
        const successMsg = `
🎯 <b>TRIAL ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

🌐 <b>Server:</b> <code>${server.name}</code>

✅ <b>Trial account berhasil dibuat</b>
👤 <b>Username:</b> <code>${username}</code>
🔑 <b>Password:</b> <code>pxstore</code>
⏰ <b>Durasi:</b> <code>${duration} menit</code>
📅 <b>Expired:</b> <code>${expiredDate}</code>

🤖 <b>» @PeyxDev</b>
`;
        await bot.sendMessage(chatId, successMsg, { parse_mode: 'HTML' });
        
        module.saveAccount(service, server.name, username, {
            password: 'pxstore',
            expired: duration,
            expired_date: new Date(Date.now() + duration * 60000).toISOString(),
            is_trial: true
        });
    } else {
        await bot.sendMessage(chatId, `❌ <b>Gagal membuat trial:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
    }
    
    delete serviceStates[userId];
}

async function handleServiceCreate(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'create', SERVERS);
    if (!server) {
        return;
    }
    
    serviceStates[userId] = { action: 'create', service: service, server: server, module: module, step: 1, data: {} };
    
    const text = `
<b>✨ CREATE ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 1/4 - Masukkan Username</b>
✅ <b>Server:</b> <code>${server.name}</code>

Contoh: <code>user123</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function handleServiceList(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'list', SERVERS);
    if (!server) {
        return;
    }
    
    const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Memuat daftar akun...</b>', { parse_mode: 'HTML' });
    
    let result;
    if (service === 'ssh') result = await module.listSSH(server);
    else if (service === 'trojan') result = await module.listTrojan(server);
    else if (service === 'vless') result = await module.listVless(server);
    else result = await module.listVmess(server);
    
    await bot.deleteMessage(chatId, loadingMsg.message_id);
    
    if (result.status === 'success') {
        const users = result.users || [];
        if (users.length === 0) {
            await bot.sendMessage(chatId, `📭 <b>Tidak ada akun ${service.toUpperCase()} di server</b> <code>${server.name}</code>`, { parse_mode: 'HTML' });
        } else {
            let listText = `📋 <b>DAFTAR AKUN ${service.toUpperCase()} - ${server.name}</b>\n<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>\n\n`;
            for (let i = 0; i < Math.min(users.length, 30); i++) {
                const user = users[i];
                listText += `👤 <b>Username:</b> <code>${user.username}</code>\n`;
                listText += `   📅 <b>Expired:</b> <code>${user.expiry_date || '-'}</code>\n\n`;
            }
            if (users.length > 30) {
                listText += `\n<code>...dan ${users.length - 30} akun lainnya</code>`;
            }
            await bot.sendMessage(chatId, listText, { parse_mode: 'HTML' });
        }
    } else {
        await bot.sendMessage(chatId, `❌ <b>Gagal mengambil daftar akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
    }
}

async function handleServiceDetail(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'detail', SERVERS);
    if (!server) {
        return;
    }
    
    serviceStates[userId] = { action: 'detail', service: service, server: server, module: module };
    
    const text = `
<b>📊 DETAIL ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Masukkan Username</b>
✅ <b>Server:</b> <code>${server.name}</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function handleServiceDelete(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'delete', SERVERS);
    if (!server) {
        return;
    }
    
    serviceStates[userId] = { action: 'delete', service: service, server: server, module: module };
    
    const text = `
<b>🗑️ DELETE ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Masukkan Username yang akan dihapus</b>
✅ <b>Server:</b> <code>${server.name}</code>

⚠️ <b>Peringatan:</b> Tindakan ini TIDAK DAPAT DIBATALKAN!
`;
    const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function handleServiceLock(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'lock', SERVERS);
    if (!server) {
        return;
    }
    
    serviceStates[userId] = { action: 'lock', service: service, server: server, module: module };
    
    const text = `
<b>🔒 LOCK ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Masukkan Username yang akan dikunci</b>
✅ <b>Server:</b> <code>${server.name}</code>

⚠️ Akun tidak dapat digunakan saat dikunci!
`;
    const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function handleServiceUnlock(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'unlock', SERVERS);
    if (!server) {
        return;
    }
    
    serviceStates[userId] = { action: 'unlock', service: service, server: server, module: module };
    
    const text = `
<b>🔓 UNLOCK ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Masukkan Username yang akan dibuka kuncinya</b>
✅ <b>Server:</b> <code>${server.name}</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function handleServiceRenew(bot, chatId, userId, service, module, SERVERS) {
    const server = await selectServer(bot, chatId, userId, service, 'renew', SERVERS);
    if (!server) {
        return;
    }
    
    serviceStates[userId] = { action: 'renew', service: service, server: server, module: module, step: 1, data: {} };
    
    const text = `
<b>🔄 RENEW ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 1/2 - Masukkan Username</b>
✅ <b>Server:</b> <code>${server.name}</code>
`;
    const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
    await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function processServiceInput(bot, chatId, userId, message) {
    const state = serviceStates[userId];
    if (!state) return false;
    
    const input = message.text.trim();
    const service = state.service;
    const module = state.module;
    const server = state.server;
    
    // CREATE
    if (state.action === 'create') {
        if (state.step === 1) {
            if (input.length < 3) {
                await bot.sendMessage(chatId, '❌ <b>Username terlalu pendek! Minimal 3 karakter.</b>', { parse_mode: 'HTML' });
                return false;
            }
            state.data.username = input;
            state.step = 2;
            
            const text = `
<b>✨ CREATE ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 2/4 - Masukkan Password</b>
✅ <b>Server:</b> <code>${server.name}</code>
👤 <b>Username:</b> <code>${state.data.username}</code>

Ketik <code>random</code> untuk generate otomatis
`;
            const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
            await bot.sendMessage(chatId, text, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: buttons }
            });
            return false;
            
        } else if (state.step === 2) {
            let password = input;
            if (password.toLowerCase() === 'random') {
                password = generateRandomPassword();
            }
            if (password.length < 4) {
                await bot.sendMessage(chatId, '❌ <b>Password terlalu pendek!</b>', { parse_mode: 'HTML' });
                return false;
            }
            state.data.password = password;
            state.step = 3;
            
            const text = `
<b>✨ CREATE ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 3/4 - Masukkan Limit IP</b>
✅ <b>Server:</b> <code>${server.name}</code>
👤 <b>Username:</b> <code>${state.data.username}</code>
🔑 <b>Password:</b> <code>${state.data.password}</code>

Contoh: <code>2</code> (1 = default)
`;
            const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
            await bot.sendMessage(chatId, text, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: buttons }
            });
            return false;
            
        } else if (state.step === 3) {
            const iplimit = parseInt(input);
            if (isNaN(iplimit) || iplimit < 1) {
                await bot.sendMessage(chatId, '❌ <b>Limit IP harus berupa angka positif!</b>', { parse_mode: 'HTML' });
                return false;
            }
            state.data.iplimit = iplimit;
            state.step = 4;
            
            const text = `
<b>✨ CREATE ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 4/4 - Masukkan Masa Aktif (hari)</b>
✅ <b>Server:</b> <code>${server.name}</code>
👤 <b>Username:</b> <code>${state.data.username}</code>
🔑 <b>Password:</b> <code>${state.data.password}</code>
🌐 <b>Limit IP:</b> <code>${iplimit}</code>

Contoh: <code>30</code>
`;
            const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
            await bot.sendMessage(chatId, text, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: buttons }
            });
            return false;
            
        } else if (state.step === 4) {
            const days = parseInt(input);
            if (isNaN(days) || days < 1) {
                await bot.sendMessage(chatId, '❌ <b>Masa aktif harus berupa angka positif!</b>', { parse_mode: 'HTML' });
                return false;
            }
            
            const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Membuat akun...</b>', { parse_mode: 'HTML' });
            
            let result;
            if (service === 'ssh') result = await module.createSSH(server, state.data.username, state.data.password, days, state.data.iplimit);
            else if (service === 'trojan') result = await module.createTrojan(server, state.data.username, state.data.password, days, state.data.iplimit);
            else if (service === 'vless') result = await module.createVless(server, state.data.username, state.data.password, days, state.data.iplimit);
            else result = await module.createVmess(server, state.data.username, state.data.password, days, state.data.iplimit);
            
            await bot.deleteMessage(chatId, loadingMsg.message_id);
            
            if (result.status === 'success') {
                const data = result.data || {};
                const expiredDate = data.expired || '';
                
                const successMsg = `
✅ <b>AKUN ${service.toUpperCase()} BERHASIL DIBUAT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

🌐 <b>Server:</b> <code>${server.name}</code>

┌─ <b>ACCOUNT DETAILS</b>
├─ <b>Username:</b> <code>${state.data.username}</code>
├─ <b>Password:</b> <code>${state.data.password}</code>
├─ <b>Limit IP:</b> <code>${state.data.iplimit}</code>
├─ <b>Masa Aktif:</b> <code>${days} hari</code>
└─ <b>Expired:</b> <code>${expiredDate}</code>

🤖 <b>» @PeyxDev</b>
`;
                await bot.sendMessage(chatId, successMsg, { parse_mode: 'HTML' });
                module.saveAccount(service, server.name, state.data.username, {
                    password: state.data.password,
                    limit_ip: state.data.iplimit,
                    expired: days,
                    expired_date: expiredDate
                });
            } else {
                await bot.sendMessage(chatId, `❌ <b>Gagal membuat akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
            }
            
            delete serviceStates[userId];
            return true;
        }
    }
    
    // DETAIL
    if (state.action === 'detail') {
        const username = input;
        const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Mengambil detail akun...</b>', { parse_mode: 'HTML' });
        
        let result;
        if (service === 'ssh') result = await module.detailSSH(server, username);
        else if (service === 'trojan') result = await module.detailTrojan(server, username);
        else if (service === 'vless') result = await module.detailVless(server, username);
        else result = await module.detailVmess(server, username);
        
        await bot.deleteMessage(chatId, loadingMsg.message_id);
        
        if (result.status === 'success') {
            const data = result.data || {};
            const detailMsg = `
📊 <b>DETAIL AKUN ${service.toUpperCase()}</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

🌐 <b>Server:</b> <code>${server.name}</code>
👤 <b>Username:</b> <code>${data.username || username}</code>
🔑 <b>UUID/Password:</b> <code>${data.uuid || data.password || 'N/A'}</code>
🌐 <b>Limit IP:</b> <code>${data.limit_ip || data.iplimit || 'N/A'}</code>
📊 <b>Quota:</b> <code>${data.quota || 'N/A'} GB</code>
📅 <b>Expired:</b> <code>${data.expired || data.expiry_date || 'N/A'}</code>

🤖 <b>» @PeyxDev</b>
`;
            await bot.sendMessage(chatId, detailMsg, { parse_mode: 'HTML' });
        } else {
            await bot.sendMessage(chatId, `❌ <b>Gagal mengambil detail:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
        }
        
        delete serviceStates[userId];
        return true;
    }
    
    // DELETE
    if (state.action === 'delete') {
        const username = input;
        
        const confirmMsg = await bot.sendMessage(chatId, `⚠️ <b>Apakah Anda yakin ingin menghapus akun</b> <code>${username}</code> <b>?</b>\nTindakan ini TIDAK DAPAT DIBATALKAN!`, {
            parse_mode: 'HTML',
            reply_markup: {
                inline_keyboard: [[{ text: '✅ Ya, Hapus', callback_data: `${service}-confirm-delete` }, { text: '❌ Tidak', callback_data: `back-${service}-menu` }]]
            }
        });
        
        serviceStates[userId].data = { username: username };
        serviceStates[userId].confirmMsgId = confirmMsg.message_id;
        return false;
    }
    
    // LOCK
    if (state.action === 'lock') {
        const username = input;
        const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Mengunci akun...</b>', { parse_mode: 'HTML' });
        
        let result;
        if (service === 'ssh') result = await module.lockSSH(server, username);
        else if (service === 'trojan') result = await module.lockTrojan(server, username);
        else if (service === 'vless') result = await module.lockVless(server, username);
        else result = await module.lockVmess(server, username);
        
        await bot.deleteMessage(chatId, loadingMsg.message_id);
        
        if (result.status === 'success') {
            await bot.sendMessage(chatId, `🔒 <b>Akun</b> <code>${username}</code> <b>berhasil dikunci!</b>`, { parse_mode: 'HTML' });
        } else {
            await bot.sendMessage(chatId, `❌ <b>Gagal mengunci akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
        }
        
        delete serviceStates[userId];
        return true;
    }
    
    // UNLOCK
    if (state.action === 'unlock') {
        const username = input;
        const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Membuka kunci akun...</b>', { parse_mode: 'HTML' });
        
        let result;
        if (service === 'ssh') result = await module.unlockSSH(server, username);
        else if (service === 'trojan') result = await module.unlockTrojan(server, username);
        else if (service === 'vless') result = await module.unlockVless(server, username);
        else result = await module.unlockVmess(server, username);
        
        await bot.deleteMessage(chatId, loadingMsg.message_id);
        
        if (result.status === 'success') {
            await bot.sendMessage(chatId, `🔓 <b>Akun</b> <code>${username}</code> <b>berhasil dibuka kuncinya!</b>`, { parse_mode: 'HTML' });
        } else {
            await bot.sendMessage(chatId, `❌ <b>Gagal membuka kunci akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
        }
        
        delete serviceStates[userId];
        return true;
    }
    
    // RENEW
    if (state.action === 'renew') {
        if (state.step === 1) {
            state.data.username = input;
            state.step = 2;
            
            const text = `
<b>🔄 RENEW ${service.toUpperCase()} ACCOUNT</b>
<code>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</code>

<b>Step 2/2 - Masukkan Tambahan Hari</b>
✅ <b>Server:</b> <code>${server.name}</code>
👤 <b>Username:</b> <code>${state.data.username}</code>

Contoh: <code>30</code>
`;
            const buttons = [[{ text: '❌ Batal', callback_data: `back-${service}-menu` }]];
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
            
            let result;
            if (service === 'ssh') result = await module.renewSSH(server, state.data.username, days);
            else if (service === 'trojan') result = await module.renewTrojan(server, state.data.username, days);
            else if (service === 'vless') result = await module.renewVless(server, state.data.username, days);
            else result = await module.renewVmess(server, state.data.username, days);
            
            await bot.deleteMessage(chatId, loadingMsg.message_id);
            
            if (result.status === 'success') {
                await bot.sendMessage(chatId, `🔄 <b>Akun</b> <code>${state.data.username}</code> <b>berhasil direnew!</b>\n📅 <b>Tambahan:</b> <code>${days} hari</code>`, { parse_mode: 'HTML' });
            } else {
                await bot.sendMessage(chatId, `❌ <b>Gagal renew akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
            }
            
            delete serviceStates[userId];
            return true;
        }
    }
    
    return false;
}

async function confirmServiceDelete(bot, chatId, userId, service, module) {
    const state = serviceStates[userId];
    if (!state || state.action !== 'delete') return;
    
    const username = state.data.username;
    const server = state.server;
    
    if (state.confirmMsgId) {
        try { await bot.deleteMessage(chatId, state.confirmMsgId); } catch (e) {}
    }
    
    const loadingMsg = await bot.sendMessage(chatId, '⏳ <b>Menghapus akun...</b>', { parse_mode: 'HTML' });
    
    let result;
    if (service === 'ssh') result = await module.deleteSSH(server, username);
    else if (service === 'trojan') result = await module.deleteTrojan(server, username);
    else if (service === 'vless') result = await module.deleteVless(server, username);
    else result = await module.deleteVmess(server, username);
    
    await bot.deleteMessage(chatId, loadingMsg.message_id);
    
    if (result.status === 'success') {
        module.deleteAccount(service, server.name, username);
        await bot.sendMessage(chatId, `✅ <b>Akun</b> <code>${username}</code> <b>berhasil dihapus!</b>`, { parse_mode: 'HTML' });
    } else {
        await bot.sendMessage(chatId, `❌ <b>Gagal menghapus akun:</b> <code>${result.message}</code>`, { parse_mode: 'HTML' });
    }
    
    delete serviceStates[userId];
}

function generateRandomPassword(length = 10) {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

module.exports = {
    handleServiceTrial,
    processServiceTrial,
    handleServiceCreate,
    handleServiceList,
    handleServiceDetail,
    handleServiceDelete,
    handleServiceLock,
    handleServiceUnlock,
    handleServiceRenew,
    processServiceInput,
    confirmServiceDelete,
    serviceStates
};
