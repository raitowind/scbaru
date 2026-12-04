from private import *
import asyncio
import time
import subprocess
import json
import os
import sys
from datetime import timedelta
from telethon import Button, events
import logging
import aiohttp 

# ==================== FUNGSI CLEAN UNICODE ====================
def clean_unicode_text(text):
    """Membersihkan teks dari karakter unicode yang bermasalah"""
    if not isinstance(text, str):
        return str(text)

    text = text.replace('ð®ð©', '🇮🇩')
    text = text.replace('ð®ðª', '🇺🇸')
    text = text.replace('ð®ðº', '🇸🇬')
    text = text.replace('ð®ð»', '🇲🇾')

    return text
# ====================================================================================

# ==================== GLOBAL SERVER MANAGEMENT ====================
# Default port untuk setiap jenis server
DEFAULT_PORTS = {
    "ssh": 5888,
    "zivpn": 8585,
    "vmess": 5888,
    "vless": 5888,
    "trojan": 5888
}

DEFAULT_HTTP_SCHEME = "http://"

def get_default_port(server_type="ssh"):
    """Mendapatkan default port berdasarkan tipe server"""
    return DEFAULT_PORTS.get(server_type, 5888)

def extract_domain_from_url(url):
    """Ekstrak domain dari URL"""
    if not url:
        return ""
    
    url = url.replace("http://", "").replace("https://", "")
    
    if ":" in url:
        url = url.split(":")[0]
    
    return url

def extract_port_from_url(url):
    """Ekstrak port dari URL"""
    if not url:
        return None
    
    url = url.replace("http://", "").replace("https://", "")
    
    if ":" in url:
        try:
            port = int(url.split(":")[1].split("/")[0])
            return port
        except:
            return None
    return None

def build_full_url(domain, server_type="ssh"):
    """Bangun URL lengkap dari domain dengan port yang sesuai"""
    if not domain:
        return ""
    
    if not domain.startswith(("http://", "https://")):
        domain = DEFAULT_HTTP_SCHEME + domain
    
    port = get_default_port(server_type)
    
    # Tambahkan port jika belum ada
    if f":{port}" not in domain and ":" not in domain.split("/")[2]:
        domain = domain.rstrip('/') + f":{port}"
    
    return domain

# Load servers dari file JSON
def load_servers_from_json():
    """Load servers langsung dari server.json"""
    try:
        current_dir = os.path.dirname(os.path.abspath(__file__))
        json_path = os.path.join(current_dir, 'server.json')
        
        if os.path.exists(json_path):
            with open(json_path, 'r', encoding='utf-8') as f:
                data = json.load(f)
                servers = data.get('servers', {})
                print(f"✅ [Menu] Loaded {len(servers)} servers from server.json")
                return servers
        else:
            print("⚠️ [Menu] server.json not found, creating default")
            default_servers = get_default_servers()
            save_servers_to_json(default_servers)
            return default_servers
    except Exception as e:
        print(f"❌ [Menu] Error loading servers: {e}")
        return get_default_servers()

def get_default_servers():
    """Return default server configuration"""
    return {
        "server1": {
            "name": "🇮🇩 Server Jakarta 1",
            "api_url": "http://cloud.peyx.site:5888",
            "auth_key": "083280272aa960f208f71fdc439db624",
            "type": "ssh"
        }
    }

def save_servers_to_json(servers):
    """Save servers ke server.json dengan format yang lebih baik"""
    try:
        current_dir = os.path.dirname(os.path.abspath(__file__))
        json_path = os.path.join(current_dir, 'server.json')
        
        data = {"servers": servers}
        
        with open(json_path, 'w', encoding='utf-8') as f:
            json.dump(data, f, indent=2, ensure_ascii=False, sort_keys=True)
        
        print(f"✅ [Menu] Saved {len(servers)} servers to server.json")
        return True
    except Exception as e:
        print(f"❌ [Menu] Error saving servers: {e}")
        return False

def reload_servers():
    """Reload servers dari file JSON"""
    return load_servers_from_json()

# Load servers saat startup
SERVERS = load_servers_from_json()
# ==================== END GLOBAL SERVER MANAGEMENT ====================

# ==================== AKUN.JSON DATA LOADER ====================
def load_accounts_from_akun():
    """Load data akun dari file akun.json"""
    try:
        current_dir = os.path.dirname(os.path.abspath(__file__))
        json_path = os.path.join(current_dir, 'akun.json')
        
        if os.path.exists(json_path):
            with open(json_path, 'r', encoding='utf-8') as f:
                data = json.load(f)
                return data
        else:
            print("⚠️ [Menu] akun.json not found, creating empty structure")
            empty_data = {
                "services": {
                    "vmess": {},
                    "trojan": {},
                    "vless": {},
                    "ssh": {},
                    "zivpn": {}
                }
            }
            with open(json_path, 'w', encoding='utf-8') as f:
                json.dump(empty_data, f, indent=2, ensure_ascii=False)
            return empty_data
    except Exception as e:
        print(f"❌ [Menu] Error loading akun.json: {e}")
        return {"services": {"vmess": {}, "trojan": {}, "vless": {}, "ssh": {}, "zivpn": {}}}

def count_accounts_from_akun():
    """Hitung jumlah akun dari file akun.json"""
    try:
        data = load_accounts_from_akun()
        services = data.get('services', {})
        
        ssh_count = 0
        vmess_count = 0
        vless_count = 0
        trojan_count = 0
        zivpn_count = 0
        
        ssh_services = services.get('ssh', {})
        for server_name, server_data in ssh_services.items():
            if isinstance(server_data, dict):
                ssh_count += len(server_data)
        
        vmess_services = services.get('vmess', {})
        for server_name, server_data in vmess_services.items():
            if isinstance(server_data, dict):
                vmess_count += len(server_data)
        
        vless_services = services.get('vless', {})
        for server_name, server_data in vless_services.items():
            if isinstance(server_data, dict):
                vless_count += len(server_data)
        
        trojan_services = services.get('trojan', {})
        for server_name, server_data in trojan_services.items():
            if isinstance(server_data, dict):
                trojan_count += len(server_data)
        
        zivpn_services = services.get('zivpn', {})
        for server_name, server_data in zivpn_services.items():
            if isinstance(server_data, dict):
                zivpn_count += len(server_data)
        
        return {
            'ssh': ssh_count,
            'vmess': vmess_count,
            'vless': vless_count,
            'trojan': trojan_count,
            'zivpn': zivpn_count,
            'total': ssh_count + vmess_count + vless_count + trojan_count + zivpn_count
        }
    except Exception as e:
        print(f"❌ [Menu] Error counting accounts: {e}")
        return {'ssh': 0, 'vmess': 0, 'vless': 0, 'trojan': 0, 'zivpn': 0, 'total': 0}
# ==================== END AKUN.JSON DATA LOADER ====================

# Setup logging untuk debug
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

bot_start_time = time.time()
last_menu_message = {}

