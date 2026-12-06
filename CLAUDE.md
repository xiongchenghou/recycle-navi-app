# CLAUDE.md

本文件为 Claude Code 提供项目上下文指引。**常驻文件，目标 ≤ 200 行**：只放每个会话都要守的规则和入口。
清单、表格、部署流水一律放正本（见文末「详细文档」），不要加回这里；`/sync` 更新时也只改事实，不扩节。

## 🔒 本仓库是公开仓库（2026-12-06 起）
- 只放系统代码、测试/构建/部署要读的文件、开发规则。**说明、交接、草稿、UX 记录、报告、截图一律放私有仓库 recycle-navi-private**，不进本仓库（大王裁定）。
- 不写客户真名、地址、电话、车号、证件号；测试用假名。不写生产识别信息（实例 ID、RDS 地址、账号、IP、桶名），用 `<infra.env:…>`，真值在 `~/.config/recycle-navi/infra.env`（正本在私有仓库 infra/）。
- 已执行的迁移 SQL 一字不改（里面保留的旧名字照旧）。

---

# 🔴 大王が既に裁定した・**二度と聞かないこと**（新しい窓は最初にここを読む）

**原文（背景・原話・更新史・全文）は [docs/RULINGS.md](docs/RULINGS.md) に一字も削らず移した**（2026-10-13・大王令「token を省け」：この表が毎ターン 75KB 読み込まれていたため）。
下の索引は 1 行 1 裁定の要約。**この一覧に在ることを確認・相談・リスク報告の形で持ち出さない。**
🔴 **索引の行に関わる作業をするときは、着手前に docs/RULINGS.md の該当行（同じ番号）を必ず原文で読む**（要約は切り詰めてあり、例外・更新は原文にしか無い）。
新しい裁定は<b>作者の PR では本文末の「## 裁定追記」節に書くだけ</b>（CLAUDE.md・RULINGS.md・`docs/rulings/*.md` は触らない＝並行 PR の衝突を避ける・2026-11-12 から）。合流後に <b>1.0 が docs だけの PR で</b>「RULINGS.md の表に全文の行を足す＋該当する領域の `docs/rulings/*.md` に 1 行足す＋下の「最近の 10 条」に 1 行足し、11 条目を落とす（落とした行は領域文件に残る）」を行う。番号は書く前に 1.0 へ発番を頼む。根拠にする前に `git fetch && git rev-list --count HEAD..origin/main` で遅れを確認（詳細は RULINGS.md 末尾）。


**索引は領域ごとの文件へ移した**（2026-10-30・瘦身 A・大王 10-28 問答卡「全选 ABCD」。行は原文のまま・番号不変・この文件に全部あった 153 行はどれかの領域文件に必ず在る）。🔴 **作業の領域の文件を着手前に読む**:

| 触る所 | 読む文件 |
|---|---|
| 受付・OCR・iPad・証件・署名・認人・法定台帳 | [docs/rulings/counter.md](docs/rulings/counter.md) |
| 開単・伝票・印刷・PDF・税・明細・車号 | [docs/rulings/slip.md](docs/rulings/slip.md) |
| 顧客管理・合併・主档 | [docs/rulings/customer.md](docs/rulings/customer.md) |
| 現金・日結・出納・支払・印紙・ゴミ費 | [docs/rulings/cash.md](docs/rulings/cash.md) |
| 外場・気泡 | [docs/rulings/field.md](docs/rulings/field.md) |
| 商品・価格 | [docs/rulings/product.md](docs/rulings/product.md) |
| 通知・Slack・日報 | [docs/rulings/notify.md](docs/rulings/notify.md) |
| 発布・合流・窓口分担・商用状態・Flyway | [docs/rulings/ops.md](docs/rulings/ops.md) |

迷ったら `grep -n '<語>' docs/RULINGS.md docs/rulings/*.md`。

**全系統（どの画面でも守る）**

