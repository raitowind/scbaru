#!/bin/bash
echo "✨ FILE ENC BY PeyxDev (fixed)"
# ==========================================
# Color
RED='\033[0;31m'
NC='\033[0m'
GREEN='\033[0;32m'
ORANGE='\033[0;33m'
BLUE='\033[0;34m'
PURPLE='\033[0;35m'
CYAN='\033[0;36m'
LIGHT='\033[0;37m'
# ==========================================

export DEBIAN_FRONTEND=noninteractive

REPO="https://raw.githubusercontent.com/raitowind/scbaru/main/"
echo -e ""
date
echo ""

cd /root || exit 1

# ✅ Domain: input jika belum ada
if [[ -e /etc/xray/domain ]]; then
    domain=$(cat /etc/xray/domain)
else
    read -p "Masukkan domain VPS: " domain
    if [ -z "$domain" ]; then
        echo -e "[ ${RED}ERROR${NC} ] Domain kosong!"
        exit 1
    fi
    mkdir -p /etc/xray
    echo "$domain" > /etc/xray/domain
fi
echo -e "[ ${GREEN}INFO${NC} ] Domain: $domain"

echo -e "[ ${GREEN}INFO${NC} ] Install dependencies"
apt update -y
apt install -y iptables iptables-persistent chrony ntpdate \
    curl socat xz-utils wget apt-transport-https gnupg gnupg2 gnupg1 \
    dnsutils lsb-release cron bash-completion zip pwgen openssl unzip

echo -e "[ ${GREEN}INFO${NC} ] Setting time sync"
ntpdate pool.ntp.org 2>/dev/null || true
timedatectl set-ntp true
systemctl enable chrony
systemctl restart chrony
timedatectl set-timezone Asia/Jakarta

# ==========================================
# Install Xray
# ==========================================
echo -e "[ ${GREEN}INFO${NC} ] Install Xray core"

mkdir -p /run/xray /var/log/xray /etc/xray /etc/peyx/limit
chown www-data:www-data /run/xray
chown www-data:www-data /var/log/xray

# buat file log SEBELUM install, lalu chown ke www-data
touch /var/log/xray/access.log /var/log/xray/error.log \
      /var/log/xray/access2.log /var/log/xray/error2.log
chown www-data:www-data /var/log/xray/*.log
chmod 644 /var/log/xray/*.log

latest_version="v24.11.30"
# Xray-install terbaru tidak mengenal opsi -u; installer memakai user 'xray' sendiri.
bash -c "$(curl -fsSL https://github.com/XTLS/Xray-install/raw/main/install-release.sh)" @ install --version "$latest_version"

# Kembalikan hak akses log/run ke www-data sesuai service buatan kita
chown -R www-data:www-data /run/xray /var/log/xray
chmod 755 /run/xray /var/log/xray
chmod 644 /var/log/xray/*.log

# ✅ Verifikasi binary benar-benar ada
if [ ! -x /usr/local/bin/xray ]; then
    echo -e "[ ${RED}ERROR${NC} ] Xray binary gagal terinstall, abort!"
    exit 1
fi
echo -e "[ ${GREEN}OK${NC} ] Xray: $(/usr/local/bin/xray version | head -1)"

# ==========================================
# SSL cert via acme.sh
# ==========================================
echo -e "[ ${GREEN}INFO${NC} ] Request SSL cert"
systemctl stop nginx 2>/dev/null
systemctl stop haproxy 2>/dev/null

mkdir -p /root/.acme.sh
curl https://get.acme.sh | sh -s email=admin@$domain

/root/.acme.sh/acme.sh --upgrade --auto-upgrade
/root/.acme.sh/acme.sh --set-default-ca --server letsencrypt
/root/.acme.sh/acme.sh --issue -d "$domain" --standalone -k ec-256
/root/.acme.sh/acme.sh --installcert -d "$domain" \
    --fullchainpath /etc/xray/xray.crt \
    --keypath /etc/xray/xray.key --ecc

# renew script
cat > /usr/local/bin/ssl_renew.sh <<'EOS'
#!/bin/bash
/etc/init.d/nginx stop
/root/.acme.sh/acme.sh --cron --home /root/.acme.sh &> /root/renew_ssl.log
/etc/init.d/nginx start
EOS
chmod +x /usr/local/bin/ssl_renew.sh
if ! grep -q 'ssl_renew.sh' /var/spool/cron/crontabs/root 2>/dev/null; then
    (crontab -l 2>/dev/null; echo "15 03 */3 * * /usr/local/bin/ssl_renew.sh") | crontab
fi

mkdir -p /home/vps/public_html

