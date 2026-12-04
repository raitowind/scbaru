from private import *
import asyncio
import subprocess
import requests
import datetime
import re
import json
import base64
import uuid
import os
import random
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
# Import server configuration dari menu.py
try:
    from menu import SERVERS, reload_servers
    print(f"✅ VMESS: Loaded {len(SERVERS)} servers from menu.py")
except ImportError:
    # Fallback jika module tidak ditemukan
    print("⚠️ VMESS: menu.py not found, using direct load")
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
                    
                    # Clean server names (fix unicode issues)
                    cleaned_servers = {}
                    for server_id, server_info in servers.items():
                        cleaned_server_info = server_info.copy()
                        if 'name' in cleaned_server_info:
                            name = cleaned_server_info['name']
                            if isinstance(name, str):
                                # Clean unicode karakter bermasalah
                                cleaned_server_info['name'] = clean_unicode_text(name)
                        
                        cleaned_servers[server_id] = cleaned_server_info
                    
                    print(f"✅ VMESS: Loaded {len(cleaned_servers)} servers directly from server.json")
                    return cleaned_servers
            else:
                print("⚠️ VMESS: server.json not found, using default")
                return {
                    "server1": {
                        "name": "🇮🇩 Default Server",
                        "api_url": "http://cloud.peyx.site:5888",
                        "auth_key": "083280272aa960f208f71fdc439db624"
                    }
                }
        except Exception as e:
            print(f"❌ VMESS: Error loading servers: {e}")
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
# ==================== END LOAD ====================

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

def update_account_expiry_in_json(service_type, server_name, username, new_expiry_days, new_quota=None, new_limit_ip=None):
    """
    Memperbarui masa aktif akun di akun.json setelah renew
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
            
            # Update quota if provided
            if new_quota:
                account['data']['quota'] = new_quota
            
            # Update limit IP if provided
            if new_limit_ip:
                account['data']['limit_ip'] = new_limit_ip
            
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

def get_vmess_count_from_json():
    """
    Mendapatkan jumlah akun VMESS dari akun.json
    """
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            return 0
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        vmess_count = 0
        if 'services' in accounts and 'vmess' in accounts['services']:
            for server_name in accounts['services']['vmess']:
                vmess_count += len(accounts['services']['vmess'][server_name])
        
        return vmess_count
    except Exception as e:
        print(f"❌ Error reading VMESS count from akun.json: {e}")
        return 0

def get_all_vmess_accounts_from_json():
    """
    Mendapatkan semua akun VMESS dari akun.json dengan format rapi
    """
    try:
        json_path = os.path.join(os.path.dirname(__file__), 'akun.json')
        
        if not os.path.exists(json_path):
            return "📭 Tidak ada data akun VMESS"
        
        with open(json_path, 'r', encoding='utf-8') as f:
            accounts = json.load(f)
        
        if 'services' not in accounts or 'vmess' not in accounts['services']:
            return "📭 Tidak ada data akun VMESS"
        
        vmess_accounts = accounts['services']['vmess']
        
        if not vmess_accounts:
            return "📭 Tidak ada data akun VMESS"
        
        result = "📋 **DAFTAR AKUN VMESS**\n"
        result += "═" * 20 + "\n\n"
        
        server_count = 0
        total_accounts = 0
        
        for server_name, server_accounts in vmess_accounts.items():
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
# ==================== END FUNGSI AKUN.JSON ====================

# ==================== FUNGSI AUTO-DELETE EXPIRED ====================
async def auto_delete_expired_vmess_accounts():
    """
    Fungsi untuk menghapus akun VMESS yang sudah expired secara otomatis
    """
    try:
        print(f"🔄 [{datetime.datetime.now().strftime('%H:%M:%S')}] Memeriksa akun VMESS expired...")
        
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
        
        # Fokus hanya pada VMESS accounts
        service_type = 'vmess'
        
        if service_type in accounts['services']:
            for server_name in list(accounts['services'][service_type].keys()):
                accounts_to_delete = []
                
                for username, account_data in accounts['services'][service_type][server_name].items():
                    data = account_data.get('data', {})
                    expired_date_str = data.get('expired_date')
                    
                    if expired_date_str:
                        try:
                            # Parse tanggal expired
                            if ' ' in expired_date_str:
                                expired_date = datetime.datetime.strptime(expired_date_str, "%Y-%m-%d %H:%M:%S")
                            else:
                                expired_date = datetime.datetime.strptime(expired_date_str + " 23:59:59", "%Y-%m-%d %H:%M:%S")
                            
                            if current_time > expired_date:
                                accounts_to_delete.append(username)
                                print(f"⚠️ Akun VMESS expired ditemukan: {username} - Expired: {expired_date_str}")
                                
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
                            api_result = call_api_delete_vmess(server_found, username)
                            
                            if api_result and api_result.get('status') == 'success':
                                # Hapus dari akun.json
                                del accounts['services'][service_type][server_name][username]
                                deleted_count += 1
                                
                                # Simpan detail
                                deleted_details.append({
                                    'username': username,
                                    'service': service_type,
                                    'server': server_name,
                                    'expired_date': account_data.get('data', {}).get('expired_date', 'N/A'),
                                    'is_trial': account_data.get('data', {}).get('is_trial', False)
                                })
                                
                                print(f"✅ Deleted expired VMESS account: {username}")
                            else:
                                error_msg = api_result.get('message') if api_result else "API call failed"
                                print(f"❌ Failed to delete {username} via API: {error_msg}")
                    
                    except Exception as e:
                        print(f"❌ Error processing deletion for {username}: {e}")
        
        # Hapus struktur yang kosong
        if service_type in accounts['services']:
            for server_name in list(accounts['services'][service_type].keys()):
                if not accounts['services'][service_type][server_name]:
                    del accounts['services'][service_type][server_name]
            
            if not accounts['services'][service_type]:
                del accounts['services'][service_type]
        
        # Simpan perubahan jika ada akun yang dihapus
        if deleted_count > 0:
            with open(json_path, 'w', encoding='utf-8') as f:
                json.dump(accounts, f, indent=4, ensure_ascii=False)
            
            print(f"✅ VMESS Auto-delete completed: {deleted_count} accounts deleted")
            
            # Kirim notifikasi ke admin (opsional)
            if deleted_details:
                await send_auto_delete_notification_vmess(deleted_count, deleted_details)
        else:
            print("✅ No expired VMESS accounts found for auto-delete")
        
        return deleted_count
        
    except Exception as e:
        print(f"❌ Error in auto_delete_expired_vmess_accounts: {e}")
        return 0

async def send_auto_delete_notification_vmess(deleted_count, deleted_details):
    """
    Kirim notifikasi hasil auto-delete VMESS ke admin
    """
    try:
        # Ganti dengan chat ID admin yang sesuai
        ADMIN_CHAT_ID = [7661292905]  # Contoh: ganti dengan ID Telegram admin
        
        notification = f"""
