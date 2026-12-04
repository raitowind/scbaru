#!/bin/bash

# ==================== KONFIGURASI AWAL ====================
sysctl -w net.ipv6.conf.all.disable_ipv6=1 >/dev/null 2>&1
sysctl -w net.ipv6.conf.default.disable_ipv6=1 >/dev/null 2>&1

# ==================== WARNA MODERN ====================
REDBLD="\033[0m\033[91;1m"
Green="\e[92;1m"
RED="\033[1;31m"
YELLOW="\033[33;1m"
BLUE="\033[36;1m"
FONT="\033[0m"
GREENBG="\033[42;37m"
REDBG="\033[41;37m"
NC='\e[0m'
CYAN="\033[96;1m"
WHITE="\033[97;1m"
GRAY="\033[1;30m"

neutral="${NC}"
orange="\e[38;5;130m"
purple="\e[38;5;141m"
bold_white="\e[1;37m"
pink="\e[38;5;205m"
reset="\e[0m"
green="\e[38;5;82m"
red="\e[38;5;196m"
blue="\e[38;5;39m"
yellow="\e[38;5;226m"
gray="\e[38;5;245m"

# Warna modern untuk efek
MODERN_CYAN="\033[38;2;0;255;255m"
MODERN_PURPLE="\033[38;2;156;0;255m"
MODERN_GREEN="\033[38;2;0;255;128m"
MODERN_RED="\033[38;2;255;50;50m"
MODERN_ORANGE="\033[38;2;255;128;0m"
MODERN_DIM="\033[2m"
MODERN_BOLD="\033[1m"
RESET_ALL="\033[0m"

# Animasi characters
SPINNER=('⠋' '⠙' '⠹' '⠸' '⠼' '⠴' '⠦' '⠧' '⠇' '⠏')
CHECK_ICON="✓"
CROSS_ICON="✗"

# ==================== FUNGSI MODERN LOADING ====================
show_loading_animation() {
    local pid=$1
    local message=$2
    local i=0
    
    while kill -0 $pid 2>/dev/null; do
        printf "\r${MODERN_CYAN}${SPINNER[$i]}${RESET_ALL} ${MODERN_DIM}${message}...${RESET_ALL}"
        i=$(( (i+1) % 10 ))
        sleep 0.1
    done
    printf "\r\033[K"
}

run_task() {
    local message="$1"
    local command="$2"
    
    printf "${MODERN_CYAN}◐${RESET_ALL} ${MODERN_DIM}${message}...${RESET_ALL}"
    
    bash -c "$command" &>/tmp/uninstall.log &
    local task_pid=$!
    
    show_loading_animation $task_pid "$message"
    wait $task_pid
    
    if [ $? -eq 0 ]; then
        printf "\r${MODERN_GREEN}${CHECK_ICON}${RESET_ALL} ${MODERN_BOLD}${message}${RESET_ALL} ${MODERN_GREEN}${CHECK_ICON}${RESET_ALL}\n"
        return 0
    else
        printf "\r${MODERN_RED}${CROSS_ICON}${RESET_ALL} ${MODERN_BOLD}${message}${RESET_ALL} ${MODERN_RED}${CROSS_ICON}${RESET_ALL}\n"
        return 1
    fi
}

print_section_header() {
    local title="$1"
    echo ""
    echo -e "${MODERN_PURPLE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET_ALL}"
    echo -e "${MODERN_BOLD}${WHITE}  ${title}${RESET_ALL}"
    echo -e "${MODERN_PURPLE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET_ALL}"
}

print_success() {
    echo -e "${MODERN_GREEN}  ${CHECK_ICON}${RESET_ALL} ${MODERN_BOLD}$1${RESET_ALL}"
}

print_error() {
    echo -e "${MODERN_RED}  ${CROSS_ICON}${RESET_ALL} ${MODERN_BOLD}$1${RESET_ALL}"
}

print_info() {
    echo -e "${MODERN_CYAN}  •${RESET_ALL} $1"
}

print_warning() {
    echo -e "${MODERN_ORANGE}  ⚠${RESET_ALL} ${MODERN_BOLD}$1${RESET_ALL}"
}

# ==================== CEK ROOT ====================
if [ "${EUID}" -ne 0 ]; then
    echo "You need to run this script as root"
    exit 1
fi

