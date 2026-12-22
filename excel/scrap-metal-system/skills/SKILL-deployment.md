# SKILL: Deployment

## Architecture

```
User(日本) -> Vercel CDN(東京edge) -> React SPA (app.recycle-navi.co.jp)
                  |
                  v  API
            AWS ap-northeast-1 (東京)
              EC2 t3.medium (Nginx + Spring Boot JAR)  api.recycle-navi.co.jp
              RDS PostgreSQL 15 (db.t3.small, 20GB)   scrapmetaldb
```

## Infrastructure Details

| Component | Spec | ID/Address |
|-----------|------|------------|
| EC2 | t3.medium, Amazon Linux 2023 | <infra.env:INSTANCE_ID> |
| EC2 IP | Elastic IP | <infra.env:PROD_IP> |
| RDS | db.t3.small, PostgreSQL 15 | <infra.env:RDS_HOST> |
| RDS DB | scrapmetaldb | user: postgres / pass: $DB_PASSWORD (EC2 /opt/scrap-metal/.env) |
| RDS SG | <infra.env:SG_RDS> | EC2 only (default) |
| シェル経路 | **SSM Session Manager** | SG は 80/443 のみ。22 番は許可元ゼロ = SSH / scp / EC2 Instance Connect は届かない |
| AWS Account | <infra.env:AWS_ACCOUNT_ID> | admin@example.test |
| GitHub | xiongchenghou/recycle-navi-app | Public |
| Vercel | scrap-metal-frontend | Hobby plan |

## 部署现状 ⚠️

**仓库 Flyway 已到 V239，下一个可用号V240。生产 2026-12-22 08:58 JST SSM只读实测为 V239、failed0，后端 app-20261222-000606-ef6d8bc63.jar，前端入口 index-BYR4F_gK.js（#123・#124・#125 发布后）。合流前仍依main最大+1与所有分支/worktree协调，发布前再实测 `flyway_schema_history`。V78 为意图欠番，发布前复核实体与checksum。**

> V98 = 会社しらべ（`V98__lookup_devices.sql`）。2026-09-16 15:29 に `DEPLOY_WITH_MIGRATION=1` で本番適用済み。

> ⚠️ 下表是 F1–F6 当时的历史快照(非当前事实),勿据此制定部署计划 —— F4/F5/F6/F7/F8 等均早已上线。
> 上面那行是**活的号码払い出し**なので、歴史の注意書きとは<b>行を分けてある</b>：
> 同じ行に置くと `MigrationVersionRegistryTest` の「历史快照」例外が払い出しごと飲み込み、
> 守衛が黙る（2026-09-03 の番号衝突は実際にこの形で起きた）。

> ⚠️ **2026-08-31 转引自 `excel/scrap-metal-system/CLAUDE.md` 2026-08-30 23:16 的记录**(本次同步
> 未重新对生产做 SSM 实测): 生产同为 V67,后端 jar = `app-20260830-230942-a0bf9f8.jar`
> (rollback 先 `...-170906-2d08113.jar`),前端入口 = `index-DrjoxgjB.js`。这些数字会随每次部署
> 继续推进,**部署前后必须按下方「部署后校验」现场重新查询,不要直接信这里的快照**。
> 完整的 V1-V76 迁移列表与各版本细节以 `excel/scrap-metal-system/CLAUDE.md` 为准,本文件不重复维护。

| 阶段 | 迁移 | 提交 | 推送 origin/main | 生产部署 |
|------|------|------|------------------|----------|
| F1 買掛金 | V7 | ✅ | ✅ | ✅ 已上线 |
| F2 税理士報告 | V8/V9 | ✅ | ✅ | ✅ 已上线 |
| F3 現場作業 | V10 | ✅ | ✅ | ✅ 已上线(**F6 决定整体撤去 — V16 将 DROP 其計量三表**) |
| F4 主数据治理 | V11/V12 | ✅ | ✅ | ✅ 已上线 |
| F5 同期健全性 | V13/V14/V15 | ✅ | ✅ | ✅ 已上线 |
| F6 機能瘦身+権限分離 | V16 | ✅ `4928504` | ✅ | ✅ 已上线 |