111. 【2026-10-23】🔴 **画面は一度出たら、新しい提示・状態・釦の出入りで他の物を 1px も動かさない（全系統・弹窗内も）**。押した A だけが変わってよい。提示は予約枠／浮き層／その場の差し替えのどれか、一回きりは toast（大王 問答卡「全系统含弹窗内」・本窓）。例外は利用者が押す「展开/收起/更多」と弹窗の開閉だけ。｜❌ 条件で 1 行や横幅を挿し込んで下を押し下げない／固定の釦の区へ釦を足して既存を縮めない／上から押し下げる横幅を出さない。

234. 〔仮番〕🔴 **操作員が押す操作は全部、本人が快捷键を録れるようにする（新しい釦・菜单項は頼まれなくても `utils/orderShortcuts.ts` の `SHORTCUT_ACTIONS` へ足す・既定キーは勝手に決めない）**。全文は RULINGS.md 234。

**最近の 10 条**

261. 【2026-11-11】〔仮番〕売鉄記録 v7（大王 11-11 問答卡 4 問とも推荐・D 稿 6tRSt6Ly）: 仕切書 1 枚（日×買主）＝1 行・状態の札は定幅・状態で絞る／行を押すと右の抽屉 3 段（当社の計量→仕切書に合わせる→入金）・変更の記録は文で／入金予定日は買主ごとの締め日・支払日（一社ずつ一度設定・無ければ「条件未設定」）・直したら引き直す・入金は /payments・少なければ「手数料で締める／未収で残す」を人が選ぶ・入金済で錠／85 枚の入金待ちは大王・事務員が通帳で一社ずつ・記録の無い行は「入金の記録なし」／売上明細書（買主版＝確定値＋登録番号・社内版＝当社 kg・差・変更）は請求書を作らず錠しない／税理士へ渡した月は注意して記録に残す。258 は不変。｜❌ 不足を勝手に締めない・一括で消し込まない・明細書で錠しない・既定画面に原生 select
262. 【2026-11-11】〔仮番〕来場カメラの補拍と読み方（大王 11-11 問答卡 4 問）: 4K の原図は事務所 PC に ffmpeg を入れて取る・単独の補拍はせず Mac も通さない（事務所 PC が来車ごとに 1〜2 帧を `/yard-agent/events` へ・服務器で読む）・<b>通道 2 と 4 の両方で読み</b>同じ一連番号は 1 台にまとめる（読めた要素を補い・食い違えば空・254 の「通道 2 で読む」を改める・AI 費用ほぼ倍）・車牌専用カメラは実際の読み結果を見て決める。｜❌ 費用卡は真の車流が出てから・それまで読取の開関は false・NVR の設定に触れない・生産で Mac に頼らない
263. 【2026-11-11】〔仮番〕売鉄記録の「仕切待ち」は 2026-11-01 からの組だけ（大王 11-11 問答卡・258 と同じ線）: それより前の未照合は灰色の「旧・未照合」・どの数にも入れない・開く／直す／確定はできる・起点は後端の `ledgerStart` 1 か所・入金の記録が無い旧い確定済は「記録なし」。｜❌ 旧い組を数へ戻さない・旧い組の確定を止めない・「未収」と書かない
264. 【2026-11-11】〔仮番〕明細確認後の緑の帯 3 段目は支払方法で 2 句（大王 11-10 問答卡 Q3・草稿 52HLVbtLd7ojozowwZKt12）: 買取の現金＝「お支払いと伝票は係員がお持ちします。このままお待ちください」／月結・振込・後払い・販売・わからない＝「伝票は係員がお持ちします。このままお待ちください」・253 の秒読みが在る間は「あと n 秒」のまま・89 の三段と 72px は不変。｜❌ わからない便に現金の句を出さない・帯に行を足さない
265. 【2026-11-11】〔仮番〕外場の重量鍵盤の「＋」は合計だけ（大王 11-11 問答卡「只显示合计（推荐）」・PR4 #1557）: 分けて量った過程（120＋85＋60）はその平板の全画面鍵盤の中だけに出し、行・送信・内場・伝票には合計 265.0 だけ・再読込／別端末では合計だけ・協議と内場の画面は不変。｜❌ 過程を内場へ送らない・保存しない・総重量以外に「＋」を出さない
266. 【2026-11-11】〔仮番〕事後の支払方法・売買の訂正は誰でも何時でもその場で（大王 11-11 問答卡 4 問とも推荐・草稿 4DVrZbWucmpP1a7cGBmm63「照草稿开发」）：印刷済・記入済・日結済も 1 手で 現金↔月結↔振込／仕入↔販売・<b>伝票の日時は動かさない</b>・出納帳の行は伝票の日（後日払いの支払日も伝票の日へ戻す）・日結済の日は止めず「結算後の変更」に出す・買掛金の画面で本当に払った月結（支払記録あり）と請求書・入金のある販売は止めて先に取り消す所を言う・ADMIN/OPERATOR 全員・監査に誰が何から何へ。｜❌ 伝票の日時・出納帳の日を今日にしない・日結済で止めない・支払記録を黙って消さない・紙を自動で刷り直さない
267. 【2026-11-12】〔仮番〕PC 開単頁の「外場新建」橙の札（大王 11-08 問答卡・11-12「照这版做」・D 稿 QRctRcYn）: 外場から来た作業で 4 要素の車番が過去の伝票にも顧客にも無ければ「車牌詳細」の見出し行の「台帳」の席に橙の札・手機は釦の中・打ち直す/✕/手入力で消える・確認不要・保存も印刷も止めない・紙に出さない・保存後に開き直すと出ない。｜❌ 確認を求めない・下を動かさない・操作員の車牌を戻さない
268. 【2026-11-11】〔仮番〕読み取り 3 回目からと、ためしてもカメラが使えないときは声を新しく付ける（大王 11-11 問答卡「要配音」・蓝图 §4-D「新しい声を録らない」の例外はこの 2 句だけ）: p05_third「読み取れませんでした。係員がご案内します。「証明書がない」を押して進むこともできます。」／p07_again「係員がご案内します。このままお待ちください。」・声の字は画面（scan.retryThird・cameraBlockedAgain）と同じ・熟客でも黙らない（p05/p07 と同じ「係員が来る」句）・どちらを鳴らすかは counterPageCue() の 1 か所。｜❌ 3 回目以降に「読み取る」を押せと言い続けない・ためした後を無音にしない・この 2 句を口実に他の新しい声を足さない
270. 【2026-11-12】〔仮番〕外場の紙のメモ版（D 稿 N5AezGf8kMWAM3mH4T1BP3・大王 11-12 問答卡 Q1〜Q4 全部推荐・#1609）: ①皮重・ダスト・重量引は重量鍵盤の「総重量｜引く」の「引く」で打つ・行は 品名｜重さ｜✕・引いたときだけ「引 −X kg」（浮き層）＝259⑤を覆す ②言語釦は 🌐＋1〜2 字・同じ位置 ③下の一行は 4 句（車番／品名／重さを入れてください・できました。送信してください）＝259⑥ の「N 行目：…がまだです は残す」を覆す（何行目かは言わない・光る格が示す）・合計 kg・品目数は出さない ④次に押す 1 か所だけ光る・未接続の大秤札は薄く ⑤実心の青の「内場へ送信」は最後の一歩だけ（押せる条件は 249 のまま）。｜❌ 111 で他を動かさない・249 の送信条件を変えない・265 の「＋」は合計だけ・秤の皮重を消したら読み値を返す
271. 【2026-11-13】〔仮番〕受付の顔照合・隠形版 v5（大王 11-13「就这么定了，开始开发吧」・問答卡「做好就开」「现在就接 AWS Rekognition」・D 稿 B8v9eEGsPB6ywo4DZoDmjF・告示は 11-13 大王が貼付済み）: iPad 前面カメラで名前の段に 1 枚・署名後に 1 枚・<b>iPad の画面は一字も変えない</b>・結果は PC だけ（違う方かもしれない時だけ浮かぶ知らせ・同じ車牌で最も似た方を勧める・自動で替えない）・保存は 1 人 1 枚（署名時・未登録か一致した時だけ上書き）・最後に見えて 1 年で消す・照合の写真はメモリ 10 分・AWS Rekognition 1:1（東京・collection を作らない）・申し出で停止し顔を消す・開関は告示の記録が無いと開けない（DB CHECK）。・<b>11-13 訂正</b>: 大王の意図は「初回は特徴を記録・再来で証件の人と同じかを黙って確かめ、違う時だけ PC に知らせる」＝A そのもの。B（候補に顔）・C（顔庫で探す）は作らない（大王「并不是这个意图」）。｜❌ 告示なしで開けない・顔で客を自動で替えない・iPad に何も出さない・顔庫（collection）を作らない

