# 部署操作指南 — Vercel (前端) + AWS Tokyo (后端 + 数据库)

> 本文档是给 Claude Code 会话执行部署操作的完整指南。
> 请严格按照步骤顺序执行，每一步都有明确的输入输出和验证方法。

---

## 项目概况

- **GitHub 仓库**: https://github.com/xiongchenghou/recycle-navi-app (公开)
- **后端**: Spring Boot 3.5.8 + Java 21 + MyBatis Plus + PostgreSQL
- **前端**: React 19 + TypeScript + Vite 7 + Tailwind CSS
- **域名**: recycle-navi.co.jp（已购买）

## 目标架构

```
用户(日本) → Vercel CDN(东京边缘) → React SPA (app.recycle-navi.co.jp)
                ↓ API请求 (VITE_API_URL)
         AWS ap-northeast-1 (东京)
         ├── EC2 t3.medium (Spring Boot JAR + Nginx reverse proxy + SSL)
         ├── RDS PostgreSQL 15 (db.t3.small, 20GB gp3)
         └── S3 (图片存储，将来扩展)
```

---

## 前置条件

1. AWS 账号已创建并登录
2. 域名 `recycle-navi.co.jp` 已购买（在域名注册商处管理DNS）
3. GitHub CLI 已认证 (`gh auth status` 通过)
4. 本地 PostgreSQL 数据库 `scrapmetaldb` 已有业务数据需要迁移

---

## 第一阶段：安装 AWS CLI

### 1.1 安装 AWS CLI (Windows)

```bash
# 方法1: winget (推荐)
winget install Amazon.AWSCLI

# 方法2: 手动下载 MSI
# https://awscli.amazonaws.com/AWSCLIV2.msi
```

### 1.2 配置 AWS CLI

```bash
aws configure
# AWS Access Key ID: (从 AWS Console → IAM → 用户 → 安全凭证 → 创建访问密钥)
# AWS Secret Access Key: (同上)
# Default region name: ap-northeast-1
# Default output format: json
```

**验证**: `aws sts get-caller-identity` 应返回账号信息。

---

## 第二阶段：创建 RDS PostgreSQL 数据库

### 2.1 创建安全组 (RDS 专用)

```bash
# 获取默认 VPC ID
aws ec2 describe-vpcs --filters "Name=isDefault,Values=true" --query "Vpcs[0].VpcId" --output text --region ap-northeast-1

# 创建安全组
aws ec2 create-security-group \
  --group-name scrap-metal-rds-sg \
  --description "RDS PostgreSQL for Scrap Metal System" \
  --vpc-id <上面获取的VPC_ID> \
  --region ap-northeast-1

# 记录返回的 GroupId (sg-xxxxxxxx)
```

### 2.2 创建 RDS 实例

> ⚠️ 下面是**当初创建时**用的参数（`db.t3.micro`）。**现在生产跑的是 `db.t3.small`**
> （2026-09-20 AWS 实测）。要重建的话直接用 `db.t3.small`，否则会造出小一号的库。

```bash
aws rds create-db-instance \
  --db-instance-identifier scrap-metal-db \
  --db-instance-class db.t3.micro \
  --engine postgres \
  --engine-version "15" \
  --master-username postgres \
  --master-user-password "<设置一个强密码，至少16位，包含大小写字母和数字>" \
  --allocated-storage 20 \
  --storage-type gp3 \
  --db-name scrapmetaldb \
  --vpc-security-group-ids <RDS安全组ID> \
  --availability-zone ap-northeast-1a \
  --backup-retention-period 7 \
  --no-multi-az \
  --publicly-accessible \
  --region ap-northeast-1 \
  --tags Key=Project,Value=ScrapMetalSystem
```

> **注意**: `--publicly-accessible` 是为了初始数据迁移方便。生产稳定后建议关闭。

### 2.3 等待 RDS 启动

```bash
# 查询状态（约5-10分钟）
aws rds describe-db-instances \
  --db-instance-identifier scrap-metal-db \
  --query "DBInstances[0].DBInstanceStatus" \
  --output text \
  --region ap-northeast-1

# 状态变为 "available" 后继续
```

### 2.4 获取 RDS 端点

```bash
aws rds describe-db-instances \
  --db-instance-identifier scrap-metal-db \
  --query "DBInstances[0].Endpoint.Address" \
  --output text \
  --region ap-northeast-1

# 返回类似: scrap-metal-db.xxxxxxxxxxxx.ap-northeast-1.rds.amazonaws.com
# 记录此端点地址
```

### 2.5 开放 RDS 安全组端口

```bash
# 允许 PostgreSQL 端口(5432)从任何IP访问（初始迁移用，稍后限制）
aws ec2 authorize-security-group-ingress \
  --group-id <RDS安全组ID> \
  --protocol tcp \
  --port 5432 \
  --cidr 0.0.0.0/0 \
  --region ap-northeast-1
```

### 2.6 测试连接

```bash
# 本地测试连接
psql -h <RDS端点地址> -U postgres -d scrapmetaldb
# 输入密码后应进入 psql 命令行
# \q 退出
```

