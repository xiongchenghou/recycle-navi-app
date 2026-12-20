#!/bin/bash
# recycle-navi デモ機の初回構築（秘密はこの機内で生成し、外へ出さない）
# 使い方と開停機の説明は私有リポジトリ recycle-navi-private の docs/RUNBOOK-demo-machine.md
# -x は付けない: 生成した DB パスワードが展開後の形でログとコンソール出力に残る
set -euo pipefail
install -m 600 /dev/null /var/log/demo-setup.log
exec > >(tee -a /var/log/demo-setup.log) 2>&1
timedatectl set-timezone Asia/Tokyo
# swap 2GB（t4g.small は 2GB しかない）
if [ ! -f /swapfile ]; then dd if=/dev/zero of=/swapfile bs=1M count=2048; chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile; echo '/swapfile none swap defaults 0 0' >> /etc/fstab; fi
dnf install -y postgresql15-server postgresql15-contrib java-21-amazon-corretto-headless git tar
dnf install -y maven-amazon-corretto21 || dnf install -y maven
# PostgreSQL 15
postgresql-setup --initdb || true
sed -i -E 's/^(host\s+all\s+all\s+(127\.0\.0\.1\/32|::1\/128)\s+)\S+/\1scram-sha-256/' /var/lib/pgsql/data/pg_hba.conf
systemctl enable --now postgresql
install -d -m 700 /opt/scrap-metal
if [ ! -f /opt/scrap-metal/.env ]; then
  DBPW=$(openssl rand -hex 24)
  # 引数に載せず標準入力で渡す（ps にも出さない）
  sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
ALTER USER postgres PASSWORD '$DBPW';
SQL
  sudo -u postgres createdb scrapmetaldb
  umask 077
  cat > /opt/scrap-metal/.env <<ENV
DEMO_MODE=true
ENV_LABEL=Web-Demo
DB_URL=jdbc:postgresql://127.0.0.1:5432/scrapmetaldb
DB_USERNAME=postgres
DB_PASSWORD=$DBPW
JWT_SECRET=$(openssl rand -hex 48)
APP_COUNTER_CODE_PEPPER=$(openssl rand -hex 32)
# 最初の操作員（demo・staff1・staff2）の初期パスワード。機内で生成し外へ出さない（見るときは SSM で .env を読む）
APP_INITIAL_OPERATOR_PASSWORD=$(openssl rand -hex 12)
AUTH_ENABLED=true
CORS_ORIGINS=https://demo.recycle-navi.co.jp
DB_POOL_MAX=10
BACKUP_ENABLED=false
RECEIVABLE_REMINDER_ENABLED=false
SYNC_HEALTH_SCHEDULED=false
SYNC_HEALTH_ALERT_POLL=false
EMAIL_ENABLED=false
SLACK_ENABLED=false
LINE_ENABLED=false
COMPANY_LOOKUP_AI_ENABLED=false
ANTHROPIC_API_KEY=
ENV
  umask 022
fi
# ソース（公開リポジトリの main）から jar を作る
if [ ! -d /opt/scrap-metal/src ]; then git clone --depth 1 https://github.com/xiongchenghou/recycle-navi-app.git /opt/scrap-metal/src; fi
cd /opt/scrap-metal/src/excel/scrap-metal-system/backend
mvn -q -B clean package -DskipTests
cp target/*.jar /opt/scrap-metal/app.jar
git -C /opt/scrap-metal/src rev-parse HEAD > /opt/scrap-metal/BUILT_FROM
cat > /etc/systemd/system/scrap-metal.service <<'UNIT'
[Unit]
Description=recycle-navi demo backend
After=network.target postgresql.service
Requires=postgresql.service
[Service]
EnvironmentFile=/opt/scrap-metal/.env
WorkingDirectory=/opt/scrap-metal
ExecStart=/usr/bin/java -Xms256m -Xmx768m -Duser.timezone=Asia/Tokyo -jar /opt/scrap-metal/app.jar
Restart=on-failure
[Install]
WantedBy=multi-user.target
UNIT
# Caddy（公式リリース・sha512 照合）
if [ ! -x /usr/local/bin/caddy ]; then
  V=2.8.4; cd /tmp
  curl -fsSLO https://github.com/caddyserver/caddy/releases/download/v$V/caddy_${V}_linux_arm64.tar.gz
  curl -fsSLO https://github.com/caddyserver/caddy/releases/download/v$V/caddy_${V}_checksums.txt
  grep " caddy_${V}_linux_arm64.tar.gz" caddy_${V}_checksums.txt | sha512sum -c -
  tar xzf caddy_${V}_linux_arm64.tar.gz caddy && install -m 755 caddy /usr/local/bin/caddy
fi
id caddy || useradd --system --home /var/lib/caddy --create-home --shell /sbin/nologin caddy
install -d -m 755 /etc/caddy
cat > /etc/caddy/Caddyfile <<'CF'
api-demo.recycle-navi.co.jp {
	reverse_proxy 127.0.0.1:8080
}
CF
chmod 644 /etc/caddy/Caddyfile
cat > /etc/systemd/system/caddy.service <<'UNIT'
[Unit]
Description=Caddy
After=network-online.target
Wants=network-online.target
[Service]
User=caddy
Group=caddy
ExecStart=/usr/local/bin/caddy run --environ --config /etc/caddy/Caddyfile
ExecReload=/usr/local/bin/caddy reload --config /etc/caddy/Caddyfile
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=on-failure
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now scrap-metal caddy
echo DEMO_SETUP_DONE