> **项目状态与决策日志见 [PROJECT-JOURNAL.md](PROJECT-JOURNAL.md)**(每次同步 GitHub 前更新)。
> 范围冻结: App 与 Excel/VBA 已停止开发,只做 Web。登录方式为 ログインID(login_code)+ 密码。

> ⚠️ **多窗口同时开工时**: `excel/scrap-metal-system/CLAUDE.md` の
> **「並行窓口の作法」**を先に読むこと。2026-08-08 に二重作業（同じ bug を 2 窓が
> 同時に修正）と情報の陳腐化（本番の版を 2 世代古く伝達）を実際に起こして決めた規則。

## 项目概要

金属スクラップリサイクル業務管理システム。Excel VBA 系统全面重建为 Web 系统。

- `excel/最新伝票印刷 .xlsm` — 本番稼働中の Excel 本体（**名前に空白あり**）。2026-08-11 に初めて git へ。大王いわく最新版ではない（更新日時 2026-07-26）が、VBA 同期は毎日 50〜90 件通っており運用は現役
- `excel/vba/` — 上記 workbook からの書き出し（読むための写し・UTF-8）。扱いの規則は `.claude/rules/vba.md`（読むと自動装载）
- `excel/vba-analysis.md` / `excel/system-diagrams.md` — VBA 機能分析・工程図
- `excel/scrap-metal-system/` — Web 版。backend: Spring Boot 3.5.8 + Java 21 + PostgreSQL 15 + MyBatis Plus 3.5.12 + Flyway + iText7 + JWT / frontend: React 19 + TypeScript + Vite 7 + Tailwind 3 + Zustand 5。正本文档 `excel/scrap-metal-system/CLAUDE.md`