### 2.7 迁移本地数据到 RDS

```bash
# 第一步: 从本地 PostgreSQL 导出数据
pg_dump -h localhost -U postgres -d scrapmetaldb --no-owner --no-privileges -F c -f scrapmetaldb_backup.dump

# 第二步: 导入到 RDS
pg_restore -h <RDS端点地址> -U postgres -d scrapmetaldb --no-owner --no-privileges -F c scrapmetaldb_backup.dump

# 如果 scrapmetaldb 还没有数据，可以跳过此步骤
# Spring Boot 启动时由 Flyway 自动执行 db/migration/ 下尚未应用的迁移创建/升级所有表
# (Flyway 是唯一 DDL 事实源; spring.sql.init.mode 默认 never, schema.sql 不再执行)
# 生产库版本以部署前后的 flyway_schema_history 实测为准，不以本文档快照推断
#    适用済V1-V131不改写；本候选临时V132/V133/V134/V136（V133 一時計量票は main 合流・配布済み）；其他新DDL从V239__开始，合流瞬间按规则A重新确认
```

### 2.8 收紧 RDS 安全组（数据迁移完成后）

```bash
# 删除公开访问规则
aws ec2 revoke-security-group-ingress \
  --group-id <RDS安全组ID> \
  --protocol tcp \
  --port 5432 \
  --cidr 0.0.0.0/0 \
  --region ap-northeast-1

# 改为只允许 EC2 安全组访问（EC2创建后执行）
aws ec2 authorize-security-group-ingress \
  --group-id <RDS安全组ID> \
  --protocol tcp \
  --port 5432 \
  --source-group <EC2安全组ID> \
  --region ap-northeast-1
```

---

## 第三阶段：创建 EC2 实例并部署后端

### 3.1 创建 EC2 安全组

```bash
aws ec2 create-security-group \
  --group-name scrap-metal-ec2-sg \
  --description "EC2 for Scrap Metal Backend" \
  --vpc-id <VPC_ID> \
  --region ap-northeast-1

# 开放端口: HTTP(80) + HTTPS(443) のみ。**22(SSH)は開けない**
# 本番はこの構成で運用しており、シェルは SSM Session Manager から取る。
# 22 を開け直そうとしないこと —— 開けないのが現行の設計であって、不具合ではない。

aws ec2 authorize-security-group-ingress \
  --group-id <EC2安全组ID> \
  --protocol tcp --port 80 --cidr 0.0.0.0/0 \
  --region ap-northeast-1

aws ec2 authorize-security-group-ingress \
  --group-id <EC2安全组ID> \
  --protocol tcp --port 443 --cidr 0.0.0.0/0 \
  --region ap-northeast-1
```

### 3.2 配置 SSM 接入（SSH 密钥对不需要）

シェルは SSM Session Manager から取るので、`.pem` は作らない（作っても 22 番が閉じていて使えない）。
EC2 のインスタンスプロファイルに `AmazonSSMManagedInstanceCore` が付いていれば足りる。

```bash
# 実行ロールを作ってインスタンスに紐づける（既に付いていれば不要）
aws iam create-role --role-name scrap-metal-ec2-ssm \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam attach-role-policy --role-name scrap-metal-ec2-ssm \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws iam create-instance-profile --instance-profile-name scrap-metal-ec2-ssm
aws iam add-role-to-instance-profile --instance-profile-name scrap-metal-ec2-ssm \
  --role-name scrap-metal-ec2-ssm

# 接続確認（PingStatus が Online なら OK）
aws ssm describe-instance-information \
  --filters "Key=InstanceIds,Values=<infra.env:INSTANCE_ID>" \
  --query 'InstanceInformationList[0].PingStatus' --output text --region ap-northeast-1
```

### 3.3 启动 EC2 实例

```bash
# 查找最新 Amazon Linux 2023 AMI
aws ec2 describe-images \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-x86_64" "Name=state,Values=available" \
  --query "sort_by(Images, &CreationDate)[-1].ImageId" \
  --output text \
  --region ap-northeast-1

# 启动实例
aws ec2 run-instances \
  --image-id <上面获取的AMI_ID> \
  --instance-type t3.medium \
  --key-name scrap-metal-key \
  --security-group-ids <EC2安全组ID> \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":20,"VolumeType":"gp3"}}]' \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=scrap-metal-backend}]' \
  --region ap-northeast-1

# 记录返回的 InstanceId (i-xxxxxxxx)
```

### 3.4 分配弹性IP

```bash
# 分配弹性IP
aws ec2 allocate-address --domain vpc --region ap-northeast-1
# 记录 AllocationId 和 PublicIp

# 绑定到实例
aws ec2 associate-address \
  --instance-id <EC2实例ID> \
  --allocation-id <弹性IP的AllocationId> \
  --region ap-northeast-1
```

### 3.5 连接服务器并配置（SSM Session Manager）

```bash
export AWS_PROFILE=jinwa-admin        # SSO。長期アクセスキーは失効済み
aws sso login --profile jinwa-admin
aws ssm start-session --target <infra.env:INSTANCE_ID> --region ap-northeast-1
```

