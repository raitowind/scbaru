from private import *
import asyncio
import requests
import datetime
import json
import os
import random
import string
from telethon import Button, events

# ==================== KONFIGURASI ====================
ZIVPN_DEFAULT_PORT = "8585"

# Tambahkan lock untuk mencegah bentrok
processing_locks = {}

# ==================== FUNGSI CLEAN UNICODE ====================
def clean_unicode_text(text):
    if not isinstance(text, str):
        return str(text)
    text = text.replace('ð®ð©', '🇮🇩')
    text = text.replace('ð®ðª', '🇺🇸')
    text = text.replace('ð®ðº', '🇸🇬')
    text = text.replace('ð®ð»', '🇲🇾')
    return text

# ==================== LOAD SERVERS ====================
try:
    from menu import SERVERS, reload_servers
    print(f"✅ ZiVPN: Loaded {len(SERVERS)} servers from menu.py")
except ImportError:
    print("⚠️ ZiVPN: menu.py not found, using direct load")
    
    def load_servers_directly():
        try:
            json_path = os.path.join(os.path.dirname(__file__), 'server.json')
            if os.path.exists(json_path):
                with open(json_path, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                    servers = data.get('servers', {})
                    cleaned_servers = {}
                    for server_id, server_info in servers.items():
                        cleaned_server_info = server_info.copy()
                        if 'name' in cleaned_server_info:
                            name = cleaned_server_info['name']
                            if isinstance(name, str):
                                cleaned_server_info['name'] = clean_unicode_text(name)
                        cleaned_servers[server_id] = cleaned_server_info
                    print(f"✅ ZiVPN: Loaded {len(cleaned_servers)} servers from server.json")
                    return cleaned_servers
            else:
                print("⚠️ ZiVPN: server.json not found, using default")
                return {
                    "zivpn_default": {
                        "name": "🇮🇩 ZiVPN Server",
                        "api_url": f"http://localhost:{ZIVPN_DEFAULT_PORT}",
                        "auth_key": "default_zivpn_key",
                        "type": "zivpn"
                    }
                }
        except Exception as e:
            print(f"❌ ZiVPN: Error loading servers: {e}")
            return {}
    
    SERVERS = load_servers_directly()
    
    def reload_servers():
        global SERVERS
        SERVERS = load_servers_directly()
        return SERVERS

def get_zivpn_servers():
    return {sid: sinfo for sid, sinfo in SERVERS.items() if sinfo.get('type') == 'zivpn'}

# ==================== API CALL FUNCTIONS ====================
def call_zivpn_api(server, endpoint, method="GET", data=None):
    try:
        api_url = server['api_url'].rstrip('/')
        
        if ZIVPN_DEFAULT_PORT not in api_url and ":" not in api_url.split('/')[2] if len(api_url.split('/')) > 2 else True:
            api_url = f"{api_url}:{ZIVPN_DEFAULT_PORT}"
        
        full_url = f"{api_url}{endpoint}"
        
        headers = {
            'X-API-Key': server['auth_key'],
            'Content-Type': 'application/json'
        }
        
        if method == "GET":
            response = requests.get(full_url, headers=headers, timeout=30)
        else:
            response = requests.post(full_url, headers=headers, json=data, timeout=30)
        
        if response.status_code == 200:
            try:
                return response.json()
            except:
                return {"success": True, "message": "Success", "data": {"raw": response.text}}
        else:
            try:
                error_data = response.json()
                return {"success": False, "message": error_data.get('message', f'HTTP {response.status_code}')}
            except:
                return {"success": False, "message": f"HTTP {response.status_code}: {response.text[:100]}"}
                
    except requests.exceptions.ConnectionError:
        return {"success": False, "message": "Tidak dapat terhubung ke server."}
    except Exception as e:
        return {"success": False, "message": str(e)}

def call_zivpn_create(server, password, days, iplimit=0):
    return call_zivpn_api(server, "/api/user/create", "POST", {
        'password': password,
        'days': days,
        'ip_limit': iplimit
    })

def call_zivpn_delete(server, password):
    return call_zivpn_api(server, "/api/user/delete", "POST", {
        'password': password
    })

def call_zivpn_renew(server, password, days):
    return call_zivpn_api(server, "/api/user/renew", "POST", {
        'password': password,
        'days': days
    })

def call_zivpn_list(server):
    return call_zivpn_api(server, "/api/users", "GET")

def call_zivpn_detail(server, password):
    result = call_zivpn_list(server)
    if result.get('success'):
        users = result.get('data', [])
        for user in users:
            if user.get('password') == password:
                return {"success": True, "data": user}
        return {"success": False, "message": "User tidak ditemukan"}
    return result

def generate_random_password():
    return ''.join(random.choices(string.ascii_letters + string.digits, k=10))

def call_zivpn_create_random(server, days, iplimit=0):
    password = generate_random_password()
    return call_zivpn_create(server, password, days, iplimit)

def call_zivpn_trial(server, duration=30):
    password = generate_random_password()
    days = max(1, duration // 1440) if duration >= 1440 else 1
    result = call_zivpn_create(server, password, days, 1)
    if result.get('success'):
        result['is_trial'] = True
        result['trial_duration'] = duration
        result['data'] = {'password': password, 'is_trial': True, 'duration': duration}
    return result

# ==================== FUNGSI AKUN.JSON ====================
def save_account_to_json(service_type, server_name, password, data, is_trial=False):
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        if os.path.exists(json_path):
            with open(json_path, 'r', encoding='utf-8') as f:
                try:
                    accounts = json.load(f)
                except:
                    accounts = {}
        else:
            accounts = {}
        
        if 'services' not in accounts:
            accounts['services'] = {}
        if service_type not in accounts['services']:
            accounts['services'][service_type] = {}
        
        cleaned_server_name = clean_unicode_text(server_name)
        if cleaned_server_name not in accounts['services'][service_type]:
            accounts['services'][service_type][cleaned_server_name] = {}
        
        if 'created_at' not in data:
            data['created_at'] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        
        if is_trial:
            data['is_trial'] = True
            try:
                exp_minutes = int(data.get('expired', 30))
                trial_expired = datetime.datetime.now() + datetime.timedelta(minutes=exp_minutes)
                data['expired_date'] = trial_expired.strftime("%Y-%m-%d %H:%M:%S")
            except:
                data['expired_date'] = "N/A"
        else:
            data['is_trial'] = False
            if 'expired' in data and 'expired_date' not in data:
                try:
                    exp_days = int(data['expired'])
                    expired_date = datetime.datetime.now() + datetime.timedelta(days=exp_days)
                    data['expired_date'] = expired_date.strftime("%Y-%m-%d")
                except:
                    data['expired_date'] = "N/A"
        
        accounts['services'][service_type][cleaned_server_name][password] = {
            'password': password,
            'data': data,
            'saved_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        }
        
        with open(json_path, 'w', encoding='utf-8') as f:
            json.dump(accounts, f, indent=4, ensure_ascii=False)
        return True
    except Exception as e:
        print(f"❌ Error saving: {e}")
        return False

def delete_account_from_json(service_type, server_name, password):
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        if not os.path.exists(json_path):
            return True
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        cleaned_server_name = clean_unicode_text(server_name)
        if ('services' in accounts and service_type in accounts['services'] and 
            cleaned_server_name in accounts['services'][service_type] and 
            password in accounts['services'][service_type][cleaned_server_name]):
            del accounts['services'][service_type][cleaned_server_name][password]
            if not accounts['services'][service_type][cleaned_server_name]:
                del accounts['services'][service_type][cleaned_server_name]
            if not accounts['services'][service_type]:
                del accounts['services'][service_type]
            with open(json_path, 'w', encoding='utf-8') as f:
                json.dump(accounts, f, indent=4, ensure_ascii=False)
            return True
        return False
    except Exception as e:
        print(f"❌ Error deleting: {e}")
        return False

def update_account_expiry(service_type, server_name, password, new_days):
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        if not os.path.exists(json_path):
            return False
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        cleaned_server_name = clean_unicode_text(server_name)
        if ('services' in accounts and service_type in accounts['services'] and 
            cleaned_server_name in accounts['services'][service_type] and 
            password in accounts['services'][service_type][cleaned_server_name]):
            account = accounts['services'][service_type][cleaned_server_name][password]
            account['data']['expired'] = str(new_days)
            try:
                expired_date = datetime.datetime.now() + datetime.timedelta(days=int(new_days))
                account['data']['expired_date'] = expired_date.strftime("%Y-%m-%d")
            except:
                account['data']['expired_date'] = "N/A"
            account['data']['last_renewed'] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            with open(json_path, 'w', encoding='utf-8') as f:
                json.dump(accounts, f, indent=4, ensure_ascii=False)
            return True
        return False
    except Exception as e:
        print(f"❌ Error updating: {e}")
        return False

def get_zivpn_count():
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        if not os.path.exists(json_path):
            return 0
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        count = 0
        if 'services' in accounts and 'zivpn' in accounts['services']:
            for server in accounts['services']['zivpn']:
                count += len(accounts['services']['zivpn'][server])
        return count
    except:
        return 0

def get_all_zivpn_accounts():
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        if not os.path.exists(json_path):
            return "📭 Tidak ada data akun ZiVPN"
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        if 'services' not in accounts or 'zivpn' not in accounts['services']:
            return "📭 Tidak ada data akun ZiVPN"
        
        result = "📋 **DAFTAR AKUN ZIVPN**\n"
        result += "═" * 20 + "\n\n"
        total = 0
        for server_name, server_accounts in accounts['services']['zivpn'].items():
            if server_accounts:
                result += f"🌐 **Server:** {clean_unicode_text(server_name)}\n"
                result += "─" * 20 + "\n"
                for password, acc in server_accounts.items():
                    total += 1
                    data = acc.get('data', {})
                    result += f"  🔑 **Password:** `{password}`"
                    if data.get('is_trial'):
                        result += f" 🎯 **(TRIAL)**"
                    result += f"\n"
                    if 'limit_ip' in data:
                        result += f"  🌐 **Limit IP:** {data['limit_ip']}\n"
                    if 'created_at' in data:
                        result += f"  📅 **Dibuat:** {data['created_at'][:10]}\n"
                    if 'expired_date' in data:
                        result += f"  ⏰ **Expired:** {data['expired_date']}\n"
                    result += "\n"
                result += "─" * 20 + "\n\n"
        result += f"📊 **STATISTIK:** {total} akun\n"
        result += f"⏰ **Update:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}"
        return result
    except Exception as e:
        return f"❌ Error: {str(e)}"

# ==================== VARIABLES ====================
last_menu_message = {}
MENU_IMAGE_URL = "https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExd3M3cTN4cjRzNzJsdzg3ZDF2ZGRqNmZpbzZzdnJ1amw3c3RlMmxzYSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/oJjxexthHrPbi/giphy.gif"

async def delete_previous_menu(user_id):
    if user_id in last_menu_message:
        try:
            await last_menu_message[user_id].delete()
            del last_menu_message[user_id]
        except:
            pass

def create_header(title):
    border = "━" * 20
    return f"{border}\n**{title}**\n{border}"

# ==================== SELECT SERVER ====================
async def select_zivpn_server(conv, sender, action_name):
    zivpn_servers = get_zivpn_servers()
    if not zivpn_servers:
        await conv.send_message("❌ Tidak ada server ZiVPN yang tersedia!")
        return None
    
    buttons = []
    for server_id, server_info in zivpn_servers.items():
        buttons.append([Button.inline(clean_unicode_text(server_info["name"]), f"zivpn-srv-{server_id}-{action_name}")])
    buttons.append([Button.inline("❌ Batal", f'cancel-{action_name}')])
    
    msg = await conv.send_message(f"**🌐 Pilih Server ZiVPN:**", buttons=buttons)
    try:
        choice = await conv.wait_event(events.CallbackQuery(sender.id, pattern=f'^zivpn-srv-.+-{action_name}$|^cancel-{action_name}$'), timeout=60)
        await msg.edit(msg.text, buttons=None)
        data = choice.data.decode() if isinstance(choice.data, bytes) else choice.data
        if data.startswith('cancel'):
            return None
        server_id = data.split('-')[2]
        return SERVERS.get(server_id)
    except:
        await msg.edit("⌛ Timeout!", buttons=None)
        return None

# ==================== HANDLER CREATE ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn-create'))
async def zivpn_create(event):
    sender = await event.get_sender()
    user_id = str(sender.id)
    
    if not valid(user_id):
        return
    
    # Gunakan lock untuk mencegah bentrok
    if user_id in processing_locks and processing_locks[user_id]:
        return
    
    processing_locks[user_id] = True
    
    try:
        # Hapus menu sebelumnya
        await delete_previous_menu(sender.id)
        
        async with bot.conversation(event.chat_id) as conv:
            server = await select_zivpn_server(conv, sender, "create")
            if not server:
                await event.respond("❌ Proses dibatalkan.")
                return
            
            cleaned_server_name = clean_unicode_text(server['name'])
            await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            await conv.send_message('**🔑 Password / Username:**')
            user_response = await conv.get_response()
            password = user_response.raw_text.strip()
            
            await conv.send_message("**📅 Masa aktif (hari):**")
            exp_response = await conv.get_response()
            days = exp_response.raw_text.strip()
            
            await conv.send_message("**🌐 Limit IP (0 = unlimited):**")
            limit_response = await conv.get_response()
            iplimit = limit_response.raw_text.strip()
            
            try:
                int(days)
                int(iplimit)
            except ValueError:
                await event.respond("❌ Masa aktif dan limit IP harus berupa angka!")
                return
            
            confirm_buttons = [
                [Button.inline("✅ Ya, Buat Akun", b'confirm-zivpn-create'),
                 Button.inline("❌ Batal", b'cancel-zivpn-create')]
            ]
            
            confirm_msg = await conv.send_message(
                f"**Konfirmasi Pembuatan Akun ZiVPN:**\n\n"
                f"🌐 **Server:** {cleaned_server_name}\n"
                f"🔑 Password: `{password}`\n"
                f"📅 Masa aktif: `{days} hari`\n"
                f"🌐 Limit IP: `{iplimit}`\n\n"
                f"Apakah data sudah benar?",
                buttons=confirm_buttons
            )
            
            confirm_choice = await conv.wait_event(
                events.CallbackQuery(
                    sender.id,
                    pattern=b'confirm-zivpn-create|cancel-zivpn-create'
                ),
                timeout=60
            )
            
            await confirm_msg.edit(confirm_msg.text, buttons=None)
            
            choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
            
            if choice_data == 'cancel-zivpn-create':
                await event.respond("❌ Pembuatan akun dibatalkan.")
                return
            
            loading_msg = await event.respond("⏳ Membuat akun ZiVPN via API...")
            
            result = call_zivpn_create(server, password, days, iplimit)
            
            await loading_msg.delete()
            
            if result.get('success'):
                expired_date = datetime.datetime.now() + datetime.timedelta(days=int(days))
                
                account_data = {
                    'limit_ip': iplimit,
                    'expired': days,
                    'expired_date': expired_date.strftime("%Y-%m-%d"),
                    'server': cleaned_server_name,
                    'api_url': server['api_url'],
                    'created_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    'is_trial': False
                }
                
                save_account_to_json('zivpn', cleaned_server_name, password, account_data)
                
                header = create_header("✅ AKUN SSH BERHASIL DIBUAT")
                
                success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

┌─ **ACCOUNT DETAILS**
├─ **Username:** `{password}`
├─ **Password:** `{password}`
├─ **Limit IP:** `{iplimit}`
├─ **Expired:** `{days} hari`
└─ **Aktif hingga:** `{expired_date.strftime('%Y-%m-%d')}`

⏰ **Masa aktif:** `{expired_date.strftime('%Y-%m-%d')}`
🤖 **» @PeyxDev**
"""
                
                # Kirim pesan dengan tombol kembali ke menu
                await event.respond(success_msg, buttons=[[Button.inline("◀️ ‹ Kembali ke Menu ZiVPN ›", "zivpn")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal membuat akun:** {error_msg}")
            
    except asyncio.TimeoutError:
        await event.respond("⌛ Waktu habis. Silakan coba lagi.")
        return
    except Exception as e:
        await event.respond(f"❌ **Error:** {str(e)}")
    finally:
        processing_locks[user_id] = False

# ==================== HANDLER CREATE RANDOM ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn-create-random'))
async def zivpn_create_random(event):
    sender = await event.get_sender()
    user_id = str(sender.id)
    
    if not valid(user_id):
        return
    
    if user_id in processing_locks and processing_locks[user_id]:
        return
    
    processing_locks[user_id] = True
    
    try:
        await delete_previous_menu(sender.id)
        
        async with bot.conversation(event.chat_id) as conv:
            server = await select_zivpn_server(conv, sender, "random")
            if not server:
                await event.respond("❌ Proses dibatalkan.")
                return
            
            cleaned_server_name = clean_unicode_text(server['name'])
            await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            await conv.send_message("**📅 Masa aktif (hari):**")
            exp_response = await conv.get_response()
            days = exp_response.raw_text.strip()
            
            await conv.send_message("**🌐 Limit IP (0 = unlimited):**")
            limit_response = await conv.get_response()
            iplimit = limit_response.raw_text.strip()
            
            try:
                int(days)
                int(iplimit)
            except ValueError:
                await event.respond("❌ Masa aktif dan limit IP harus berupa angka!")
                return
            
            confirm_buttons = [
                [Button.inline("✅ Ya, Buat Random", b'confirm-zivpn-random'),
                 Button.inline("❌ Batal", b'cancel-zivpn-random')]
            ]
            
            confirm_msg = await conv.send_message(
                f"**Konfirmasi Pembuatan Akun Random:**\n\n"
                f"🌐 **Server:** {cleaned_server_name}\n"
                f"📅 Masa aktif: `{days} hari`\n"
                f"🌐 Limit IP: `{iplimit}`\n\n"
                f"Password akan digenerate secara otomatis.\n"
                f"Apakah data sudah benar?",
                buttons=confirm_buttons
            )
            
            confirm_choice = await conv.wait_event(
                events.CallbackQuery(
                    sender.id,
                    pattern=b'confirm-zivpn-random|cancel-zivpn-random'
                ),
                timeout=60
            )
            
            await confirm_msg.edit(confirm_msg.text, buttons=None)
            
            choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
            
            if choice_data == 'cancel-zivpn-random':
                await event.respond("❌ Pembuatan akun dibatalkan.")
                return
            
            loading_msg = await event.respond("⏳ Membuat akun random via API...")
            
            result = call_zivpn_create_random(server, days, iplimit)
            
            await loading_msg.delete()
            
            if result.get('success'):
                password = result.get('data', {}).get('password', 'unknown')
                expired_date = datetime.datetime.now() + datetime.timedelta(days=int(days))
                
                account_data = {
                    'limit_ip': iplimit,
                    'expired': days,
                    'expired_date': expired_date.strftime("%Y-%m-%d"),
                    'server': cleaned_server_name,
                    'api_url': server['api_url'],
                    'created_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    'is_trial': False
                }
                
                save_account_to_json('zivpn', cleaned_server_name, password, account_data)
                
                header = create_header("🎲 RANDOM ACCOUNT CREATED")
                
                success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Random account ZiVPN berhasil dibuat**

**🔑 Password:** `{password}`
**🌐 Limit IP:** `{iplimit}`
**📅 Expired:** `{days} hari`
**📅 Aktif hingga:** `{expired_date.strftime('%Y-%m-%d')}`

**🤖 » @PeyxDev**
"""
                
                await event.respond(success_msg, buttons=[[Button.inline("◀️ ‹ Kembali ke Menu ZiVPN ›", "zivpn")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal membuat akun random:** {error_msg}")
            
    except asyncio.TimeoutError:
        await event.respond("⌛ Waktu habis. Silakan coba lagi.")
        return
    except Exception as e:
        await event.respond(f"❌ **Error:** {str(e)}")
    finally:
        processing_locks[user_id] = False

# ==================== HANDLER TRIAL ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn-trial'))
async def zivpn_trial(event):
    sender = await event.get_sender()
    user_id = str(sender.id)
    
    if not valid(user_id):
        return
    
    if user_id in processing_locks and processing_locks[user_id]:
        return
    
    processing_locks[user_id] = True
    
    try:
        await delete_previous_menu(sender.id)
        
        async with bot.conversation(event.chat_id) as conv:
            server = await select_zivpn_server(conv, sender, "trial")
            if not server:
                await event.respond("❌ Proses dibatalkan.")
                return
            
            cleaned_server_name = clean_unicode_text(server['name'])
            await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            minutes_buttons = [
                [Button.inline("⏰ 30 Menit", b'zivpn-trial-30m'),
                 Button.inline("⏰ 60 Menit", b'zivpn-trial-60m')],
                [Button.inline("❌ Batal", b'cancel-zivpn-trial')]
            ]
            
            choice_msg = await conv.send_message(
                "**Pilih durasi trial:**",
                buttons=minutes_buttons
            )
            
            minute_choice = await conv.wait_event(
                events.CallbackQuery(
                    sender.id, 
                    pattern=b'zivpn-trial-30m|zivpn-trial-60m|cancel-zivpn-trial'
                ),
                timeout=60
            )
            
            await choice_msg.edit(choice_msg.text, buttons=None)
            
            choice_data = minute_choice.data.decode('utf-8') if isinstance(minute_choice.data, bytes) else minute_choice.data
            
            if choice_data == 'cancel-zivpn-trial':
                await event.respond("❌ Proses trial dibatalkan.")
                return
            
            duration_minutes = 30 if choice_data == 'zivpn-trial-30m' else 60
            duration_text = "30 menit" if duration_minutes == 30 else "60 menit"
            
            await event.respond(f"⏰ Durasi trial: {duration_text} dipilih")
            
            loading_msg = await event.respond("⏳ Membuat akun trial via API...")
            
            result = call_zivpn_trial(server, duration_minutes)
            
            await loading_msg.delete()
            
            if result.get('success'):
                password = result.get('data', {}).get('password', 'unknown')
                trial_expired_at = datetime.datetime.now() + datetime.timedelta(minutes=duration_minutes)
                
                account_data = {
                    'limit_ip': 1,
                    'expired': duration_minutes,
                    'expired_date': trial_expired_at.strftime("%Y-%m-%d %H:%M:%S"),
                    'server': cleaned_server_name,
                    'api_url': server['api_url'],
                    'created_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    'is_trial': True
                }
                
                save_account_to_json('zivpn', cleaned_server_name, password, account_data, is_trial=True)
                
                header = create_header("🎯 TRIAL ACCOUNT")
                
                success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Trial account ZiVPN berhasil dibuat**

**🔑 Password:** `{password}`
**⏰ Trial aktif hingga:** `{trial_expired_at.strftime("%Y-%m-%d %H:%M:%S")}`
**⏰ Durasi:** {duration_text}

**🤖 » @PeyxDev**
"""
                
                await event.respond(success_msg, buttons=[[Button.inline("◀️ ‹ Kembali ke Menu ZiVPN ›", "zivpn")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal membuat trial:** {error_msg}")
            
    except asyncio.TimeoutError:
        await event.respond("⌛ Waktu habis. Silakan coba lagi.")
        return
    except Exception as e:
        await event.respond(f"❌ **Error:** {str(e)}")
    finally:
        processing_locks[user_id] = False

# ==================== HANDLER DELETE ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn-delete'))
async def zivpn_delete(event):
    sender = await event.get_sender()
    user_id = str(sender.id)
    
    if not valid(user_id):
        return
    
    if user_id in processing_locks and processing_locks[user_id]:
        return
    
    processing_locks[user_id] = True
    
    try:
        await delete_previous_menu(sender.id)
        
        async with bot.conversation(event.chat_id) as conv:
            server = await select_zivpn_server(conv, sender, "delete")
            if not server:
                await event.respond("❌ Proses dibatalkan.")
                return
            
            cleaned_server_name = clean_unicode_text(server['name'])
            await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            await conv.send_message("**🔑 Masukkan password yang akan dihapus:**")
            user_response = await conv.get_response()
            password = user_response.raw_text.strip()
            
            confirm_buttons = [
                [Button.inline("✅ Ya, Hapus Akun", b'confirm-zivpn-delete'),
                 Button.inline("❌ Batal", b'cancel-zivpn-delete')]
            ]
            
            confirm_msg = await conv.send_message(
                f"**⚠️ KONFIRMASI PENGHAPUSAN AKUN ZIVPN**\n\n"
                f"🌐 **Server:** {cleaned_server_name}\n"
                f"🔑 Password: `{password}`\n\n"
                f"❌ **PERINGATAN:** Tindakan ini tidak dapat dibatalkan!\n"
                f"Apakah Anda yakin ingin menghapus akun ini?",
                buttons=confirm_buttons
            )
            
            confirm_choice = await conv.wait_event(
                events.CallbackQuery(
                    sender.id, 
                    pattern=b'confirm-zivpn-delete|cancel-zivpn-delete'
                ),
                timeout=60
            )
            
            await confirm_msg.edit(confirm_msg.text, buttons=None)
            
            choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
            
            if choice_data == 'cancel-zivpn-delete':
                await event.respond("❌ Proses penghapusan dibatalkan.")
                return
            
            loading_msg = await event.respond("⏳ Menghapus akun via API...")
            
            result = call_zivpn_delete(server, password)
            
            await loading_msg.delete()
            
            if result.get('success'):
                delete_account_from_json('zivpn', cleaned_server_name, password)
                
                header = create_header("🗑️ ACCOUNT DELETED")
                success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ User dengan password `{password}` berhasil dihapus**

**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
**🤖 » @PeyxDev**
"""
                
                await event.respond(success_msg, buttons=[[Button.inline("◀️ ‹ Kembali ke Menu ZiVPN ›", "zivpn")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal menghapus akun:** {error_msg}")
            
    except asyncio.TimeoutError:
        await event.respond("⌛ Waktu habis. Silakan coba lagi.")
        return
    except Exception as e:
        await event.respond(f"❌ **Error:** {str(e)}")
    finally:
        processing_locks[user_id] = False

# ==================== HANDLER RENEW ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn-renew'))
async def zivpn_renew(event):
    sender = await event.get_sender()
    user_id = str(sender.id)
    
    if not valid(user_id):
        return
    
    if user_id in processing_locks and processing_locks[user_id]:
        return
    
    processing_locks[user_id] = True
    
    try:
        await delete_previous_menu(sender.id)
        
        async with bot.conversation(event.chat_id) as conv:
            server = await select_zivpn_server(conv, sender, "renew")
            if not server:
                await event.respond("❌ Proses dibatalkan.")
                return
            
            cleaned_server_name = clean_unicode_text(server['name'])
            await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            await conv.send_message("**🔑 Masukkan password yang akan direnew:**")
            user_response = await conv.get_response()
            password = user_response.raw_text.strip()
            
            await conv.send_message("**📅 Tambahan masa aktif (hari):**")
            days_response = await conv.get_response()
            days = days_response.raw_text.strip()
            
            try:
                int(days)
            except ValueError:
                await event.respond("❌ Jumlah hari harus berupa angka!")
                return
            
            confirm_buttons = [
                [Button.inline("✅ Ya, Renew Akun", b'confirm-zivpn-renew'),
                 Button.inline("❌ Batal", b'cancel-zivpn-renew')]
            ]
            
            confirm_msg = await conv.send_message(
                f"**🔄 KONFIRMASI RENEW AKUN ZIVPN**\n\n"
                f"🌐 **Server:** {cleaned_server_name}\n"
                f"🔑 Password: `{password}`\n"
                f"📅 Tambahan masa aktif: {days} hari\n\n"
                f"Apakah data sudah benar?",
                buttons=confirm_buttons
            )
            
            confirm_choice = await conv.wait_event(
                events.CallbackQuery(
                    sender.id,
                    pattern=b'confirm-zivpn-renew|cancel-zivpn-renew'
                ),
                timeout=60
            )
            
            await confirm_msg.edit(confirm_msg.text, buttons=None)
            
            choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
            
            if choice_data == 'cancel-zivpn-renew':
                await event.respond("❌ Proses renew dibatalkan.")
                return
            
            loading_msg = await event.respond("⏳ Proses renew akun via API...")
            
            result = call_zivpn_renew(server, password, days)
            
            await loading_msg.delete()
            
            if result.get('success'):
                update_account_expiry('zivpn', cleaned_server_name, password, days)
                
                header = create_header("🔄 RENEW SUCCESS")
                
                success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Akun ZiVPN berhasil direnew**

**🔑 Password:** `{password}`
**📅 Tambahan masa aktif:** {days} hari

**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
**🤖 » @PeyxDev**
"""
                
                await event.respond(success_msg, buttons=[[Button.inline("◀️ ‹ Kembali ke Menu ZiVPN ›", "zivpn")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal renew akun:** {error_msg}")
            
    except asyncio.TimeoutError:
        await event.respond("⌛ Waktu habis. Silakan coba lagi.")
        return
    except Exception as e:
        await event.respond(f"❌ **Error:** {str(e)}")
    finally:
        processing_locks[user_id] = False

# ==================== HANDLER LIST ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn-list'))
async def zivpn_list(event):
    sender = await event.get_sender()
    user_id = str(sender.id)
    
    if not valid(user_id):
        return
    
    if user_id in processing_locks and processing_locks[user_id]:
        return
    
    processing_locks[user_id] = True
    
    try:
        await delete_previous_menu(sender.id)
        
        loading = await event.respond("⏳ Memuat semua user ZiVPN dari database...")
        result = get_all_zivpn_accounts()
        await loading.delete()
        
        header = create_header("👥 ALL ZIVPN USERS")
        
        response_msg = f"""
{header}

{result}

**🤖 » @PeyxDev**

"""
        
        await event.respond(response_msg, buttons=[[Button.inline("◀️ ‹ Kembali ke Menu ZiVPN ›", "zivpn")]])
    except Exception as e:
        await event.respond(f"❌ **Error:** {str(e)}")
    finally:
        processing_locks[user_id] = False

# ==================== HANDLER DETAIL ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn-detail'))
async def zivpn_detail(event):
    sender = await event.get_sender()
    user_id = str(sender.id)
    
    if not valid(user_id):
        return
    
    if user_id in processing_locks and processing_locks[user_id]:
        return
    
    processing_locks[user_id] = True
    
    try:
        await delete_previous_menu(sender.id)
        
        async with bot.conversation(event.chat_id) as conv:
            server = await select_zivpn_server(conv, sender, "detail")
            if not server:
                await event.respond("❌ Proses dibatalkan.")
                return
            
            cleaned_server_name = clean_unicode_text(server['name'])
            await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            await conv.send_message("**🔑 Masukkan password:**")
            user_response = await conv.get_response()
            password = user_response.raw_text.strip()
            
            loading_msg = await event.respond("⏳ Mengambil detail akun via API...")
            
            result = call_zivpn_detail(server, password)
            
            await loading_msg.delete()
            
            if result.get('success'):
                data = result.get('data', {})
                
                header = create_header("📊 ACCOUNT DETAILS")
                
                detail_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**🔑 Password:** `{data.get('password', password)}`
**🌐 Limit IP:** `{data.get('ip_limit', 0)}`
**📅 Expired:** `{data.get('expired', '-')}`
**📋 Status:** `{data.get('status', 'active')}`

**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
**🤖 » @PeyxDev**
"""
                
                await event.respond(detail_msg, buttons=[[Button.inline("◀️ ‹ Kembali ke Menu ZiVPN ›", "zivpn")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal mengambil detail:** {error_msg}")
            
    except asyncio.TimeoutError:
        await event.respond("⌛ Waktu habis. Silakan coba lagi.")
        return
    except Exception as e:
        await event.respond(f"❌ **Error:** {str(e)}")
    finally:
        processing_locks[user_id] = False

# ==================== MENU ZIVPN ====================
@bot.on(events.CallbackQuery(pattern=b'zivpn'))
async def zivpn_menu(event):
    sender = await event.get_sender()
    user_id = sender.id
    
    if not valid(str(user_id)):
        return
    
    # Cek apakah sedang dalam proses
    if str(user_id) in processing_locks and processing_locks[str(user_id)]:
        return
    
    # Hapus menu sebelumnya
    if user_id in last_menu_message:
        try:
            await last_menu_message[user_id].delete()
        except:
            pass
        finally:
            if user_id in last_menu_message:
                del last_menu_message[user_id]
    
    inline = [
        [Button.inline("🎯 TRIAL", "zivpn-trial"),
         Button.inline("✨ CREATE", "zivpn-create")],
        [Button.inline("🎲 RANDOM", "zivpn-create-random"),
         Button.inline("🔄 RENEW", "zivpn-renew")],
        [Button.inline("🗑️ DELETE", "zivpn-delete"),
         Button.inline("📊 DETAIL", "zivpn-detail")],
        [Button.inline("👥 LIST USER", "zivpn-list")],
        [Button.inline("◀️ ‹ Main Menu ›", "menu")]
    ]
    
    # Get server information
    try:
        z = requests.get("http://ip-api.com/json/?fields=country,region,city,timezone,isp", timeout=10).json()
        isp_info = clean_unicode_text(z.get('isp', 'Unknown'))
        country = clean_unicode_text(z.get('country', 'Unknown'))
        city = clean_unicode_text(z.get('city', 'Unknown'))
    except:
        isp_info = "Unknown"
        country = "Unknown"
        city = "Unknown"
    
    # Get ZiVPN user count dari akun.json
    zivpn_count = get_zivpn_count()
    zivpn_servers_count = len(get_zivpn_servers())
    
    msg = f"""
<b>🔥 ZIVPN MANAGER</b>

<b>🌐 Total Server: {zivpn_servers_count}</b>
<b>👥 Total Users: {zivpn_count}</b>
<b>• Status:</b> <code>🟢 Active</code>
<b>• Last Update:</b> <code>{datetime.datetime.now().strftime('%H:%M:%S')}</code>

<b>═════════════════════════</b>
<b>🔰 Pilih perintah untuk mengelola ZiVPN:</b>
"""
    
    try:
        try:
            message = await event.client.send_file(
                event.chat_id,
                MENU_IMAGE_URL,
                caption=msg,
                buttons=inline,
                parse_mode='html'
            )
            last_menu_message[user_id] = message
        except Exception as image_error:
            new_msg = await event.respond(msg, buttons=inline, parse_mode='html')
            last_menu_message[user_id] = new_msg
        
        try:
            await event.delete()
        except:
            pass
            
    except Exception as e:
        print(f"Error loading menu: {e}")

print("✅ ZiVPN Module Loaded Successfully")