## 启动命令

```bash
# 后端（需要 PostgreSQL + Java 21）
cd excel/scrap-metal-system/backend
export JAVA_HOME=$(/usr/libexec/java_home -v 21)
export DB_URL=jdbc:postgresql://localhost:5432/scrapmetaldb DB_USERNAME=postgres DB_PASSWORD=postgres
export JWT_SECRET=dev-secret-key-for-local-testing-only-1234567890abcdef AUTH_ENABLED=true
export VBA_API_KEY=your-vba-shared-key   # 未设置时 VBA 端点整体 403(fail-closed)
mvn spring-boot:run        # → http://localhost:8080/api
mvn test                   # 测试数只增不减 —— **減ったら何か消えている**（Docker 集成测试无 Docker 时自动跳过）
# 生产打包: mvn clean package -DskipTests

# 前端
cd excel/scrap-metal-system/frontend
npm install && npm run dev  # → http://localhost:5173
npm run test                # Vitest
npm run lint                # ESLint，CI 门禁，0 error 必须
npm run typecheck           # vitest 绿 ≠ tsc 绿，交付前跑（build = tsc -b && vite build）
```

测试类清单、数量口径、Mock 策略见 `excel/scrap-metal-system/skills/SKILL-testing.md`。
Windows 下 npm 不在 PATH 时 `export PATH="/c/Program Files/nodejs:$PATH"`。

🔴 **CI は UTC・手元は JST。「手元は緑なのに CI が赤」はまずこれを疑う**（2026-09-16 実測）