🔄 **VMESS AUTO-DELETE REPORT** 🗑️

📊 **SUMMARY:**
• Total Akun Dihapus: {deleted_count}
• Service: VMESS
• Waktu: {datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")}

📋 **DETAIL PENGHAPUSAN:**"""
        
        for detail in deleted_details[:5]:  # Batasi 5 detail pertama
            trial_mark = " 🎯" if detail.get('is_trial', False) else ""
            notification += f"""
  └─ 👤 `{detail['username']}`{trial_mark}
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
async def background_auto_delete_vmess():
    """
    Task background untuk menjalankan auto-delete setiap jam
    """
    while True:
        try:
            # Jalankan auto-delete untuk VMESS
            await auto_delete_expired_vmess_accounts()
        except Exception as e:
            print(f"❌ Error in background_auto_delete_vmess: {e}")
        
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
        asyncio.create_task(background_auto_delete_vmess())
        print("✅ VMESS Background auto-delete task started (runs every hour)")
    else:
        # Jika loop belum berjalan, jalankan di thread terpisah
        import threading
        def run_auto_delete_vmess():
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            loop.run_until_complete(background_auto_delete_vmess())
        
        thread = threading.Thread(target=run_auto_delete_vmess, daemon=True)
        thread.start()
        print("✅ VMESS Background auto-delete thread started (runs every hour)")
except Exception as e:
    print(f"❌ Failed to start VMESS background auto-delete task: {e}")

# Simpan pesan menu terakhir per user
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
    return f"{border}\n**{title.upper()}**\n{border}"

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

def call_api_create_vmess(server, user, uuid_val, quota, iplimit, exp):
    """Memanggil API untuk membuat akun VMESS"""
    try:
        api_url = f"{server['api_url']}/createvmess"
        params = {
            'user': user,
            'exp': exp,
            'iplimit': iplimit,
            'quota': quota,
            'auth': server['auth_key'],
            'uuid': uuid_val
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_trial_vmess(server, username, duration_minutes):
    """Memanggil API untuk trial VMESS"""
    try:
        api_url = f"{server['api_url']}/trialvmess"
        params = {
            'user': username,
            'exp': duration_minutes,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_renew_vmess(server, user, days, quota, iplim):
    """Memanggil API untuk renew VMESS"""
    try:
        api_url = f"{server['api_url']}/renewvmess"
        params = {
            'user': user,
            'exp': days,
            'iplimit': iplim,
            'quota': quota,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_delete_vmess(server, user):
    """Memanggil API untuk delete VMESS"""
    try:
        api_url = f"{server['api_url']}/deletevmess"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_lock_vmess(server, user):
    """Memanggil API untuk lock VMESS"""
    try:
        api_url = f"{server['api_url']}/lockvmess"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_unlock_vmess(server, user):
    """Memanggil API untuk unlock VMESS"""
    try:
        api_url = f"{server['api_url']}/unlockvmess"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_limit_vmess(server, user, iplimit):
    """Memanggil API untuk ganti limit IP VMESS"""
    try:
        api_url = f"{server['api_url']}/limitvmess"
        params = {
            'user': user,
            'iplimit': iplimit,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_recover_vmess(server, user):
    """Memanggil API untuk recover VMESS"""
    try:
        api_url = f"{server['api_url']}/recovervmess"
        params = {
            'user': user,
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_show_vmess(server):
    """Memanggil API untuk show all VMESS users"""
    try:
        api_url = f"{server['api_url']}/showvmess"
        params = {
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

def call_api_login_vmess(server):
    """Memanggil API untuk cek login VMESS"""
    try:
        api_url = f"{server['api_url']}/loginvmess"
        params = {
            'auth': server['auth_key']
        }
        
        response = requests.get(api_url, params=params, timeout=30)
        return response.json()
    except Exception as e:
        return {"status": "error", "message": f"API Error: {str(e)}"}

# CREATE VMESS dengan API - DITAMBAHKAN SAVE KE AKUN.JSON
@bot.on(events.CallbackQuery(pattern=b'create-vmess'))
async def create_vmess(event):
    chat = event.chat_id
    sender = await event.get_sender()
    
    try:
        async with bot.conversation(chat) as conv:
            # Pilih server
            selected_server = await select_server(conv, sender, "create-vmess")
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
            
            # Pilihan UUID
            buttons = [
                [Button.inline("Random UUID", b'random-uuid-vmess')],
                [Button.inline("Custom UUID", b'custom-uuid-vmess')],
                [Button.inline("❌ Batal", b'cancel-uuid-vmess')]
            ]
            
            choice_msg = await conv.send_message(
                f"Username **{user}** diterima.\n\nPilih jenis UUID:",
                buttons=buttons
            )
            
            try:
                uuid_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'random-uuid-vmess|custom-uuid-vmess|cancel-uuid-vmess'
                    ),
                    timeout=60
                )
                
                await choice_msg.edit(choice_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = uuid_choice.data.decode('utf-8') if isinstance(uuid_choice.data, bytes) else uuid_choice.data
                
                if choice_data == 'cancel-uuid-vmess':
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                if choice_data == 'random-uuid-vmess':
                    random_uuid = str(uuid.uuid4())
                    await event.respond(f"UUID acak dipilih: `{random_uuid}`")
                    id_val = random_uuid
                else:
                    await event.respond("📝 Masukkan UUID/Password custom:")
                    id_response = await conv.get_response()
                    id_val = id_response.raw_text.strip()
                    await event.respond(f"UUID custom `{id_val}` diterima.")
                
                # Input tambahan
                await conv.send_message("**Quota (GB):**")
                pw_response = await conv.get_response()
                pw = pw_response.raw_text.strip()
                
                await conv.send_message("**Limit IP:**")
                pw1_response = await conv.get_response()
                pw1 = pw1_response.raw_text.strip()
                
                await conv.send_message("**Expired (hari):**")
                exp_response = await conv.get_response()
                exp = exp_response.raw_text.strip()
                
                # Validasi input angka
                try:
                    int(pw)
                    int(pw1)
                    int(exp)
                except ValueError:
                    await event.respond("❌ Quota, Limit IP dan Expired harus berupa angka!")
                    return
                
                # Konfirmasi data
                confirm_buttons = [
                    [Button.inline("✅ Ya, Buat VMESS", b'confirm-create-vmess')],
                    [Button.inline("❌ Batal", b'cancel-create-vmess')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**Konfirmasi Pembuatan Akun VMESS:**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 Username: `{user}`\n"
                    f"🔑 UUID: `{id_val}`\n"
                    f"📊 Quota: `{pw} GB`\n"
                    f"🌐 Limit IP: `{pw1}`\n"
                    f"⏰ Expired: `{exp} hari`\n\n"
                    f"Apakah data sudah benar?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'confirm-create-vmess|cancel-create-vmess'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-create-vmess':
                    await event.respond("❌ Pembuatan akun dibatalkan.")
                    return
                
                # Panggil API untuk membuat akun
                loading_msg = await event.respond("⏳ Sedang membuat akun VMESS via API...")
                
                result = call_api_create_vmess(selected_server, user, id_val, pw, pw1, exp)
                
                await loading_msg.delete()
                
                if result.get('status') == 'success':
                    today = datetime.date.today()
                    later = today + datetime.timedelta(days=int(exp))
                    
                    # Simpan ke akun.json
                    account_data = {
                        'uuid': id_val,
                        'quota': pw,
                        'limit_ip': pw1,
                        'expired': exp,
                        'expired_date': later.strftime("%Y-%m-%d"),
                        'server': cleaned_server_name,
                        'api_url': selected_server['api_url'],
                        'created_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                        'is_trial': False
                    }
                    
                    save_result = save_account_to_json('vmess', cleaned_server_name, user, account_data)
                    
                    if not save_result:
                        print(f"⚠️ Gagal menyimpan akun {user} ke akun.json")
                    
                    success_msg = f"""
✅ **AKUN VMESS BERHASIL DIBUAT**

🌐 **Server:** {cleaned_server_name}

┌─ **ACCOUNT DETAILS**
├─ **Username:** `{user}`
├─ **UUID:** `{id_val}`
├─ **Quota:** `{pw} GB`
├─ **Limit IP:** `{pw1}`
├─ **Expired:** `{exp} hari`
└─ **Aktif hingga:** `{later}`

⏰ **Masa aktif:** `{later}`
🤖 **» @PeyxDev**
"""
                    await event.respond(success_msg, buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal membuat akun:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                        
            except asyncio.TimeoutError:
                await choice_msg.edit("⌛ Waktu pemilihan habis. Silakan coba lagi.", buttons=None)
                return
                
    except Exception as e:
        await event.respond(f"❌ Error: {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])

# TRIAL VMESS dengan API - DISIMPAN KE AKUN.JSON SEPERTI SSH
@bot.on(events.CallbackQuery(pattern=b'trial-vmess'))
async def trial_vmess(event):
    async def trial_vmess_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "trial-vmess")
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
                    [Button.inline("⏰ 30 Menit", b'trial-vme-30m'),
                     Button.inline("⏰ 60 Menit", b'trial-vme-60m')],
                    [Button.inline("❌ Batal", b'cancel-trial-duration-vmess')]
                ]
                
                choice_msg = await conv.send_message(
                    "**Pilih durasi trial VMESS:**",
                    buttons=minutes_buttons
                )
                
                minute_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'trial-vme-30m|trial-vme-60m|cancel-trial-duration-vmess'
                    ),
                    timeout=60
                )
                
                await choice_msg.edit(choice_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = minute_choice.data.decode('utf-8') if isinstance(minute_choice.data, bytes) else minute_choice.data
                
                if choice_data == 'cancel-trial-duration-vmess':
                    await event.respond("❌ Proses trial dibatalkan.")
                    return
                
                # Tentukan menit berdasarkan pilihan
                if choice_data == 'trial-vme-30m':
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
                
                result = call_api_trial_vmess(selected_server, username, exp)
                
                await loading_msg.delete()
                await delete_previous_menu(sender.id)
                
                if result.get('status') == 'success':
                    # SIMPAN KE AKUN.JSON untuk akun trial
                    trial_expired_at = datetime.datetime.now() + datetime.timedelta(minutes=duration_minutes)
                    
                    account_data = {
                        'uuid': result.get('data', {}).get('uuid', ''),
                        'expired': exp,  # Dalam menit
                        'expired_date': trial_expired_at.strftime("%Y-%m-%d %H:%M:%S"),
                        'server': cleaned_server_name,
                        'api_url': selected_server['api_url'],
                        'created_at': datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                        'is_trial': True
                    }
                    
                    save_result = save_account_to_json('vmess', cleaned_server_name, username, account_data, is_trial=True)
                    
                    if not save_result:
                        print(f"⚠️ Gagal menyimpan akun trial {username} ke akun.json")
                    
                    header = create_header("🎯 VMESS TRIAL ACCOUNT")
                    
                    msg = f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Trial account VMESS berhasil dibuat**
**👤 Username:** `{username}`
**🔑 UUID:** `pxstrore`
**⏰ Trial aktif hingga:** {trial_expired_at.strftime("%Y-%m-%d %H:%M:%S")}
**⏰ Durasi:** {duration_text}

**✅ Akun trial telah disimpan ke database**
**🤖 » @PeyxDev**
"""
                    await event.respond(msg, buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                else:
                    error_msg = result.get('message', 'Unknown error occurred')
                    await event.respond(f"❌ **Gagal membuat trial:** {error_msg}", 
                                      buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu pemilihan habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ Error: {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await trial_vmess_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# SHOW VMESS - MENGAMBIL DATA DARI AKUN.JSON
@bot.on(events.CallbackQuery(pattern=b'show-vme'))
async def show_vme(event):
    async def show_vme_(event):
        sender = await event.get_sender()
        
        try:
            # Langsung ambil data dari akun.json
            loading_msg = await event.respond("⏳ Memuat semua user VMESS dari database...")
            
            # Get all VMESS accounts from json
            result = get_all_vmess_accounts_from_json()
            
            await loading_msg.delete()
            await delete_previous_menu(event.sender_id)
            
            header = create_header("👥 ALL VMESS USERS")
            
            await event.respond(f"""
{header}

{result}

**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                
        except Exception as e:
            await delete_previous_menu(event.sender_id)
            await event.respond(f"**❌ Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await show_vme_(event)
    else:
        await event.answer("🔒 Access Denied", alert=True)

# UNLOCK VMESS dengan API - FIXED
@bot.on(events.CallbackQuery(pattern=b'unlock-vmess'))
async def unlock_vmess(event):
    async def unlock_vmess_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "unlock-vmess")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                await conv.send_message("**Username:**")
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Konfirmasi unlock
                confirm_buttons = [
                    [Button.inline("✅ Ya, Unlock Akun", b'confirm-unlock-vm'),
                     Button.inline("❌ Batal", b'cancel-unlock-vm')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**Konfirmasi Unlock Akun VMESS:**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 Username: `{username}`\n\n"
                    f"Apakah Anda yakin ingin meng-unlock akun ini?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'confirm-unlock-vm|cancel-unlock-vm'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-unlock-vm':
                    await event.respond("❌ Proses unlock dibatalkan.")
                    return
        
            # Panggil API untuk unlock VMESS
            loading_msg = await event.respond("⏳ Proses unlock akun via API...")
            
            result = call_api_unlock_vmess(selected_server, username)
            
            await loading_msg.delete()
            await delete_previous_menu(sender.id)
            
            if result.get('status') == 'success':
                header = create_header("🔓 ACCOUNT UNLOCKED")
                await event.respond(f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ User** `{username}` **berhasil di-unlock**

**📋 Status:** 🔓 Unlocked
**⏰ Waktu:** {datetime.datetime.now().strftime("%d-%m-%Y %H:%M:%S")}
**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal unlock akun:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await unlock_vmess_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# LOCK VMESS dengan API - FIXED
@bot.on(events.CallbackQuery(pattern=b'lock-vmess'))
async def lock_vmess(event):
    async def lock_vmess_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "lock-vmess")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                await conv.send_message("**Username:**")
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Konfirmasi lock
                confirm_buttons = [
                    [Button.inline("✅ Ya, Lock Akun", b'confirm-lock-vm'),
                     Button.inline("❌ Batal", b'cancel-lock-vm')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**Konfirmasi Lock Akun VMESS:**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 Username: `{username}`\n\n"
                    f"Apakah Anda yakin ingin meng-lock akun ini?",
                    buttons=confirm_buttons
                )
                
                confirm_choice = await conv.wait_event(
                    events.CallbackQuery(
                        sender.id, 
                        pattern=b'confirm-lock-vm|cancel-lock-vm'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-lock-vm':
                    await event.respond("❌ Proses lock dibatalkan.")
                    return
        
            # Panggil API untuk lock VMESS
            loading_msg = await event.respond("⏳ Proses lock akun via API...")
            
            result = call_api_lock_vmess(selected_server, username)
            
            await loading_msg.delete()
            await delete_previous_menu(sender.id)
            
            if result.get('status') == 'success':
                header = create_header("🔒 ACCOUNT LOCKED")
                await event.respond(f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ User** `{username}` **berhasil di-lock**

**📋 Status:** 🔒 Locked
**⏰ Waktu:** {datetime.datetime.now().strftime("%d-%m-%Y %H:%M:%S")}
**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal lock akun:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await lock_vmess_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# RENEW VMESS dengan API - UPDATE AKUN.JSON SETELAH API SUKSES
@bot.on(events.CallbackQuery(pattern=b'renew-vmess'))
async def renew_vmess(event):
    async def renew_vmess_(event):
        sender = await event.get_sender()
        if not valid(str(sender.id)):
            await event.answer("🔒 Akses Ditolak", alert=True)
            return

        chat = event.chat_id

        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "renew-vmess")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")

                # Input data
                await conv.send_message("**Username to be RENEW:**")
                user = (await conv.get_response()).raw_text.strip()

                await conv.send_message("**Masa aktif (hari):**")
                days = (await conv.get_response()).raw_text.strip()

                await conv.send_message("**Limit Quota (GB):**")
                quota = (await conv.get_response()).raw_text.strip()

                await conv.send_message("**Limit IP:**")
                iplim = (await conv.get_response()).raw_text.strip()

                # Konfirmasi
                confirm_buttons = [
                    [Button.inline("✅ Ya, Renew VMESS", b'confirm-renew-vmess')],
                    [Button.inline("❌ Batal", b'cancel-renew-vmess')]
                ]

                confirm_msg = await conv.send_message(
                    f"**Konfirmasi Renew Akun VMESS:**\n\n"
                    f"🌐 **Server:** {cleaned_server_name}\n"
                    f"👤 Username: `{user}`\n"
                    f"⏰ Tambahan Masa Aktif: `{days} hari`\n"
                    f"📊 Quota: `{quota} GB`\n"
                    f"🌐 Limit IP: `{iplim}`\n\n"
                    f"Apakah data sudah benar?",
                    buttons=confirm_buttons
                )

                confirm_response = await conv.wait_event(events.CallbackQuery(pattern=b'confirm-renew-vmess|cancel-renew-vmess'))
                await confirm_msg.delete()

                # Decode data untuk pemeriksaan
                choice_data = confirm_response.data.decode('utf-8') if isinstance(confirm_response.data, bytes) else confirm_response.data
                
                if choice_data == 'cancel-renew-vmess':
                    await confirm_response.answer("❌ Renew dibatalkan")
                    await delete_previous_menu(sender.id)
                    await event.respond("**❌ Renew akun dibatalkan**",
                        buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                    return

                await confirm_response.answer("✅ Memproses renew akun...")

            # Panggil API untuk renew
            loading_msg = await event.respond("⏳ Proses renew akun via API...")

            result = call_api_renew_vmess(selected_server, user, days, quota, iplim)

            await loading_msg.delete()
            await delete_previous_menu(sender.id)

            # Jika sukses
            if result.get('status') == 'success':
                # Update akun.json SETELAH API SUKSES
                update_result = update_account_expiry_in_json(
                    'vmess', 
                    cleaned_server_name, 
                    user, 
                    days, 
                    quota, 
                    iplim
                )
                
                if not update_result:
                    print(f"⚠️ Gagal update akun {user} di akun.json (mungkin tidak ada di database)")
                
                header = create_header("🔄 ACCOUNT RENEWED")
                message = f"""
{header}

🌐 **Server:** {cleaned_server_name}

✅ **User** `{user}` **berhasil di-renew**

⏰ **Tambahan masa aktif:** {days} hari
📊 **Quota:** {quota} GB
🌐 **Limit IP:** {iplim}

**Database akun.json telah diperbarui**
**🤖 » @PeyxDev**
"""
                await event.respond(message,
                    buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])

            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal renew akun:** {error_msg}",
                    buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])

        except asyncio.TimeoutError:
            await delete_previous_menu(sender.id)
            await event.respond("**⏰ Timeout: Proses terlalu lama**",
                buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])

        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ Error: {str(e)}",
                buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])

    sender = await event.get_sender()
    if valid(str(sender.id)):
        await renew_vmess_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# RECOVER VMESS dengan API - FIXED
@bot.on(events.CallbackQuery(pattern=b'reco-vmess'))
async def reco_vmess(event):
    async def reco_vmess_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "recover-vmess")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                await conv.send_message("**Username:**")
                user_response = await conv.get_response()
                user = user_response.raw_text.strip()
        
            # Panggil API untuk recover VMESS
            loading_msg = await event.respond("⏳ Memeriksa detail akun via API...")
            
            result = call_api_recover_vmess(selected_server, user)
            
            await loading_msg.delete()
            await delete_previous_menu(sender.id)
            
            if result.get('status') == 'success':
                header = create_header("📊 ACCOUNT DETAILS")
                user_data = result.get('data', {})
                
                account_info = f"""
🌐 **Server:** {cleaned_server_name}

**👤 User:** `{user}`

**✅ Informasi akun VMESS berhasil diperiksa**

**📋 Detail Akun:**
- **Username:** `{user_data.get('username', 'N/A')}`
- **UUID:** `{user_data.get('uuid', 'N/A')}`
- **Quota:** `{user_data.get('quota', 'N/A')} GB`
- **Limit IP:** `{user_data.get('ip_limit', 'N/A')}`
- **Expired:** `{user_data.get('expired', 'N/A')}`

**🤖 » @PeyxDev**
"""
                await event.respond(f"{header}\n{account_info}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal memeriksa akun:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await reco_vmess_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# LIMIT IP dengan API - FIXED
@bot.on(events.CallbackQuery(pattern=b'limit-vme'))
async def limit_vme(event):
    async def limit_vme_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "limit-vme")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                await conv.send_message("**Username :**")
                user_response = await conv.get_response()
                user = user_response.raw_text.strip()
                
                await conv.send_message("**Limit-IP :**")
                pw_response = await conv.get_response()
                pw = pw_response.raw_text.strip()
        
            # Panggil API untuk ganti limit IP
            loading_msg = await event.respond("⏳ Proses ganti limit IP via API...")
            
            result = call_api_limit_vmess(selected_server, user, pw)
            
            await loading_msg.delete()
            await delete_previous_menu(sender.id)
            
            if result.get('status') == 'success':
                header = create_header("⚙️ LIMIT IP DIUBAH")
                await event.respond(f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Limit IP untuk user** `{user}` **berhasil diubah**

**🔢 Limit IP baru:** {pw}
**📋 Pesan:** {result.get('message', 'Berhasil')}

**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal mengubah limit IP:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"**❌ Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await limit_vme_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# CEK VMESS dengan API - FIXED
@bot.on(events.CallbackQuery(pattern=b'cek-vme'))
async def cek_vme(event):
    async def cek_vme_(event):
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(event.chat_id) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "cek-vme")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
            
            # Kirim pesan loading dengan animasi
            loading_msg = await event.respond("⏳ Memeriksa pengguna yang login via API...")
            
            result = call_api_login_vmess(selected_server)
            
            await loading_msg.delete()
            await delete_previous_menu(event.sender_id)
            
            header = create_header("🔍 ACTIVE VMESS LOGINS")
            
            if result.get('status') == 'success':
                output = result.get('data', {}).get('output', '')
                if output.strip():
                    await event.respond(f"""
{header}

🌐 **Server:** {cleaned_server_name}

**📊 User VMESS yang sedang login:**

{output}

**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                else:
                    await event.respond(f"""
{header}

🌐 **Server:** {cleaned_server_name}

**✅ Tidak ada user VMESS yang sedang login**

**🤖 » @PeyxDev**
""", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal memeriksa login:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
                
        except Exception as e:
            await delete_previous_menu(event.sender_id)
            await event.respond(f"**❌ Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await cek_vme_(event)
    else:
        await event.answer("🔒 Access Denied", alert=True)

# DELETE VMESS dengan API - DELETE DARI AKUN.JSON SETELAH API SUKSES
@bot.on(events.CallbackQuery(pattern=b'delete-vmess'))
async def delete_vmess(event):
    async def delete_vmess_(event):
        chat = event.chat_id
        sender = await event.get_sender()
        
        try:
            async with bot.conversation(chat) as conv:
                # Pilih server
                selected_server = await select_server(conv, sender, "delete-vmess")
                if not selected_server:
                    await event.respond("❌ Proses dibatalkan.")
                    return
                
                # Clean server name untuk display
                cleaned_server_name = clean_unicode_text(selected_server['name'])
                await event.respond(f"**✅ Server dipilih:** {cleaned_server_name}")
                
                await conv.send_message('**Username:**')
                user_response = await conv.get_response()
                username = user_response.raw_text.strip()
                
                # Konfirmasi delete
                confirm_buttons = [
                    [Button.inline("✅ Ya, Hapus Akun", b'confirm-delete-vme'),
                     Button.inline("❌ Batal", b'cancel-delete-vme')]
                ]
                
                confirm_msg = await conv.send_message(
                    f"**⚠️ KONFIRMASI PENGHAPUSAN AKUN VMESS**\n\n"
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
                        pattern=b'confirm-delete-vme|cancel-delete-vme'
                    ),
                    timeout=60
                )
                
                await confirm_msg.edit(confirm_msg.text, buttons=None)
                
                # Decode data untuk pemeriksaan
                choice_data = confirm_choice.data.decode('utf-8') if isinstance(confirm_choice.data, bytes) else confirm_choice.data
                
                if choice_data == 'cancel-delete-vme':
                    await event.respond("❌ Proses penghapusan dibatalkan.")
                    return
        
            # Panggil API untuk delete VMESS
            loading_msg = await event.respond("⏳ Proses delete akun via API...")
            
            result = call_api_delete_vmess(selected_server, username)
            
            await loading_msg.delete()
            await delete_previous_menu(sender.id)
            
            if result.get('status') == 'success':
                # Hapus dari akun.json SETELAH API SUKSES
                delete_result = delete_account_from_json('vmess', cleaned_server_name, username)
                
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
""", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            else:
                error_msg = result.get('message', 'Unknown error occurred')
                await event.respond(f"❌ **Gagal menghapus akun:** {error_msg}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
            
        except asyncio.TimeoutError:
            await event.respond("⌛ Waktu konfirmasi habis. Silakan coba lagi.", buttons=None)
            return
        except Exception as e:
            await delete_previous_menu(sender.id)
            await event.respond(f"❌ **Error:** {str(e)}", buttons=[[Button.inline("‹ Kembali ke Menu VMESS ›", "vmess")]])
    
    sender = await event.get_sender()
    if valid(str(sender.id)):
        await delete_vmess_(event)
    else:
        await event.answer("🔒 Akses Ditolak", alert=True)

# ==================== COMMAND MANUAL CLEANUP ====================
@bot.on(events.NewMessage(pattern='/cleanup_vmess'))
async def manual_cleanup_vmess(event):
    """Perintah manual untuk membersihkan akun VMESS expired"""
    try:
        loading_msg = await event.respond("🔄 Memeriksa dan membersihkan akun VMESS yang expired...")
        
        deleted_count = await auto_delete_expired_vmess_accounts()
        
        await loading_msg.delete()
        
        if deleted_count > 0:
            await event.respond(f"✅ **VMESS Cleanup selesai!**\n🗑️ {deleted_count} akun VMESS expired telah dihapus.")
        else:
            await event.respond("✅ **Tidak ada akun VMESS yang perlu dibersihkan.**\nSemua akun VMESS masih aktif.")
            
    except Exception as e:
        await event.respond(f"❌ Error saat cleanup VMESS: {str(e)}")

# ==================== COMMAND CHECK EXPIRED ====================
@bot.on(events.NewMessage(pattern='/check_expired_vmess'))
async def check_expired_vmess_command(event):
    """Perintah untuk mengecek akun VMESS yang akan expired"""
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
        
        # Fokus hanya pada akun VMESS
        service_type = 'vmess'
        
        if service_type in accounts.get('services', {}):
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
        report = "📊 **LAPORAN AKUN VMESS EXPIRED**\n\n"
        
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
            report += "✅ **TIDAK ADA AKUN VMESS YANG EXPIRED ATAU AKAN EXPIRED**\n\n"
        
        report += f"⏰ **Update:** {current_time.strftime('%Y-%m-%d %H:%M:%S')}\n"
        report += "**Gunakan /cleanup_vmess untuk menghapus akun yang sudah expired**\n"
        report += "**Auto-delete berjalan setiap jam secara otomatis**"
        
        await event.respond(report)
        
    except Exception as e:
        await event.respond(f"❌ Error saat memeriksa akun VMESS: {str(e)}")

# Handler confirm/cancel - FIXED
@bot.on(events.CallbackQuery(pattern=b'confirm-renew-vmess'))
async def confirm_renew_vmess(event):
    await event.answer("✅ Memproses...")

@bot.on(events.CallbackQuery(pattern=b'cancel-renew-vmess'))
async def cancel_renew_vmess(event):
    await event.answer("❌ Dibatalkan")

# MENU VMESS - MENGAMBIL JUMLAH DARI AKUN.JSON
@bot.on(events.CallbackQuery(pattern=b'vmess'))
async def vmess_menu(event):
    sender = await event.get_sender()
    user_id = sender.id
    
    # Periksa akses user
    if not valid(str(user_id)):
        await event.answer("🔒 Access Denied", alert=True)
        return
    
    # Hapus pesan menu sebelumnya JIKA ADA
    if user_id in last_menu_message:
        try:
            await last_menu_message[user_id].delete()
        except:
            pass
        finally:
            # Selalu hapus dari dictionary
            if user_id in last_menu_message:
                del last_menu_message[user_id]
    
    # Buat inline keyboard
    inline = [
        [Button.inline("🎯 TRIAL", "trial-vmess"),
         Button.inline("✨ CREATE", "create-vmess")],
        [Button.inline("🔄 RENEW", "renew-vmess"),
         Button.inline("📊 DETAIL", "reco-vmess")],
        [Button.inline("🔍 CHECK", "cek-vme"),
         Button.inline("🗑️ DELETE", "delete-vmess")],
        [Button.inline("🔒 LOCK", "lock-vmess"),
         Button.inline("🔓 UNLOCK", "unlock-vmess")],
        [Button.inline("👥 All USER", "show-vme"),
         Button.inline("⚙️ LIMIT IP", "limit-vme")],
        [Button.inline("◀️ ‹ Main Menu ›", "menu")]
    ]
    
    # Get server information
    try:
        z = requests.get("http://ip-api.com/json/?fields=country,region,city,timezone,isp", timeout=10).json()
        isp_info = clean_unicode_text(z.get("isp", "Unknown"))
        country = clean_unicode_text(z.get("country", "Unknown"))
        city = clean_unicode_text(z.get("city", "Unknown"))
    except:
        isp_info = "Unknown"
        country = "Unknown"
        city = "Unknown"

    # Get VMESS user count dari akun.json
    vmess_count = get_vmess_count_from_json()

    # URL gambar yang sama dengan menu utama
    MENU_IMAGE_URL = "https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExd3M3cTN4cjRzNzJsdzg3ZDF2ZGRqNmZpbzZzdnJ1amw3c3RlMmxzYSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/oJjxexthHrPbi/giphy.gif"

    # HEADER YANG SAMA DENGAN MENU UTAMA
    msg = f"""
<b>🔥 VMESS MANAGER</b>

<b>🌐 Total Server: {len(SERVERS)}</b>
<b>• Status:</b> <code>🟢 Active</code>
<b>• Last Update:</b> <code>{datetime.datetime.now().strftime("%H:%M:%S")}</code>

<b>═════════════════════════</b>
<b>🔰 Pilih perintah untuk mengelola VMESS:</b>
"""

    try:
        # Kirim gambar dengan caption (seperti di SSH menu)
        try:
            message = await event.client.send_file(
                event.chat_id,
                MENU_IMAGE_URL,
                caption=msg,
                buttons=inline,
                parse_mode='html'
            )
            
            # Simpan pesan terbaru
            last_menu_message[user_id] = message
            
        except Exception as image_error:
            print(f"Gagal mengirim gambar, fallback ke text: {image_error}")
            # Fallback ke text biasa jika gagal kirim gambar
            new_msg = await event.respond(msg, buttons=inline, parse_mode='html')
            last_menu_message[user_id] = new_msg
        
        # Hapus pesan callback/trigger jika memungkinkan
        try:
            await event.delete()
        except:
            pass
            
    except Exception as e:
        print(f"Error sending menu: {e}")
        await event.answer("❌ Error loading menu", alert=True)

print("✅ VMESS Module Loaded Successfully with Auto-Delete Feature")