- V11→V67 均已上线,不再是待部署项;下次部署只跑生产尚未应用的迁移(先查生产 `flyway_schema_history` 确认当前版本);部署前须确认各迁移已在生产副本/本地库验证过,且部署后按下方「部署后校验」冒烟新端点。

## Frontend Deployment (Vercel)

### Quick Deploy
```bash
cd scrap-metal-system/excel/scrap-metal-system/frontend
vercel --prod  # 认证: vercel login(勿将 token 写入仓库文件)
```

### Manual Deploy
```bash
cd scrap-metal-system/excel/scrap-metal-system/frontend
npm run build     # Verify build succeeds
vercel --prod     # Deploy to production
```

### Vercel Environment Variables
| Variable | Value |
|----------|-------|
| VITE_API_URL | https://api.recycle-navi.co.jp/api |

### Domain
- `app.recycle-navi.co.jp` -> CNAME -> `cname.vercel-dns.com`

## Backend Deployment (AWS EC2)

### Quick Deploy
```bash
# 1. Build JAR (local)
cd scrap-metal-system/excel/scrap-metal-system/backend
export JAVA_HOME=$(/usr/libexec/java_home -v 21)
mvn clean package -DskipTests

# 2. Deploy(経路は SSM。SSH/scp は 22 番が閉じていて届かない)
aws sso login --profile jinwa-admin && export AWS_PROFILE=jinwa-admin
./scripts/deploy-backend.sh
#   build → S3 中継(署名付き URL) → SSM 取得 + md5 照合 → .prev_release 記録 →
#   app.jar symlink 切替 → systemctl restart → 健康检查

# 3. 回滚(事故时最先执行)
./scripts/deploy-backend.sh rollback
#   .prev_release に記録された JAR へ symlink を戻して再起動。冪等(二度叩いても同じ版)

# ⚠️ ec2-instance-connect で公開鍵を送る手順は**無効**。SG が 80/443 のみのため
#    鍵は届いてもネットワーク層で弾かれる。SSH に戻さないこと
```

### 🔴 デプロイの門（2026-08-14 追加・`deploy-backend.sh` の preflight。仓库根 CLAUDE.md には要約だけ、全文はここ）

同じ日に本番で **2 回**事故が起きたので、**注意力ではなく機械で**止めるようにした。

| 門 | 止める条件 | なぜ |
|---|---|---|
| ① | **作業区に未コミットがある** | 複数窓が同じ入れ子リポジトリを共有している。汚れたまま出すと**他窓の未完成を巻き込む**（8/14 に 20 ファイル + Flyway V42 を巻き込んだ） |
| ② | **HEAD が `origin/main` に無い** | 出すと**本番で動くコードが GitHub に存在しない**状態になる（8/14 に発生。別窓が main から出したとき後端が 20 分落ちた） |
| ③ | （止めない・必ず表示） | **本番で動いている実体の sha を読み、そこから HEAD までの差分を出す**。「何を出すか」を見ないまま出るのが 2 件の共通形だった |
| ④ | **差分に Flyway 移行が含まれる** | 移行は**適用した瞬間に取り消せない**。`DEPLOY_WITH_MIGRATION=1` を付けた明示的な意思表示を要求する |

```bash
# 通常
./scripts/deploy-backend.sh
# 移行を含む便（中身を確認したうえで）
DEPLOY_WITH_MIGRATION=1 ./scripts/deploy-backend.sh
# 緊急脱出（rollback も preflight を通る。作業区が汚れている事故中は DEPLOY_SKIP_PREFLIGHT=1 を付ける。根盤の空きの門だけは rollback では警告で済む）
DEPLOY_SKIP_PREFLIGHT=1 ./scripts/deploy-backend.sh
```

