from private import *
import asyncio
import subprocess
import requests
import datetime
import re
import string
import random
import json
import os
from telethon import Button, events

# ==================== FUNGSI CLEAN UNICODE ====================
def clean_unicode_text(text):
    """Membersihkan teks dari karakter unicode yang bermasalah"""
    if not isinstance(text, str):
        return str(text)
    
    # Ganti karakter ð®ð© dengan 🇮🇩
    text = text.replace('ð®ð©', '🇮🇩')
    text = text.replace('ð®ðª', '🇺🇸')
    text = text.replace('ð®ðº', '🇸🇬')
    text = text.replace('ð®ð»', '🇲🇾')
    
    return text

# ==================== LOAD SERVERS FROM menu.py ====================
try:
    from menu import SERVERS, reload_servers
    print(f"✅ SSH: Loaded {len(SERVERS)} servers from menu.py")
except ImportError:
    print("⚠️ SSH: menu.py not found, using direct load")
    import json
    import os
    
    def load_servers_directly():
        """Load servers langsung dari server.json"""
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
                    
                    print(f"✅ SSH: Loaded {len(cleaned_servers)} servers directly from server.json")
                    return cleaned_servers
            else:
                print("⚠️ SSH: server.json not found, using default")
                return {
                    "server1": {
                        "name": "🇮🇩 Default Server",
                        "api_url": "http://cloud.peyx.site:5888",
                        "auth_key": "083280272aa960f208f71fdc439db624"
                    }
                }
        except Exception as e:
            print(f"❌ SSH: Error loading servers: {e}")
            return {}
    
    SERVERS = load_servers_directly()
    
    def reload_servers():
        """Refresh servers"""
        global SERVERS
        SERVERS = load_servers_directly()
        return SERVERS

def get_global_server_by_id(server_id):
    """Get server by ID"""
    return SERVERS.get(server_id)