# ==================== HEADER ====================
clear
echo -e "${purple} ┌───────────────────────────────────────────────┐${neutral}"
echo -e "${purple} │                   ${bold_white}PeyxDev${neutral}                     ${purple}│${neutral}"
echo -e "${purple} │         ${green}┌─┐┬ ┬┌┬┐┌─┐┌─┐┌─┐┬─┐┬┌─┐┌┬┐          ${purple}│${neutral}"
echo -e "${purple} │         ${green}├─┤│ │ │ │ │└─┐│  ├┬┘│├─┘ │           ${purple}│${neutral}"
echo -e "${purple} │         ${green}┴ ┴└─┘ ┴ └─┘└─┘└─┘┴└─┴┴   ┴           ${neutral}${purple}│${neutral}"
echo -e "${purple} │         ${yellow}Copyright${reset} (C)${gray} https://t.me/PeyxDev    ${purple}│${neutral}"
echo -e "${purple} └───────────────────────────────────────────────┘${neutral}"
echo -e "${purple} ────────────────────────────────────────────────${neutral}"
echo -e "${RED}              ⚠️  SCRIPT UNINSTALL  ⚠️${neutral}"
echo -e "${purple} ────────────────────────────────────────────────${neutral}"
echo ""

# ==================== KONFIRMASI ====================
echo -e "${YELLOW}  ⚠️ PERINGATAN! ⚠️${NC}"
echo -e "${RED}  Script ini akan MENGHAPUS SEMUA komponen yang terinstall${NC}"
echo -e "${RED}  oleh script installer PeyxDev termasuk:${NC}"
echo ""
echo -e "  • XRAY Core & semua konfigurasi"
echo -e "  • SSH & OpenVPN"
echo -e "  • WebSocket & OHP"
echo -e "  • SlowDNS & UDP Custom"
echo -e "  • API Server & Backup System"
echo -e "  • Semua menu dan tools"
echo -e "  • File konfigurasi di /etc/xray, /etc/v2ray, dll"
echo ""
echo -e "${RED}  ⚠️ TINDAKAN INI TIDAK DAPAT DIURUNGKAN! ⚠️${NC}"
echo ""
read -p "  Yakin ingin melanjutkan? (ketik 'uninstall' untuk konfirmasi): " confirm

if [[ "$confirm" != "uninstall" ]]; then
    echo ""
    print_error "Uninstall dibatalkan!"
    exit 0
fi

echo ""
print_warning "Memulai proses uninstall dalam 3 detik..."
sleep 3

# ==================== STOP LAYANAN ====================
print_section_header "🛑 MENGHENTIKAN SEMUA LAYANAN"

run_task "Stopping XRAY service" "systemctl stop xray 2>/dev/null; systemctl disable xray 2>/dev/null"
run_task "Stopping Nginx service" "systemctl stop nginx 2>/dev/null; systemctl disable nginx 2>/dev/null"
run_task "Stopping SSH WebSocket" "systemctl stop ssh-ws 2>/dev/null; systemctl disable ssh-ws 2>/dev/null"
run_task "Stopping OHP service" "systemctl stop ohp 2>/dev/null; systemctl disable ohp 2>/dev/null"
run_task "Stopping SlowDNS service" "systemctl stop slowdns 2>/dev/null; systemctl disable slowdns 2>/dev/null"
run_task "Stopping UDP Custom service" "systemctl stop udp-custom 2>/dev/null; systemctl disable udp-custom 2>/dev/null"
run_task "Stopping API service" "systemctl stop api-px 2>/dev/null; systemctl disable api-px 2>/dev/null"
run_task "Stopping Dropbear" "systemctl stop dropbear 2>/dev/null; systemctl disable dropbear 2>/dev/null"
run_task "Stopping Stunnel4" "systemctl stop stunnel4 2>/dev/null; systemctl disable stunnel4 2>/dev/null"
run_task "Stopping OpenVPN" "systemctl stop openvpn 2>/dev/null; systemctl disable openvpn 2>/dev/null"

# ==================== HAPUS BINARY DAN SERVICE ====================
print_section_header "🗑️  MENGHAPUS BINARY DAN SERVICE FILES"