> ⚠️ `ssh -i scrap-metal-key.pem ec2-user@<弹性IP>` は**繋がらない**。
> セキュリティグループが 80/443 しか開いていないため、届かずタイムアウトするだけ。
> EC2 Instance Connect で公開鍵を送っても同じ理由で無駄。

连接后，在 EC2 上执行以下命令（SSM のシェルは root。`sudo` は付いていても害はない）：

```bash
# ── 安装 Java 21 ──
sudo dnf install -y java-21-amazon-corretto-headless

# ── 验证 Java ──
java -version
# 应显示 java version "21.x.x"

# ── 安装 Nginx ──
sudo dnf install -y nginx
sudo systemctl enable nginx

# ── 安装 certbot (Let's Encrypt SSL) ──
sudo dnf install -y certbot python3-certbot-nginx

# ── 创建应用目录 ──
sudo mkdir -p /opt/scrap-metal
sudo chown ec2-user:ec2-user /opt/scrap-metal
```

### 3.6 上传 JAR 文件

从**本地机器**执行：

```bash
# 确保已构建最新 JAR
cd excel/scrap-metal-system/backend
mvn clean package -DskipTests

# 上传到 EC2(22 番が閉じているので scp は届かない。S3 の署名付き URL を中継する)
#
# 通常は ./scripts/deploy-backend.sh が build → S3 → presign → SSM 取得 + md5 照合 →
# .prev_release 記録 → symlink 切替 → 再起動 + 健康检查 まで全部やる。
# 以下は緊急時に手で叩くときの最小形:
export AWS_PROFILE=jinwa-admin
DEPLOY_BUCKET=jinwa-site-backup-<infra.env:AWS_ACCOUNT_ID>-ap-northeast-1
JAR=app-$(date +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD).jar
aws s3 cp target/scrap-metal-backend-1.0.0.jar "s3://$DEPLOY_BUCKET/deploy/$JAR"
URL=$(aws s3 presign "s3://$DEPLOY_BUCKET/deploy/$JAR" --expires-in 3600)

# SSM の --parameters はカンマで分割されるため、URL は base64 に包んで渡す
CMD=$(printf 'curl -fsS -o /opt/scrap-metal/releases/%s "%s"' "$JAR" "$URL" | base64 | tr -d '\n')
aws ssm send-command --instance-ids <infra.env:INSTANCE_ID> \
  --document-name AWS-RunShellScript \
  --parameters commands="echo $CMD | base64 -d | bash"

# 転送後、中継ファイルは必ず消す
aws s3 rm "s3://$DEPLOY_BUCKET/deploy/$JAR"
```

### 3.7 创建环境变量文件

在 EC2 上创建 `/opt/scrap-metal/.env`:

```bash
cat > /opt/scrap-metal/.env << 'EOF'
# Database
DB_URL=jdbc:postgresql://<RDS端点地址>:5432/scrapmetaldb
DB_USERNAME=postgres
DB_PASSWORD=<RDS密码>

# JWT
JWT_SECRET=<随机生成的64字符密钥，用 openssl rand -base64 48 生成>

# CORS (允许前端域名访问API)
CORS_ORIGINS=https://app.recycle-navi.co.jp,https://kaisha.recycle-navi.co.jp,https://recycle-navi.co.jp,http://localhost:*

# Schema (Flyway 是唯一 DDL 事实源, 默认启用; schema.sql 默认不执行)
FLYWAY_ENABLED=true
# schema.sql 旧初始化入口不再设置，保持 Spring 默认关闭

# 环境标签(显示在界面上, 区分环境)
ENV_LABEL=Web-Prod

# VBA(Excel)连携通道共享密钥; 未设置时 VBA 端点整体 403(fail-closed)
VBA_API_KEY=<随机生成的共享密钥>

# 扫描代理(办公室 Windows PC / EPSON PX-M791FT)通道共享密钥(`X-Scanner-Key`)。V74
# ⚠️ 必须与 VBA_API_KEY 不同 —— 9/1 切源流程会把 VBA_API_KEY 清空，共用会让扫描连携同日死掉
SCANNER_AGENT_KEY=<随机生成的共享密钥>
# 会社しらべ（kaisha.recycle-navi.co.jp・V98）: 端末通路の開閉。既定 false = 閉じている
COMPANY_LOOKUP_ENABLED=true
# 端末令牌 Cookie の Secure（本番は true のまま）
COMPANY_LOOKUP_COOKIE_SECURE=true
# 会社しらべ車道の上限（分/日/端末）。0 = 閉じる（止血弁・再デプロイ不要）。既定 8/300/8
# NTA_LANE_LOOKUP_PER_MIN=8
# NTA_LANE_LOOKUP_PER_DAY=300
# NTA_PER_DEVICE_PER_MIN=8
# 身份证 OCR(Claude API)。留空则 OCR 一律 SKIPPED，保存与查看不受影响
ANTHROPIC_API_KEY=
# V92: Google Cloud Vision（会社設定で google を選んだときだけ使う。空なら google 選択時の写しは SKIPPED）
GOOGLE_VISION_API_KEY=

# Logging (生产环境)
LOG_LEVEL_ROOT=WARN
LOG_LEVEL_APP=INFO
LOG_LEVEL_MYBATIS=WARN
MYBATIS_LOG_IMPL=org.apache.ibatis.logging.nologging.NoLoggingImpl

# Email (根据需要启用)
EMAIL_ENABLED=false
MAIL_USERNAME=admin@recycle-navi.co.jp
MAIL_PASSWORD=

# LINE (根据需要启用)
LINE_ENABLED=false
LINE_BOT_TOKEN=
LINE_GROUP_ID=

# Slack (根据需要启用。通知设定画面で一度でも保存すると DB 側が優先され、ここは読まれない)
SLACK_ENABLED=false
SLACK_WEBHOOK_URL=

# Auth
AUTH_ENABLED=true

# Backup
BACKUP_ENABLED=true
BACKUP_DIR=/opt/scrap-metal/backups
PG_DUMP_PATH=/usr/bin/pg_dump
EOF

# 安全权限
chmod 600 /opt/scrap-metal/.env
```