MENU_IMAGE_URL = "https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExd3M3cTN4cjRzNzJsdzg3ZDF2ZGRqNmZpbzZzdnJ1amw3c3RlMmxzYSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/oJjxexthHrPbi/giphy.gif"

# ==================== RESTART FUNCTION ====================
async def restart_bot_service():
    """Restart bot service secara otomatis"""
    try:
        logger.info("🔄 Memulai restart bot service...")
        
        commands = [
            "systemctl restart private.service",
            "service private restart",
            "systemctl restart bot.service",
            "service bot restart"
        ]
        
        success = False
        for cmd in commands:
            try:
                process = await asyncio.create_subprocess_shell(
                    cmd,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE
                )
                
                stdout, stderr = await process.communicate()
                
                if process.returncode == 0:
                    logger.info(f"✅ Bot service restarted successfully with: {cmd}")
                    success = True
                    break
                else:
                    logger.warning(f"❌ Failed to restart with {cmd}: {stderr.decode()}")
                    
            except Exception as e:
                logger.error(f"Error executing {cmd}: {str(e)}")
        
        if not success:
            logger.warning("⚠️ Menggunakan metode restart alternatif...")
            os.execv(sys.executable, [sys.executable] + sys.argv)
            
        return success
        
    except Exception as e:
        logger.error(f"❌ Error restarting bot: {str(e)}")
        return False

async def save_and_restart(servers, event=None, message="Perubahan berhasil disimpan"):
    """Simpan server dan restart bot"""
    try:
        if save_servers_to_json(servers):
            if event and hasattr(event, 'answer'):
                await event.answer("✅ " + message, alert=True)
            
            if event and hasattr(event, 'edit'):
                restart_msg = await event.edit(
                    f"✅ {message}\n\n"
                    f"🔄 <b>Restarting bot service...</b>\n"
                    f"⏳ Mohon tunggu 5-10 detik\n\n"
                    f"<i>Bot akan kembali online secara otomatis</i>",
                    buttons=[
                        [Button.inline("◀️ Menu Utama", b"menu")],
                        [Button.inline("🌐 Kembali ke Server List", b"manage-server")],
                        [Button.inline("🔄 Refresh Menu", b"refresh")]
                    ],
                    parse_mode='html'
                )
            
            await asyncio.sleep(2)
            await restart_bot_service()
            return True
        else:
            if event and hasattr(event, 'answer'):
                await event.answer("❌ Gagal menyimpan perubahan!", alert=True)
            return False
            
    except Exception as e:
        logger.error(f"Error in save_and_restart: {str(e)}")
        if event and hasattr(event, 'answer'):
            await event.answer(f"❌ Error: {str(e)[:50]}", alert=True)
        return False

async def get_system_info(command, default="Unknown", timeout=3):
    """Mendapatkan informasi sistem tanpa cache"""
    try:
        process = await asyncio.create_subprocess_shell(
            command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE
        )
        
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout)
        result = stdout.decode().strip() or default
        return result
    except (asyncio.TimeoutError, subprocess.SubprocessError) as e:
        logger.error(f"Error executing command {command}: {str(e)}")
        return default

async def send_menu_with_image(event, message_text, buttons):
    """Mengirim menu dengan gambar header"""
    try:
        sender = await event.get_sender()
        user_id = sender.id
        
        if user_id in last_menu_message:
            try:
                await last_menu_message[user_id].delete()
            except:
                pass
        
        message = await event.client.send_file(
            event.chat_id,
            MENU_IMAGE_URL,
            caption=message_text,
            buttons=buttons,
            parse_mode='html'
        )
        
        last_menu_message[user_id] = message
        return message
        
    except Exception as image_error:
        logger.warning(f"Gagal mengirim gambar: {str(image_error)}. Fallback ke text biasa.")
        
        try:
            if isinstance(event, events.CallbackQuery.Event):
                message = await event.edit(message_text, buttons=buttons, parse_mode='html')
            else:
                message = await event.reply(message_text, buttons=buttons, parse_mode='html')
            
            last_menu_message[user_id] = message
            return message
        except Exception as text_error:
            logger.error(f"Gagal mengirim menu: {str(text_error)}")
            raise text_error

def create_progress_bar(percentage, width=20):
    """Membuat progress bar visual"""
    filled = int((percentage / 100) * width)
    empty = width - filled
    return '█' * filled + '░' * empty

def create_chart(percentages, labels, width=15):
    """Membuat chart batang horizontal"""
    chart = ""
    for i, percent in enumerate(percentages):
        bar_length = int((percent / 100) * width)
        bar = '█' * bar_length + '░' * (width - bar_length)
        chart += f"{labels[i]:<12} {bar} {percent:5.1f}%\n"
    return chart

def create_pie_chart(percentages, labels):
    """Membuat representasi pie chart dengan emoji"""
    pie_chars = ['🟢', '🔵', '🟡', '🟠', '🟣', '🔴', '🟤', '⚪']
    pie_chart = ""
    for i, percent in enumerate(percentages):
        if percent > 0:
            pie_chart += f"{pie_chars[i % len(pie_chars)]} {labels[i]}: {percent:.1f}%\n"
    return pie_chart