# ==================== FUNGSI AKUN.JSON ====================
def save_account_to_json(service_type, server_name, username, data, is_trial=False):
    """
    Menyimpan data akun ke dalam akun.json
    """
    try:
        # Path ke file akun.json
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        # Baca data yang sudah ada
        if os.path.exists(json_path):
            with open(json_path, 'r', encoding='utf-8') as f:
                try:
                    accounts = json.load(f)
                except json.JSONDecodeError:
                    accounts = {}
        else:
            accounts = {}
        
        # Buat struktur data jika belum ada
        if 'services' not in accounts:
            accounts['services'] = {}
        
        if service_type not in accounts['services']:
            accounts['services'][service_type] = {}
        
        # Clean server name sebelum menyimpan
        cleaned_server_name = clean_unicode_text(server_name)
        
        if cleaned_server_name not in accounts['services'][service_type]:
            accounts['services'][service_type][cleaned_server_name] = {}
        
        # Tambahkan timestamp created_at jika belum ada
        if 'created_at' not in data:
            data['created_at'] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        
        # Untuk akun trial, hitung expired_date yang tepat (dalam menit)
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
            # Untuk akun reguler (dalam hari)
            if 'expired' in data and 'expired_date' not in data:
                try:
                    exp_days = int(data['expired'])
                    expired_date = datetime.datetime.now() + datetime.timedelta(days=exp_days)
                    data['expired_date'] = expired_date.strftime("%Y-%m-%d")
                except:
                    data['expired_date'] = "N/A"
        
        # Tambahkan akun baru
        account_data = {
            'username': username,
            'data': data,
            'saved_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        }
        
        accounts['services'][service_type][cleaned_server_name][username] = account_data
        
        # Simpan ke file
        with open(json_path, 'w', encoding='utf-8') as f:
            json.dump(accounts, f, indent=4, ensure_ascii=False)
        
        return True
    except Exception as e:
        print(f"❌ Error saving to akun.json: {e}")
        return False

def delete_account_from_json(service_type, server_name, username):
    """
    Menghapus data akun dari akun.json
    """
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            return True
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        # Clean server name sebelum menghapus
        cleaned_server_name = clean_unicode_text(server_name)
        
        # Hapus akun jika ada
        if ('services' in accounts and 
            service_type in accounts['services'] and 
            cleaned_server_name in accounts['services'][service_type] and 
            username in accounts['services'][service_type][cleaned_server_name]):
            
            del accounts['services'][service_type][cleaned_server_name][username]
            
            # Hapus server jika kosong
            if not accounts['services'][service_type][cleaned_server_name]:
                del accounts['services'][service_type][cleaned_server_name]
            
            # Hapus service jika kosong
            if not accounts['services'][service_type]:
                del accounts['services'][service_type]
            
            # Simpan perubahan
            with open(json_path, 'w', encoding='utf-8') as f:
                json.dump(accounts, f, indent=4, ensure_ascii=False)
            
            return True
        
        return False
    except Exception as e:
        print(f"❌ Error deleting from akun.json: {e}")
        return False

def update_account_expiry_in_json(service_type, server_name, username, new_expiry_days):
    """
    Memperbarui masa aktif akun di akun.json setelah renew (tanpa limit IP)
    """
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            return False
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        cleaned_server_name = clean_unicode_text(server_name)
        
        if ('services' in accounts and 
            service_type in accounts['services'] and 
            cleaned_server_name in accounts['services'][service_type] and 
            username in accounts['services'][service_type][cleaned_server_name]):
            
            account = accounts['services'][service_type][cleaned_server_name][username]
            
            # Update expired days
            account['data']['expired'] = str(new_expiry_days)
            
            # Calculate new expired date
            try:
                exp_days = int(new_expiry_days)
                expired_date = datetime.datetime.now() + datetime.timedelta(days=exp_days)
                account['data']['expired_date'] = expired_date.strftime("%Y-%m-%d")
            except:
                account['data']['expired_date'] = "N/A"
            
            # Update last modified timestamp
            account['data']['last_renewed'] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            
            with open(json_path, 'w', encoding='utf-8') as f:
                json.dump(accounts, f, indent=4, ensure_ascii=False)
            
            return True
        
        return False
    except Exception as e:
        print(f"❌ Error updating account in akun.json: {e}")
        return False

def get_account_count_from_json():
    """
    Mendapatkan jumlah total akun dari semua services
    """
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            return 0
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        total_count = 0
        if 'services' in accounts:
            for service_type in accounts['services']:
                for server_name in accounts['services'][service_type]:
                    total_count += len(accounts['services'][service_type][server_name])
        
        return total_count
    except Exception as e:
        print(f"❌ Error reading akun.json: {e}")
        return 0

def get_ssh_count_from_json():
    """
    Mendapatkan jumlah akun SSH dari akun.json
    """
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            return 0
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        ssh_count = 0
        if 'services' in accounts and 'ssh' in accounts['services']:
            for server_name in accounts['services']['ssh']:
                ssh_count += len(accounts['services']['ssh'][server_name])
        
        return ssh_count
    except Exception as e:
        print(f"❌ Error reading SSH count from akun.json: {e}")
        return 0

def get_all_ssh_accounts_from_json():
    """
    Mendapatkan semua akun SSH dari akun.json dengan format rapi
    """
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            return "📭 Tidak ada data akun SSH"
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        if 'services' not in accounts or 'ssh' not in accounts['services']:
            return "📭 Tidak ada data akun SSH"
        
        ssh_accounts = accounts['services']['ssh']
        
        if not ssh_accounts:
            return "📭 Tidak ada data akun SSH"
        
        result = "📋 **DAFTAR AKUN SSH**\n"
        result += "═" * 20 + "\n\n"
        
        server_count = 0
        total_accounts = 0
        
        for server_name, server_accounts in ssh_accounts.items():
            if server_accounts:
                server_count += 1
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(server_name)
                result += f"🌐 **Server:** {cleaned_server_name}\n"
                result += "─" * 20 + "\n"
                
                account_list = []
                for username, account_data in server_accounts.items():
                    total_accounts += 1
                    data = account_data.get('data', {})
                    
                    account_info = f"  👤 **Username:** `{username}`"
                    if data.get('is_trial'):
                        account_info += f" 🎯 **(TRIAL)**"
                    account_info += f"\n"
                    
                    if 'limit_ip' in data:
                        account_info += f"  🌐 **Limit IP:** {data['limit_ip']}\n"
                    if 'created_at' in data:
                        account_info += f"  📅 **Dibuat:** {data['created_at'][:10]}\n"
                    if 'expired_date' in data:
                        account_info += f"  ⏰ **Expired:** {data['expired_date']}\n"
                    
                    account_list.append(account_info)
                
                result += "\n".join(account_list)
                result += "\n" + "─" * 20 + "\n\n"
        
        result += f"📊 **STATISTIK:** {total_accounts} akun di {server_count} server\n"
        result += f"⏰ **Update:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}"
        
        return result
        
    except Exception as e:
        return f"❌ Error membaca data: {str(e)}"

# ==================== FUNGSI AUTO-DELETE EXPIRED ====================
async def auto_delete_expired_accounts():
    """
    Fungsi untuk menghapus akun yang sudah expired secara otomatis
    Berjalan setiap jam
    """
    try:
        print(f"🔄 [{datetime.datetime.now().strftime('%H:%M:%S')}] Memeriksa akun expired...")
        
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            print("📭 File akun.json tidak ditemukan")
            return 0
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        if 'services' not in accounts:
            print("📭 Tidak ada data services di akun.json")
            return 0
        
        current_time = datetime.datetime.now()
        deleted_count = 0
        deleted_details = []
        
        for service_type in list(accounts['services'].keys()):
            for server_name in list(accounts['services'][service_type].keys()):
                accounts_to_delete = []
                
                for username, account_data in accounts['services'][service_type][server_name].items():
                    data = account_data.get('data', {})
                    expired_date_str = data.get('expired_date')
                    
                    if expired_date_str:
                        try:
                            # Parse tanggal expired
                            if ' ' in expired_date_str:  # Format dengan jam:menit:detik
                                expired_date = datetime.datetime.strptime(expired_date_str, "%Y-%m-%d %H:%M:%S")
                            else:  # Format hanya tanggal
                                expired_date = datetime.datetime.strptime(expired_date_str + " 23:59:59", "%Y-%m-%d %H:%M:%S")
                            
                            if current_time > expired_date:
                                accounts_to_delete.append(username)
                                print(f"⚠️ Akun expired ditemukan: {username} ({service_type}) - Expired: {expired_date_str}")
                                
                        except Exception as e:
                            print(f"❌ Error parsing date for {username}: {e}")
                            continue
                
                # Hapus akun yang sudah expired
                for username in accounts_to_delete:
                    try:
                        # Cari server yang sesuai
                        server_found = None
                        for server_id, server_info in SERVERS.items():
                            if clean_unicode_text(server_info.get('name', '')) == server_name:
                                server_found = server_info
                                break
                        
                        if server_found:
                            # Panggil API untuk menghapus akun dari server
                            api_result = None
                            if service_type == 'ssh':
                                api_result = call_api_delete_ssh(server_found, username)
                            elif service_type == 'vmess':
                                api_result = {"status": "success", "message": "VMESS deletion simulated"}
                            elif service_type == 'vless':
                                api_result = {"status": "success", "message": "VLESS deletion simulated"}
                            elif service_type == 'trojan':
                                api_result = {"status": "success", "message": "TROJAN deletion simulated"}
                            else:
                                api_result = {"status": "success", "message": f"Service {service_type} deletion simulated"}
                            
                            if api_result and api_result.get('status') == 'success':
                                # Hapus dari akun.json
                                del accounts['services'][service_type][server_name][username]
                                deleted_count += 1
                                
                                # Simpan detail
                                deleted_details.append({
                                    'username': username,
                                    'service': service_type,
                                    'server': server_name,
                                    'expired_date': account_data.get('data', {}).get('expired_date', 'N/A')
                                })
                                
                                print(f"✅ Deleted expired account: {username} ({service_type})")
                            else:
                                error_msg = api_result.get('message') if api_result else "API call failed"
                                print(f"❌ Failed to delete {username} via API: {error_msg}")
                    
                    except Exception as e:
                        print(f"❌ Error processing deletion for {username}: {e}")
        
        # Hapus struktur yang kosong
        for service_type in list(accounts['services'].keys()):
            for server_name in list(accounts['services'][service_type].keys()):
                if not accounts['services'][service_type][server_name]:
                    del accounts['services'][service_type][server_name]
            
            if not accounts['services'][service_type]:
                del accounts['services'][service_type]
        
        # Simpan perubahan jika ada akun yang dihapus
        if deleted_count > 0:
            with open(json_path, 'w', encoding='utf-8') as f:
                json.dump(accounts, f, indent=4, ensure_ascii=False)
            
            print(f"✅ Auto-delete completed: {deleted_count} accounts deleted")
            
            # Kirim notifikasi ke admin (opsional)
            if deleted_details:
                await send_auto_delete_notification(deleted_count, deleted_details)
        else:
            print("✅ No expired accounts found for auto-delete")
        
        return deleted_count
        
    except Exception as e:
        print(f"❌ Error in auto_delete_expired_accounts: {e}")
        return 0

async def send_auto_delete_notification(deleted_count, deleted_details):
    """
    Kirim notifikasi hasil auto-delete ke admin
    """
    try:
        # Ganti dengan chat ID admin yang sesuai
        ADMIN_CHAT_ID = [123456789]  # Contoh: ganti dengan ID Telegram admin
        
        notification = f"""
🔄 **AUTO-DELETE REPORT** 🗑️

📊 **SUMMARY:**
• Total Akun Dihapus: {deleted_count}
• Waktu: {datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")}

📋 **DETAIL PENGHAPUSAN:**"""
        
        for detail in deleted_details[:5]:  # Batasi 5 detail pertama
            trial_mark = " 🎯" if detail.get('is_trial', False) else ""
            notification += f"""
  └─ 👤 `{detail['username']}`{trial_mark}
     ├─ 📡 Service: {detail['service'].upper()}
     ├─ 🌐 Server: {detail['server']}
     └─ ⏰ Expired: {detail['expired_date']}"""
        
        if len(deleted_details) > 5:
            notification += f"\n\n...dan {len(deleted_details) - 5} akun lainnya"
        
        notification += "\n\n🤖 **System Auto-Delete (berjalan setiap jam)**"
        
        # Kirim ke admin
        for admin_id in ADMIN_CHAT_ID:
            try:
                await bot.send_message(admin_id, notification)
                print(f"✅ Notification sent to admin {admin_id}")
            except Exception as e:
                print(f"❌ Failed to send notification to admin {admin_id}: {e}")
                
    except Exception as e:
        print(f"❌ Error sending auto-delete notification: {e}")

# ==================== TASK BACKGROUND AUTO-DELETE ====================
async def background_auto_delete():
    """
    Task background untuk menjalankan auto-delete setiap jam
    """
    while True:
        try:
            # Jalankan auto-delete
            await auto_delete_expired_accounts()
        except Exception as e:
            print(f"❌ Error in background_auto_delete: {e}")
        
        # Tunggu 1 jam (3600 detik) sebelum menjalankan lagi
        await asyncio.sleep(3600)

# ==================== START BACKGROUND TASK ====================
# Jalankan task background saat module dimuat
import asyncio
try:
    # Cek jika sudah ada event loop
    loop = asyncio.get_event_loop()
    if loop.is_running():
        # Jika loop sudah berjalan, buat task
        asyncio.create_task(background_auto_delete())
        print("✅ Background auto-delete task started (runs every hour)")
    else:
        # Jika loop belum berjalan, jalankan di thread terpisah
        import threading
        def run_auto_delete():
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            loop.run_until_complete(background_auto_delete())
        
        thread = threading.Thread(target=run_auto_delete, daemon=True)
        thread.start()
        print("✅ Background auto-delete thread started (runs every hour)")
except Exception as e:
    print(f"❌ Failed to start background auto-delete task: {e}")

# ==================== SIMPAN PESAN MENU TERAKHIR ====================
last_menu_message = {}

async def animate_loading(message, text):
    """Animasi loading dengan titik-titik bergerak"""
    dots = ["⏳" + text + ".", "⏳" + text + "..", "⏳" + text + "..."]
    for dot in dots:
        try:
            await message.edit(dot)
        except:
            return
        await asyncio.sleep(0.5)
    return message

async def delete_previous_menu(user_id):
    """Hapus pesan menu sebelumnya"""
    if user_id in last_menu_message:
        try:
            await last_menu_message[user_id].delete()
            del last_menu_message[user_id]
        except:
            pass

def create_header(title):
    """Membuat header yang konsisten"""
    border = "━" * 20
    return f"{border}\n**{title}**\n{border}"

# ==================== FUNGSI API CALL ====================
def call_api_create_ssh(server, user, password, exp, iplimit):
    """Memanggil API untuk membuat akun SSH"""
    try:
        api_url = f"{server['api_url']}/createssh"
        params = {
            'user': user,
            'password': password,
            'exp': exp,
            'iplimit': iplimit,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_trial_ssh(server, username, duration_minutes):
    """Memanggil API untuk trial SSH"""
    try:
        api_url = f"{server['api_url']}/trialssh"
        params = {
            'user': username,
            'exp': duration_minutes,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_renew_ssh(server, user, days, iplimit=""):
    """Memanggil API untuk renew SSH (dengan atau tanpa limit IP)"""
    try:
        api_url = f"{server['api_url']}/renewssh"
        params = {
            'user': user,
            'exp': days,
            'iplimit': iplimit,  # Default kosong untuk kompatibilitas
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_delete_ssh(server, user):
    """Memanggil API untuk delete SSH"""
    try:
        api_url = f"{server['api_url']}/deletessh"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_lock_ssh(server, user):
    """Memanggil API untuk lock SSH"""
    try:
        api_url = f"{server['api_url']}/lockssh"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_unlock_ssh(server, user):
    """Memanggil API untuk unlock SSH"""
    try:
        api_url = f"{server['api_url']}/unlockssh"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_limit_ssh(server, user, iplimit):
    """Memanggil API untuk ganti limit IP SSH"""
    try:
        api_url = f"{server['api_url']}/limitssh"
        params = {
            'user': user,
            'iplimit': iplimit,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_recover_ssh(server, user):
    """Memanggil API untuk recover SSH"""
    try:
        api_url = f"{server['api_url']}/recoverssh"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_show_ssh(server):
    """Memanggil API untuk show all SSH users"""
    try:
        api_url = f"{server['api_url']}/showssh"
        params = {
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_login_ssh(server):
    """Memanggil API untuk cek login SSH"""
    try:
        api_url = f"{server['api_url']}/loginssh"
        params = {
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

async def select_server(conv, sender, action_name):
    """Fungsi untuk memilih server"""
    server_buttons = []
    for server_id, server_info in SERVERS.items():
        # Clean server name untuk tombol
        cleaned_name = clean_unicode_text(server_info["name"])
        server_buttons.append([Button.inline(cleaned_name, f"server-{server_id}-{action_name}")])
    server_buttons.append([Button.inline("❌ Batal", f'cancel-{action_name}')])
    
    server_msg = await conv.send_message(
        f"**🌐 Pilih Server untuk {action_name}:**",
        buttons=server_buttons
    )
    
    server_choice = await conv.wait_event(
        events.CallbackQuery(
            sender.id, 
            pattern=f'^server-.+-{action_name}$|^cancel-{action_name}$'
        ),
        timeout=60
    )
    
    await server_msg.edit(server_msg.text, buttons=None)
    
    # Decode data untuk pemeriksaan
    choice_data = server_choice.data.decode('utf-8') if isinstance(server_choice.data, bytes) else server_choice.data
    
    if choice_data.startswith('cancel'):
        return None
    
    # Extract server ID
    server_id = choice_data.split('-')[1]
    selected_server = SERVERS[server_id]
    return selected_server

# ==================== RENEW SSH ====================
# ==================== RENEW SSH ====================
@bot.on(events.CallbackQuery(pattern=b'recov-ssh'))
async def renew_ssh(event):
    async def renew_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "renew-ssh")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                # Input username
                await conv.send_message("**👤 Masukkan username yang akan direnew:**")
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Input masa aktif baru
                await conv.send_message("**📅 Masukkan jumlah hari tambahan masa aktif:**")
                days_response = await conv.get_response()
                days = days_response.raw_text.strip()
                
                # Validasi input angka
                try:
                    int(days)
                except ValueError:
                    await event.respond("❌ Jumlah hari harus berupa angka!")
                    return
                
                # Konfirmasi
                confirm_text = f"""
**🔄 KONFIRMASI RENEW AKUN SSH**

🌐 **Server:** {cleaned_server_name}
👤 **Username:** `{username}`
📅 **Tambahan masa aktif:** {days} hari

Apakah data sudah benar?
"""
                
                confirm_buttons = [
                    [Button.inline("✅ Ya, Renew Akun", b'confirm-renew-ssh'),
                     Button.inline("❌ Batal", b'cancel-renew-ssh')]
                ]
                
                confirm_msg = await conv.send_message(confirm_text, buttons=confirm_buttons)
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id,
                        pattern=b'confirm-renew-ssh|cancel-renew-ssh'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-renew-ssh':
                    await event.respond("❌ Proses renew dibatalkan.")
                    return
                
                # Panggil API untuk renew SSH
                loading_msg = await event.respond("⏳ Proses renew akun via API...")
                
                # Panggil API dengan 3 parameter saja (tanpa limit IP)
                result = call_api_renew_ssh(selected_server, username, days)
                
                await loading_msg.delete()
                await delete_previous_menu(sender.id)
                
                if result.get('status') == 'success':
                    # Update data di akun.json (tanpa parameter new_limit)
                    update_result = update_account_expiry_in_json('ssh', cleaned_server_name, username, days)
                    
                    if not update_result:
                        print(f"⚠️ Gagal mengupdate akun {username} di akun.json")
                    
                    header = create_header("🔄 RENEW SUCCESS")
                    
                    success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Akun SSH berhasil direnew**

**👤 Username:** `{username}`
**📅 Tambahan masa aktif:** {days} hari

**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
**🤖 » @PeyxDev**
"""
                    
                    await event.respond(success_msg, buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal renew akun:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await renew_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== LOCK SSH ====================
@bot.on(events.CallbackQuery(pattern=b'lock-ssh'))
async def lock_ssh(event):
    async def lock_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "lock-ssh")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                # Input username
                await conv.send_message("**👤 Masukkan username yang akan dikunci:**")
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Konfirmasi
                confirm_buttons = [
                    [Button.inline("🔒 Ya, Kunci Akun", b'confirm-lock-ssh'),
                     Button.inline("❌ Batal", b'cancel-lock-ssh')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**⚠️ KONFIRMASI PENGUNCIAN AKUN SSH**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 **Username:** `{username}`\n\n"
                    f"**PERINGATAN:** Akun tidak dapat digunakan saat dikunci!\n"
                    f"Apakah Anda yakin ingin mengunci akun ini?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id,
                        pattern=b'confirm-lock-ssh|cancel-lock-ssh'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-lock-ssh':
                    await event.respond("❌ Proses penguncian dibatalkan.")
                    return
                
                # Panggil API untuk lock SSH
                loading_msg = await event.respond("⏳ Mengunci akun via API...")
                
                result = call_api_lock_ssh(selected_server, username)
                
                await loading_msg.delete()
                await delete_previous_menu(sender.id)
                
                if result.get('status') == 'success':
                    header = create_header("🔒 ACCOUNT LOCKED")
                    
                    success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Akun SSH berhasil dikunci**

**👤 Username:** `{username}`
**📋 Status:** 🔒 Locked
**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
**🤖 » @PeyxDev**
"""
                    await event.respond(success_msg, buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal mengunci akun:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await lock_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== UNLOCK SSH ====================
@bot.on(events.CallbackQuery(pattern=b'unlock-ssh'))
async def unlock_ssh(event):
    async def unlock_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "unlock-ssh")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                # Input username
                await conv.send_message("**👤 Masukkan username yang akan dibuka kuncinya:**")
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Konfirmasi
                confirm_buttons = [
                    [Button.inline("🔓 Ya, Buka Kunci", b'confirm-unlock-ssh'),
                     Button.inline("❌ Batal", b'cancel-unlock-ssh')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**✅ KONFIRMASI PEMBUKAAN KUNCI AKUN SSH**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 **Username:** `{username}`\n\n"
                    f"Apakah Anda yakin ingin membuka kunci akun ini?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id,
                        pattern=b'confirm-unlock-ssh|cancel-unlock-ssh'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-unlock-ssh':
                    await event.respond("❌ Proses pembukaan kunci dibatalkan.")
                    return
                
                # Panggil API untuk unlock SSH
                loading_msg = await event.respond("⏳ Membuka kunci akun via API...")
                
                result = call_api_unlock_ssh(selected_server, username)
                
                await loading_msg.delete()
                await delete_previous_menu(sender.id)
                
                if result.get('status') == 'success':
                    header = create_header("🔓 ACCOUNT UNLOCKED")
                    
                    success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Akun SSH berhasil dibuka kuncinya**

**👤 Username:** `{username}`
**📋 Status:** ✅ Active
**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
**🤖 » @PeyxDev**
"""
                    await event.respond(success_msg, buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal membuka kunci akun:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await unlock_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== LIMIT IP SSH ====================
@bot.on(events.CallbackQuery(pattern=b'limit-ssh'))
async def limit_ssh(event):
    async def limit_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "limit-ssh")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                # Input username
                await conv.send_message("**👤 Masukkan username yang akan diubah limit IP-nya:**")
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Input limit IP baru
                await conv.send_message("**🌐 Masukkan limit IP baru (angka):**")
                limit_response = await conv.get_response()
                new_limit = limit_response.raw_text.strip()
                
                # Validasi input angka
                try:
                    int(new_limit)
                except ValueError:
                    await event.respond("❌ Limit IP harus berupa angka!")
                    return
                
                # Konfirmasi
                confirm_buttons = [
                    [Button.inline("✅ Ya, Ubah Limit IP", b'confirm-limit-ssh'),
                     Button.inline("❌ Batal", b'cancel-limit-ssh')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**⚙️ KONFIRMASI PERUBAHAN LIMIT IP**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 **Username:** `{username}`\n"
                    f"🌐 **Limit IP baru:** {new_limit}\n\n"
                    f"Apakah data sudah benar?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id,
                        pattern=b'confirm-limit-ssh|cancel-limit-ssh'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-limit-ssh':
                    await event.respond("❌ Proses perubahan limit IP dibatalkan.")
                    return
                
                # Panggil API untuk ubah limit IP
                loading_msg = await event.respond("⏳ Mengubah limit IP via API...")
                
                result = call_api_limit_ssh(selected_server, username, new_limit)
                
                await loading_msg.delete()
                await delete_previous_menu(sender.id)
                
                if result.get('status') == 'success':
                    # Update data di akun.json
                    try:
                        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
                        if os.path.exists(json_path):
                            with open(json_path, 'r', encoding='utf-8') as f:
                                accounts = json.load(f)
                            
                            cleaned_server_name = clean_unicode_text(selected_server['name'])
                            
                            if ('services' in accounts and 
                                'ssh' in accounts['services'] and 
                                cleaned_server_name in accounts['services']['ssh'] and 
                                username in accounts['services']['ssh'][cleaned_server_name]):
                                
                                accounts['services']['ssh'][cleaned_server_name][username]['data']['limit_ip'] = new_limit
                                accounts['services']['ssh'][cleaned_server_name][username]['data']['last_modified'] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                                
                                with open(json_path, 'w', encoding='utf-8') as f:
                                    json.dump(accounts, f, indent=4, ensure_ascii=False)
                    except Exception as json_error:
                        print(f"⚠️ Gagal update akun.json: {json_error}")
                    
                    header = create_header("⚙️ LIMIT IP UPDATED")
                    
                    success_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Limit IP berhasil diubah**

**👤 Username:** `{username}`
**🌐 Limit IP baru:** {new_limit}
**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
**🤖 » @PeyxDev**
"""
                    await event.respond(success_msg, buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal mengubah limit IP:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await limit_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== LOGIN CHECK SSH ====================
@bot.on(events.CallbackQuery(pattern=b'login-ssh'))
async def login_ssh(event):
    async def login_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "login-check")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                # Panggil API untuk cek login
                loading_msg = await event.respond("⏳ Memeriksa status login server via API...")
                
                result = call_api_login_ssh(selected_server)
                
                await loading_msg.delete()
                await delete_previous_menu(sender.id)
                
                if result.get('status') == 'success':
                    header = create_header("🔍 LOGIN STATUS")
                    
                    status_data = result.get('data', {})
                    
                    status_msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Status Login Server**

**📊 Informasi:**
"""
                    
                    for key, value in status_data.items():
                        cleaned_key = clean_unicode_text(str(key))
                        cleaned_value = clean_unicode_text(str(value))
                        status_msg += f"• **{cleaned_key}:** {cleaned_value}\n"
                    
                    status_msg += f"\n**⏰ Waktu:** {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}"
                    status_msg += f"\n**🤖 » @PeyxDev**"
                    
                    await event.respond(status_msg, buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal memeriksa status login:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await login_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)


# ==================== HANDLER TRIAL SSH ====================
@bot.on(events.CallbackQuery(pattern=b'trial-ssh'))
async def trial_ssh(event):
    async def trial_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "trial-ssh")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                # Minta input username
                username_msg = await conv.send_message(
                    "**📝 Masukkan username untuk akun trial:**"
                )
                
                username_response = await conv.wait_event(
                    events.NewMessage(incoming=True, from_users=sender.id),
                    timeout=60
                )
                username = username_response.text.strip()
                
                if not username:
                    username = f"trial{random.randint(1000, 9999)}"
                    await event.respond(f"**👤 Username auto-generate:** `{username}`")
                else:
                    await event.respond(f"**👤 Username:** `{username}`")
                
                # Tombol pilihan menit
                minutes_buttons = [
                    [Button.inline("⏰ 30 Menit", b'trial-30m'),
                     Button.inline("⏰ 60 Menit", b'trial-60m')],
                    [Button.inline("❌ Batal", b'cancel-trial-duration')]
                ]
                
                choice_msg = await conv.send_message(
                    "**Pilih durasi trial:**",
                    buttons=minutes_buttons
                )
                
                minute_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'trial-30m|trial-60m|cancel-trial-duration'
                    ),
                    timeout=60
                )
                
                await choice_msg.edit(choice_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = minute_choice.data.decode('utf-8') if isinstance(minute_choice.data, bytes) else minute_choice.data
                
                if choice_data == 'cancel-trial-duration':
                    await event.respond("❌ Proses trial dibatalkan.")
                    return
                
                # Tentukan menit berdasarkan pilihan
                if choice_data == 'trial-30m':
                    exp = "30"
                    duration_minutes = 30
                    duration_text = "30 menit"
                else:
                    exp = "60"
                    duration_minutes = 60
                    duration_text = "60 menit"
                
                await event.respond(f"⏰ Durasi trial: {duration_text} dipilih")
        
                # Panggil API untuk trial
                loading_msg = await event.respond("⏳ Proses create trial via API...")
                
                result = call_api_trial_ssh(selected_server, username, exp)
                
                await loading_msg.delete()
                await delete_previous_menu(sender.id)
                
                if result.get('status') == 'success':
                    # SIMPAN KE AKUN.JSON untuk akun trial
                    trial_expired_at = datetime.datetime.now() + datetime.timedelta(minutes=duration_minutes)
                    
                    account_data = {
                        'password': result.get('data', {}).get('password', ''),
                        'expired': exp,  # Dalam menit
                        'expired_date': trial_expired_at.strftime("%Y-%m-%d %H:%M:%S"),
                        'server': cleaned_server_name,
                        'api_url': selected_server['api_url'],
                        'created_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                        'is_trial': True
                    }
                    
                    save_result = save_account_to_json('ssh', cleaned_server_name, username, account_data, is_trial=True)
                    
                    if not save_result:
                        print(f"⚠️ Gagal menyimpan akun trial {username} ke akun.json")
                    
                    header = create_header("🎯 SSH TRIAL ACCOUNT")
                    
                    msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Trial account SSH berhasil dibuat**
**👤 Username:** `{username}`
**🔑 Password:** `pxstore`
**⏰ Trial aktif hingga:** {trial_expired_at.strftime("%Y-%m-%d %H:%M:%S")}
**⏰ Durasi:** {duration_text}

**✅ Akun trial telah disimpan ke database**
**🤖 » @PeyxDev**
"""
                    await event.respond(msg, buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal membuat trial:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu pemilihan habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ Error: {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await trial_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== CREATE SSH ====================
@bot.on(events.CallbackQuery(pattern=b'create-ssh'))
async def create_ssh(event):
    chat = event.chat_id
    sender = await event.get_sender()
    
    try:
        async with bot.conversation(chat) as conv:
            # Pilih server
            selected_server = await select_server(conv, sender, "create-ssh")
            if not selected_server:
                await event.respond("❌ Proses dibatalkan.")
                return
            
            # Clean server name untuk display
            cleaned_server_name = clean_unicode_text(selected_server['name'])
            await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            # Input username
            await conv.send_message('**Username:**')
            user_response = await conv.get_response()
            user = user_response.raw_text.strip()
            
            # Pilihan password
            buttons = [
                [Button.inline("Random Password", b'random-pw-ssh')],
                [Button.inline("Custom Password", b'custom-pw-ssh')],
                [Button.inline("❌ Batal", b'cancel-pw-ssh')]
            ]
            
            choice_msg = await conv.send_message(
                f"Username **{user}** diterima.\n\nPilih jenis password:",
                buttons=buttons
            )
            
            try:
                pw_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'random-pw-ssh|custom-pw-ssh|cancel-pw-ssh'
                    ),
                    timeout=60
                )
                
                await choice_msg.edit(choice_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = pw_choice.data.decode('utf-8') if isinstance(pw_choice.data, bytes) else pw_choice.data
                
                if choice_data == 'cancel-pw-ssh':
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                if choice_data == 'random-pw-ssh':
                    characters = string.ascii_letters + string.digits
                    pw = ''.join(random.choice(characters) for i in range(10))
                    await event.respond(f"Password acak dipilih: `{pw}`")
                else:
                    await event.respond("📝 Masukkan password custom:")
                    pw_response = await conv.get_response()
                    pw = pw_response.raw_text.strip()
                    await event.respond(f"Password custom `{pw}` diterima.")
                
                # Input tambahan
                await conv.send_message("**Limit IP:**")
                pw1_response = await conv.get_response()
                pw1 = pw1_response.raw_text.strip()
                
                await conv.send_message("**Expired (hari):**")
                exp_response = await conv.get_response()
                exp = exp_response.raw_text.strip()
                
                # Validasi input angka
                try:
                    int(pw1)
                    int(exp)
                except ValueError:
                    await event.respond("❌ Limit IP dan Expired harus berupa angka!")
                    return
                
                # Konfirmasi
                confirm_buttons = [
                    [Button.inline("✅ Ya, Buat SSH", b'confirm-create-ssh')],
                    [Button.inline("❌ Batal", b'cancel-create-ssh')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**Konfirmasi Pembuatan Akun SSH:**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 Username: `{user}`\n"
                    f"🔑 Password: `{pw}`\n"
                    f"🌐 Limit IP: `{pw1}`\n"
                    f"⏰ Expired: `{exp} hari`\n\n"
                    f"Apakah data sudah benar?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id,
                        pattern=b'confirm-create-ssh|cancel-create-ssh'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-create-ssh':
                    await event.respond("❌ Pembuatan akun dibatalkan.")
                    return
                
                # Panggil API untuk membuat akun
                loading_msg = await event.respond("⏳ Sedang membuat akun SSH via API...")
                
                result = call_api_create_ssh(selected_server, user, pw, exp, pw1)
                
                await loading_msg.delete()
                
                if result.get('status') == 'success':
                    today = datetime.date.today()
                    later = today + datetime.timedelta(days=int(exp))
                    
                    # Simpan ke akun.json
                    account_data = {
                        'password': pw,
                        'limit_ip': pw1,
                        'expired': exp,
                        'expired_date': later.strftime("%Y-%m-%d"),
                        'server': cleaned_server_name,
                        'api_url': selected_server['api_url'],
                        'created_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                        'is_trial': False
                    }
                    
                    save_result = save_account_to_json('ssh', cleaned_server_name, user, account_data)
                    
                    if not save_result:
                        print(f"⚠️ Gagal menyimpan akun {user} ke akun.json")
                    
                    success_msg = f"""
✅ **AKUN SSH BERHASIL DIBUAT**

🌐 **Server:** {cleaned_server_name}

┌─ **ACCOUNT DETAILS**
├─ **Username:** `{user}`
├─ **Password:** `{pw}`
├─ **Limit IP:** `{pw1}`
├─ **Expired:** `{exp} hari`
└─ **Aktif hingga:** `{later}`

⏰ **Masa aktif:** `{later}`
🤖 **» @PeyxDev**
"""
                    await event.respond(success_msg, buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal membuat akun:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                
            except asyncio.TimeoutError:
                await choice_msg.edit("⌛ Waktu pemilihan habis. Silakan coba lagi.", buttons=None)
                return
                
    except Exception as e:
        await event.respond(f"❌ Error: {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])

# ==================== RECOVER SSH (VIA API) ====================
@bot.on(events.CallbackQuery(pattern=b'reco-ssh'))
async def reco_ssh(event):
    async def reco_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "recover-ssh")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                await conv.send_message("**Username:**")
                user_response = await conv.get_response()
                user = user_response.raw_text.strip()
        
            # Panggil API untuk recover SSH
            loading_msg = await event.respond("⏳ Memeriksa detail akun via API...")
            
            result = call_api_recover_ssh(selected_server, user)
            
            await loading_msg.delete()
            await delete_previous_menu(sender.id)
            
            if result.get('status') == 'success':
                header = create_header("📊 ACCOUNT DETAILS")
                user_data = result.get('data', {})
                
                account_info = f"""
🌐 **Server:** {cleaned_server_name}

**👤 User:** `{user}`

**✅ Informasi akun SSH berhasil diperiksa**

**🤖 » @PeyxDev**
"""
                
                await event.respond(f"{header}\n{account_info}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal memeriksa akun:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await reco_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== DELETE SSH ====================
@bot.on(events.CallbackQuery(pattern=b'delete-ssh'))
async def delete_ssh(event):
    async def delete_ssh_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "delete-ssh")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                await conv.send_message("**Username To Be Deleted:**")
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Konfirmasi delete
                confirm_buttons = [
                    [Button.inline("✅ Ya, Hapus Akun", b'confirm-delete-ssh'),
                     Button.inline("❌ Batal", b'cancel-delete-ssh')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**⚠️ KONFIRMASI PENGHAPUSAN AKUN SSH**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 Username: `{username}`\n\n"
                    f"❌ **PERINGATAN:** Tindakan ini tidak dapat dibatalkan!\n"
                    f"Semua data akun akan dihapus permanen.\n\n"
                    f"Apakah Anda yakin ingin menghapus akun ini?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'confirm-delete-ssh|cancel-delete-ssh'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-delete-ssh':
                    await event.respond("❌ Proses penghapusan dibatalkan.")
                    return
        
            # Panggil API untuk delete SSH
            loading_msg = await event.respond("⏳ Proses delete akun via API...")
            
            result = call_api_delete_ssh(selected_server, username)
            
            await loading_msg.delete()
            await delete_previous_menu(sender.id)
            
            if result.get('status') == 'success':
                # Hapus dari akun.json
                delete_result = delete_account_from_json('ssh', cleaned_server_name, username)
                
                if not delete_result:
                    print(f"⚠️ Gagal menghapus akun {username} dari akun.json (mungkin tidak ada di database)")
                
                header = create_header("🗑️ ACCOUNT DELETED")
                await event.respond(f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ User** `{username}` **berhasil dihapus**

**📋 Status:** ❌ Deleted
**⏰ Waktu:** {datetime.datetime.now().strftime("%d-%m-%Y %H:%M:%S")}
**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal menghapus akun:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await delete_ssh_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== SHOW SSH ====================
@bot.on(events.CallbackQuery(pattern=b'show-ssh'))
async def show_ssh(event):
    async def show_ssh_(event):
        sender = await event.get_sender()
        
        try:
            # Langsung ambil data dari akun.json
            loading_msg = await event.respond("⏳ Memuat semua user SSH dari database...")
            
            # Get all SSH accounts from json
            result = get_all_ssh_accounts_from_json()
            
            await loading_msg.delete()
            await delete_previous_menu(event.sender_id)
            
            header = create_header("👥 ALL SSH USERS")
            
            await event.respond(f"""
{header}

{result}

**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
                
        except Exception as e:
            await delete_previous_menu(event.sender_id)
            await event.respond(f"**❌ Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu SSH ›", "ssh")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await show_ssh_(event)
    else:
        await event.answer("🔒 Access Denied", alert=True)

# ==================== COMMAND MANUAL CLEANUP ====================
@bot.on(events.NewMessage(pattern='/cleanup'))
async def manual_cleanup(event):
    """Perintah manual untuk membersihkan akun expired"""
    try:
        loading_msg = await event.respond("🔄 Memeriksa dan membersihkan akun yang expired...")
        
        deleted_count = await auto_delete_expired_accounts()
        
        await loading_msg.delete()
        
        if deleted_count > 0:
            await event.respond(f"✅ **Cleanup selesai!**\n🗑️ {deleted_count} akun expired telah dihapus.")
        else:
            await event.respond("✅ **Tidak ada akun yang perlu dibersihkan.**\nSemua akun masih aktif.")
            
    except Exception as e:
        await event.respond(f"❌ Error saat cleanup: {str(e)}")

# ==================== COMMAND CHECK EXPIRED ====================
@bot.on(events.NewMessage(pattern='/check_expired'))
async def check_expired_command(event):
    """Perintah untuk mengecek akun yang akan expired"""
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            await event.respond("📭 File akun.json tidak ditemukan.")
            return
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        if 'services' not in accounts:
            await event.respond("📭 Tidak ada data services di akun.json")
            return
        
        current_time = datetime.datetime.now()
        expired_accounts = []
        expiring_soon = []
        
        # Cari akun yang expired atau akan expired
        for service_type in accounts.get('services', {}):
            for server_name in accounts['services'][service_type]:
                for username, account_data in accounts['services'][service_type][server_name].items():
                    data = account_data.get('data', {})
                    expired_date_str = data.get('expired_date')
                    
                    if expired_date_str:
                        try:
                            if ' ' in expired_date_str:
                                expired_date = datetime.datetime.strptime(expired_date_str, "%Y-%m-%d %H:%M:%S")
                            else:
                                expired_date = datetime.datetime.strptime(expired_date_str + " 23:59:59", "%Y-%m-%d %H:%M:%S")
                            
                            if current_time > expired_date:
                                expired_accounts.append({
                                    'username': username,
                                    'service': service_type,
                                    'server': server_name,
                                    'expired_date': expired_date_str,
                                    'is_trial': data.get('is_trial', False)
                                })
                            elif (expired_date - current_time).days <= 3:
                                expiring_soon.append({
                                    'username': username,
                                    'service': service_type,
                                    'server': server_name,
                                    'expired_date': expired_date_str,
                                    'days_left': (expired_date - current_time).days,
                                    'is_trial': data.get('is_trial', False)
                                })
                                
                        except Exception as e:
                            continue
        
        # Buat laporan
        report = "📊 **LAPORAN AKUN EXPIRED**\n\n"
        
        if expired_accounts:
            report += f"⚠️ **AKUN SUDAH EXPIRED ({len(expired_accounts)}):**\n"
            for acc in expired_accounts[:5]:
                trial_mark = " 🎯" if acc['is_trial'] else ""
                report += f"├─ 👤 `{acc['username']}`{trial_mark}\n"
                report += f"│  ├─ 📡 {acc['service'].upper()}\n"
                report += f"│  ├─ 🌐 {acc['server']}\n"
                report += f"│  └─ ⏰ {acc['expired_date']}\n"
            
            if len(expired_accounts) > 5:
                report += f"└─ ...dan {len(expired_accounts) - 5} akun lainnya\n\n"
            else:
                report += "\n"
        
        if expiring_soon:
            report += f"📅 **AKUN AKAN EXPIRED (< 3 HARI) ({len(expiring_soon)}):**\n"
            for acc in expiring_soon[:5]:
                trial_mark = " 🎯" if acc['is_trial'] else ""
                report += f"├─ 👤 `{acc['username']}`{trial_mark}\n"
                report += f"│  ├─ 📡 {acc['service'].upper()}\n"
                report += f"│  ├─ 🌐 {acc['server']}\n"
                report += f"│  ├─ ⏰ {acc['expired_date']}\n"
                report += f"│  └─ 📅 {acc['days_left']} hari lagi\n"
            
            if len(expiring_soon) > 5:
                report += f"└─ ...dan {len(expiring_soon) - 5} akun lainnya\n\n"
            else:
                report += "\n"
        
        if not expired_accounts and not expiring_soon:
            report += "✅ **TIDAK ADA AKUN YANG EXPIRED ATAU AKAN EXPIRED**\n\n"
        
        report += f"⏰ **Update:** {current_time.strftime('%Y-%m-%d %H:%M:%S')}\n"
        report += "**Gunakan /cleanup untuk menghapus akun yang sudah expired**\n"
        report += "**Auto-delete berjalan setiap jam secara otomatis**"
        
        await event.respond(report)
        
    except Exception as e:
        await event.respond(f"❌ Error saat memeriksa akun: {str(e)}")

# ==================== MENU SSH ====================
@bot.on(events.CallbackQuery(pattern=b'ssh'))
async def ssh_menu(event):
    sender = await event.get_sender()
    user_id = sender.id
    
    if not valid(str(user_id)):
        await event.answer("🔒 Access Denied", alert=True)
        return
    
    if user_id in last_menu_message:
        try:
            await last_menu_message[user_id].delete()
        except:
            pass
        finally:
            if user_id in last_menu_message:
                del last_menu_message[user_id]
    
    inline = [
        [Button.inline("🎯 TRIAL", "trial-ssh"),
         Button.inline("✨ CREATE", "create-ssh")],
        [Button.inline("🔄 RENEW", "recov-ssh"),
         Button.inline("📊 DETAIL", "reco-ssh")],
        [Button.inline("🗑️ DELETE", "delete-ssh"),
         Button.inline("🔍 CHECK", "login-ssh")],
        [Button.inline("🔒 LOCK", "lock-ssh"),
         Button.inline("🔓 UNLOCK", "unlock-ssh")],
        [Button.inline("👥 All USER", "show-ssh"),
         Button.inline("⚙️ LIMIT IP", "limit-ssh")],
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

    # Get SSH user count dari akun.json
    ssh_count = get_ssh_count_from_json()

    MENU_IMAGE_URL = "https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExd3M3cTN4cjRzNzJsdzg3ZDF2ZGRqNmZpbzZzdnJ1amw3c3RleMmxzYSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/oJjxexthHrPbi/giphy.gif"

    msg = f"""
<b>🔥 SSH OVPN MANAGER</b>

<b>🌐 Total Server: {len(SERVERS)}</b>
<b>• Status:</b> <code>🟢 Active</code>
<b>• Last Update:</b> <code>{datetime.datetime.now().strftime("%H:%M:%S")}</code>

<b>═════════════════════════</b>
<b>🔰 Pilih perintah untuk mengelola SSH:</b>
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
        await event.answer("❌ Error loading menu", alert=True)

print("✅ SSH Module Loaded Successfully with Auto-Delete Feature")