### 3.8 创建 systemd 服务

```bash
sudo tee /etc/systemd/system/scrap-metal.service > /dev/null << 'EOF'
[Unit]
Description=Scrap Metal Recycling Backend
After=network.target

[Service]
User=ec2-user
WorkingDirectory=/opt/scrap-metal
EnvironmentFile=/opt/scrap-metal/.env
# -Djava.awt.headless=true: V74 的身份证 OCR 会用 ImageIO 缩图。
# 无头模式没写死时，AWT 在没有显示器的 EC2 上可能尝试连接 X server 而抛异常。
ExecStart=/usr/bin/java -Djava.awt.headless=true -Xms256m -Xmx512m -jar /opt/scrap-metal/app.jar
Restart=always
RestartSec=10
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

# 启动服务
sudo systemctl daemon-reload
sudo systemctl enable scrap-metal
sudo systemctl start scrap-metal

# 验证
sudo systemctl status scrap-metal
# 应显示 active (running)

# 查看日志
sudo journalctl -u scrap-metal -f --no-pager -n 50
# 等待看到 "Started Scrap Metal Recycling Management System" 字样
```

### 3.9 配置 Nginx 反向代理

```bash
sudo tee /etc/nginx/conf.d/scrap-metal.conf > /dev/null << 'EOF'
server {
    listen 80;
    server_name api.recycle-navi.co.jp;

    # Let's Encrypt 验证路径
    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 大文件上传支持（图片）
        client_max_body_size 10M;

        # WebSocket 支持（将来可能需要）
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
EOF

# 测试 Nginx 配置
sudo nginx -t

# 重载 Nginx
sudo systemctl restart nginx
```

### 3.10 验证后端运行

```bash
# 在 EC2 内部测试
curl http://localhost:8080/api/auth/operators
# 应返回操作员 JSON 列表

# 从外部测试 (本地机器)
curl http://<弹性IP>/api/auth/operators
# 应返回同样结果
```

---

## 第四阶段：DNS 配置

在域名注册商（Cloudflare / Google Domains / Namecheap 等）添加以下 DNS 记录：

| 类型 | 名称 | 值 | TTL |
|------|------|-----|-----|
| A | `api` | `<EC2弹性IP>` | 300 |
| CNAME | `app` | `cname.vercel-dns.com` | 300 |

> `app.recycle-navi.co.jp` 的 CNAME 值在 Vercel 部署后会给出确切值，先设置 `cname.vercel-dns.com`。

**验证 DNS 生效**:

```bash
nslookup api.recycle-navi.co.jp
# 应解析到 EC2 弹性IP

curl http://api.recycle-navi.co.jp/api/auth/operators
# 应返回数据
```

---

## 第五阶段：SSL 证书 (Let's Encrypt)

DNS 生效后，在 EC2 上执行：

```bash
# 申请 SSL 证书
sudo certbot --nginx -d api.recycle-navi.co.jp --non-interactive --agree-tos --email admin@recycle-navi.co.jp

# certbot 会自动修改 Nginx 配置添加 SSL
# 验证
curl https://api.recycle-navi.co.jp/api/auth/operators

# 设置自动续期
sudo systemctl enable certbot-renew.timer
```

---

## 第六阶段：Vercel 前端部署

### 6.1 安装 Vercel CLI

```bash
npm install -g vercel
```

### 6.2 登录 Vercel

```bash
vercel login
# 选择邮箱登录或 GitHub OAuth
```

### 6.3 部署前端

```bash
cd excel/scrap-metal-system/frontend

# 首次部署 (交互式设置)
vercel

# 提示回答:
# Set up and deploy? → Y
# Which scope? → (选择个人账户)
# Link to existing project? → N
# Project name? → scrap-metal-frontend
# Framework? → Vite
# Root directory? → ./  (当前目录)
# Build Command? → npm run build  (或留空用默认)
# Output Directory? → dist
# Override settings? → N
```

### 6.4 设置环境变量

```bash
# 设置生产环境变量
vercel env add VITE_API_URL
# 选择 Production
# 值: https://api.recycle-navi.co.jp/api
```