⚠️ **rollback は preflight より前で exit する** — 事故対応が門で止まることはない。

🔴 **JST 01:58〜02:12 は配れない**（定時バックアップの最中に再起動すると pg_dump が死ぬ・10-27 の実例）。`preflight`・配信の前（`check_backup_window`）・遠端で切替の直前の 3 回止める。緊急は `DEPLOY_SKIP_BACKUP_WINDOW=1`（その夜の控えは手で取り直す）、rollback は止めない。検査は `bash scripts/deploy-backup-window.test.sh`。

### 根盤とバックアップの運用（2026-11-06 大王 運維卡）

- 本機のバックアップは最新 1 本（`app.backup.local-keep-count`）・主備は S3（生命周期 60 日）。ファイル 600・置き場 700。
- 完了した印刷依頼の PDF は毎晩 01:30 に空にする（ACCEPTED で受理から 3 日超・`app.print-agent.pdf-keep-days`。行と状態は残す・止めるなら `APP_PRINT_AGENT_PDF_CLEANUP_CRON=-`）。件数はログ「印刷依頼の PDF 掃除」。
- Slack へ出るもの: 定時バックアップ失敗／S3 複製失敗／根盤の空き 20% 未満／最後のバックアップが 26 時間より前（毎時見回り・同じ問題は 1 日 1 通）。

### 部署后校验
```bash
# 生产 Flyway 版本: 部署前先用下面的查询读实际版本,部署后应等于仓库最新版
# (历史快照・非当前事实。2026-08-31 转引自 CLAUDE.md 2026-08-30 23:16 记录: 仓库/生产均为 V67,下一个可用号 V68;
#  本次同步未重新对生产做 SSM 实测,数字会随部署持续推进 —— 不要直接信,现场查一遍再比对)
aws ssm start-session --target <infra.env:INSTANCE_ID> --region ap-northeast-1
PGPASSWORD="$DB_PASSWORD" psql -h <infra.env:RDS_HOST> \
  -U postgres -d scrapmetaldb --set=sslmode=require \
  -c "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 5;"
# V16 后確認: weighing_cards / weighing_card_lines / settlement_batches 三表应不存在,
#            operators 中 FIELD_OPERATOR 行 active=FALSE(行保留)

# 冒烟(F1/F2/F3 已上线): /payables 可访问;OPERATOR 访问 /tax-reports 应 403
# 冒烟(F4/F5/F6 部署后追加):
#   GET  /api/print-tasks/count                     -> 200 {count:n}(補打キュー保留)
#   GET  /api/expense-accounts                      -> ADMIN 200;OPERATOR 应 403(F6 起读端点也 ADMIN)
#   GET  /api/sync-health/summary                   -> 200(ADMIN/OPERATOR)
#   GET  /api/stats/dashboard                       -> ADMIN 200;OPERATOR 应 403(F6)
#   GET  /api/stats/dashboard-v2?from=&to=          -> OPERATOR 200 但 from/to 被钳制为当日(F6)
#   GET  /api/operators/manage                      -> ADMIN 200;OPERATOR 应 403(F6)
#   GET  /api/shipments 或 /api/inventory 或 /api/payments -> OPERATOR 应 403(F6 モスボール)
#   PUT  /api/products/{id} 仅改单价 -> 200(OPERATOR 也可);改 name -> OPERATOR 应 403
#   POST /api/slips/recover                         -> OPERATOR 应 403(ADMIN 限定, F5)
```

### ⚠️ Nginx X-Vba-Key 注入止血(F7-0, 2026-07-31,生产现役)

生产 Nginx(`/etc/nginx/conf.d/scrap-metal.conf`)顶部有一段 **map 块 + `proxy_set_header`**:
对**办公室 IP 的无 Key 请求**注入 `X-Vba-Key`(双层 map,客户端自带头优先)。