# ==================== MANAGE SERVER HANDLER (UNIVERSAL) ====================
@bot.on(events.CallbackQuery(data=b'manage-server'))
async def manage_server_handler(event):
    """Handler untuk manage server configuration (UNIVERSAL)"""
    try:
        sender = await event.get_sender()
        user_id = sender.id
        
        if not valid(str(user_id)):
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("🔒 Akses Ditolak", alert=True)
            return
        
        global SERVERS
        SERVERS = load_servers_from_json()
        
        msg = f"""
<b>🌐 SERVER CONFIGURATION (UNIVERSAL)</b>

<b>📊 SERVER STATUS</b>
<b>• Total Servers:</b> <code>{len(SERVERS)}</code>
<b>• Config Source:</b> <code>server.json</code>
<b>• Last Updated:</b> <code>{time.strftime('%H:%M:%S')}</code>

<b>📋 AVAILABLE SERVERS</b>
"""
        # Tampilkan list server dengan port yang digunakan
        for i, (server_id, server_info) in enumerate(SERVERS.items(), 1):
            domain = extract_domain_from_url(server_info['api_url'])
            port = extract_port_from_url(server_info['api_url']) or get_default_port(server_info.get('type', 'ssh'))
            auth_key = server_info['auth_key']
            auth_preview = f"{auth_key[:8]}...{auth_key[-4:]}" if len(auth_key) > 12 else auth_key
            server_type = server_info.get('type', 'ssh')
            type_emoji = "🔥" if server_type == 'zivpn' else "🛡️"
            
            msg += f"\n<b>{i}. {type_emoji} {server_info['name']}</b>"
            msg += f"\n<code>   ID: {server_id}</code>"
            msg += f"\n<code>   Host: {domain}</code>"
            msg += f"\n<code>   Port: {port}</code>"
            msg += f"\n<code>   Auth: {auth_preview}</code>\n"
        
        msg += f"""
<b>═════════════════════════</b>
<b>Pilih aksi:</b>
"""
        
        buttons = [
            [Button.inline("➕ Add Server", b"add-server"), 
             Button.inline("✏️ Edit Server", b"edit-server")],
            [Button.inline("🗑️ Delete Server", b"delete-server"), 
             Button.inline("🔄 Refresh", b"refresh-servers")],
            [Button.inline("📁 Export JSON", b"export-servers")],
            [Button.inline("◀️ Main Menu", b"menu")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in manage_server_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error loading server configuration", alert=True)

# ==================== ADD SERVER HANDLER (UNIVERSAL) ====================
user_add_server_states = {}

@bot.on(events.CallbackQuery(data=b'add-server'))
async def add_server_handler(event):
    """Handler untuk menambah server universal"""
    try:
        sender = await event.get_sender()
        user_id = sender.id
        
        if not valid(str(user_id)):
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("🔒 Akses Ditolak", alert=True)
            return
        
        user_add_server_states[user_id] = {
            'step': 1,
            'data': {},
            'chat_id': event.chat_id,
            'message_id': None
        }
        
        msg = f"""
<b>🌐 TAMBAH SERVER BARU (UNIVERSAL)</b>

<b>Step 1 dari 3</b>
<b>Masukkan Nama Server:</b>
• Contoh: <code>🇮🇩 Server Jakarta 1</code>
• Contoh: <code>🇺🇸 USA Premium Server</code>
"""
        
        buttons = [
            [Button.inline("❌ Batalkan", b"manage-server")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in add_server_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error loading add server form", alert=True)

# Handler untuk input add server step-by-step
@bot.on(events.NewMessage(pattern=r'^(?!\/).+'))
async def handle_add_server_input(event):
    """Handle input untuk add server universal step-by-step"""
    try:
        user_id = event.sender_id
        
        if user_id in user_add_server_states:
            state = user_add_server_states[user_id]
            
            if event.chat_id != state['chat_id']:
                return
            
            user_input = event.text.strip()
            
            if state['step'] == 1:
                if len(user_input) < 3:
                    error_msg = await event.reply("❌ **Nama server terlalu pendek!**\nMinimal 3 karakter.")
                    await asyncio.sleep(3)
                    try:
                        await error_msg.delete()
                        await event.delete()
                    except:
                        pass
                    return
                
                state['data']['name'] = user_input
                state['step'] = 2
                
                msg = f"""
<b>🌐 TAMBAH SERVER BARU (UNIVERSAL)</b>

<b>Step 2 dari 3</b>
<b>Nama Server:</b> <code>{state['data']['name']}</code>

<b>Masukkan Domain:</b>
• Contoh: <code>cloud.peyx.site</code>

<b>Pilih Type Server (menentukan port otomatis):</b>
• <b>SSH/VMESS/VLESS/TROJAN</b> → Port <code>5888</code>
• <b>ZIVPN</b> → Port <code>8585</code>
"""
                
                buttons = [
                    [Button.inline("🛡️ UNIVERSAL", b"set-type-ssh")],
                    [Button.inline("🔥 ZIVPN (Port 8585)", b"set-type-zivpn")],
                    [Button.inline("⬅️ Edit Nama", b"add-server")],
                    [Button.inline("❌ Batalkan", b"manage-server")]
                ]
                
                try:
                    await event.respond(msg, buttons=buttons, parse_mode='html')
                except:
                    pass
                
                try:
                    await event.delete()
                except:
                    pass
                
            elif state['step'] == 2:
                # Simpan domain
                domain = user_input
                domain = domain.replace("http://", "").replace("https://", "")
                
                if ":" in domain:
                    domain = domain.split(":")[0]
                
                if len(domain) < 3 or "." not in domain:
                    error_msg = await event.reply(f"❌ **Domain tidak valid!** Format harus: domain.com")
                    await asyncio.sleep(3)
                    try:
                        await error_msg.delete()
                        await event.delete()
                    except:
                        pass
                    return
                
                state['data']['domain'] = domain
                
                # Tampilkan konfirmasi
                server_type = state['data'].get('type', 'ssh')
                port = get_default_port(server_type)
                full_url = build_full_url(domain, server_type)
                state['data']['api_url'] = full_url
                state['step'] = 3
                
                msg = f"""
<b>🌐 TAMBAH SERVER BARU (UNIVERSAL)</b>

<b>Step 3 dari 3</b>
<b>Nama Server:</b> <code>{state['data']['name']}</code>
<b>Domain:</b> <code>{domain}</code>
<b>Port:</b> <code>{port}</b>
<b>Type:</b> <code>{server_type.upper()}</code>

<b>Masukkan Auth Key:</b>
• Auth key untuk autentikasi API
"""
                
                buttons = [
                    [Button.inline("⬅️ Edit Domain", b"add-server-step2-back")],
                    [Button.inline("❌ Batalkan", b"manage-server")]
                ]
                
                try:
                    await event.respond(msg, buttons=buttons, parse_mode='html')
                except:
                    pass
                
                try:
                    await event.delete()
                except:
                    pass
                
            elif state['step'] == 3:
                state['data']['auth_key'] = user_input
                
                # Generate ID
                existing_servers = list(SERVERS.keys())
                existing_ssh = [s for s in existing_servers if not s.startswith('zivpn')]
                existing_zivpn = [s for s in existing_servers if s.startswith('zivpn')]
                
                if state['data'].get('type') == 'zivpn':
                    new_id = f"zivpn{len(existing_zivpn) + 1}"
                else:
                    new_id = f"server{len(existing_ssh) + 1}"
                
                msg = f"""
<b>🌐 KONFIRMASI TAMBAH SERVER</b>

<b>Data Server:</b>
• <b>ID:</b> <code>{new_id}</code>
• <b>Nama:</b> <code>{state['data']['name']}</code>
• <b>Domain:</b> <code>{state['data']['domain']}</code>
• <b>Port:</b> <code>{get_default_port(state['data'].get('type', 'ssh'))}</code>
• <b>Type:</b> <code>{state['data'].get('type', 'ssh').upper()}</code>
• <b>Auth:</b> <code>{state['data']['auth_key'][:15]}...</code>

<b>Apakah data sudah benar?</b>
"""
                
                buttons = [
                    [Button.inline("✅ Ya, Simpan Server", f"save-universal-{new_id}"),
                     Button.inline("❌ Tidak, Batalkan", b"manage-server")],
                    [Button.inline("✏️ Edit Nama", b"add-server"),
                     Button.inline("✏️ Edit Domain", b"add-server-step2-back")],
                    [Button.inline("🔑 Edit Auth Key", b"add-server-step3-back")]
                ]
                
                state['temp_id'] = new_id
                
                try:
                    await event.respond(msg, buttons=buttons, parse_mode='html')
                except:
                    pass
                
                try:
                    await event.delete()
                except:
                    pass
        
    except Exception as e:
        logger.error(f"Error in handle_add_server_input: {str(e)}")

# Handler untuk set type server
@bot.on(events.CallbackQuery(pattern=b'set-type-'))
async def set_server_type_handler(event):
    """Handler untuk memilih tipe server"""
    try:
        user_id = event.sender_id
        
        if user_id not in user_add_server_states:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Session tidak ditemukan", alert=True)
            return
        
        state = user_add_server_states[user_id]
        server_type = event.data.decode().split('-')[2]
        
        state['data']['type'] = server_type
        state['step'] = 2
        
        port = get_default_port(server_type)
        type_display = "ZIVPN" if server_type == 'zivpn' else "SSH/VMESS/VLESS/TROJAN"
        
        msg = f"""
<b>🌐 TAMBAH SERVER BARU (UNIVERSAL)</b>

<b>Step 2 dari 3</b>
<b>Nama Server:</b> <code>{state['data']['name']}</code>
<b>Type:</b> <code>{type_display}</code>
<b>Port Otomatis:</b> <code>{port}</code>

<b>Masukkan Domain:</b>
• Contoh: <code>cloud.peyx.site</code>
• Domain akan otomatis ditambahkan port <code>{port}</code>
"""
        
        buttons = [
            [Button.inline("⬅️ Edit Nama", b"add-server")],
            [Button.inline("❌ Batalkan", b"manage-server")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in set_server_type_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error", alert=True)

@bot.on(events.CallbackQuery(data=b'add-server-step2-back'))
async def back_to_step2_handler(event):
    """Kembali ke step 2 (edit Domain)"""
    try:
        user_id = event.sender_id
        
        if user_id not in user_add_server_states:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Session tidak ditemukan", alert=True)
            return
        
        state = user_add_server_states[user_id]
        state['step'] = 2
        server_type = state['data'].get('type', 'ssh')
        port = get_default_port(server_type)
        
        msg = f"""
<b>🌐 TAMBAH SERVER BARU (UNIVERSAL)</b>

<b>Step 2 dari 3</b>
<b>Nama Server:</b> <code>{state['data']['name']}</code>
<b>Type:</b> <code>{server_type.upper()}</code>
<b>Port:</b> <code>{port}</code>

<b>Masukkan Domain:</b>
• Contoh: <code>cloud.peyx.site</code>

Domain saat ini: <code>{state['data'].get('domain', 'Belum diisi')}</code>
"""
        
        buttons = [
            [Button.inline("❌ Batalkan", b"manage-server")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in back_to_step2_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error", alert=True)

@bot.on(events.CallbackQuery(data=b'add-server-step3-back'))
async def back_to_step3_handler(event):
    """Kembali ke step 3 (edit Auth Key)"""
    try:
        user_id = event.sender_id
        
        if user_id not in user_add_server_states:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Session tidak ditemukan", alert=True)
            return
        
        state = user_add_server_states[user_id]
        state['step'] = 3
        
        msg = f"""
<b>🌐 TAMBAH SERVER BARU (UNIVERSAL)</b>

<b>Step 3 dari 3</b>
<b>Nama Server:</b> <code>{state['data']['name']}</code>
<b>Domain:</b> <code>{state['data']['domain']}</code>
<b>Type:</b> <code>{state['data'].get('type', 'ssh').upper()}</code>

<b>Masukkan Auth Key:</b>
Auth Key saat ini: <code>{state['data'].get('auth_key', 'Belum diisi')[:15]}...</code>
"""
        
        buttons = [
            [Button.inline("❌ Batalkan", b"manage-server")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in back_to_step3_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error", alert=True)

# Handler untuk simpan final universal
@bot.on(events.CallbackQuery(pattern=b'save-universal-'))
async def save_final_universal_server_handler(event):
    """Handler untuk simpan server universal final"""
    try:
        user_id = event.sender_id
        
        if user_id not in user_add_server_states:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Data tidak ditemukan", alert=True)
            return
        
        state = user_add_server_states[user_id]
        
        server_id = event.data.decode().split('-')[2]
        server_type = state['data'].get('type', 'ssh')
        
        # Pastikan URL menggunakan port yang benar
        full_url = build_full_url(state['data']['domain'], server_type)
        
        SERVERS[server_id] = {
            "name": state['data']['name'],
            "api_url": full_url,
            "auth_key": state['data']['auth_key'],
            "type": server_type
        }
        
        del user_add_server_states[user_id]
        
        await save_and_restart(
            SERVERS, 
            event, 
            f"Server '{state['data']['name']}' ({server_type.upper()}) berhasil ditambahkan! Bot akan restart..."
        )
        
    except Exception as e:
        logger.error(f"Error in save_final_universal_server_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error saving server", alert=True)

# ==================== EDIT SERVER HANDLERS (UNIVERSAL) ====================
user_edit_states = {}

@bot.on(events.CallbackQuery(data=b'edit-server'))
async def edit_server_handler(event):
    """Handler untuk edit server universal"""
    try:
        buttons = []
        row = []
        
        for server_id, server_info in SERVERS.items():
            type_emoji = "🔥" if server_info.get('type') == 'zivpn' else "🛡️"
            row.append(Button.inline(f"{type_emoji} {server_info['name']}", f"editsrv-{server_id}"))
            if len(row) == 2:
                buttons.append(row)
                row = []
        
        if row:
            buttons.append(row)
        
        buttons.append([Button.inline("⬅️ Kembali", b"manage-server")])
        
        await event.edit("**✏️ PILIH SERVER YANG AKAN DIEDIT:**", buttons=buttons)
        
    except Exception as e:
        logger.error(f"Error in edit_server_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error editing server", alert=True)

@bot.on(events.CallbackQuery(pattern=b'editsrv-'))
async def edit_server_detail_handler(event):
    """Handler untuk edit detail server spesifik"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        server = SERVERS[server_id]
        domain = extract_domain_from_url(server['api_url'])
        port = extract_port_from_url(server['api_url']) or get_default_port(server.get('type', 'ssh'))
        server_type = server.get('type', 'ssh')
        type_emoji = "🔥" if server_type == 'zivpn' else "🛡️"
        
        msg = f"""
<b>✏️ EDIT SERVER: {type_emoji} {server['name']}</b>

<b>Detail saat ini:</b>
• <b>ID:</b> <code>{server_id}</code>
• <b>Nama:</b> <code>{server['name']}</code>
• <b>Domain:</b> <code>{domain}</code>
• <b>Port:</b> <code>{port}</code>
• <b>Auth:</b> <code>{server['auth_key'][:15]}...</code>
• <b>Type:</b> <code>{server_type.upper()}</code>

<b>Pilih yang akan diedit:</b>
"""
        
        buttons = [
            [Button.inline("✏️ Edit Nama", f"editname-{server_id}"),
             Button.inline("🔗 Edit Domain", f"editurl-{server_id}")],
            [Button.inline("🔄 Ganti Type (ubah port)", f"edittype-{server_id}"),
             Button.inline("🔑 Edit Auth Key", f"editauth-{server_id}")],
            [Button.inline("💾 Simpan Perubahan", f"saveedit-{server_id}")],
            [Button.inline("⬅️ Kembali", b"edit-server")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in edit_server_detail_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error loading server details", alert=True)

@bot.on(events.CallbackQuery(pattern=b'edittype-'))
async def edit_server_type_handler(event):
    """Handler untuk mengubah tipe server (dan otomatis port)"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        msg = f"""
<b>🔄 UBAH TIPE SERVER</b>

Server: <code>{SERVERS[server_id]['name']}</code>
Tipe saat ini: <code>{SERVERS[server_id].get('type', 'ssh').upper()}</code>

<b>Pilih tipe baru:</b>
• <b>SSH/VMESS/VLESS/TROJAN</b> → Port <code>5888</code>
• <b>ZIVPN</b> → Port <code>8585</code>

<b>⚠️ Perhatian: Port akan berubah otomatis!</b>
"""
        
        buttons = [
            [Button.inline("🛡️ UNIVERSAL", f"changetype-{server_id}-ssh")],
            [Button.inline("🔥 ZIVPN (Port 8585)", f"changetype-{server_id}-zivpn")],
            [Button.inline("⬅️ Kembali", f"editsrv-{server_id}")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in edit_server_type_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error", alert=True)

@bot.on(events.CallbackQuery(pattern=b'changetype-'))
async def change_server_type_handler(event):
    """Handler untuk mengubah tipe server dan port"""
    try:
        parts = event.data.decode().split('-')
        server_id = parts[1]
        new_type = parts[2]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        domain = extract_domain_from_url(SERVERS[server_id]['api_url'])
        new_port = get_default_port(new_type)
        new_url = build_full_url(domain, new_type)
        
        SERVERS[server_id]['type'] = new_type
        SERVERS[server_id]['api_url'] = new_url
        
        await event.answer(f"✅ Tipe diubah ke {new_type.upper()}, port {new_port}", alert=True)
        
        # Tampilkan kembali detail server
        server = SERVERS[server_id]
        type_emoji = "🔥" if new_type == 'zivpn' else "🛡️"
        
        msg = f"""
<b>✏️ EDIT SERVER: {type_emoji} {server['name']}</b>

<b>Detail saat ini:</b>
• <b>ID:</b> <code>{server_id}</code>
• <b>Nama:</b> <code>{server['name']}</code>
• <b>Domain:</b> <code>{domain}</code>
• <b>Port:</b> <code>{new_port}</code>
• <b>Auth:</b> <code>{server['auth_key'][:15]}...</code>
• <b>Type:</b> <code>{new_type.upper()}</code>

<b>✅ Tipe telah diubah!</b>

<b>Pilih yang akan diedit:</b>
"""
        
        buttons = [
            [Button.inline("✏️ Edit Nama", f"editname-{server_id}"),
             Button.inline("🔗 Edit Domain", f"editurl-{server_id}")],
            [Button.inline("🔑 Edit Auth Key", f"editauth-{server_id}")],
            [Button.inline("💾 Simpan Perubahan", f"saveedit-{server_id}")],
            [Button.inline("⬅️ Kembali", b"edit-server")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in change_server_type_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error", alert=True)

@bot.on(events.CallbackQuery(pattern=b'editname-'))
async def edit_name_handler(event):
    """Handler untuk edit nama server"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        user_edit_states[event.sender_id] = {
            'type': 'name',
            'server_id': server_id,
            'current_value': SERVERS[server_id]['name'],
            'chat_id': event.chat_id
        }
        
        msg = f"""
<b>✏️ EDIT NAMA SERVER</b>

Server ID: <code>{server_id}</code>
Nama saat ini: <code>{SERVERS[server_id]['name']}</code>

<b>Ketik nama baru untuk server ini:</b>
"""
        
        await event.edit(msg, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in edit_name_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error loading edit name form", alert=True)

@bot.on(events.CallbackQuery(pattern=b'editurl-'))
async def edit_url_handler(event):
    """Handler untuk edit Domain"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        current_domain = extract_domain_from_url(SERVERS[server_id]['api_url'])
        user_edit_states[event.sender_id] = {
            'type': 'url',
            'server_id': server_id,
            'current_value': current_domain,
            'chat_id': event.chat_id
        }
        
        server_type = SERVERS[server_id].get('type', 'ssh')
        port = get_default_port(server_type)
        
        msg = f"""
<b>🔗 EDIT DOMAIN SERVER</b>

Server: <code>{SERVERS[server_id]['name']}</code>
Domain saat ini: <code>{current_domain}</code>
Port saat ini: <code>{port}</code>

<b>Ketik domain baru:</b>
• Contoh: <code>cloud.peyx.site</code>
• Port akan otomatis ditambahkan sesuai tipe server
"""
        
        await event.edit(msg, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in edit_url_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error loading edit URL form", alert=True)

@bot.on(events.CallbackQuery(pattern=b'editauth-'))
async def edit_auth_handler(event):
    """Handler untuk edit Auth Key"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        user_edit_states[event.sender_id] = {
            'type': 'auth',
            'server_id': server_id,
            'current_value': SERVERS[server_id]['auth_key'],
            'chat_id': event.chat_id
        }
        
        msg = f"""
<b>🔑 EDIT AUTH KEY</b>

Server: <code>{SERVERS[server_id]['name']}</code>
Auth saat ini: <code>{SERVERS[server_id]['auth_key'][:15]}...</code>

<b>Ketik Auth Key baru:</b>
"""
        
        await event.edit(msg, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in edit_auth_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error loading edit auth form", alert=True)

@bot.on(events.CallbackQuery(pattern=b'saveedit-'))
async def save_edit_handler(event):
    """Handler untuk menyimpan semua perubahan dan restart"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        await save_and_restart(
            SERVERS,
            event,
            f"Perubahan server '{SERVERS[server_id]['name']}' berhasil disimpan! Bot akan restart..."
        )
            
    except Exception as e:
        logger.error(f"Error in save_edit_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error saving changes", alert=True)

# Handler untuk input edit server
@bot.on(events.NewMessage(pattern=r'^(?!/).+'))
async def handle_edit_server_input(event):
    """Handle input untuk edit server"""
    try:
        user_id = event.sender_id
        
        if user_id in user_edit_states:
            state = user_edit_states[user_id]
            
            if event.chat_id != state.get('chat_id'):
                return
            
            server_id = state['server_id']
            user_input = event.text.strip()
            
            if server_id not in SERVERS:
                await event.reply("❌ Server tidak ditemukan!")
                if user_id in user_edit_states:
                    del user_edit_states[user_id]
                return
            
            if state['type'] == 'name':
                if len(user_input) < 3:
                    await event.reply("❌ Nama terlalu pendek! Minimal 3 karakter.")
                    return
                
                SERVERS[server_id]['name'] = user_input
                await event.reply(f"✅ **Nama server diperbarui menjadi:** `{user_input}`")
                
            elif state['type'] == 'url':
                domain = user_input
                domain = domain.replace("http://", "").replace("https://", "")
                
                if ":" in domain:
                    domain = domain.split(":")[0]
                
                if len(domain) < 3 or "." not in domain:
                    await event.reply("❌ **Domain tidak valid! Format harus: domain.com**")
                    return
                
                server_type = SERVERS[server_id].get('type', 'ssh')
                full_url = build_full_url(domain, server_type)
                SERVERS[server_id]['api_url'] = full_url
                
                port = extract_port_from_url(full_url) or get_default_port(server_type)
                await event.reply(f"✅ **Domain diperbarui menjadi:** `{domain}`\n**Port:** `{port}`")
                
            elif state['type'] == 'auth':
                SERVERS[server_id]['auth_key'] = user_input
                await event.reply(f"✅ **Auth Key diperbarui**")
            
            if user_id in user_edit_states:
                del user_edit_states[user_id]
            
            try:
                await event.delete()
            except:
                pass
            
            await asyncio.sleep(1)
            
            server = SERVERS[server_id]
            domain = extract_domain_from_url(server['api_url'])
            port = extract_port_from_url(server['api_url']) or get_default_port(server.get('type', 'ssh'))
            server_type = server.get('type', 'ssh')
            type_emoji = "🔥" if server_type == 'zivpn' else "🛡️"
            
            msg = f"""
<b>✏️ EDIT SERVER: {type_emoji} {server['name']}</b>

<b>Detail saat ini:</b>
• <b>ID:</b> <code>{server_id}</code>
• <b>Nama:</b> <code>{server['name']}</code>
• <b>Domain:</b> <code>{domain}</code>
• <b>Port:</b> <code>{port}</code>
• <b>Auth:</b> <code>{server['auth_key'][:15]}...</code>
• <b>Type:</b> <code>{server_type.upper()}</code>

<b>✅ Perubahan berhasil disimpan!</b>

<b>Pilih yang akan diedit:</b>
"""
            
            buttons = [
                [Button.inline("✏️ Edit Nama", f"editname-{server_id}"),
                 Button.inline("🔗 Edit Domain", f"editurl-{server_id}")],
                [Button.inline("🔄 Ganti Type", f"edittype-{server_id}"),
                 Button.inline("🔑 Edit Auth Key", f"editauth-{server_id}")],
                [Button.inline("💾 Simpan Perubahan & Restart", f"saveedit-{server_id}")],
                [Button.inline("⬅️ Kembali", b"edit-server")]
            ]
            
            await event.reply(msg, buttons=buttons, parse_mode='html')
    
    except Exception as e:
        logger.error(f"Error in handle_edit_server_input: {str(e)}")
        await event.reply(f"❌ Error: {str(e)[:100]}")

# ==================== DELETE SERVER HANDLER ====================
@bot.on(events.CallbackQuery(data=b'delete-server'))
async def delete_server_handler(event):
    """Handler untuk delete server"""
    try:
        buttons = []
        row = []
        
        for server_id, server_info in SERVERS.items():
            type_emoji = "🔥" if server_info.get('type') == 'zivpn' else "🛡️"
            row.append(Button.inline(f"{type_emoji} {server_info['name']}", f"delsrv-{server_id}"))
            if len(row) == 2:
                buttons.append(row)
                row = []
        
        if row:
            buttons.append(row)
        
        buttons.append([Button.inline("⬅️ Kembali", b"manage-server")])
        
        await event.edit("**🗑️ PILIH SERVER YANG AKAN DIHAPUS:**", buttons=buttons)
        
    except Exception as e:
        logger.error(f"Error in delete_server_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error selecting server to delete", alert=True)

@bot.on(events.CallbackQuery(pattern=b'delsrv-'))
async def confirm_delete_server_handler(event):
    """Handler untuk konfirmasi hapus server"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        server = SERVERS[server_id]
        domain = extract_domain_from_url(server['api_url'])
        port = extract_port_from_url(server['api_url']) or get_default_port(server.get('type', 'ssh'))
        server_type = server.get('type', 'ssh')
        type_emoji = "🔥" if server_type == 'zivpn' else "🛡️"
        
        msg = f"""
<b>⚠️ KONFIRMASI PENGHAPUSAN SERVER</b>

<b>Anda akan menghapus server:</b>
<b>{type_emoji} {server['name']}</b>

<b>Detail server:</b>
• <b>ID:</b> <code>{server_id}</code>
• <b>Domain:</b> <code>{domain}</code>
• <b>Port:</b> <code>{port}</code>
• <b>Auth:</b> <code>{server['auth_key'][:15]}...</code>
• <b>Type:</b> <code>{server_type.upper()}</code>

<b>Apakah Anda yakin ingin menghapus server ini?</b>
"""
        
        buttons = [
            [Button.inline("✅ Ya, Hapus Server", f"confirmdel-{server_id}"),
             Button.inline("❌ Tidak, Batalkan", b"delete-server")]
        ]
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in confirm_delete_server_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error confirming delete", alert=True)

@bot.on(events.CallbackQuery(pattern=b'confirmdel-'))
async def execute_delete_server_handler(event):
    """Handler untuk eksekusi hapus server dengan restart"""
    try:
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        server_name = SERVERS[server_id]['name']
        server_type = SERVERS[server_id].get('type', 'ssh')
        
        del SERVERS[server_id]
        
        await save_and_restart(
            SERVERS,
            event,
            f"Server '{server_name}' ({server_type.upper()}) berhasil dihapus! Bot akan restart..."
        )
        
    except Exception as e:
        logger.error(f"Error in execute_delete_server_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error deleting server", alert=True)

@bot.on(events.CallbackQuery(data=b'refresh-servers'))
async def refresh_servers_handler(event):
    """Handler untuk refresh server list"""
    try:
        global SERVERS
        SERVERS = load_servers_from_json()
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("✅ Server list telah di-refresh dari server.json", alert=True)
        await manage_server_handler(event)
        
    except Exception as e:
        logger.error(f"Error in refresh_servers_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error refreshing servers", alert=True)

@bot.on(events.CallbackQuery(data=b'export-servers'))
async def export_servers_handler(event):
    """Handler untuk export server config ke JSON"""
    try:
        filename = f"servers_export_{int(time.time())}.json"
        
        with open(filename, 'w') as f:
            json.dump({"servers": SERVERS}, f, indent=2)
        
        await event.client.send_file(
            event.chat_id,
            filename,
            caption=f"📁 **Server Configuration Export**\n\nTotal: {len(SERVERS)} servers\nTanggal: {time.strftime('%Y-%m-%d %H:%M:%S')}"
        )
        
        os.remove(filename)
        
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("✅ Server configuration exported", alert=True)
        
    except Exception as e:
        logger.error(f"Error in export_servers_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error exporting servers", alert=True)

# ==================== VPS INFO HANDLER ====================
async def animate_loading(message, text, repeat=3):
    """Animasi loading dengan titik-titik bergerak"""
    if hasattr(message, 'edit'):
        for _ in range(repeat):
            for dots in [f"⏳ {text}.", f"⏳ {text}..", f"⏳ {text}..."]:
                try:
                    await message.edit(dots)
                    await asyncio.sleep(0.5)
                except:
                    pass
    return message

@bot.on(events.CallbackQuery(data=b'vps-info'))
async def info_vps(event):
    """Handler untuk menampilkan pilihan server VPS info"""
    try:
        sender = await event.get_sender()
        user_id = sender.id
        
        if not valid(str(user_id)):
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("🚫 Akses Ditolak", alert=True)
            return
        
        global SERVERS
        SERVERS = load_servers_from_json()
        
        msg = f"""
<b>📊 VPS INFORMATION</b>

Pilih server untuk melihat informasi VPS:

<b>📡 Available Servers:</b>
<b>Total: {len(SERVERS)} servers</b>
"""
        
        buttons = []
        row = []
        
        for server_id, server_info in SERVERS.items():
            server_name = server_info['name'][:20] + "..." if len(server_info['name']) > 20 else server_info['name']
            type_emoji = "🔥" if server_info.get('type') == 'zivpn' else "🛡️"
            button_text = f"{type_emoji} {server_name}"
            
            row.append(Button.inline(button_text, f"vpsinfo-{server_id}"))
            if len(row) == 1:
                buttons.append(row)
                row = []
        
        if row:
            buttons.append(row)
        
        buttons.append([Button.inline("◀️ Kembali ke Menu", b"menu")])
        
        await event.edit(msg, buttons=buttons, parse_mode='html')
        
    except Exception as e:
        logger.error(f"Error in vps_info_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error loading VPS info menu", alert=True)

@bot.on(events.CallbackQuery(pattern=b'vpsinfo-'))
async def fetch_vps_info_handler(event):
    """Handler untuk mengambil informasi VPS dari API server"""
    try:
        sender = await event.get_sender()
        user_id = sender.id
        
        if not valid(str(user_id)):
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("🚫 Akses Ditolak", alert=True)
            return
        
        server_id = event.data.decode().split('-')[1]
        
        if server_id not in SERVERS:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Server tidak ditemukan", alert=True)
            return
        
        server = SERVERS[server_id]
        server_name = server['name']
        api_url = server['api_url'].rstrip('/')
        auth_key = server['auth_key']
        
        await animate_loading(event, "Processing")
        
        await event.edit("⏳ Wait.. Setting up Server Data")
        await asyncio.sleep(1)
        
        vpsinfo_url = f"{api_url}/vpsinfo?auth={auth_key}"
        
        try:
            import aiohttp
            
            await event.edit("🌐 Connecting to API Server...")
            
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15)) as session:
                async with session.get(vpsinfo_url) as response:
                    if response.status == 200:
                        data = await response.json()
                        
                        if data.get('status') == 'success':
                            vps_data = data.get('data', {})
                            output = vps_data.get('output', 'Tidak ada output')
                            
                            await event.edit("✅ Successfully retrieved VPS info...")
                            await asyncio.sleep(1)
                            
                            response_msg = await event.respond(
                                f"<b>📊 VPS INFO - {server_name}</b>\n\n"
                                f"<code>{output}</code>\n\n"
                                f"<b>🤖 @PeyxDev</b>",
                                parse_mode='html',
                                buttons=[[Button.inline("‹ Main Menu ›", b"menu")]]
                            )
                            
                            try:
                                await event.delete()
                            except:
                                pass
                                
                        else:
                            await event.respond(
                                f"❌ <b>Error:</b> {data.get('message', 'Unknown error')}\n\n"
                                f"<b>Server:</b> <code>{server_name}</code>\n"
                                f"<b>URL:</b> <code>{api_url}/vpsinfo</code>",
                                parse_mode='html',
                                buttons=[[Button.inline("‹ Main Menu ›", b"menu")]]
                            )
                            
                    else:
                        await event.respond(
                            f"❌ <b>HTTP Error {response.status}</b>\n\n"
                            f"<b>Server:</b> <code>{server_name}</code>\n"
                            f"<b>URL:</b> <code>{api_url}/vpsinfo</code>",
                            parse_mode='html',
                            buttons=[[Button.inline("‹ Main Menu ›", b"menu")]]
                        )
        
        except asyncio.TimeoutError:
            await event.respond(
                f"⏰ <b>Timeout Error</b>\n\n"
                f"Server tidak merespon dalam 15 detik.\n"
                f"<b>Server:</b> <code>{server_name}</code>",
                parse_mode='html',
                buttons=[[Button.inline("‹ Main Menu ›", b"menu")]]
            )
            
        except aiohttp.ClientError as e:
            await event.respond(
                f"🌐 <b>Connection Error</b>\n\n"
                f"<code>{str(e)[:100]}</code>\n\n"
                f"<b>Server:</b> <code>{server_name}</code>",
                parse_mode='html',
                buttons=[[Button.inline("‹ Main Menu ›", b"menu")]]
            )
            
        except Exception as e:
            await event.respond(
                f"⚠️ <b>Unexpected Error</b>\n\n"
                f"<code>{str(e)[:100]}</code>\n\n"
                f"<b>Server:</b> <code>{server_name}</code>",
                parse_mode='html',
                buttons=[[Button.inline("‹ Main Menu ›", b"menu")]]
            )
        
    except Exception as e:
        logger.error(f"Error in fetch_vps_info_handler: {str(e)}")
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("Error fetching VPS info", alert=True)

# ==================== REFRESH HANDLER ====================
@bot.on(events.CallbackQuery(data=b'refresh'))
async def refresh_handler(event):
    """Handler untuk refresh menu"""
    try:
        sender = await event.get_sender()
        user_id = sender.id
        
        if not valid(str(user_id)):
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("🔒 Akses Ditolak", alert=True)
            return

        frames = [
            "🔄 Memuat Data [▯▯▯▯▯]",
            "🔄 Memuat Data [▮▯▯▯▯]",
            "🔄 Memuat Data [▮▮▯▯▯]",
            "🔄 Memuat Data [▮▮▮▯▯]",
            "🔄 Memuat Data [▮▮▮▮▯]",
            "🔄 Memuat Data [▮▮▮▮▮]",
        ]
        
        for frame in frames:
            try:
                await event.edit(frame)
                await asyncio.sleep(0.3)
            except:
                pass

        try:
            account_data = load_accounts_from_akun()
            account_stats = count_accounts_from_akun()
            
            logger.info(f"🔄 [Refresh] akun.json reloaded: {account_stats['total']} total accounts")
        except Exception as akun_error:
            logger.error(f"❌ [Refresh] Error refreshing akun.json: {str(akun_error)}")
            account_stats = {'total': 0, 'ssh': 0, 'vmess': 0, 'vless': 0, 'trojan': 0, 'zivpn': 0}

        try:
            global SERVERS
            old_server_count = len(SERVERS)
            SERVERS = load_servers_from_json()
            new_server_count = len(SERVERS)
            
            logger.info(f"🌐 [Refresh] Servers reloaded: {old_server_count} -> {new_server_count} servers")
        except Exception as server_error:
            logger.error(f"❌ [Refresh] Error refreshing servers: {str(server_error)}")

        refresh_msg = f"""
✅ <b>Refresh Berhasil!</b>

🔄 <b>Status:</b>
• ✅ akun: Reloaded
• ✅ server: Reloaded  
• ⏰ Waktu: <code>{time.strftime('%H:%M:%S')}</code>

<b>Semua data telah diperbarui!</b>
"""
        
        buttons = [
            [Button.inline("🔄 Refresh Lagi", b"refresh")],
            [Button.inline("🌐 Manage Servers", b"manage-server")],
            [Button.inline("◀️ Menu Utama", b"menu")]
        ]
        
        try:
            await event.edit(refresh_msg, buttons=buttons, parse_mode='html')
        except:
            try:
                await event.respond(refresh_msg, buttons=buttons, parse_mode='html')
            except:
                pass
        
        if isinstance(event, events.CallbackQuery.Event):
            await event.answer("✅ Data berhasil di-refresh!", alert=False)
        
    except Exception as e:
        logger.error(f"❌ Error in refresh handler: {str(e)}")
        try:
            buttons = [
                [Button.inline("🔄 Coba Refresh Lagi", b"refresh")],
                [Button.inline("◀️ Menu Utama", b"menu")]
            ]
            await event.edit("❌ Error saat refresh. Silakan coba lagi.", buttons=buttons)
        except:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("❌ Error refreshing data", alert=True)

# ==================== MENU UTAMA ====================
@bot.on(events.NewMessage(pattern=r"(?:.menu|/menu)$"))
@bot.on(events.CallbackQuery(data=b'menu'))
async def menu(event):
    try:
        sender = await event.get_sender()
        user_id = sender.id

        buttons = [
            [Button.inline("🌐 MANAGE SERVERS", b"manage-server")],
            [Button.inline("🛡️ SSH OVPN", b"ssh"), Button.inline("🔒 TROJAN", b"trojan")],
            [Button.inline("⚡ VMESS", b"vmess"), Button.inline("🚀 VLESS", b"vless")],
            [Button.inline("🔥 ZIVPN", b"zivpn"), Button.inline("📈 INFO VPS", b"vps-info")],
            [Button.inline("⚙️ SETTINGS", b"setting"), Button.inline("🔄 REFRESH", b"refresh")],
        ]

        account_data = count_accounts_from_akun()
        ssh = account_data['ssh']
        vms = account_data['vmess']
        vls = account_data['vless']
        trj = account_data['trojan']
        zivpn = account_data['zivpn']
        total_accounts = account_data['total']
        
        namaos, ipsaya = await asyncio.gather(
            get_system_info('cat /etc/os-release | grep "PRETTY_NAME" | cut -d= -f2 | tr -d \'"\''),
            get_system_info('curl -s ifconfig.me || curl -s ipinfo.io/ip || hostname -I | awk \'{print $1}\'', timeout=3)
        )

        try:
            city_task = asyncio.create_task(get_system_info('curl -s ipinfo.io/city 2>/dev/null || echo "Tidak Diketahui"', timeout=2))
            isp_task = asyncio.create_task(get_system_info('curl -s ipinfo.io/org 2>/dev/null | cut -d" " -f2- || echo "Tidak Diketahui"', timeout=2))
            city, isp_info = await asyncio.gather(city_task, isp_task)
        except:
            city = isp_info = "Tidak Diketahui"

        uptime_seconds = int(time.time() - bot_start_time)
        uptime_str = str(timedelta(seconds=uptime_seconds))

        start_time = time.time()
        
        if isinstance(event, events.CallbackQuery.Event):
            try:
                await event.answer()
                ping_time = round((time.time() - start_time) * 1000, 2)
            except:
                ping_time = 0.0
        else:
            ping_time = 0.0

        try:
            domain_info = DOMAIN
        except:
            domain_info = "Tidak Diketahui"

        username = f"@{sender.username}" if sender.username else "Tidak Ada Username"
        full_name = f"{sender.first_name or ''} {sender.last_name or ''}".strip()

        msg = f"""
<b>VPN MANAGEMENT BOT</b>

<b>👋 Halo,</b> <code>{full_name}</code>

<b>🖥️ INFO SISTEM</b>
<b>• OS:</b> <code>{namaos}</code>
<b>• ISP:</b> <code>{isp_info}</code>
<b>• Lokasi:</b> <code>{city}</code>
<b>• Domain:</b> <code>{domain_info}</code>
<b>• IP Address:</b> <code>{ipsaya}</code>

<b>📊 STATISTIK AKUN</b>
<b>• Total Akun:</b> <code>{total_accounts}</code>
<b>• SSH:</b> <code>{ssh} akun</code> 
<b>• VMESS:</b> <code>{vms} akun</code>
<b>• VLESS:</b> <code>{vls} akun</code> 
<b>• TROJAN:</b> <code>{trj} akun</code>
<b>• ZIVPN:</b> <code>{zivpn} akun</code>

<b>🕐 Uptime:</b> <code>{uptime_str}</code>
<b>📶 Ping:</b> <code>{ping_time} ms</code>

<b>═════════════════════════</b>
<b>🔰 Pilih layanan untuk dikelola:</b>
"""

        await send_menu_with_image(event, msg, buttons)

    except Exception as e:
        logger.error(f"Error in menu handler: {str(e)}")
        try:
            if isinstance(event, events.CallbackQuery.Event):
                await event.answer("Menu diperbarui", alert=False)
            else:
                await event.reply("Silakan pilih layanan:", buttons=[[Button.inline("‹ Coba Lagi ›", b'menu')]])
        except Exception as inner_e:
            logger.error(f"Error in fallback: {str(inner_e)}")

@bot.on(events.CallbackQuery(data=b'ignore'))
async def ignore_button(event):
    await event.answer("⏳ Sedang proses refresh...", alert=False)

# ==================== EKSPOR SERVERS UNTUK FILE LAIN ====================
def get_global_servers():
    """Return global servers untuk digunakan di file lain"""
    return SERVERS

def get_global_server_by_id(server_id):
    """Get server by ID untuk digunakan di file lain"""
    return SERVERS.get(server_id)

def refresh_global_servers():
    """Refresh servers untuk digunakan di file lain"""
    global SERVERS
    SERVERS = load_servers_from_json()
    return SERVERS

def get_akun_data():
    """Return data dari akun.json untuk digunakan di file lain"""
    return load_accounts_from_akun()

def count_akun_accounts():
    """Return jumlah akun untuk digunakan di file lain"""
    return count_accounts_from_akun()
# ==================== END EKSPOR ====================

async def main():
    """Jalankan bot"""
    try:
        await bot.start()
        logger.info("Bot started successfully")
        await bot.run_until_disconnected()
        
    except Exception as e:
        logger.error(f"Error starting bot: {str(e)}")

if __name__ == '__main__':
    try:
        import asyncio
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("Bot stopped by user")
    except Exception as e:
        logger.error(f"Fatal error: {str(e)}")

print(f"✅ menu.py started with {len(SERVERS)} servers")