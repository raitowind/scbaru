from private import *
import asyncio
import time
import subprocess
from datetime import timedelta

# Handler untuk start dengan tampilan yang diselaraskan dengan menu
@bot.on(events.NewMessage(pattern=r"(?:.start|/start)$"))
@bot.on(events.CallbackQuery(data=b'start'))
async def start(event):
    inline = [
        [Button.inline("🚀 MENU UTAMA", "menu")],
        [Button.url("📱 ORDER SCRIPT", "https://t.me/PeyxDev")],
    ]
    
    sender = await event.get_sender()
    val = valid(str(sender.id))
    
    if val == "false":
        try:
            await event.answer("❌ Akses Ditolak", alert=True)
        except:
            await event.reply("❌ **Akses Ditolak**\nAnda tidak memiliki izin untuk menggunakan bot ini.")
    elif val == "true":
        try:
            # Ambil data sistem secara asynchronous
            ssh, vms, vls, trj, namaos, ipsaya, city = await asyncio.gather(
                asyncio.create_task(get_system_info('cat /etc/ssh/.ssh.db | grep "###" | wc -l', "0")),
                asyncio.create_task(get_system_info('cat /etc/vmess/.vmess.db | grep "###" | wc -l', "0")),
                asyncio.create_task(get_system_info('cat /etc/vless/.vless.db | grep "###" | wc -l', "0")),
                asyncio.create_task(get_system_info('cat /etc/trojan/.trojan.db | grep "###" | wc -l', "0")),
                asyncio.create_task(get_system_info('cat /etc/os-release | grep -w PRETTY_NAME | head -n1 | cut -d= -f2 | tr -d \'"\'')),
                asyncio.create_task(get_system_info('curl -s ipv4.icanhazip.com', timeout=3)),
                asyncio.create_task(get_system_info('cat /etc/xray/city', "Unknown"))
            )

            total_accounts = sum(int(x) for x in [ssh, vms, vls, trj])
            
            # Info pengguna
            username = f"@{sender.username}" if sender.username else "Tidak Ada Username"
            full_name = f"{sender.first_name or ''} {sender.last_name or ''}".strip()

            # Format pesan dengan Markdown yang rapi
            msg = f"""
**🚀 PREMIUM VPN MANAGEMENT BOT**

**👋 Selamat Datang:** `{full_name}`

**🖥️ SYSTEM OVERVIEW**
├ **OS:** `{namaos.strip()}`
├ **City:** `{city.strip()}`
├ **Domain:** `{DOMAIN}`
└ **IP VPS:** `{ipsaya.strip()}`

━━━━━━━━━━━━━━━━━━━━━━━
**Pilih aksi yang diinginkan:**
"""

            # Kirim pesan dengan button
            if isinstance(event, events.CallbackQuery.Event):
                x = await event.edit(msg, buttons=inline)
            else:
                x = await event.reply(msg, buttons=inline)
                
            if not x:
                await event.reply(msg, buttons=inline)
                
        except Exception as e:
            # Fallback ke metode lama jika ada error
            try:
                sh = f' cat /etc/ssh/.ssh.db | grep "###" | wc -l'
                ssh = subprocess.check_output(sh, shell=True).decode("ascii")
                vm = f' cat /etc/vmess/.vmess.db | grep "###" | wc -l'
                vms = subprocess.check_output(vm, shell=True).decode("ascii")
                vl = f' cat /etc/vless/.vless.db | grep "###" | wc -l'
                vls = subprocess.check_output(vl, shell=True).decode("ascii")
                tr = f' cat /etc/trojan/.trojan.db | grep "###" | wc -l'
                trj = subprocess.check_output(tr, shell=True).decode("ascii")
                sdss = f" cat /etc/os-release | grep -w PRETTY_NAME | head -n1 | sed 's/=//g' | sed 's/PRETTY_NAME//g'"
                namaos = subprocess.check_output(sdss, shell=True).decode("ascii")
                ipvps = f" curl -s ipv4.icanhazip.com"
                ipsaya = subprocess.check_output(ipvps, shell=True).decode("ascii")
                citsy = f" cat /etc/xray/city"
                city = subprocess.check_output(citsy, shell=True).decode("ascii")

                # Format fallback dengan Markdown
                msg = f"""
**🚀 PREMIUM VPN MANAGEMENT BOT**

**👋 Selamat Datang:** `{full_name}`

**🖥️ SYSTEM OVERVIEW**
├ **OS:** `{namaos.strip().replace('"','')}`
├ **City:** `{city.strip()}`
├ **Domain:** `{DOMAIN}`
└ **IP VPS:** `{ipsaya.strip()}`

━━━━━━━━━━━━━━━━━━━━━━━
**Pilih aksi yang diinginkan:**
"""

                if isinstance(event, events.CallbackQuery.Event):
                    x = await event.edit(msg, buttons=inline)
                else:
                    x = await event.reply(msg, buttons=inline)
                    
            except Exception as fallback_error:
                # Format error dengan Markdown
                error_msg = f"""
**🚀 PREMIUM VPN MANAGEMENT BOT**
━━━━━━━━━━━━━━━━━━━━━━━

**👋 Selamat Datang:** `{full_name}`

❌ **Gagal memuat data sistem**
⚠️ Silakan coba lagi nanti

━━━━━━━━━━━━━━━━━━━━━━━
**Pilih aksi yang diinginkan:**
"""
                try:
                    await event.reply(error_msg, buttons=inline)
                except:
                    pass

# Fungsi helper untuk mendapatkan info sistem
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
    except (asyncio.TimeoutError, subprocess.SubprocessError):
        return default