- **背景**: 7/27 部署 F1/F2 后新后端启用 X-Vba-Key fail-closed 校验,而办公室 Excel 仍跑不带 Key 的旧版
  .bas,VBA 推送连续 4 个营业日全部 403(生产断流事故,详见 `PROJECT-JOURNAL.md` 的 F7-0 节)。
  该注入是大王授权的止血措施,Excel 端零改动。
- **代价**: 过渡期弱化 — 办公室 IP 免 Key 即可调 VBA 端点。
- **撤销条件**: **新版 .bas(带 Key)导入办公室 Excel 后必须撤掉注入** — 配置里有注释标记,删除 map 块与
  对应 proxy_set_header 即可。配置备份: `scrap-metal.conf.bak-*`。
- 部署/改 Nginx 配置时**不要顺手删掉它**(会立刻复现断流),也不要把它当成永久机制。

### Shell Access (SSM Session Manager)
```bash
# 前提: AWS は IAM Identity Center(SSO)。長期アクセスキーは失効済み
aws sso login --profile jinwa-admin
export AWS_PROFILE=jinwa-admin

# 生存確認(Online 以外なら繋がらない。ここで分かるので待たされない)
aws ssm describe-instance-information \
  --filters "Key=InstanceIds,Values=<infra.env:INSTANCE_ID>" \
  --query 'InstanceInformationList[0].PingStatus' --output text

aws ssm start-session --target <infra.env:INSTANCE_ID> --region ap-northeast-1
```

> ⚠️ **SSH は使えない**。SG は 80/443 のみで 22 番は許可元ゼロ。
> `ssh` も `scp` も `ec2-instance-connect` も届かず、タイムアウトを待つだけになる。

### EC2 Server Layout
```
/opt/scrap-metal/
  app.jar           # Spring Boot executable JAR
  .env              # Environment variables (chmod 600)
  backups/          # Auto daily backups (02:00) — scrapmetaldb_YYYYMMDD_HHMMSS.sql.gz (gzip since 2026-10-09; older ones are plain .sql)

/etc/systemd/system/
  scrap-metal.service   # systemd service

/etc/nginx/conf.d/
  scrap-metal.conf      # Nginx reverse proxy + SSL
```

### systemd Service
```
ExecStart=/usr/bin/java -Xms256m -Xmx512m -jar /opt/scrap-metal/app.jar
EnvironmentFile=/opt/scrap-metal/.env
Restart=always
RestartSec=10
```

### Service Management
```bash
sudo systemctl start scrap-metal
sudo systemctl stop scrap-metal
sudo systemctl restart scrap-metal
sudo systemctl status scrap-metal
sudo journalctl -u scrap-metal -f         # Live logs
sudo journalctl -u scrap-metal -n 100     # Last 100 lines
```

## EC2 Environment Variables (/opt/scrap-metal/.env)