### 6.5 生产部署

```bash
vercel --prod
```

### 6.6 绑定自定义域名

```bash
vercel domains add app.recycle-navi.co.jp
```

Vercel 会告诉你需要设置的 DNS 记录。通常是:
- `app.recycle-navi.co.jp` → CNAME → `cname.vercel-dns.com`

### 6.7 验证

浏览器访问 `https://app.recycle-navi.co.jp`，应看到登录页面。

---

## 第七阶段：端到端验证

### 检查清单

| # | 验证项 | 方法 | 预期结果 |
|---|--------|------|----------|
| 1 | 前端加载 | 访问 `https://app.recycle-navi.co.jp` | 显示登录页面 |
| 2 | API 连通 | `curl https://api.recycle-navi.co.jp/api/auth/branding` | 返回公司品牌信息 JSON(公开端点; `/auth/operators` 需 JWT) |
| 3 | 登录 | ログインID(loginCode)+密码登录 | JWT 获取成功，跳转仪表板 |
| 4 | 创建伝票 | 新建伝票 → 保存 | 保存成功，数据写入 RDS |
| 5 | 查询伝票 | 取引履歴搜索 | 显示已保存的伝票 |
| 6 | 打印功能 | 点击打印 | A4三联伝票打印预览 |
| 7 | 数据库连接 | `psql -h <RDS端点> -U postgres -d scrapmetaldb -c "SELECT count(*) FROM slips"` | 返回伝票数 |
| 8 | Flyway 版本 | `psql ... -c "SELECT max(version::int) FROM flyway_schema_history WHERE success"` | 以部署前后实际查询结果为准；必须无失败迁移 |
| 9 | 買掛金冒烟(F1) | 登录后访问 `/payables`(或 `GET /api/payables/summary` 带 JWT) | 返回買掛金数据 |
| 10 | 税理士報告冒烟(F2) | ADMIN 访问 `/tax-reports`; OPERATOR 调 `GET /api/tax-reports/history` | ADMIN 正常; OPERATOR 应 403 |
| 11 | 権限分離冒烟(F6) | OPERATOR 登录;再用 OPERATOR 调 `GET /api/stats/dashboard` 与 `GET /api/operators/manage` | OPERATOR 登录落 `/new-slip`(非 dashboard);两个 API 均应 403(ADMIN 则 200)。`/field-board`、`/api/weighing-cards` 已不存在(404) |
| 12 | 打印快照冒烟(F3, F6后保留) | `GET /api/print-tasks/count`;对已印伝票 `GET /api/slips/{id}/print-pdf?reprint=true` | 返回失败任务数;重印从快照渲染(无快照应 404,不读生数据) |
| 13 | 経費科目冒烟(F4) | `GET /api/expense-accounts`; OPERATOR 调 `POST /api/expense-accounts` | GET 返回 10 大分类科目; OPERATOR POST 应 403 |
| 14 | 品目治理冒烟(F4) | OPERATOR 用 `PUT /api/products/{id}` 只改単価 → 再试改 `name` | 改単価 200(**端点整体非 ADMIN 限定**);改名应 403「商品名の変更には管理者権限が必要です」 |
| 15 | 顧客統合冒烟(F4) | `GET /api/customers/{targetId}/merge-preview?sourceId=` | 返回左右比较+食い違い警告(统合执行不可撤销,冒烟只做 preview) |
| 16 | 同期健全性冒烟(F5) | ADMIN/OPERATOR 调 `GET /api/sync-health/summary`; 其他角色同路径 | 前者 200; 后者应 403。夜间 23:30 JST 自动采样 |

> **部署顺序提示**: 部署前先 `git push`，并以生产 `flyway_schema_history` 实测版本为基线；本候选仅新增 V71。

---

## 环境变量完整参考

### EC2 后端 (`/opt/scrap-metal/.env`)