# Hapus XRAY
run_task "Removing XRAY core" "rm -rf /usr/bin/xray 2>/dev/null; rm -rf /usr/local/bin/xray 2>/dev/null"
run_task "Removing XRAY service" "rm -rf /etc/systemd/system/xray.service 2>/dev/null; rm -rf /lib/systemd/system/xray.service 2>/dev/null"

# Hapus Nginx
run_task "Removing Nginx" "apt remove nginx -y 2>/dev/null; apt purge nginx -y 2>/dev/null"

# Hapus WebSocket
run_task "Removing WebSocket" "rm -rf /usr/bin/ws 2>/dev/null; rm -rf /etc/systemd/system/ssh-ws.service 2>/dev/null"

# Hapus OHP
run_task "Removing OHP" "rm -rf /usr/bin/ohp 2>/dev/null; rm -rf /etc/systemd/system/ohp.service 2>/dev/null"

# Hapus SlowDNS
run_task "Removing SlowDNS" "rm -rf /usr/bin/slowdns 2>/dev/null; rm -rf /etc/systemd/system/slowdns.service 2>/dev/null; rm -rf /etc/slowdns 2>/dev/null"

# Hapus UDP Custom
run_task "Removing UDP Custom" "rm -rf /usr/bin/udp-custom 2>/dev/null; rm -rf /etc/systemd/system/udp-custom.service 2>/dev/null"

# Hapus API
run_task "Removing API Server" "rm -rf /usr/bin/api-px 2>/dev/null; rm -rf /etc/systemd/system/api-px.service 2>/dev/null; rm -rf /etc/peyx-api 2>/dev/null"

# Hapus Dropbear
run_task "Removing Dropbear" "apt remove dropbear -y 2>/dev/null; apt purge dropbear -y 2>/dev/null"

# Hapus Stunnel
run_task "Removing Stunnel4" "apt remove stunnel4 -y 2>/dev/null; apt purge stunnel4 -y 2>/dev/null"

# Hapus OpenVPN
run_task "Removing OpenVPN" "apt remove openvpn -y 2>/dev/null; apt purge openvpn -y 2>/dev/null; rm -rf /etc/openvpn 2>/dev/null"

# Hapus Badvpn/UDPGW
run_task "Removing Badvpn" "rm -rf /usr/bin/badvpn 2>/dev/null; rm -rf /etc/systemd/system/badvpn.service 2>/dev/null"

# ==================== HAPUS FILE KONFIGURASI ====================
print_section_header "📁 MENGHAPUS FILE KONFIGURASI"

run_task "Removing /etc/xray directory" "rm -rf /etc/xray 2>/dev/null"
run_task "Removing /etc/v2ray directory" "rm -rf /etc/v2ray 2>/dev/null"
run_task "Removing /etc/nsdomain directory" "rm -rf /etc/nsdomain 2>/dev/null"
run_task "Removing /var/lib/ipvps.conf" "rm -rf /var/lib/ipvps.conf 2>/dev/null"
run_task "Removing /etc/github directory" "rm -rf /etc/github 2>/dev/null"

# Hapus menu dan script
run_task "Removing menu scripts" "rm -rf /usr/bin/menu 2>/dev/null; rm -rf /usr/bin/m 2>/dev/null"
run_task "Removing additional scripts" "rm -rf /usr/bin/x 2>/dev/null; rm -rf /usr/bin/xp 2>/dev/null"
run_task "Removing system scripts" "rm -rf /usr/local/bin/menu 2>/dev/null"

# Hapus direktori lain
run_task "Removing /etc/per directory" "rm -rf /etc/per 2>/dev/null"
run_task "Removing /root/domain file" "rm -rf /root/domain /root/scdomain 2>/dev/null"
run_task "Removing /etc/xray backup files" "rm -rf /etc/xray.zip 2>/dev/null"

# Hapus SSH WebSocket
run_task "Removing SSH WebSocket scripts" "rm -rf /usr/bin/ssh-ws 2>/dev/null; rm -rf /usr/bin/ws-dropbear 2>/dev/null; rm -rf /usr/bin/ws-stunnel 2>/dev/null"

# ==================== HAPUS CRON JOBS ====================
print_section_header "⏰ MENGHAPUS CRON JOBS"

run_task "Removing XRAY cron jobs" "crontab -l 2>/dev/null | grep -v 'xray' | grep -v 'backup' | grep -v 'reboot' | crontab - 2>/dev/null"