| Variable | Required | Default | 说明 |
|----------|----------|---------|------|
| DB_URL | Yes | - | jdbc:postgresql://RDS:5432/scrapmetaldb |
| DB_USERNAME | Yes | postgres | DB user |
| DB_PASSWORD | Yes | - | DB password |
| JWT_SECRET | Yes | - | JWT signing key (openssl rand -base64 48) |
| CORS_ORIGINS | Yes | - | https://app.recycle-navi.co.jp,https://kaisha.recycle-navi.co.jp,http://localhost:* （会社しらべの本番 origin を**精確に**列挙する。`https://*.vercel.app` は書かない） |
| AUTH_ENABLED | No | true | Enable JWT auth |
| FLYWAY_ENABLED | No | true | Flyway 迁移(唯一 DDL 事实源,当前V1-V239候补・下一个可用号V240 — 候补号按规则A合流时确定；生产以 `flyway_schema_history` 实测为准) |
| SCANNER_AGENT_KEY | No | (空) | 扫描代理通道共享密钥(`X-Scanner-Key`, V74)。**必须与 VBA_API_KEY 不同** —— 9/1 切源会清空 VBA 键;未设置时 `/scanner-agent/poll` 与 `/scanner-agent/jobs/**` 整体 403(fail-closed) |
| COMPANY_LOOKUP_ENABLED | No | false | 会社しらべ（kaisha.recycle-navi.co.jp・V98）の端末通路 `/company-lookup/*` を開く。**既定 false = 閉じている**（fail-closed）。本番で使うときだけ true |
| COMPANY_LOOKUP_COOKIE_SECURE | No | true | 端末令牌 Cookie の Secure 属性。本番は true のまま。Vite proxy 越し（http://localhost）の実測でだけ false |
| NTA_LANE_LOOKUP_PER_MIN | No | 8 | 会社しらべ車道の 1 分あたり上限。業務車道には 30 − 8 = 22/分 が必ず残る。**0 = 閉じる**（止血弁。再デプロイ不要） |
| NTA_LANE_LOOKUP_PER_DAY | No | 300 | 同・1 日あたり（業務日 JST）。**0 = 閉じる** |
| NTA_PER_DEVICE_PER_MIN | No | 8 | 会社しらべの端末 1 台あたり 1 分の上限。**0 = 閉じる** |
| ANTHROPIC_API_KEY | No | (空) | 身份证 OCR 的 Claude API 密钥(V74)。留空则 OCR 记为 SKIPPED,保存/查看/扫描照常。型号见 `ID_DOC_OCR_MODEL`(默认 `claude-opus-5`) |
| GOOGLE_VISION_API_KEY | No | (空) | 身份证 OCR 的 Google Cloud Vision 密钥(V92)。只在会社設定把引擎切到 google 时用；空则该引擎下的写し记为 SKIPPED。既定引擎 anthropic 不受影响 |
| Legacy SQL initialization toggle | No | never | 旧 schema.sql 直接执行(默认关闭；对应 Spring 属性 `spring.sql.init.mode`) |
| VBA_API_KEY | No | - | VBA 连携共享密钥;未设置=VBA 端点整体 403(fail-closed) |
| VBA_CHANNEL_ENABLED | No | false | VBA 连携通道开关(2026-10-23 关闭);false=全部 VBA 端点 410(先于钥匙检查),紧急重开设 true+重启 |
| EMAIL_ENABLED | No | false | Enable email notifications |
| MAIL_USERNAME | No | - | Gmail address |
| MAIL_PASSWORD | No | - | Gmail app password |
| LINE_ENABLED | No | false | Enable LINE notifications |
| LINE_BOT_TOKEN | No | - | LINE Bot API token |
| LINE_GROUP_ID | No | - | LINE group ID |
| SLACK_ENABLED | No | false | Enable Slack notifications (V34) |
| SLACK_WEBHOOK_URL | No | - | Slack Incoming Webhook URL。**実質パスワード** — URL を知っていれば誰でもそのチャンネルへ投稿できる |
| LOG_LEVEL_ROOT | No | INFO | Root log level (WARN for prod) |
| LOG_LEVEL_APP | No | DEBUG | App log level (INFO for prod) |
| LOG_LEVEL_MYBATIS | No | DEBUG | MyBatis log (WARN for prod) |
| MYBATIS_LOG_IMPL | No | StdOut | NoLoggingImpl for prod |
| BACKUP_ENABLED | No | true | Auto daily backup |
| BACKUP_DIR | No | ./backups | Backup directory |
| ENV_LABEL | No | Web-Local | Environment label in notifications |
| SYNC_HEALTH_SCHEDULED | No | true | F5 夜間スナップショット(false で停止) |
| SYNC_HEALTH_CRON | No | `0 30 23 * * *` | F5 採取時刻(Asia/Tokyo、既定 23:30 JST) |
| SYNC_HEALTH_BUSINESS_DAYS | No | MON..SAT | F5 営業日(日曜は鳴らさない) |
| SYNC_HEALTH_START / _END | No | 08:00 / 17:00 | F5 営業時間(両端を含む) |
| SYNC_HEALTH_STALE_WARN / _ALERT | No | 30 / 60 | F5 同期ラグしきい値(分。境界は「超」) |