| 变量名 | 说明 | 示例值 | 是否必填 |
|--------|------|--------|----------|
| `DB_URL` | RDS 连接串 | `jdbc:postgresql://xxx.rds.amazonaws.com:5432/scrapmetaldb` | 必填 |
| `DB_USERNAME` | 数据库用户 | `postgres` | 必填 |
| `DB_PASSWORD` | 数据库密码 | `<强密码>` | 必填 |
| `JWT_SECRET` | JWT 签名密钥 | `<openssl rand -base64 48>` | 必填 |
| `CORS_ORIGINS` | 允许的前端域名 | `https://app.recycle-navi.co.jp,https://kaisha.recycle-navi.co.jp,http://localhost:*` | 必填。会社しらべ的本番 origin 要**精确**列出，不要写 `https://*.vercel.app`。Excel v4 加载项（`excel-addin/`）上线时，要把它的配信 origin 精确追加进来（本地开发用的 `https://localhost:*` 只在未设此变量时作为默认值生效） |
| `FLYWAY_ENABLED` | 启用 Flyway 迁移(唯一 DDL 事实源) | `true` | 默认true |
| Legacy SQL initialization | schema.sql 直接执行模式(已废弃，固定关闭) | 仅 Flyway 负责 DDL | 默认关闭 |
| `ENV_LABEL` | 环境标签(界面显示) | `Web-Prod` | 默认Web-Local |
| `VBA_API_KEY` | VBA 连携通道共享密钥(`X-Vba-Key` 头校验) | `<随机密钥>` | 未设置时 VBA 端点整体 403(fail-closed) |
| `VBA_CHANNEL_ENABLED` | VBA(Excel) 连携通道开关(2026-10-23 大王裁定关闭) | `false` | 默认 `false`:全部 `X-Vba-Key` 端点在验钥匙之前返回 **410**。只有紧急重开时才设 `true` 并重启;伝票・`vba_sync_logs` 不受影响 |
| `SCANNER_AGENT_KEY` | 扫描代理通道共享密钥(`X-Scanner-Key` 头校验, V74) | `<随机密钥>` | 未设置时 `/scanner-agent/poll` 与 `/scanner-agent/jobs/**` 整体 403(fail-closed)。**必须与 `VBA_API_KEY` 不同** |
| `COMPANY_LOOKUP_ENABLED` | 会社しらべ（独立フロント）の端末通路 `/company-lookup/*` を開く（V98） | `true` | 既定 `false` = 閉じている（fail-closed）。本番で使うときだけ true |
| `COMPANY_LOOKUP_COOKIE_SECURE` | 端末令牌 Cookie の Secure 属性 | `true` | 本番は true のまま。http://localhost の実測でだけ false |
| `NTA_LANE_LOOKUP_PER_MIN` / `NTA_LANE_LOOKUP_PER_DAY` / `NTA_PER_DEVICE_PER_MIN` | 会社しらべ車道の上限（分 / 日 / 端末 1 台） | `8` / `300` / `8` | 業務車道には 30 − 8 = 22/分 が必ず残る。**0 = 閉じる**（国税庁に App ID の停止を示唆された日の止血弁） |
| `ANTHROPIC_API_KEY` | 身份证 OCR 的 Claude API 密钥(V74/V75) | `sk-ant-...` | 留空则 OCR 记为 SKIPPED；写入/查看/扫描都照常工作。型号由 `ID_DOC_OCR_MODEL` 控制(默认 `claude-opus-5`) |
| `GOOGLE_VISION_API_KEY` | 身份证 OCR 的 Google Cloud Vision API 密钥(V92) | `AIza...` | 只在 設定→会社情報 里把读取引擎切到 Google 时才用；留空时选了 Google 的写し记为 SKIPPED(理由写明引擎名)。既定引擎是 Claude，所以不设也不影响现状。端点可用 `GOOGLE_VISION_ENDPOINT` 覆盖(默认官方 `images:annotate`) |
| `FIELD_ENABLED` | 外场（FIELD 端末・共享作业）总开关（`app.field.enabled`） | `true` | **既定 `false`**。关闭时 `/field-agent`・`/field-shifts`・`/shared-work`・`/field/shared-work` 的 controller 不存在（职员令牌也得 404），`/field-agent` 许可清单的 JWT 迂回也不生效。**打开前必须设 `APP_COUNTER_CODE_PEPPER`**（未设时外场鍵的校验返回 503）并把外场前端的 origin 精确加进 `CORS_ORIGINS`。**是否在生产打开由总司令/大王决定**。 |
| `STORE_AGENT_SECRET_KEY` | 店舗アプリ（V212〔仮番〕・裁定 269〔仮番〕）が相機の暗证番号を AES-GCM 加密保存用的钥匙（`app.store-agent.secret-key`・32 字符以上） | 空 | **未设时只是暗证番号存不进去**（保存・复制设置返回 503），后端照常启动。⚠️ 换钥匙后已存的暗证番号全部无法解密（画面该栏显示「読めません・入れ直してください」），需在画面重新输入。2026-11-16 大王：等要配摄像头时再配（届时出卡），存摄像头密码前必须先配好。勿写入仓库。店舗アプリ的端末钥匙本身用 `APP_COUNTER_CODE_PEPPER` |
| `ID_DOC_INTAKE_SWEEP_ENABLED` | 「登録が必要な身分証の写し」的夜间整理（`app.id-document.intake.sweep.enabled`，每天 03:40 JST，`ID_DOC_INTAKE_SWEEP_CRON` 可改） | 未设 | **既定 `false`**。打开后：受付已完成・同名・个人的写自动挂到客户；同车号 30 分内重扫的废片删除；取消／过期／测试的写过保存期（3 年）删除；伝票本人确认记录引用的写不删。**打开前先由 ADMIN 调 `POST /api/id-document-intake/sweep?dryRun=true` 看件数**，是否打开由总司令/大王决定。 |
| `AUTH_ENABLED` | 启用 JWT 认证 | `true` | 默认true |
| `EMAIL_ENABLED` | 启用邮件通知 | `false` | 默认false |
| `MAIL_USERNAME` | Gmail 发信账号 | `admin@recycle-navi.co.jp` | 启用邮件时必填 |
| `MAIL_PASSWORD` | Gmail 应用密码 | `xxxx xxxx xxxx xxxx` | 启用邮件时必填 |
| `LINE_ENABLED` | 启用 LINE 通知 | `false` | 默认false |
| `LINE_BOT_TOKEN` | LINE Bot Token | `xxx` | 启用LINE时必填 |
| `LINE_GROUP_ID` | LINE 群组ID | `xxx` | 启用LINE时必填 |
| `SLACK_ENABLED` | 启用 Slack 通知 | `false` | 默认false |
| `SLACK_WEBHOOK_URL` | Slack Incoming Webhook URL | `https://hooks.slack.com/services/...` | 启用Slack时必填。**等同于密码**(知道URL即可向频道投稿) |
| `NTA_APP_ID` | 国税庁 Web-API 应用ID(法人番号系统 + 适格请求书公表系统**共用同一个**) | `<申请后由国税庁发放>` | 未设置时 `/api/nta/*` 整体 503 `NTA_NOT_CONFIGURED`(fail-closed,不开 socket)。**等同于密码**,只放环境变量 |
| `NTA_HOUJIN_BASE_URL` | 法人番号系统 Web-API v4 的基址 | `https://api.houjin-bangou.nta.go.jp/4` | 默认即生产,通常不用改 |
| `NTA_INVOICE_BASE_URL` | 适格请求书公表系统 Web-API v1 的基址 | `https://web-api.invoice-kohyo.nta.go.jp/1` | 默认即生产。验证环境(同一ID・虚构数据)为 `https://kensyo.invoice-kohyo.nta.go.jp/1` |
| `NTA_TIMEOUT_SECONDS` | 单次照会的超时秒数(超时返回 504 `NTA_TIMEOUT`) | `10` | 默认10 |
| `NTA_RATE_LIMIT_PER_OPERATOR` | 每个操作员每分钟最多向国税庁发出的照会数(超过返回 429 `NTA_LOCAL_RATE_LIMITED`) | `10` | **规约违反的处罚是应用ID被停用=全公司都用不了**,所以关卡放在服务端。⚠️ 只统计**真正出网**的照会,10分钟缓存命中的不计数 |
| `NTA_RATE_LIMIT_GLOBAL` | 全公司每分钟的照会上限 | `30` | 同上。预计正常用量一天几次,这个高度对正常使用不会触发 |
| `NTA_ALLOWED_HOSTS` | 允许发出请求的目的主机白名单(**主机名完全一致**) | `api.houjin-bangou.nta.go.jp,web-api.invoice-kohyo.nta.go.jp,kensyo.invoice-kohyo.nta.go.jp,127.0.0.1,localhost` | 默认已含上述全部;配错基址也发不出去 |
| `LOG_LEVEL_ROOT` | 根日志级别 | `WARN` | 默认INFO |
| `LOG_LEVEL_APP` | 应用日志级别 | `INFO` | 默认DEBUG |
| `BACKUP_ENABLED` | 启用定时备份 | `true` | 默认true |
| `BACKUP_DIR` | 备份文件目录 | `/opt/scrap-metal/backups` | 默认./backups |
| `YARD_LOOK_CAMERAS` | 「看车牌」撮る通道（後端から代理へ渡す。事務所 PC の設定を触らずに変えられる） | `2:0,0.1,1,0.9;7:0,0.25,1,0.75` | 默认空＝代理の `CAMERA_LOOK`。`通道:x,y,w,h`（左上と幅・高さ・画面に対する割合 0〜1・w,h≥0.02・はみ出し不可）を `;` で 2 つまで・先が主。形が悪ければ WARN して空扱い |
| `YARD_LOOK_GAP` | 「看车牌」で撮る間隔（秒） | `0.5` | 默认空＝代理の既定（2026-12-01 版から 0.5 秒・それより前は 2 秒）。0.2〜5 の数・外れたら WARN して空扱い。🔴 **旧い代理は `gap=` を知らず命令ごと断る** —— 事務所 PC の代理を入れ替えてから設定する |
| `YARD_LOOK_USUAL_SPOTS` | 「看车牌」の 1 枚目で先に読む「ナンバーがいつも写る所」の初期値 | `2:0.36,0.27,0.61,0.99;7:0.13,0.39,0.65,0.78` | 默认＝左の値（本番 2026-12-08〜15 の実測・`YARD_LOOK_CAMERAS` で切り出した絵に対する割合 `通道:左,上,右,下`）。ふだん設定しない —— 1 台 10 件読めれば覚えた位置へ替わる。外れても 2 枚目の全景が拾う。形が悪ければ WARN して初期値なし |
| `YARD_LOOK_PREFETCH` | 大秤に車が載ったら「看车牌」を裏で先に 1 回撮って読んでおく（押した瞬間に結果が出る） | `true` | 默认 true（`YARD_LOOK_ENABLED` が false なら何もしない）。安定かつ 700kg 以上で 1 台 1 回・200kg 未満か大秤の線が切れたら捨てる・20 分で忘れる・日上限の残り 100 回は手押し用に残す・「再看一次」は必ず撮り直す。止めるなら `false` |
| `YARD_MOTION_CAPTURE` | 来場カメラが動きで撮るか（心跳の答えで代理へ伝える） | `false` | 默认 true。false でも副码流の監視と預置点への自動復帰は続く |