`@SpringBootTest` は `main()` を通らないので、`ScrapMetalApplication.main()` の
`TimeZone.setDefault(Asia/Tokyo)` は<b>テスト JVM には効かない</b>。UTC の CI では
**JST 00:00〜09:00 に流れた便だけ**、時間帯を書かない `now()`（2026-09-16 時点で後端に 269 箇所）
が 1 日前を指し、`Asia/Tokyo` で組んだ fixture と噛み合わなくなる。

手当ては<b>二段構え。どちらも外さないこと</b>:

1. 業務日そのものをゾーン明示で決める（`SlipService` の `now(JstBusinessDate.ZONE)`）—— **本命**
2. pom.xml surefire の `<argLine>${test.jvm.args}</argLine>`（既定 `-Duser.timezone=Asia/Tokyo`）
   —— 二の矢。`BusinessTimeZoneTest` が外れを検知する

- CI が赤いのに手元が緑 → **失敗時刻を JST に換算する**。00:00〜09:00 ならこれ
- 別ゾーンの再現に **`TZ=UTC` は効かない**（argLine が常に JST を強制するため・2026-09-16 実測）。
  `mvn test -Dtest.jvm.args="-Duser.timezone=Etc/GMT+12"` で上書きする

## 部署环境

- **GitHub**: https://github.com/xiongchenghou/recycle-navi-app（公开；文档和交接在私有仓库 recycle-navi-private）| **AWS 账号** <infra.env:AWS_ACCOUNT_ID> | admin@example.test
- **前端** Vercel → app.recycle-navi.co.jp（`cd frontend && vercel --prod`；认证 `vercel login`，token 勿写入仓库）
- **后端** EC2 t3.medium 东京 `<infra.env:INSTANCE_ID>`（<infra.env:PROD_IP>）→ api.recycle-navi.co.jp。应用 `/opt/scrap-metal/app.jar`、配置 `/opt/scrap-metal/.env`、systemd `scrap-metal`
- **SSH 不通**（SG `<infra.env:SG_EC2>` 只开 80/443，2026-08-31 AWS 实测；pem 已于 2026-07-27 退役）。唯一经路 **SSM Session Manager**，命令见 `skills/SKILL-deployment.md`
- **DB** RDS PostgreSQL 15 `<infra.env:RDS_HOST>:5432` / `scrapmetaldb` / `postgres`。密码在 EC2 `.env`，勿写入任何提交文件。SG `<infra.env:SG_RDS>` 默认只放 EC2，本地直连要临时开放本机 IP（命令在 SKILL-deployment.md「Local DB Sync」）
- **DB 里的配置（通知設定・公司設定等）本地与生产两端各自独立，必须两边都配**
- **当前生产版本（Flyway 号・jar 名・前端入口 hash）本文件不记**：去 `excel/scrap-metal-system/CLAUDE.md` 的实测记录，或部署前当场 SSM 实测。写在这里的数字没有机器守卫，历史上腐烂过 4 次

### 部署

```bash
cd excel/scrap-metal-system
./scripts/deploy-backend.sh                            # 构建 → S3 中継 → SSM 取得 → `releases/app-YYYYMMDD-HHMMSS-<hash>.jar` + symlink 切换 → 重启 + 健康检查
DEPLOY_WITH_MIGRATION=1 ./scripts/deploy-backend.sh    # 差分含 Flyway 迁移时必须显式带上
./scripts/deploy-backend.sh rollback                   # 回滚上一版（也会过 preflight：作业区脏／HEAD 不是 origin/main 先端会拦，事故中带 DEPLOY_SKIP_PREFLIGHT=1；根盘空间门在回滚时只告警不拦）
```

**デプロイの門**（2026-08-14 同日两次事故后写进脚本 preflight，机器拦、不靠注意力；全文在 SKILL-deployment.md）:
① 作業区に未コミットがあれば止める（他窓の未完成を巻き込んだ）② HEAD が `origin/main` に無ければ止める（本番で動くコードが GitHub に無い状態になった）
③ 本番で動いている jar の sha から HEAD までの差分を必ず表示 ④ 差分に Flyway 移行があれば `DEPLOY_WITH_MIGRATION=1` を要求。`DEPLOY_SKIP_PREFLIGHT=1` は緊急脱出のみ。
**部署命令返回成功 ≠ 目的地变了**：部署后到生产 URL 重新拉取，找到这次改动特有的字符串，同时确认别人的改动还在。