## Database Operations

### Connect to Production RDS
```bash
# Via EC2 jump (SSM Session Manager。SSH は 22 番が閉じていて届かない)
aws ssm start-session --target <infra.env:INSTANCE_ID> --region ap-northeast-1
PGPASSWORD="$DB_PASSWORD" psql -h <infra.env:RDS_HOST> \
  -U postgres -d scrapmetaldb --set=sslmode=require
```

### ⚠️ DB 配置双端同步规则

涉及 DB 存储的配置数据(通知設定、公司設定、PIN 策略等),**必须同时配置本地 PostgreSQL 和生产 RDS 两端**。
两个数据库独立,只配一端会导致另一端功能异常。生产侧走上面「Connect to Production RDS」或下面临时开放本机 IP 直连;
scrap-metal-key.pem 已于 2026-07-27 退役、EC2 只开 80/443,「经 EC2 跳板 ssh」的老写法一律不可用。

```bash
# 本地 DB(mac)
psql -h localhost -U postgres -d scrapmetaldb
# 本地 DB(Windows)
PGPASSWORD=postgres /c/pgsql/bin/psql.exe -h localhost -U postgres -d scrapmetaldb
```

### Local DB Sync from RDS
```bash
# 1. Open firewall
MY_IP=$(curl -s4 ifconfig.me)
aws ec2 authorize-security-group-ingress --group-id <infra.env:SG_RDS> \
  --ip-permissions IpProtocol=tcp,FromPort=5432,ToPort=5432,IpRanges="[{CidrIp=$MY_IP/32}]"

# 2. Dump + Restore
PGPASSWORD="$DB_PASSWORD" pg_dump "host=<infra.env:RDS_HOST> \
  dbname=scrapmetaldb user=postgres sslmode=require" --no-owner --no-acl > /tmp/rds-dump.sql
psql -h /tmp -U postgres -d scrapmetaldb -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
psql -h /tmp -U postgres -d scrapmetaldb < /tmp/rds-dump.sql

# 3. Close firewall
aws ec2 revoke-security-group-ingress --group-id <infra.env:SG_RDS> \
  --protocol tcp --port 5432 --cidr $MY_IP/32
```

### Manual Backup
```bash
pg_dump -h <RDS endpoint> -U postgres -d scrapmetaldb -F c -f backup_$(date +%Y%m%d).dump
```

### Restore from the nightly backup (`DatabaseBackupService`)
Since 2026-10-09 the nightly file is **gzip-compressed plain SQL** (`scrapmetaldb_*.sql.gz`, also copied to `s3://scrap-metal-db-backups-<infra.env:AWS_ACCOUNT_ID>/db-backups/`). Older files are plain `.sql`.
```bash
# into an EMPTY, isolated database (never straight onto production)
gunzip -c scrapmetaldb_YYYYMMDD_HHMMSS.sql.gz | psql -h <host> -U postgres -d <scratch_db>
# a legacy plain file:  psql -h <host> -U postgres -d <scratch_db> < scrapmetaldb_YYYYMMDD_HHMMSS.sql
```

## SSL Certificate

```bash
# On EC2
sudo certbot --nginx -d api.recycle-navi.co.jp --non-interactive --agree-tos --email admin@recycle-navi.co.jp
sudo certbot renew          # Manual renewal
# Auto-renewal via certbot-renew.timer
```

## DNS Records

| Type | Name | Value |
|------|------|-------|
| A | api | <infra.env:PROD_IP> (EC2 Elastic IP) |
| CNAME | app | cname.vercel-dns.com |

