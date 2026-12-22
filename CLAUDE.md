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

363. 【2026-12-17】本人確認書を探す画面は、人を選んだら合計を出す: 大王 12-17 問答卡「照这版做（推荐）」・草稿 YT1VQy1aPB11ETV31sKNZc（#84）。名前の下に回数・重量・金額・期間、明細は品目別・月別、合計表の印刷と Excel も同じ窓に置く。作廃・売却・未印刷は数えず何件かを書く・「本」は kg に足さない・金額は台帳の金額。｜❌ 出せなかった合計を 0 と見せない・単位をまたいで足さない
364. 【2026-12-17】本人確認書は 2026-09-26 以降の取引だけ: 大王 12-17（#85）。探して選ぶ・期間でまとめて・1 枚刷りの 3 つとも同じで、画面にその範囲を書く。それより前は旧 Excel の記録で証明書の写しが無い。伝票と法定台帳の記録は残し、そちらでは従来どおり見られる。｜❌ 「記録が無い」と書かない・台帳の一覧や CSV を絞らない・境の日を 2 か所に書かない
365. 【2026-12-20】Slack 伝票通知のロック画面は 1 行目「第N件 買取／販売 ¥金額 客名 様」・2 行目「本日累計・No.・時刻」（当日でなければ「⚠ M/D（曜）の伝票」）・訂正カードも同じ順で件数は書かない・大見出しは使わない（大王 12-20 問答卡・12-21 実機で確認）。｜❌ 最上位の blocks を戻さない・本文に * を入れない
366. 【2026-12-20】Slack 伝票カードの中身: 客・支払は各 1 行、品目は 1 行に 1 つ、買取に内税を書かない、本日累計は一番下の灰字、単価が店頭価格と上下 5% 以上違えば「⚠ 店頭」（大王 12-20 問答卡・全文は RULINGS.md）。｜❌ 本日累計を大見出しへ戻さない・建値や相場と比べない
367. 【2026-12-20】客へ渡す紙（本票）の印紙代の注記は 5 万以上の現金仕入だけ（束の合計で数える）、価格の注記の代わりに刷る（大王 12-20 問答卡 2 問・39 の本票の部分を覆す）。｜❌ 2 行並べない・5 万未満と控えに刷らない
368. 【2026-12-21】大秤記録頁: 断線の Slack・範囲削除の確認・空秤の琥珀: 大王 12-21 問答卡 2 回・草稿 JXVwameMgJ4KxF2qmESU46（#109）。① 営業中（8:30〜17:00）に断線が 30 分続いたらその場で Slack ② 範囲でまとめて消すときは字を打って確認 ③ 空の秤が 20 kg を超え 700 kg 未満のまま 10 分続いたら、開単頁の大秤の条がその場で琥珀になる。A4「計量記録」の印刷は今回選ばれず保留。営業時間の 8:30〜17:00 は開発側が決めた値。〔③の時間は 372 で 8:30〜19:30 に改めた〕｜❌ 空秤の琥珀で音を鳴らさない・Slack へ送らない・開単を止めない・ほかを動かさない（111）
369. 【2026-12-21】大秤の重量曲線: 大王 12-21 問答卡「照草稿做（推荐）」（#113）。記録頁の 1 件の詳細に、秤に載ってから降りるまでの重量の動きを出す・曲線は 1 年残す・重量の記録そのものは従来どおり残す・前の記録には曲線が無い・秤のそばのパソコンの更新は使っていない時に行う。｜❌ 前の記録に曲線を作って見せない・曲線と一緒に重量の記録を消さない
370. 【2026-12-21】確定後の「お受け取り」画面・署名前の切替・現金の先用意・電話の鍵盤: 大王 12-21 問答卡「全按推荐做（推荐）」・草稿 PdJywwsAKPCoebN57Umim6（#124・#125）。① 「確定する」の後は全画面の「お受け取り」: 金額を最大に出し、三段の進み具合（内容確認→伝票→お渡し）は PC が印刷を出した事実だけで進める。右の席は一度に一つ（飲料の大枠→相場の知らせ→飲料→評価）。明細は「明細を見る」でいつでも戻れる。初めての客にだけ「次回からは、もっと早く終わります」。分割・販売・旧い特典は今までの画面のまま。264 の緑の帯・89 の下部操作帯・232 の明細の常時表示を、確定後に限り改める（確定前は不変・264 の 2 句も不変。89 は別の問答卡で大王「可以，改到新画面里（推荐）」） ② 署名の前なら、PC で客・区分・司機を直して「○○ 様に切替」を 1 回押せば、取り消さずに切り替わる。同じ iPad・同じ開単タブ・署名なし・買取だけで、前の人の書きかけは捨てる ③ 客が署名に入ったら、PC の「お渡しする現金」の見出しを「先に用意できます」にする。見出しだけで押す物は無く、何も止めない。送った後に額が変わったら「金額が変わりました」 ④ 携帯の鍵盤に 090・080・070 を置き、完了の頁の「次回は証明書を置くだけ」を「次回からは、もっと早く終わります」に替える。｜❌ 印刷したと推測で言わない・「現金を準備しています」と言わない・係員に「渡した」釦を押させない・署名が届いた受付は切り替えない（取消のまま）・自動で切り替えない・紙幣の枚数を推測しない（222）・新しい枠を足さない（111）
371. 【2026-12-22】Excel 大開単窓の「この伝票をクリア」: 大王 2026-12-22 草稿と 3 つの作りを承認（#133）。伝票 1 枚を丸ごと一度に空にする。入口は伝票番号の左の「この伝票をクリア」・タブの右クリック「本単をクリア」・`Ctrl+Shift+Backspace` の 3 つ。押したらすぐ空にし、確認は出さない。8 秒以内なら「元に戻す」でそのまま戻る。戻すときに新しい内容を打っていれば、2 枚とも残す（元の伝票は右の新しいタブ）。新しい内容を打っていて、しかもタブが 5 枚とも埋まっているときは、1 枚閉じてからでないと戻せない。台帳に入った伝票・Web で作廃／完了の伝票・「この伝票を直す」で開いた伝票は空にできない（釦は隠すが場所は残す＝111）。このキーは Excel 側だけのもので、Web の `SHORTCUT_ACTIONS`（234）には載らず、操作員が自分で録り直すことは今はできない。｜❌ 確認の窓を足さない・戻すときに新しく打った内容を黙って捨てない・「この伝票を直す」で開いた伝票に出さない
372. 【2026-12-22】空秤の琥珀は 19:30 まで: 大王 2026-12-22 問答卡「延长到 19:30（推荐）」（#136）。368 の③を改める。空の秤が 20 kg を超え 700 kg 未満のまま 10 分続いたときの琥珀の知らせは、8:30〜17:00 ではなく 8:30〜19:30 に出す。17 時を過ぎても計量は続くため（12-22 は 18:15 から 18:41 ごろまで約 470 kg のまま戻らなかった）。断線の Slack（368 の①）は 8:30〜17:00 のまま。368 のほかの内容も変えない。｜❌ 断線の Slack の時間まで一緒に延ばさない・琥珀で音を鳴らさない・Slack へ送らない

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