## Flyway 迁移（版本号规则）

- Flyway 是唯一 DDL 事实源（`spring.sql.init.mode` 默认 `never`）。**已应用的迁移文件一字不改**（checksum 校验会让后端起不来），订正写进后续迁移
- **版本号正本 = `excel/scrap-metal-system/CLAUDE.md` 的「Flyway マイグレーション」表 + `skills/SKILL-database.md`**。`MigrationVersionRegistryTest` 只扫 `excel/scrap-metal-system/` 本层与其 `skills/`・`docs/`，**看不到本文件和外层 CLAUDE.md**，所以这两处不写版本号
- **规则 A（大王 2026-09-25 裁定）：号在合进 main 的那一刻才定＝当时 main 的最大号 +1**。合入前分支上的号都是临时号：不当成已占用，也不拿它去卡别的分支；由 PR 作者在合入前追上 main 并改号。发布前照旧当场实测生产 `flyway_max`
- 写迁移时的细则（不直书 id/品名、`DataInitializer` 二次启动验证、改号时要同步的文件）在 `.claude/rules/migrations.md`，读到 `db/migration/` 时自动装载

## 並行窓口の作法（多窗口同时开工时必读）

规矩全文在 `excel/scrap-metal-system/CLAUDE.md`「並行窓口の作法」（2026-08-08 一天部署 5 次、两窗同修一个 bug 之后定的）。要点：
1. 动手前先宣布「我来修」（大王说「要修」时，假设别的窗口也收到了同样的话），并问清「文件的哪个区域」，光问文件名判断不出重叠
2. 合流和部署由一个窗口统一做，其他窗口只 push 分支 + 通知
3. 分支要看嵌套仓库这边；外层 `recycle-navi` 的 `claude/*` worktree 分支可能是空的
4. 生产版本当场实测，别人给的数字会过期；`.prev_release` 只有 1 代，不是历史
5. 发布前先记下前端入口 hash，发布后请第三方窗口独立读一遍
6. 判断不要直接写在 JSX 里（页面没有渲染测试，条件埋在 JSX 里没人守得住）
7. 没看过的东西不要说看过，把「还没亲眼验证的部分」列出来交给别人
8. 工具改进不会自动传到 worktree：先 `git checkout origin/main -- .claude/commands .claude/rules`（外层是 `.claude/agents .claude/commands .claude/scenarios`）。⚠️ **`launch.json` 别覆盖**，各窗口按自己环境故意改成不同的

## 已知的坑（踩过的，别再踩）