# ==========================================
# Config Xray — BAWAAN, hanya + tag direct
# ==========================================
cat > /etc/xray/config.json << 'EOF'
{
  "log": {
    "access": "/var/log/xray/access.log",
    "error": "/var/log/xray/error.log",
    "loglevel": "warning"
  },
  "inbounds": [
    {
      "listen": "127.0.0.1",
      "port": 10000,
      "protocol": "dokodemo-door",
      "settings": { "address": "127.0.0.1" },
      "tag": "api"
    },
    {
      "listen": "127.0.0.1",
      "port": "10001",
      "protocol": "vless",
      "settings": {
        "decryption": "none",
        "clients": []
      },
      "streamSettings": {
        "network": "ws",
        "wsSettings": { "path": "/vless" }
      }
    },
    {
      "listen": "127.0.0.1",
      "port": "10002",
      "protocol": "vmess",
      "settings": {
        "clients": []
      },
      "streamSettings": {
        "network": "ws",
        "wsSettings": { "path": "/vmess" }
      }
    },
    {
      "listen": "127.0.0.1",
      "port": "10003",
      "protocol": "trojan",
      "settings": {
        "decryption": "none",
        "clients": [],
        "udp": true
      },
      "streamSettings": {
        "network": "ws",
        "wsSettings": { "path": "/trojan" }
      }
    },
    {
      "listen": "127.0.0.1",
      "port": "10004",
      "protocol": "shadowsocks",
      "settings": {
        "clients": [],
        "network": "tcp,udp"
      },
      "streamSettings": {
        "network": "ws",
        "wsSettings": { "path": "/ss-ws" }
      }
    },
    {
      "listen": "127.0.0.1",
      "port": "10005",
      "protocol": "vless",
      "settings": {
        "decryption": "none",
        "clients": []
      },
      "streamSettings": {
        "network": "grpc",
        "grpcSettings": { "serviceName": "vless-grpc" }
      }
    },
    {
      "listen": "127.0.0.1",
      "port": "10006",
      "protocol": "vmess",
      "settings": {
        "clients": []
      },
      "streamSettings": {
        "network": "grpc",
        "grpcSettings": { "serviceName": "vmess-grpc" }
      }
    },
    {
      "listen": "127.0.0.1",
      "port": "10007",
      "protocol": "trojan",
      "settings": {
        "decryption": "none",
        "clients": []
      },
      "streamSettings": {
        "network": "grpc",
        "grpcSettings": { "serviceName": "trojan-grpc" }
      }
    },
    {
      "listen": "127.0.0.1",
      "port": "10008",
      "protocol": "shadowsocks",
      "settings": {
        "clients": [],
        "network": "tcp,udp"
      },
      "streamSettings": {
        "network": "grpc",
        "grpcSettings": { "serviceName": "ss-grpc" }
      }
    }
  ],
  "outbounds": [
    { "protocol": "freedom", "settings": {}, "tag": "direct" },
    { "protocol": "blackhole", "settings": {}, "tag": "blocked" }
  ],
  "routing": {
    "rules": [
      {
        "type": "field",
        "ip": ["127.0.0.1/8","100.64.0.0/10","169.254.0.0/16","172.16.0.0/12","192.0.0.0/24","192.0.2.0/24","192.168.0.0/16","198.18.0.0/15","198.51.100.0/24","203.0.113.0/24","::1/128","fc00::/7","fe80::/10"],
        "outboundTag": "direct"
      },
      {
        "type": "field",
        "ip": ["0.0.0.0/0"],
        "outboundTag": "direct"
      },
      { "inboundTag": ["api"], "outboundTag": "api", "type": "field" },
      { "type": "field", "outboundTag": "blocked", "protocol": ["bittorrent"] }
    ]
  },
  "stats": {},
  "api": {
    "services": ["StatsService"],
    "tag": "api"
  },
  "policy": {
    "levels": {
      "0": { "statsUserDownlink": true, "statsUserUplink": true }
    },
    "system": {
      "statsInboundUplink": true,
      "statsInboundDownlink": true,
      "statsOutboundUplink": true,
      "statsOutboundDownlink": true
    }
  }
}
EOF

# ==========================================
# systemd services
# ==========================================
rm -rf /etc/systemd/system/xray.service.d /etc/systemd/system/xray@.service

cat > /etc/systemd/system/xray.service <<'EOF'
[Unit]
Description=Xray Service
Documentation=https://github.com/xtls
After=network.target nss-lookup.target

[Service]
User=www-data
CapabilityBoundingSet=CAP_NET_ADMIN CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ExecStart=/usr/local/bin/xray run -config /etc/xray/config.json
Restart=on-failure
RestartPreventExitStatus=23
LimitNPROC=10000
LimitNOFILE=1000000

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/runn.service <<'EOF'
[Unit]
Description=casper9
After=network.target

[Service]
Type=simple
ExecStartPre=-/usr/bin/mkdir -p /var/run/xray
ExecStart=/usr/bin/chown www-data:www-data /var/run/xray
Restart=on-abort

[Install]
WantedBy=multi-user.target
EOF

# ==========================================
# nginx & haproxy config
# ==========================================
wget -O /etc/nginx/conf.d/xray.conf "${REPO}install/xray.conf"
wget -O /etc/haproxy/haproxy.cfg "${REPO}install/haproxy.cfg"
sed -i "s/xxx/${domain}/g" /etc/nginx/conf.d/xray.conf
sed -i "s/xxx/${domain}/g" /etc/haproxy/haproxy.cfg

cat /etc/xray/xray.key /etc/xray/xray.crt | tee /etc/haproxy/hap.pem > /dev/null

# ==========================================
# Enable & start
# ==========================================
echo -e "[ ${GREEN}INFO${NC} ] Restart all services"
systemctl daemon-reload

systemctl enable xray
systemctl restart xray
systemctl restart nginx 2>/dev/null
systemctl enable haproxy
systemctl restart haproxy
systemctl enable runn
systemctl restart runn

sleep 2

# ✅ Verifikasi Xray benar-benar running
if ! systemctl is-active --quiet xray; then
    echo -e "[ ${RED}ERROR${NC} ] Xray gagal start. Log:"
    journalctl -u xray -n 20 --no-pager
    exit 1
fi

# ✅ Verifikasi test config
if ! /usr/local/bin/xray run -config /etc/xray/config.json -test >/dev/null 2>&1; then
    echo -e "[ ${RED}ERROR${NC} ] Config Xray invalid!"
    /usr/local/bin/xray run -config /etc/xray/config.json -test
    exit 1
fi

echo -e "[ ${GREEN}OK${NC} ] Xray running, config valid"

yellow() { echo -e "\\033[33;1m${*}\\033[0m"; }
yellow "xray/Vmess"
yellow "xray/Vless"

# hapus script sendiri dengan aman
rm -f "$0"