## Common Issues

### Backend won't start
```bash
sudo journalctl -u scrap-metal --no-pager -n 100
# Check: DB connection, env vars, port conflict
```

### CORS errors
- Verify `CORS_ORIGINS` in .env includes the frontend domain
- Check for trailing slashes or protocol mismatch

### 502 Bad Gateway
- Backend service not running -> `sudo systemctl restart scrap-metal`
- Check Nginx logs: `/var/log/nginx/error.log`

### DB connection failed
```bash
telnet <RDS endpoint> 5432
# Check RDS security group allows EC2 SG access
```

### SSL certificate expired
```bash
sudo certbot renew
sudo systemctl restart nginx
```

## Cost Estimate (Monthly)

**2026-09-20 実測**（Cost Explorer・2026-09-11〜19 の 9 日を月換算。
09-10 の preview 撤去<b>後</b>の清潔な区間を選んである）:

| Service | Cost (USD/月) | 出どころ |
|---------|-----------|---|
| RDS db.t3.small | **~$45** | CE 実測（保存 20GB・バックアップ込み）|
| EC2 t3.medium | **~$38** | CE 実測（Compute のみ）|
| VPC | ~$4 | CE 実測 |
| EC2 - Other（EBS 等）| ~$2 | CE 実測 |
| Elastic IP | $0 (running) | |
| Vercel (Hobby) ×2 | $0 | |
| Let's Encrypt | $0 | |
| **Total** | **~$89/月** | CE 全サービス合計の月換算 |

⚠️ 旧記載は「t3.small 時代の ~$35」で、**2026-09-10 の t3.medium 化と RDS の db.t3.small 化を
反映していなかった**（実額の 2.5 倍ずれていた）。この表も配布のたびには変わらないが、
<b>台数や型を変えたら実測し直す</b>。

## 会社しらべ（kaisha-web）の配布 — 2 つ目の Vercel プロジェクト（2026-09-16）

| 項 | 値 |
|---|---|
| Vercel プロジェクト | **`scrap-metal-kaisha`**（team `jinwas-projects`、`prj_v6SAz6wCFCbF4kiTT87A3KtRukX1`）。⚠️ 注文システムの `scrap-metal-frontend` とも罠の `frontend` とも別物 |
| 配布の仕方 | `cd excel/scrap-metal-system/kaisha-web && vercel link --yes --project scrap-metal-kaisha`（初回のみ・`.vercel/project.json` の projectName を目視）→ `vercel --prod`。CLI 配布なので Root Directory 設定は使っていない（**cwd がそのまま上がる**） |
| 環境変数 | `VITE_API_URL=https://api.recycle-navi.co.jp/api`（Production。無いと `/api` 相対で自ドメインへ飛ぶ） |
| ドメイン | `kaisha.recycle-navi.co.jp`（プロジェクトに割当済み）。権威 DNS は お名前.com（dnsv.jp）なので **CNAME `cname.vercel-dns.com`（または A `76.76.21.21`）は大王が追加する**。Deployment Protection（SSO）は custom domain 以外に掛かる —— `.vercel.app` の URL を curl すると 302 で正常 |
| 後端側の前提 | EC2 `.env`: `CORS_ORIGINS` に `https://kaisha.recycle-navi.co.jp`、`COMPANY_LOOKUP_ENABLED=true`（2026-09-16 設定済み）。止血弁 `NTA_LANE_LOOKUP_PER_MIN=0` |
| 🔴 落とし穴 | テストが**パッケージの外**（`docs/fixtures/…`）を静的 import すると Vercel の `tsc -b` が `TS2307` で落ちる（2026-09-16 に両プロジェクトで実際に落ちた）。`import.meta.glob` で読む。出す前に「包外ファイルを一時的に退避 → `npx tsc -b`」で模擬できる |