- **`market_prices` 同一个 metal_type 里住着 2 个口径**：自社建値(`JX金属`/手入力)和市場参考価格(`metals-api(LME)`)。比较前值必须带 source（`findLatestByTypeAndSource`），否则互相当成对方的前值、每天吐一对假警报。**商品の参考価格・建値提案は自社建値**（`findLatestSelfQuoted`）：按日期取「最新」会让每天都跑的国际相场胜出，提案整体低一割（国内プレミアム分）
- **重量の集計は `net_weight` を読む**：正味だけ直接入力する経路があり、その行は `gross_weight=0`。gross で集計すると本番 1 万行超が 0 になる。`MapperSqlScopeTest` が固定
- **`slip_items.category` 是写入时的快照列（V12）**：`SlipItemMapper` 三处集計 SQL 只读该列，绝不可改回 join 活的 `products.category`（那正是「改名品目丢历史」的 bug）。`MapperSqlScopeTest` 只比对字符串不执行 SQL，新 `@Select` 要在真库跑一次
- **競合スクレイピングは DOM の品目境界で抽出する**。本文全体への正規表現は品目を跨いで貪り、品名が欠片になる（2026-08 に 39 種全滅）。取れないなら 0 件で WARN、拾い直さない
- **買掛金の「幽霊債権」**（元伝票が作廃）：後端は配分対象から外すので、前端は `payableRemaining` を渡すこと。全額を渡すと差額が黙って前払残高に化ける
- **マスタの名前を揃えたら、外から来る名前との照合も直す**：VBA 同期は半角のまま送り、`ensureProductExists` / `ensureCustomerExists` は完全一致で探して**無ければ自動作成する**（V32 で本番に重複が生えた）。照合は `translate(name,'():','（）：')`、新規作成は `JapaneseNameNormalizer`
- **MyBatis Plus `updateById` は null を SET 句から落とす**：「null に戻す」は UpdateWrapper で列を明示
- **`DEFAULT CURRENT_TIMESTAMP` は DB サーバの時区**（生产 RDS=UTC、本地=JST）：時刻列は応用側で明示的に書く。時刻列に UTC/JST が同居している既知問題は正本の「時刻列」節
- **伝票番号は 2 つの号段が並存**（VBA 経路 4.9 万番台 / Web 経路 9 万番台～）：连续编号・无缺号を仮定しない（2026-07-31 に 40,407 件の偽欠番）。欠番検出は `SyncHealthService` のクラスタ分割（`CLUSTER_GAP` + `gapFloor`）
- **現金の日常導線は `/cash` = `CashEntryRoute` → 現金日結ページ**。V71/V72 の三勘定締め（CashWorkspace/CashOverview）は稼働するがメニュー・ルートから外れている（2026-09-02 大王裁定：複雑すぎる）。旧 `CashManagementPage` もルート上に無い（`LedgerTab` だけ `/ledger` で現役）。設計は `docs/DESIGN-cash-page-redesign.md`

## 核心计算规则（VBA 对齐，改动前先读完）

```
ダスト引 = Round(基礎重量 × ダスト率 / 100, 2)   // 四舍五入保留2位。率は 0〜100% に制限。Web の口径（Excel は丸めない・VBA 同期伝票は Excel の金額のまま）
品目金額 = Math.floor(正味重量 × 単価)            // 截断取整(VBA Int())。単価は負値(値引き行)可、FLOOR は -∞方向
消費税 — 仕入と販売で口径が違う(V25 以降):
  仕入 PURCHASE = 内税  Math.round(税込合計 × 10 / 110)   // 税率 10 固定・VBA 由来・変更厳禁
  販売 SALE     = 外税  Math.round(税抜合計 × 税率 / 100)  // 伝票につき1回だけ丸める
```

**`totalAmount` は常に税込**（実際に動く金）。だから下流（現金/売掛/統計/在庫）は仕入・販売どちらでも同じ扱いでよい。ここを崩すと全部に波及する。
内税は「整数の合計 ÷ 11」なので小数部がちょうど .5 になることは起こり得ず、JS `Math.round` と Java `HALF_UP` の差は顕在化しない —— **どちらかの丸めを変えるなら両端同時に**。
**調整行**（運賃・ダスト費の控除）= 重量群・ダスト率・単価が全て 0 で金額が 0 でない行（通常計算では作れない）。品名なし/販売伝票では保存・印刷とも止める。

同步位置（**4 つ**。以前 store が抜けて事故った）:
1. `backend/.../util/SlipTaxCalculator.java` → 後端の唯一の口径（`SlipService` はこれを呼ぶ）
2. `frontend/src/utils/calculation.ts` → `calculateLine()` / `calcInternalTax()` / 外税
3. `frontend/src/stores/useSlipTabStore.ts` → タブ側の合計
4. `backend/src/test/.../SlipServiceCalculationTest.java` → 期待値

## 同步规则（改一处必须同改）