# ==================== RESET KONFIGURASI SISTEM ====================
print_section_header "🔄 RESET KONFIGURASI SISTEM"

# Reset resolv.conf
run_task "Resetting resolv.conf" "chattr -i /etc/resolv.conf 2>/dev/null; rm -f /etc/resolv.conf 2>/dev/null; echo 'nameserver 8.8.8.8' > /etc/resolv.conf 2>/dev/null"

# Reset sysctl
run_task "Removing custom sysctl settings" "sed -i '/fs.file-max/d' /etc/sysctl.conf 2>/dev/null; sed -i '/nf_conntrack_max/d' /etc/sysctl.conf 2>/dev/null; sed -i '/nf_conntrack_tcp_timeout_time_wait/d' /etc/sysctl.conf 2>/dev/null"

# Restore .profile
run_task "Restoring .profile" "cat > /root/.profile << 'EOF'
# ~/.profile: executed by Bourne-compatible login shells.

if [ \"\$BASH\" ]; then
  if [ -f ~/.bashrc ]; then
    . ~/.bashrc
  fi
fi

mesg n || true
EOF" 2>/dev/null

# ==================== HAPUS SISA FILE ====================
print_section_header "🧹 MEMBERSIHKAN SISA FILE"

run_task "Cleaning temporary files" "rm -rf /tmp/*.log 2>/dev/null; rm -rf /tmp/*.sh 2>/dev/null"
run_task "Cleaning root directory" "rm -rf /root/install.log 2>/dev/null; rm -rf /root/tools.sh 2>/dev/null; rm -rf /root/setup.sh 2>/dev/null; rm -rf /root/pointing.sh 2>/dev/null; rm -rf /root/ssh-vpn.sh 2>/dev/null; rm -rf /root/ins-xray.sh 2>/dev/null; rm -rf /root/insshws.sh 2>/dev/null; rm -rf /root/set-br.sh 2>/dev/null; rm -rf /root/ohp.sh 2>/dev/null; rm -rf /root/update.sh 2>/dev/null; rm -rf /root/installsl.sh 2>/dev/null; rm -rf /root/udp-custom.sh 2>/dev/null; rm -rf /root/api-px.sh 2>/dev/null; rm -rf /root/subdomainx 2>/dev/null"

# Hapus file log
run_task "Removing log files" "rm -rf /var/log/xray 2>/dev/null; rm -rf /var/log/nginx 2>/dev/null"

# ==================== RELOAD SYSTEMD ====================
run_task "Reloading systemd" "systemctl daemon-reload 2>/dev/null"

# ==================== RESTORE PORT DEFAULT ====================
print_section_header "🔌 RESTORE PORT DEFAULT SSH"

# Pastikan SSH berjalan di port 22
run_task "Restoring SSH port 22" "sed -i 's/^Port .*/Port 22/' /etc/ssh/sshd_config 2>/dev/null; systemctl restart ssh 2>/dev/null"

# ==================== SELESAI ====================
clear
print_section_header "✅ UNINSTALL COMPLETE"

print_info "Semua komponen script telah dihapus:"
echo ""
print_success "XRAY & konfigurasi"
print_success "Nginx & WebSocket"
print_success "OHP & SlowDNS"
print_success "UDP Custom & API Server"
print_success "Dropbear & Stunnel"
print_success "OpenVPN & Badvpn"
print_success "Menu & tools tambahan"
print_success "File konfigurasi di /etc"
echo ""

print_warning "Beberapa catatan:"
print_info "1. Default SSH port 22 telah direstore"
print_info "2. Paket yang diinstall (nginx, dropbear, dll) TIDAK dihapus secara otomatis"
print_info "3. Untuk menghapus paket-paket tersebut, jalankan:"
echo -e "   ${MODERN_CYAN}   apt remove --purge nginx dropbear stunnel4 openvpn -y${RESET_ALL}"
echo ""

print_section_header "🔄 REBOOT REKOMENDASI"

echo -e "${YELLOW}  Apakah Anda ingin reboot sekarang? (y/n)${NC}"
read -p "  " answer

if [ "$answer" == "${answer#[Yy]}" ] ;then
    print_success "Uninstall selesai. Silakan reboot manual nanti."
    exit 0
else
    print_warning "System akan reboot dalam 5 detik..."
    sleep 5
    reboot
fi