### Vercel 前端

| 变量名 | 说明 | 值 |
|--------|------|----|
| `VITE_API_URL` | 后端 API 地址 | `https://api.recycle-navi.co.jp/api` |

---

## 常用运维命令

```bash
# ── 回滚(事故时最先执行) ──
# 本地: ./scripts/deploy-backend.sh rollback
#   EC2 の /opt/scrap-metal/.prev_release に記録された JAR へ symlink を戻して再起動する。
#   経路は SSM。二度叩いても同じ版に戻るだけ(冪等)なので、迷ったら叩いてよい。
#   さらに前の版へ戻すときは releases/ を見て .prev_release を手で書き換える
#   ⚠️ 店舗アプリ（#1592 より前）まで戻すと /store-agent/* が無くなり、店舗 PC の代理は 401 を受けて
#      端末の鍵を捨てる → 戻し終えた後、店舗 PC ごとに「設定 → 店舗アプリ」の 6 桁で登録し直す（設定はサーバーに残る）

# ── 更新后端 JAR(版本化部署) ──
# 本地: ./scripts/deploy-backend.sh
#   构建 → S3 中継(署名付き URL) → SSM で取得 + md5 照合 → .prev_release 記録 →
#   app.jar symlink 切替 → 重启 + 健康检查

# ── EC2 に入る(SSH は使えない。22 番は開いていない) ──
export AWS_PROFILE=jinwa-admin
aws sso login --profile jinwa-admin
aws ssm start-session --target <infra.env:INSTANCE_ID> --region ap-northeast-1

# ── 后端服务管理(上の SSM セッションの中で実行) ──
sudo systemctl start scrap-metal     # 启动
sudo systemctl stop scrap-metal      # 停止
sudo systemctl restart scrap-metal   # 重启
sudo systemctl status scrap-metal    # 状态
sudo journalctl -u scrap-metal -f    # 实时日志

# ── Nginx ──
sudo nginx -t                        # 测试配置
sudo systemctl restart nginx         # 重启
sudo certbot renew                   # 手动续期 SSL

# ── 数据库备份 ──
pg_dump -h <RDS端点> -U postgres -d scrapmetaldb -F c -f backup_$(date +%Y%m%d).dump

# ── Vercel 前端重新部署 ──
# 注意: push 到 GitHub 不会触发 Vercel 构建(本项目没接 Git 集成),必须跑这条命令
cd excel/scrap-metal-system/frontend
vercel --prod --yes

# ── 前端回滚(CDN 切换,无服务中断) ──
vercel ls --prod          # 列出历史生产部署,找到上一个 ● Ready 的 URL
vercel rollback <URL>     # 或在 Vercel 控制台对该部署点 "Promote to Production"
```