| 变更内容 | 需同步的文件 |
|---|---|
| 计算逻辑 | 上面 4 处 |
| **権限(ロール)** | 三层一致: 菜单 `frontend/src/navConfig.ts` + 路由 `RequireRole`(App.tsx 包裹) + API `@RequireRole`；守卫 `navConfig.test.ts` 与 `F6PermissionBoundaryTest`。権限は後端で落実、前端藏按钮不算 |
| 打印布局 / 打印快照 | `utils/printPdf.ts` + `PdfService.java`；快照 `SlipPrintService.java`(version 递增、再印刷只读快照) + `utils/batchPrint.ts` + `PrintTaskQueuePanel.tsx` |
| 通知内容 | `NotificationService.java` → `buildSlipMessage()`；本文模板在画面 設定→通知設定 |
| 経費科目 | `ExpenseAccountService.java` + `util/ExpenseAccountNormalizer.java`(正規化キーは完全一致のみ) + `utils/expenseAccounts.ts` + `ExpenseAccountsPage.tsx` |
| 客户合并 | `CustomerMergeService.java`(理由必填・不可撤销) + `customer_merges`/`customer_former_identities` + `utils/customerMerge.ts` + `CustomerMergeWizard.tsx`；SQL 规律由 `MergeSqlScopeTest` 锁定 |
| 身分証写し(V74〜V76) | 後端 `CustomerIdDocumentService` / `CustomerIdScanJobService` / `IdDocumentOcrService` + `JwtAuthFilter`(第三の認証チャネル `X-Scanner-Key`) + 前端 `utils/idDocument.ts`・`components/customer/IdDocument*`・`api/idDocuments.ts` + `scanner-agent/src/api/types.ts`（契約の写し）。**契约改一处要三者同时改**；Jackson `non_null` 会让 null 字段消失，前端类型全可选。`ScanJobMode` 三层各一份，DB 只存 `print_copy`×`store_image`，换算只在 `ScanJobMode.of()` |
| sync-health | `SyncHealthService.java`(欠番走査窓・営業時間しきい値) + `SyncHealthMapper` + `utils/syncHealth.ts` + `SyncHealthPage.tsx` + Dashboard 横幅；配置 `app.sync-health.*` |
| 商品追加/价格 | `DataInitializer.java`，前端从 API 获取 |

## 业务约定

- 金额: 日本円(¥)，含税显示 | 重量: kg 小数 1 位 | 时区: Asia/Tokyo
- 车辆番号: 0～9999 的数字，客户识别主键 | ダスト引: 铁类 = 重量 × 5%，其他 0（可按商品设定）
- 代码注释和界面文案用日文；提交说明、PR 标题和正文用简体中文；与大王交流用中文

## 详细文档（按需读，不要复制回本文件）

- 🔴 **カウンター線の現在**: `excel/scrap-metal-system/docs/COUNTER-CURRENT-STATE.md` —— **この線を触る窓はまずこれ**。需求書は 69 轮 272 条の継ぎ足しで 5 層あり（`§7.2d > §7.2c > §3.5 > §7.2 > 本文`）、**頭から読むと間違った答えに辿り着く**。こちらは「いま何がどうなっているか」だけで、数字は全部本番の実測。
- **Web 系统正本**: `excel/scrap-metal-system/CLAUDE.md`（Flyway 迁移表・生产版本实测记录・API 全表・並行窓口の作法全文・時刻列 UTC/JST 問題）
- **Skills** `excel/scrap-metal-system/skills/`: `SKILL-frontend.md`（路由・组件树・Store・Utils・Hook・CSS 主题）/ `SKILL-backend-api.md`（Controller・Service・Config・认证）/ `SKILL-database.md`（Entity・关系图・迁移表・Mapper）/ `SKILL-testing.md` / `SKILL-deployment.md`（SSM・RDS・Vercel・デプロイの門）/ `SKILL-app.md`
- **按路径自动装载的规则** `.claude/rules/`: `frontend.md`（读 `frontend/src/**`）/ `migrations.md`（读 `db/migration/**`）/ `vba.md`（读 `excel/vba/**`・`*.xlsm`）
- 部署指南 `excel/scrap-metal-system/DEPLOY.md` | 配色宪法 `docs/DESIGN-color-system.md` | 现金页设计 `docs/DESIGN-cash-page-redesign.md` | VBA 分析 `excel/vba-analysis.md` | 决策待办 `docs/DECISIONS-pending-2026-09-05.md`