---

## 费用估算 (月)

**2026-09-20 实测**（Cost Explorer・取 2026-09-11〜19 共 9 天换算成月；09-10 拆掉 preview 之后的干净区间）:

| 服务 | 规格 | 实测月费(USD) |
|------|------|--------------|
| RDS db.t3.small | 20GB gp3, 东京 | **~$45** |
| EC2 t3.medium | 2 vCPU, 4GB RAM, 东京 | **~$38**（仅 Compute）|
| VPC | | ~$4 |
| EC2 - Other（EBS 等）| | ~$2 |
| 弹性IP | 运行中免费 | $0 |
| Vercel | Hobby ×2 | $0 |
| Let's Encrypt SSL | 免费 | $0 |
| **合计** | | **~$89/月** |

> ⚠️ 旧记载「~$35/月」是 t3.small 时代的值，**没反映 2026-09-10 的 t3.medium 升级和 RDS 的 db.t3.small**，
> 与实额差 2.5 倍。改机型或加资源后要重新实测。

> 如果注册 AWS 新账号，前12个月有 t3.micro (EC2) + db.t3.micro (RDS) 免费额度。

---

## 故障排查

### 后端无法启动
```bash
sudo journalctl -u scrap-metal --no-pager -n 100
# 常见原因: 数据库连接失败、环境变量未设置、端口冲突
```

### 前端 API 请求失败
1. 检查浏览器控制台 → Network 面板
2. CORS 错误 → 检查 `CORS_ORIGINS` 是否包含前端域名
3. 502 Bad Gateway → 后端服务未运行，检查 systemd 状态
4. SSL 证书错误 → `sudo certbot renew`

### 数据库连接失败
```bash
# 检查 RDS 是否可达
telnet <RDS端点> 5432
# 检查安全组规则
aws ec2 describe-security-groups --group-ids <RDS安全组ID> --region ap-northeast-1
```

## 会社しらべ（kaisha-web）

注文システムとは**別の Vercel プロジェクト** `scrap-metal-kaisha` へ `kaisha-web/` から `vercel --prod` で出す（手順・環境変数・DNS は `skills/SKILL-deployment.md` の「会社しらべ（kaisha-web）の配布」）。後端は同じ EC2 の `/api`（`COMPANY_LOOKUP_ENABLED=true` と `CORS_ORIGINS` の追加が前提）。
