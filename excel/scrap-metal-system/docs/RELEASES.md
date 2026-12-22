# 配布記録（本番へ出した便の一覧）

> ここは**流水帳**。`CLAUDE.md` から 2026-09-07 に移した（毎セッション常駐する文書に
> 過去の配布記録を置くと、読まれないまま毎回トークンを払い続けるため）。
> **規則は書かない** —— 規則は `CLAUDE.md` 側にある。ここに在るのは「いつ・何を・どう実測したか」だけ。
>
> ⚠️ **ここの数字は書いた時点の実測値**。いま本番で何が動いているかは、必ず現場で測り直すこと
> （`readlink -f /opt/scrap-metal/app.jar` / `flyway_schema_history` / 本番ドメインの入口 JS）。
> 版番号の払い出しは `CLAUDE.md` の「Flyway マイグレーション」節が正本。
> 🔴 **採番を案内する決まり文句（「次の空き」「リポジトリは」＋版番号）をここに書かない。**
> 過去の便の記録として書き写した瞬間、`MigrationVersionRegistryTest` が**この文書を
> 現在の案内として読んで落ちる**（2026-09-18 に実際に落ちた —— 12 日前の便の記録に
> 当時の払い出し文が残っていた）。当時の状況を残したいときは「当時の採番状況: …」と
> 地の文で書く。⚠️ **この注意書き自身も例示に実際の版番号を混ぜないこと**
> （混ぜると注意書きが検査に引っかかる。同日に一度やった）。

## ⬛ 2026-12-22 00:06 〜 00:10 JST（#123・#124・#125: 1 便・移行なし・Claude 1.0）

> ⚠️ 2026-12-07 〜 12-21 の間の便（V236〜V239 を当てた便を含む）はこの流水帳に記録が抜けている。当時の明細は deploy_lock の履歴を見ること。
> 移行を当てた時刻（`flyway_schema_history` の実測・JST）: V236 は 12-08 22:20、V237 は 12-09 11:15、V238 は 12-10 01:04、V239 は 12-21 18:43。
- 12-22 00:06 後端・00:10 前端（main `ef6d8bc63`）。後端 `app-20261222-000606-ef6d8bc63.jar`、移行なし・flyway_max 239 のまま、回滚先 `app-20261221-184248-14a7b58f3.jar`。前端 `index-BYR4F_gK.js`。
- 12-22 08:58 SSM 只読実測: flyway_max 239・failed0・後端 `app-20261222-000606-ef6d8bc63.jar`・前端 `index-BYR4F_gK.js`。

## ⬛ 2026-12-06 19:28 〜 12-07 00:3x JST（公開仓库 recycle-navi-app への切替前後 3 便・移行なし・Claude 1.0）

> ⚠️ 2026-11-22 〜 12-06 の間の便（V226〜V235 を含む）はこの流水帳に記録が抜けている。当時の明細は私有仓库の協作記録・deploy_lock の履歴を見ること。
- 12-06 19:28 後端・20:05 前端（旧仓库 main `0a8d48d22`: 旧#1937・#1940〜#1945・#1947・#1948）。後端 `app-20261206-192811-0a8d48d22.jar`、移行なし・flyway_max 235 のまま、回滚先 `app-20261205-181037-998840b66.jar`。前端 `index-CruP2Du4.js`。⚠️ 旧#1937 は main ではなく旧#1936 の枝へ合流しており、この便に入っていなかった（新#2 で補った）。
- 12-06 22:18 後端・22:2x 前端（新仓库 main `eb71e27f8` = 旧 `0a8d48d22` の脱敏導入・切替の試し便）。後端 `app-20261206-221806-eb71e27f8.jar`、移行なし・flyway_max 235 のまま、回滚先 `app-20261206-192811-0a8d48d22.jar`。deploy-backend の resolve_live_sha が「本番 0a8d48d22 → HEAD eb71e27f8」を対応付け、infra.env から配布先を読んだ。前端 `index-DIqxscLq.js`。
- 12-06 23:5x 前端（新#2 補旧#1937: main `8ec8ba339`）。前端 `index-BubTMvyY.js`。後端は出していない。
- 12-07 00:38 SSM 只読実測: flyway_max 235・failed0・後端 `app-20261206-221806-eb71e27f8.jar`。

## ⬛ 2026-11-21 23:06 〜 11-22 22:5x JST（chain125〜134＋fe1819: 11 便・**移行あり V224・V225**・Claude 1.0）

- 23:20（11-21）後端・00:01 前端（chain125: #1804・#1806・#1810）: main `330013a5a`。後端 `app-20261121-232047-330013a5a.jar`、flyway **224**、回滚先 `app-20261121-223118-c54637c0a.jar`。前端 `index-UcQDpDBW.js`。
- 00:47 後端・01:22 前端（chain126: #1798 特典の看板娘・**移行あり V225**）: main `476ae7aa0`。配布前に pg_dump `pre-release/V225-flyway-20261122-004719.sql.gz`（10744 B）。後端 `app-20261122-004733-476ae7aa0.jar`、flyway 224→**225**、回滚先 `app-20261121-232047-330013a5a.jar`。前端 `index-BhPn93gW.js`。
- 01:41 前端のみ（chain127: #1811 お客様フォロー画面・#1812 開単の大印章）: main `8816ed5d9`、`index-b6O0yWKh.js`。
- 04:11 後端のみ（chain128→128b: #1814 お客様フォローの快捷键保存）: main `060771a34`。1 回目は手元全量で `CounterDetailConfirmationLongRevIntegrationTest` 3 件が error になり配布前に止まった（単独 7/7 緑・main CI 緑、#1814 と無関係の時刻依存とみる・未修正、ログ `rb/chain128-be-fail.log`）→ 全量を流し直して緑で配布。後端 `app-20261122-041143-060771a34.jar`、flyway 225 のまま、回滚先 `app-20261122-004733-476ae7aa0.jar`。
- 05:04 前端のみ（chain129: #1815 タブ名も会社設定の社名）: main `0de3db3fa`、`index-CiMDA2C2.js`。
- 08:17 前端のみ（chain130: #1813 開単の合計行に名前と − ＝・裁定 310）: main `e694dd037`、`index-Cvxv-hnm.js`。
- 12:11 前端のみ（chain131: #1816 受付 iPad 明細の「確定する」で表がずれない）: main `3dc77c2a6`、`index-BPEYEUZp.js`。
- 12:30 前端のみ（chain132: #1817 受付 iPad の下の釦の間を広げる）: main `e13338a52`、`index-D71a_vzz.js`。
- 12:43 前端のみ（chain133: #1818 /trend 真鍮・電線・ステンレスは当店価格を頭に・裁定 311）: main `8868034559`、`index-Do9CJibr.js`。
- 20:55 前端のみ（fe1819: #1819 タブを戻した焦点・空白クリックで候補を勝手に開かない）: main `0b273c62a`、`index-DX1aBZpy.js`。⚠️ #1819 は 19:24 に A 審査なしで直接合流されていた → 前端の配布を止め、A2 の合流後補審 PASS（@0b273c62a）を待ってから出した。
- 22:5x 前端のみ（chain134: #1822 大秤の色 v4＋自選の色盤・裁定 312）: main `d07d94213`、`index-B4tMWjtN.js`。2026-11-22 23:02 JST SSM 只読再実測で flyway_max 225・failed 0、後端 `app-20261122-041143-060771a34.jar`。
- 文書のみ: #1794（カメラ計画 §2.7）は 11-20 から掛かっていた auto-merge で 08:39 に合流（配布なし）。
- 到達確認は各便とも本番ドメインの入口 JS とチャンク全数を取り直し、今回の便の印（`data-confirmed-seat`・`data-company-primary-seat`・`trend-shop`・`slip.items.totalCap.dust` 等）と既存便の印の両方が在ること、陰性対照 0、`/api/actuator/health` UP を見た。#1819 の文言は `/release-notes.json` で確認（bundle には字面が無い）。
- ⚠️ 11-16 から 11-21 夕方までの便はこの流水帳に書かれていない（1.0 の handoff 記録と各 PR に記録）。

## ⬛ 2026-11-15 15:53 JST（chain62: #1592 店舗アプリ第 1 期・**移行あり V212**・Claude 1.0）

- main `42a86b369`。後端 `app-20261115-155332-42a86b369.jar`、flyway 211→**212**、配布前の進行中受付 0、回滚先 `app-20261115-144206-83980f5ee.jar`＋RDS 自動快照 `rds:scrap-metal-db-2026-11-14-16-12`。前端 入口 `index-BsuzaqXF.js`。
- その後 17:49 に #1598（移行なし・flyway_max 212 のまま）後端 `app-20261115-174956-3d9e0348c.jar`・前端 `index-C8tCWykc.js`。2026-11-16 02:36 JST SSM 只読再実測で flyway_max 212・failed 0。
- ⚠️ 11-01 から 11-15 までの他の便はこの流水帳に書かれていない（1.0 の handoff 記録 `1.0-unsent-20261110.md` と各 PR に記録）。

## ⬛ 2026-10-31 22:4x JST（rel1227: #1227・#1231・#1229・#1228・#1232・#1234・移行なし・Claude 1.0）

- main `64f3baf31dfdb0558382f37064581dd6fb039f63`。後端 `app-20261031-221239-64f3baf31.jar`、flyway_max 188 のまま（2026-11-01 00:33 JST SSM 再実測・failed 0）、配布前の進行中受付 0。回滚先 `app-20261031-204143-527177597.jar`。
- 前端 入口 `index-BBIxrdTp.js`（/field も同じ前端）。A が線上で `ocr-voice-set-panel`・`counter-idle-voice-credit`（#1227）・`field-check-result`（#1228）・`counter-slot-played`（#1232）・`field-gomi-row`・`field-add-gomi`（#1234）を確認、#1233 の削除キーが残る陰性対照も確認。
- ⚠️ 10-17 から 10-31 までの便はこの流水帳に書かれていない（各窓の status ファイルと PR に記録）。

## ⬛ 2026-10-17 01:20 JST（#874 OCR 画面の実況・録画・**移行あり V156**・Claude 1.0）

- main `c89acb0bde30b4b4d477c990288cd9f931d56e76`（#874 合流）。後端 `app-20261017-011729-c89acb0bd.jar`、flyway 155→**156**（failed 0）、配布前の進行中受付 0。
- 前端 入口 `index-D9QR2WQ2.js`。線上で `OCR 実況`・`watch-ocr-screen`・`counter-screen-status` を確認、陰性対照 0。未認証の `/api/counter/screen/devices` は 401。
- `counter_screen_settings` は 1 行・録画 OFF（既定）。総司令の実測後に管理者が ON にする。
- ⚠️ 10-02 から 10-16 までの便はこの流水帳に書かれていない（各窓の status ファイルと PR に記録）。

## ⬛ 2026-10-02 03:39 JST（10-01深夜からの分批記録・移行あり V129〜V131・Codex/root・大王の夜間配布承認）

- 統合・配布口はroot01a08692のみ。固定候補のCI／本地必要検査／独審後にmerge commitでmainへ合流し、標準後端script（テスト省略なし）と既存Vercelproductionへ配布した。以下はこの時点の実測であり、次便の判断前に再確認する。
- #465：main `9cda4e161343d9445cfd9c6e271f851a21f7ab82`、後端 `app-20261001-235748-9cda4e1.jar`。買取の明示支払方法とCASH既定、保存状態表示を修正。#466/#467：main `a6caca877c4ec2b2fea87dfd36cefc5638720649`、focusだけで旧金額を逆算しない修正と買取緑／販売橙の承認版を前端配布。両便の後端／前端・公開入口は当時読戻し済み。
- #468：固定 `f47d7b39`、main `bc1dcfdce1721c8cc32e2a37daeb00beb91b6ce2`、後端 `app-20261002-012307-bc1dcfd.jar`（SHA256 `0700ef35f58bd74298b9b346940a018c561d196f8985c6135ea84829d3c714af`）。商品固定kg控除と基準＋整数円差額の関連価格。合流直前の本番128を核してV129を確定、配布後129/failed0とdefault/制約をSSM読戻し。前端 `dpl_BffqePgtz69y1KMhuhnSkgPUuCSQ`／`index-WjGrVdTB.js`、93/93 assets一致。詳細は [#468実配布コメント](https://github.com/xiongchenghou/scrap-metal-system/pull/468#issuecomment-5936081988)。
- #469：固定 `c7856fa8928085da0312ea2a1390fedbfa36386a`、六CI run36896201813成功、main `c63159633265ae7db6c9ad4aca8e8edfc88f5081`。後端 `app-20261002-023728-c631596.jar`（SHA256 `57b9b873b509ba8d599da71380a3b8e63026df118261a7bcd8151f44fb9083d6`）、5915PASS/0FAIL/0ERROR/4optionalSKIP。普通收下→顧客/伝票保存→署名関連付け→PDF、今日車号保持、法人快速と今回確認事実、整屏氏名修正/独立大署名、SALE行別EXCL/INCLと明細専用iPad・PDF/CSVを統合。main/本番129を合流前に実測してV130/V131確定；SSM361da9a5-b4f3-40ed-a6fe-6e639fcb5e5f Success、131/failed0/新制約。前端 `dpl_eu9ZZ9mTEw5vZ9air2kgwNr4g1wf`／`index-CsRuIySs.js`、93/93一致、root22秒と独審25秒guest六位碼保持。最初のmetadata SQLは余分括弧42601で失敗し、修正後別の只読確認で成功；再配布せず失敗証拠は保持。詳細 [#469](https://github.com/xiongchenghou/scrap-metal-system/pull/469#issuecomment-5937420295)。
- #458：固定 `34371d6ef857e8c3ba54b17fbb6d8630d506eede`、六CI run36901140821成功／合体源码独審GO、main `46de35cdaa8ad2bfb60cc7014e8f2e3e8c38300c`。候補の車牌詳細/電話/本人証件有無/予想iPad経路と権限付きpreview、会社contactの証件を個人主档と混ぜない。後端 `app-20261002-031744-46de35c.jar`／SHA256 `5317db25f2651718731a6848b9b1a21f9c05f3bba12b81f355b226a2bf4c547d`、5920PASS/0FAIL/0ERROR/4optionalSKIP。SSM882a1446-aada-46bb-bf8f-7c44d8a4f20b Success、service active、131/failed0、互換列/制約true；新移行なし。前端 `dpl_FHm5tRuPQnDMnNxP8PGoKTAVuVV4`／`index-9sizr144.js`／SHA256 `df3e1b75611047c69f7efa6f107e6e996921a06dfed6a1e016b76f07acc5fe92`、production aliasと93/93原字節一致、root22秒guest保持／通常login入口。独審1.3は03:38–03:39 JSTに別Chromeで28.156秒六位碼保持／通常login／health200UP／入口SHA一致を独立確認。詳細は[#458実配布コメント](https://github.com/xiongchenghou/scrap-metal-system/pull/458#issuecomment-5938198160)。
- #458の回復候補は直前c631の前後端対（schema131を保持）。INCL/quick新データを理解しない旧bcへ盲回復して営業続行しない。既存PDF/税区分/確認控え/監査を保存して書込停止＋forward fixを優先。適用済移行のdrop/repair/書換なし。
- 地方検査は隔離合成資料と実ブラウザ、公開読戻しはguest/health/assets。認証後本番営業、真iPad/Safari入力法/圧力、Fancy実掃、今回実紙/実收付は未驗。Cancel/Skip QAは初回PINgateで未実行、API PDF取得が印刷済を付けない証拠と分離。
- Windows03:11 JST只読：原合成job14はstate5/job-printing、printer4/accepting=false/queue1/input-tray-missing-warning。新印刷/再送/取消なし。新版build済だが本番shared keyは未設定、主代理を起動/サービス登録していない。本人key/login、紙盒/実紙、auto_print保存/refresh確認が残る。Mac代理は本地専用。

## ⬛ 2026-09-30 10:39 JST 読戻し（09-29〜30 Claude配布の交接確認・main `df848726`・移行あり V128）
- 本便の配布者はClaude、大王の交接による記録。Codexは新たに配布せず、09-30にSSMと本番URLで只読確認した。
- 後端 `app-20260930-004021-df848726.jar`、service active、Flyway最大128・全適用行success=true。SSM command `ea34ad95-ba74-4c1f-b7fb-dc8f4ff984a5` がSuccess。print queueとheartbeatのprint capability列が存在。
- 前端 Vercel `dpl_DQaDWGAeFJL9AcuQuPL4gpTtaEci`、本番入口 `index-BKVjRHBM.js`、SHA256 `9d619c5111e13170c7974c09ae2c4a25937711fcf1856c0a0d53cbe62ac14995`。
- 配布順は交接による #446 `6dd7c58a` → #447 `443a3cc0` → #433 `df848726`。回復候補jar `app-20260929-235235-443a3cc0.jar`、`app-20260929-172820-6dd7c58a.jar` は交接記録のみで、利用前に実在を確認する。
- Windows新代理の稼働、Epson実紙、真iPadの各受付経路は本確認で実測していない。商品#442はまだ配布していない。

## ⬛ 2026-09-30 の接手確認（#446・#447・#433 の便、移行あり V128、前端 hotfix #449）

- 09-29 の受付 release #446 は `6dd7c58a`、続く老客候補・確認式補完 #447 は `443a3cc0`、代理静黙印刷 #433 は `df8487263b06457ca9edfc05158df719fce3372e`。後端稼働 jar は `app-20260930-004021-df848726.jar`。配布自体は Claude の引継記録、稼働 jar と Flyway **128** は 09-30 の Codex 接手時の SSM 只読確認で一致した。
- 後端 rollback は `app-20260929-235235-443a3cc0.jar`、その前は `app-20260929-172820-6dd7c58a.jar`。Windows 新代理・実紙出力の現場確認は別の未完了事項であり、後端稼働確認で代用しない。
- #433 直後の前端は `index-BKVjRHBM.js` / `dpl_DQaDWGAeFJL9AcuQuPL4gpTtaEci`。その後、独立して承認された前端 hotfix #449 を main `58e853640fe4e04eb6777b54aecbc0b9fb149e45` から配布し、入口は `index-DRkxKN9V.js` / `dpl_37b5LiABdGjdRzocR28T7h1RCALa`。128 assets と 3 aliases を配布後に照合済み。後端は変更せず、flyway_max 128 のまま。
- 証拠は #449 と `COUNTER-COORDINATION.md` の 09-30 記録。本項は既存の配布・接手実測を追記したもので、販売混録候補の配布ではない。#448・商品設定・続き伝票印紙・販売混録候補はこの便に含まない。

## ⬛ 2026-09-27 15:23〜15:4x の便（第 12 便・0 総指揮 [a78c3e]・main `fd2a6764`・移行なし）
- 後端 `app-20260927-152317-fd2a6764.jar`（回滚点 `app-20260927-144842-08bfda3b.jar`）。移行なし・flyway_max 127 のまま。health UP（15:38）。jar の SlipController に `/{id}/id-intake` 1 件（#410）。
- 前端 入口 `index-CuJ-buO0.js` → `index-B5YZ0Dt5.js`（Vercel `scrap-metal-frontend-cg9xdjwez`・三処 alias）。探針（旧→新）: `customer-id-thumb` 0→1、`customer-id-none` 0→1。
- 配布前の前端全量 7199 例緑。
- 含む PR（`08bfda3b..fd2a6764`）: #409（車号の補助で老客の電話・職業を回填）#410（証件の小図を顧客名の格へ・伝票に凍結した写しで常に出す）#411（知らせを左下へ・3 秒・触屏では下の導航の上へ）。#412・#413（文書と試験）は `fd2a6764` の後に合流したので含まない。
- 記録元: 0 の実測（15:4x・SSM 只読＋本番 URL）

## ⬛ 2026-09-27 14:48〜15:1x の便（第 11 便・0 総指揮 [a78c3e]・main `08bfda3b`・移行なし）
- 後端 `app-20260927-144842-08bfda3b.jar`（回滚点 `app-20260927-140826-a1bb2d08.jar`）。移行なし・flyway_max 127 のまま。health UP（15:04）。
- 前端 入口 `index-CsYOX_7E.js` → `index-CuJ-buO0.js`（Vercel `scrap-metal-frontend-qu59es710`・三処 alias 15:1x）。探針（旧→新）:「もう一度送る」0→1、「この番号で決定して閉じる」0→1、「営業開始」3 のまま。jar の CounterController に `declared contact fill failed`（#404）。
- 含む PR（`a1bb2d08..08bfda3b`）: #400（車牌の面板を埋めたら大字で決定して閉じる）#401（後から結ばれた署名を再印刷に）#402（打てない伝票に品名の案内を出さない・「常卖」）#403（自動で閉じるのは記入済・作廃だけ）#404 #405/#407 #408（新規客の申告の書き戻し）#406（「明細を iPad へ送る」を品目明細の行へ）
- 記録元: 0 の実測（15:0x・SSM 只読＋本番 URL）

## ⬛ 2026-09-27 14:08〜14:23 の便（第 10 便・0 総指揮 [a78c3e]・main `a1bb2d08`・**移行あり V126〜V127**）
- 後端 `app-20260927-140826-a1bb2d08.jar`（回滚点 `app-20260927-111121-47a34f0c.jar`）。flyway 125→127: V126（後日払いの支払記録）installed_on 2026-09-27 14:23:36.011・V127（振込先）14:23:36.142、すべて success。
- 前端 入口 `index-Cp6hoGqq.js` → `index-CsYOX_7E.js`。
- 含む PR（`47a34f0c..a1bb2d08`）: #374 #384 #385 #386 #387 #388 #389 #390 #391 #392 #393 #394 #396 #397 #398 #399 #380（V127）#381 #277
- 記録元: 0 の実測（15:0x・SSM 只読）

## ⬛ 2026-09-27 11:11〜11:35 の便（第 9 便・0 総指揮 [a78c3e]・main `47a34f0c`・**移行あり V125**）
- 後端 `app-20260927-111121-47a34f0c.jar`（回滚点 `app-20260927-095809-07888d9f.jar`）。flyway 124→125、health 200。
- 前端 入口 `index-Cp6hoGqq.js`（三処 alias）。探針（旧→新）:「8 行目からは続きの伝票」1→2、「国税庁で社名を点検」0→1、「现金比应有的」0→2、「本来より」0→2。
- 配布前の main `c26c544c` 本地全量: 後端 5420・失敗 0／前端 7026 緑・typecheck OK。#379 はその後に合流（A PASS＋1.4 の関連試験）。
- 含む PR: #382（加行の釦を常駐・総重量の Enter）#375（日結の預け入れを畳む・差額の説明）#365（長い法人名は客名を縮め、番号は必ず刷る）#373/#379（社名の名寄せ一覧・開関 OFF）#378（倒立証件の是正道具・未実行）。#381 は未合流のため含まない。
- 記録元: `~/recycle-navi/docs/claude-coordination/BOARD.md`「第 9 批」（0 の配布記録）。

## ⬛ 2026-09-27 09:16 の便（第 8.1 便・前端のみ・main `67f2caf7`・大王「马上上线／一块部署」）
- 前端 入口 `index-B5pL1_2l.js` → `index-sKl9JyXr.js`（Vercel `scrap-metal-frontend-3sdp9nuq2`・三処 alias）。探針「を差し引き、実際のお支払額は」0→1、「实际付给您的金额为」0→1、「営業開始」3 のまま。api health 200。後端は変えていない（`7212045f` 以来 backend の差分 0）。
- 含む PR: #370（iPad 明細の印紙代の一行＋登録形式を押したら次へ）#368（車号を打ち直すと入力が消える）#369（試験）#367（文書）。
- 記録元: BOARD.md「第 8.1 批」。

## ⬛ 2026-09-27 04:50〜05:06 の便（第 8 便・夜間・0 総指揮 [a78c3e]・main `7212045f`・**移行あり V122〜V124**・大王 09-27 00:3x「明天早上8点之前有什么可以开发部署的就自己去开发和部署」）
- 後端 `app-20260927-045024-7212045f.jar`（回滚点 `app-20260926-224833-b4f57582.jar`）。配布直前の本番 flyway_max=121（04:49 実測）・生きた受付 0。配布後 V122（daily cash opening manual）・V123（counter shift）・V124（counter session slips）すべて success=t、`counter_shifts`・`counter_session_slips`・`slips.is_test` の実在を回読。health 200。
- 前端 入口 `index-DTDf_O6d.js` → `index-B5pL1_2l.js`（Vercel `scrap-metal-frontend-cojfwmq06`）。app / www / scrap-metal-frontend.vercel.app の 3 つへ手で alias。探針（旧→新）: `営業開始` 0→3、`実際のお支払額` 0→2、`証件の内容で更新` 0→1、`お客様が明細を待っています` 0→1、`ps-head-bg` 3→3（前便の残存）、`jinwa-recycle.com` 1。
- 最終 main 全量: 後端 `<testcase>` 5376・失敗 0／前端 517 ファイル 6979 例緑・typecheck OK・lint 0 error。
- 含む PR: #333 #341 #342 #343 #345 #346 #349 #350 #351 #353 #354 #356 #357 #358 #359 #360 #361 #362（#347 の撤回）#363 #364 #366。#347（出納帳の付随行）は main へ一度入ったが大王 01:3x「先不上线」で #362 により撤回。#365 は大王判断待ちで未合流。
- 🔴 当日コード（#361）により旧 11 台の受付端末は失効。朝「設定 → 今日の受付」で営業開始 → iPad に 6 桁を入れるまで iPad は受付を受けない。

## ⬛ 2026-09-26 22:48〜23:0x の便（第 7 便・0 総指揮 [a78c3e]・main `b4f57582`・**移行あり V115〜V121**・大王 09-26 問答卡「今晚一次发完」）
- 後端 `app-20260926-224833-b4f57582.jar`（回滚点 `app-20260926-103955-2ae32793.jar`）。配布直前の本番 flyway_max=114（22:35 実測）、配布後 115〜121 すべて success=t を回読。`counter_idle_minutes` 列・`slip_legal_ledger_changes` 表の実在も回読。health 200。
- 前端 入口 `index-B38NeQWy.js` → `index-DTDf_O6d.js`。app / www / scrap-metal-frontend.vercel.app の 3 つを手で alias。探針（旧→新）: `ps-head-bg` 0→3、`証件を見る` 0→1、`本人確認書` 10→15、「heng bang」出現（旧便の文言は残存）。
- 配布前の最終 main 全量: 後端 `<testcase>` 5200・失敗 0・スキップ 4（`-q` の要約は @Nested を数えないので XML で数えた）／前端 489 ファイル 6798 例緑・typecheck OK・lint 0 error。配布直前に受付の生きた便 0 を実測。
- 移行の鎖（#317→#318→#323→#320→#319→#322→#308）は規則 A の番号を 0 が事前に振り、作者が前便の合流ごとに追従。#320 以降は `--admin` で合流し、最終 main の全量で担保。

## ⬛ 2026-09-26 10:39〜10:54 の便（第 6 便・main `2ae32793`・移行なし）
- 後端 `app-20260926-103955-2ae32793.jar`・前端 `index-B38NeQWy.js`（#299〜#304）。

## ⬛ 2026-09-25 22:2x〜22:30 の便（第 5 便・09-26 朝の商用前夜・0 総指揮 [a78c3e]・main `7550dfca`・移行なし）

中身: #293 認人＝生年月日必須＋（同種証件の番号一致／番号が読めなければ氏名の部分一致／住所 50%＋姓か名）・免許は先頭 11 桁、#295 伝票番号の回収を savepoint 内・10 万番台へ巻き戻さない、#289/#292 印刷は署名の結び付けを待つ・失敗時は再印刷を促す、#291 下書きを「保存失敗」と言わない、#288/#294 旅券の MRZ。
- 後端 `app-20260925-221853-7550dfca.jar`（rollback 先 `…-173845-518a3027.jar`）。Flyway 不変・health UP。探針（旧 jar と対照）: `CounterDocumentMatch` 0→1・`reclaimIfLastIssued` 0→1・MRZ 0→1・対照 `documentMatches` 2→2。
- 前端 `dpl_Gm7rocXdkzSHBvNTeq84E7Gn5ZWz`（`index-0qradZTX.js`、rollback 先 `dpl_BGjsU4mjD2Xik6Sb3rGL4SUkCTcL`）。app / www / scrap-metal-frontend.vercel.app を手で alias。探針は**配布前に旧 bundle を採っておいた**: #292 新文言 0→1・#293 新文言 0→1・対照 breadcrumbs 1→1・「買い伝票」1→1。
- 事前: A PASS（#293 は 0 のコード読みで 2 件差し戻し後）、T の本地端到端 10 例 PASS（API 経由・画面の釦は未押下）、前端全量 6446 緑。

## ⬛ 2026-09-25 17:4x〜17:50 の便（第 4 便・main `518a3027`・移行なし）

中身: #279 老客の電話回填と認人（氏名＋生年月日）、#278 受付条の縦書き潰れ、#280 iPad の面板が釦を覆う、#282 客ごとのカメラ許可を出さない、#283 印刷の面包屑。
- 後端 `app-20260925-173845-518a3027.jar`（rollback 先 `…-130410-0f0b54b0.jar`）。探針: 「氏名と生年月日」0→3・「氏名と住所」3→0・対照 `documentMatches` 2→2。
- 前端 `dpl_BGjsU4mjD2Xik6Sb3rGL4SUkCTcL`（`index-B3wPb-Oi.js`）。旧 deployment 固有 URL は保護付きで旧 bundle を採れず、「旧＝無」側はソース diff で代替。
- 🔴 同日 19:3x 大王「还没商用」により 12:14 の商用開始は撤回（裁定表）。商用は 09-26 朝の予定。

## ⬛ 2026-09-25 13:16 の便（#276 同時建単の接続池自錠・後端のみ・main `0f0b54b0`・移行なし）

大王 13:0x 問答卡「现在就发」。A 12:26 PASS。`SlipAuditService.logAction` を REQUIRES_NEW → NESTED（同じ接続の savepoint）、Hikari 上限 10→20（`DB_POOL_MAX` で上書き可、本番 .env に上書きなしを確認）。
- 後端 `app-20260925-130410-0f0b54b0.jar`（rollback 先 `…-121847-2e140f3b.jar`）。Flyway V114 不変。探針：`SlipAuditService.class` の `REQUIRES_NEW` 1→0、jar 内 `application.properties` に `maximum-pool-size=${DB_POOL_MAX:20}`（旧 jar には行なし＝既定 10）。health UP（13:16）。

## ⬛ 2026-09-25 12:31〜12:34 の便（商用開始後の第 1 便・0 総指揮 [a78c3e]・main `2e140f3b` から・移行なし）

大王 12:1x 問答卡「现在就发」。#271（受け取るの書き戻しを証件で確かめた人と違う顧客へ走らせない）・#273（取消確認の文言を #267 に合わせる）・#275（OCR 路由が extractOriented を転送、天地 2 枚一度送り）。

| いつ | 何を | 部署 | 到達確認 |
|---|---|---|---|
| 12:31 | 後端 `2e140f3b` | `app-20260925-121847-2e140f3b.jar`（rollback 先 `…-48aee5e9.jar`） | Flyway V114 不変。jar 探針：`verifiedOtherPerson` 0→3、`counterSessionId` 0→8、`extractOriented` 4→5、対照 `COUNTER_IDENTITY_MISMATCH` 2→2、捏造 0→0 |
| 12:32 | 前端 `2e140f3b` | `dpl_7mErsVU87pmS6CCthtTKeAEgXUMN`・`index-DoU-MV1V.js`→`index-HPJzCejH.js`（app / www / vercel.app は手で alias、4 つとも新版を `vercel inspect` で確認） | #273 新文言 0→1・旧文言 1→0、午前の #268 文言は在る、Codex 7 提交の対照不変、捏造 0 |

事前：本地で前端全量 448 ファイル 6396 例・lint 0 error・typecheck、後端全量は配布スクリプト内で通過。#275 は OCR 引擎が Claude のときだけ効く（本番は直近 7 日 45 回中 36 回 Google）。

## ⬛ 2026-09-25 04:44〜04:52 の便（RELEASE-NOON・0 総指揮 [a78c3e]・main `48aee5e9` から・移行なし）

主担当が Codex から Claude へ戻った初日。Web 訂単系统で商用を始める（Excel の置き換え）前に、大王が選んだ 4 つを本番へ出した。

| いつ | 何を | 部署 | 到達確認 |
|---|---|---|---|
| 04:44 | 後端 `48aee5e9`（#266 ダスト二段丸め・#267 署名済み申告の保持・#268 電話回填＋HOLD 修正） | `app-20260925-043153-48aee5e9.jar`（rollback 先 `…-07d1538e.jar`） | Flyway V114 不変（SSM 04:45）。jar 探針：#267 の SQL 0→4、`COUNTER_IDENTITY_MISMATCH` 0→2、#268 の新 SQL 7 段 0→1、陽性対照 1→1、捏造 0→0 |
| 04:48 | 前端 `48aee5e9`（同上＋#263 で main へ回収した Codex の 7 提交＋#249 の 2 修正） | `dpl_GTxkx9c4wgzMeubxaosfm4sXE7Lf`・`index-DoU-MV1V.js`（app / www / scrap-metal-frontend.vercel.app は手で alias） | #268 の新文案 5 段 0→1、Codex 7 提交と `counter-vehicle-source` の対照は不変、捏造 0 |

事前の確認：本地の検収用 DB（`scrapmetaldb_acceptance` 系。交接草稿は「09-21 の生産複製」と書いていたが、T の 09-25 07:58 の日志復查では本物の生産副本ではない —— VBA 伝票は 08-07、全体は 08-22 で止まり、V100〜V114 は本地で当てたもの、証件写し 11,936 件は 09-20 に作った偽データ）で端到端実測 PASS（`b78d2ec7`＝同じコード）。流程の PASS はこの訂正の影響を受けないが、「本番データの形で試した」とは言えない、本地全量 後端 4975 例・前端 6372 例 緑。#266 は文字列では探れないので類で確かめた：本番 jar の `SlipService.class` sha256 `5f445d22…` が 48aee5e9 の本地ビルドと逐バイト一致（旧 jar は `9d0503f9…`）、javap でダスト引は `divide(…, 2, HALF_UP)` の一回丸め（07:4x）。本地実測：1010.9kg×5.55%×¥100 の行が 56.10 / 954.80 / ¥95,480（旧 bug なら ¥95,475）、伝票合計は画面 ¥127,900 = DB。#249 の 2 修正は包から探れない（随 main で出ただけ）。

## ⬛ 2026-09-22〜24 の便（**Codex が枝から直接 6 回**・前端のみ・移行なし・この記録は 1.3 が 09-25 に補記）

Claude の額度切れの 4 日間、Codex が `vercel --prod` を**main ではなく枝から**押した。
後端は一度も動いていない（09-20 23:16 の `07d1538e` のまま）。

| いつ | 提交（枝） | 中身 | 部署 |
|---|---|---|---|
| 09-22 14:03 | `d5c9352c` | 取引区分の切替確認を端末ごとに省略できる | `dpl_CKpw…`・`index-BXPdvHXH.js` |
| 09-22 14:41 | `41aad4b7`（藏青配色） | 録単の深色頂欄＋白い作業面。**大王が否決し、別名は `dpl_CKpw…` へ戻された**（いまの本番の祖先ではない） | `dpl_EsAytWb6wHW1HnGbbLAK3hDhsYLw`・`index-CWZV1lgo.js` |
| 09-23 11:45 | `7e675738` | 行削除の取消・やり直しで金額を保つ | `dpl_E1Ua…`・`index-DBmd_RL5.js` |
| 09-24 12:07 | `e6e2cc21`（`codex/r1-name-mismatch-20260924`） | カウンターの氏名不一致の知らせ | `dpl_iToy…`・`index-DlXPlZxh.js` |
| 09-24 13:22 | `63a62954`（`codex/ocr-result-layout-20260924`） | OCR の確認欄を身元の入力行の下へ | `dpl_EBp9…`・`index-BE0GNGcq.js` |
| 09-24 14:50 | `46cde44f`（`codex/customer-intake-bulk-fix`） | 預かり写しの全選択・一括削除 | `dpl_4coLTbdfNGe7ChyEUV7bg3QbAtXi`・`index-DJZTbIDw.js` |

部署番号と入口は Codex の記録（`~/recycle-navi/docs/order-system-coordination/HANDOFF-CODEX-CLAUDE.md`）からの引用で、
そのうち **CKpw・EsAy・E1Ua の 3 つは 1.3 が `vercel inspect` で部署番号と作成時刻を実測した**（EsAy は A が Vercel で見つけた漏れ）。**iToy・EBp9 の 2 つは引用のみ**で実測していない。最後の 1 行は 2026-09-25 01:2x JST に実測した:
`vercel inspect` で部署番号、入口の sha256 `b6bb6ea1…`、`46cde44f` を
`VITE_JINWA_WEBSITE_URL=https://www.jinwa-recycle.com` 付きで再ビルドすると 93 ファイル＋`index.html` がバイト一致
（この変数を付けないと `ProductPriceCenterPage` の 1 chunk だけ中身が違い、ハッシュの連鎖で 67 ファイルが食い違って見える）。
陰性対照: 未配布の枝の固有文字列（`counter-scan-pc-next-step` / `counter-recovery-dialog` / `counter-idle-sound`）はすべて 0。
この 7 提交は `docs/PLAN-reconcile-prod-main-2026-09-25.md` 批次 1 で main へ回収する。

---

## ⬛ 2026-09-20 14:2x の便（カウンター 4 便・**移行あり V112〜V114**・大王承認済み）

実測値（配布直後に現場で測った）: Flyway **V114**（`all_ok=t`・適用 109 行）/
jar `app-20260920-142056-ace1b6ea.jar`（rollback 先 `app-20260920-131918-bb4eea07.jar`）/
前端入口 `index-ChVo6cyE.js`（**直前は `index-ECAfGASG.js`**）。

中身は PR #223（当窓の 4 便）＋ 同じ便に乗った #218（段の並べ替え）・#220（明細待ちの骨格と左右の釦）・
#221（到着の合図を声へ）・#222（法定台帳の Excel にピボットと図）。

### 承認の経緯（これを省くと「合流済み＝配布してよい」に化ける）

`继续便6` 窓が「#218 と #220 は大王の許可がまだ出ていない」と**配布を止めた**。
当窓は本番 jar から実測して裏を取った —— jar `...-86a21338.jar` は #214 の合流点で、
#212/#213/#214 は在る（陽性対照）が **#218/#220 は無い**（当窓の枝 HEAD も無い＝陰性対照）。
そのうえで大王が承認。⚠️ **窓口から転達された承認では配布しない** ——
当窓は大王本人に直接確認し直してから出した。

### 🔴 移行は「配布の直前」に本番を測ってから出した

この日、本番は **4 回**動いている（08:56 V110 → 09:15 → 13:19 `bb4eea07`（#222）→ 14:20 この便）。
14:19 に測った時点で `flyway_max=111` だったので、V112〜V114 は順に当たる（乱序にならない）と
確かめてから押した。**台帳の値ではなく現場の値で判断すること。**

### 配布の門が 1 回止めた（正しく止めた）

1 回目の後端配布は「HEAD が `origin/main` の先端ではない」で弾かれた。
弾かれた差分に **#221 が入っていた** —— 当窓が気づかないうちに別窓が合流させており、
そのまま出していれば**他窓の配布を巻き戻していた**。追いついてから出し直した。

### 到達確認（陽性・陰性の両対照つき・chunk 87 個の全数）

`index.html` から `__vite__mapDeps` 経由で lazy chunk まで再帰的に落として 87 個を全数走査。

| 探した物 | 便 | 当たった |
|---|---|---|
| `address-banchi-hyphen` / `address-back-to-code` / `address-choose` | 便4 住所 | ✅ |
| `九州・沖縄` / `甲信越`（地方の道標・裁定 G-6） | 便4 | ✅ |
| `counter-kind-next` / `registrationKind` | 便5 登録形式 | ✅ |
| `identityResolution` | 便1 引き当て | ✅ |
| `counter-actions` / `counter-skeleton` | **#220（他窓）** | ✅ |
| `speechSynthesis` | **#221（他窓）** | ✅ |
| `declared-fields` / `counter-profile-ok` | **陽性対照**（前からある物） | ✅ |
| `requestHelp` / `係員を呼んでいます` | **陰性対照**（#214 で消した物） | **0** |

⚠️ **最初の探針は当窓の書き間違いで 0 件だった**（`counter-address-*` と書いたが実際は `address-*`）。
0 件を見たら、まず**探針のほうを疑う**。
⚠️ `plateIsPlaceholder` も 0 件だが、これは**正しい 0** —— 便6 の 0 号の印は後端と DB だけの便で、
前端はこの語を 1 度も使わない（ソースを走査して確認）。本番 DB 側では **369 件**に印が付いており、
`plate_no='0'` の顧客数 369 と**一致**した。

### 移行が実際に効いたことの確認（DB を回読）

| 移行 | 本番で測った値 |
|---|---|
| V112 `postal_addresses` | **124,496 行 / 47 都道府県**（ローカルの実測と一致） |
| V113 `plate_is_placeholder` | **369 件**（`plate_no='0'` の 369 と一致） |
| V114 `counter_sessions.identity_resolution` | 列あり |

---

## ⬛ 2026-09-19〜20 の便（**2026-09-20 08:56 JST の実測時点ではこれ**。後端 1 便 + 前端 5 便・**移行あり V108〜V110**）

実測値: Flyway **V110**（`all_ok=t`・適用 105 行）/ jar `app-20260919-182322-2adfdf84.jar`
（rollback 先 `app-20260919-122252-b97034f2.jar`）/ 前端入口 `index-DPWofZUQ.js`。

後端は 09-19 18:23、`2adfdf84`（PR #204・法定台帳の書き出し）。
前端はこの夜だけで 5 回入れ替わった:
`index-DVgo0ICD.js` → `BfmBeQdG`（#207・PC が古い JS を回し続けるのを帯で見せる）
→ `D0bNR-xU`（#209・受付の段が巻き戻る不具合）→ `NN2zv7qu` → `DPWofZUQ`（#205・身分証の
自動紐付が描画のたびに POST する不具合）。

🔴 **到達確認はハッシュではなく中身で。** `index.html` から再帰的に閉包を取って chunk を
87 個すべて拾い、圧縮後の形に合った固定文字列を `grep -oF` で処数で数え、陽性対照
（他窓の成果が残っているか）と陰性対照（でっち上げの名前が 0 か）を同じ便で並べた。
配布前 0 処 → 配布後 1 処（`customerId}:${…jobId`）、他窓の `!=="DECLARE"` 2 処 /
`build.newer.title` 4 処は据え置き、陰性対照は両方 0。
⚠️ 最初の判別式 `"DECLARE"!==` は 0 件だったが、実際の圧縮形は `変数==="DECLARE"` ——
**陽性対照も 0 になったので「手法が違う」と気づけた**。

## ⬛ 2026-09-18 20:34 の便（**もう本番ではない** —— 09-19 18:23 の便に置き換わった。後端のみ・**移行あり**）— 伝票 PDF の版面

`app-20260918-203455-48a3aed9.jar`（rollback 先 `app-20260918-201319-8fce4c24.jar`）。
当時の実測: Flyway **V107**（`all_ok=true`・適用 102 件）/ 前端入口 `index-D-KX-vDx.js`。

中身は**伝票 PDF の版面**（明細 5/6/7 行の可変・重量引の列を復活・No 列を廃止・社名 17pt・
備考の自動縮小・印紙まわりの廃止／PR #174）＋ 直前の便で入った V107 系。
**後端のみ配布**（伝票 PDF は後端生成なので前端は不要）。

到達確認は陰性・陽性の両対照つき: 配布前の `PdfService.class` 53,192 byte に
`remarksSize`/`companyNameSize`/`detailRowCount` が **0 件**、配布後 56,651 byte で **各 1〜2 件**、
でっち上げの名前は 0 件（＝検索に分解能がある）。同時に隣の窓の成果
（`GoogleVisionIdDocumentOcrClient`・`JapaneseIdTextParser`・`V107` 移行）が**残っている**ことも確認済み。

## ⬛ 2026-09-18 13:0x の便（前端のみ・**移行なし**）— 「iPad へ渡す」を主釦へ、受付の帯を全幅の行へ

`d6a56020`（PR #152）。前端入口 **`index-IBA7JZh7.js`** / CSS `index-6crDDCiH.css`
（旧 `index-B8BKfZQz.js` / `index-Tpca1Ey-.css`）。**後端 jar・Flyway は触っていない**
（`app-20260917-222853-2af722ce.jar` / V103 のまま）。

大王の裁定 2026-09-17「每一单都要签字，每一单必传」を受け、証件小札の ▾ に畳まれていた
「このお客様を iPad へ」を**車号の隣の主釦**（`CounterHandoffButton`）へ出した。
受付の帯は顧客名の列から出して**カード内の全幅の行**へ（同じ行の車号と幅を奪い合い、
見出しが縦書きに潰れていた）。取消は「取消并作废」へ改称（ふるまいは不変）。

配布後の実測: 生産 bundle を入口から **87 chunk** クロール（fallback 混入 0）して
`counter-handoff` / `把 {who} 交给 iPad` / `entry-form__counter-strip` / `取消并作废` が実在、
陽性対照（`客人正在 iPad 上确认` `免許証` `現金日結` `本日の改価を印刷`）も健在、
陰性対照 `zzz_never_exists_v99` は 0。
⚠️ 旧文案 `把这位客人交给 iPad`（`idDoc.action.counterSession`）は bundle に残るが
**コードからの参照 0**（i18n の死鍵）。未合流分支がまだ参照しているので消さない。
⚠️ **実ブラウザで本番画面は見ていない**（PinGate・生産の資格情報なし）。本物の後端と
隔離 DB では通しで確認済み（車号だけ／顧客選択済／取消の 3 経路）。

## ⬛ 2026-09-18 00:26 の便（**もう本番ではない** —— 09-18 20:34 の便に置き換わった。後端のみ・**移行なし**）— 朱印の食い込みを直す

`0b32274e`（PR #151）。後端 jar = **`app-20260918-002638-0b32274e.jar`**（rollback 先 `app-20260917-222853-2af722ce.jar`）。
**前端は 1 バイトも触っていない**。**Flyway 移行なし** —— 本番は **V103** のまま（配布直後 SSM 実測 `flyway_max=103 all_ok=true`）。

🔴 **前便（22:29）が入れた回帰の修正。** 朱印が表の上端罫線へ **2.06mm 食い込んだまま**本番で刷られていた（3 区画とも）。
原因は数値ではなく構造 —— **朱印は絶対座標・表は流し込みで、両者を結ぶものがコードに無い**。前便で会社情報の行送りを
6.15pt 詰めたぶん表だけが上へ動いた。配布前も余裕は 0.3pt しか無く、上部の高さを触れば誰でも壊せる状態だった。
⚠️ **朱印を上へ逃がす修正はできない** —— 第 1 区画の上は紙の端(1.6mm)、第 2・3 区画の上はマイクロミシン(99/198mm)で、
跨ぐと印影が破り取られる。逃がせるのは下（表を下げる）だけ。

**この便の主眼は関所**: `PdfLayoutProbe.readHorizontalLines`（RENDER_PATH から罫線の実座標）を新設し、
`PdfServiceStampClearanceTest` で「朱印の下端 vs 表の上端罫線」を 3 区画とも機械が見張るようにした。
前便の採寸は PDF を SVG へ変換して外部ツールでやるしかなく、**テストから手が届かなかった**のが見逃した理由。
変異で赤を確認済み（逃げを無効化→2 本赤／下線を 55% へ戻す→1 本赤）。

**大王の裁定**: 会社名 15→**14pt**（旧版実紙の実測 14.5pt 相当）／会社名と住所の間に **2.5pt**／
宛名の下線 55→**45%**・表の上端との間 **2mm**／表の左端 15mm は維持
（実紙規格図で確認: 穴は x 7〜13mm・各区画の y 9.5/89.5mm ＝ 2mm 逃げている）。

🔴 **縦予算で見つかった 2 つの嘘**:
①**`ROW_HEIGHT` は minHeight で、実際の行高はセルの中身が決めていた**（9.5pt × Noto 既定 1.448em = 13.76pt）。
前便の 11.5→10.8 は **1pt も詰まっていなかった**。`TD_LEADING=1.3` で固定し 7 行で 9.8pt 返した。
②**`PULLDOWN_EXTRA_PT`(8pt 固定) も誤り** —— 朱印の逃げが入った今、宛名が標題の下へ落ちても実際に増えるのは **2.9pt**。
定数のままだと顧客の登録番号を捨て、**本番で登録番号を持つ 958 人のうち 931 人(97%)** がインボイスの記載要件を欠く紙になる。
`BASE_SLACK_PT` 10.0→**24.2**（朱印なしの実測値と定義し直し、`estimateSlackPt` が逃げを引く。実測: なし 24.28 / あり 18.68）。

**目的地で実測**（配布直後・対照つき）: jar / service active / health 200 / `flyway_max=103 all_ok=true` /
生産 jar の `PdfService.class` に **陽性** `stampShortfallPt` `pulldownExtraPt` `titleRowHeightPt` `custBlockHeightPt` 各 1、
**陰性対照** 0、**他窓の既存機能** `SlipService.cancelPrint` 2 が健在。
手元では実出力を採寸: 朱印と表の間隔 **0.88〜0.99mm**(3 区画) / 宛名の下線 **45.0%** / 下線と表 **2.2mm** / backend 全量 **4527 件 0 失敗**。

⚠️ **未確認（宿題）**: 第 1 区画の朱印の上端は紙の端から **1.6mm** しかなく、プリンタの印字不可領域（3〜5mm）に
入っている可能性がある。大王の手元に実物が無く確認できていない。切れていれば `PAD_TOP` の見直しが要り、
そのときは各区画が 6.8pt 狭くなって**この便の 1mm の逃げは作り直しになる**（`PAD_TOP` の javadoc に残した）。

✅ **実紙で検収済み（2026-09-18・大王が実機で印刷）**: 第 1 区画の朱印の上端は**切れていない**
（紙端から 1.6mm でもこのプリンタの印字可能域に入っていた）。**6 穴に表の枠線も乗っていない**
（表の左端 15mm / 穴の右端 13mm）。⇒ `PAD_TOP` は 1.6mm 据え置き、追加の便は不要。
⚠️ 将来 `PAD_TOP` を上げるときは `BASE_SLACK_PT` 24.2 → 17.4 を**セットで**入れること
（4mm で予行して実測。手で測った定数は版面を動かしても追随せず、**テストは全部緑のまま見積りだけが
6.7pt 嘘をつく**）。朱印と表の間隔は `stampShortfallPt` が吸収するので変わらない。

## ⬛ 2026-09-17 22:29 の便（**もう本番ではない** —— 09-18 00:26 の便に置き換わった。後端のみ・**移行なし**）— 伝票PDFの版面 4 点

`2af722ce`（PR #148）。後端 jar = **`app-20260917-222853-2af722ce.jar`**（rollback 先 `app-20260917-212400-9bb25901.jar`）。
**前端は 1 バイトも触っていない**（Vercel へは配布していない）。**Flyway 移行なし** —— 本番は **V103** のまま（配布直後 SSM 実測 `flyway_max=103 all_ok=t`）。

大王が実紙と旧版(Excel)の PDF を並べて出した 4 点。**字体・表組み・数字の見え方は触っていない**:
①左余白 6→15mm・表幅 199→**188mm**（6 穴の右端 12.5mm を避ける。旧版実紙 A1:X49 は 188.1mm）
②標題セルの縦揃えを BOTTOM→**TOP**（標題行の高さは会社ブロックが決めるので、下端だと会社情報を大きくするほど標題が沈む）
③宛名の下線 62→**55%**（長い名前では従来どおり伸びる）
④社名 11→**15pt** / 住所・電話 6.5→**8pt**（旧版の実際に刷った PDF を採寸＝社名 8 字 40.9mm ＝ 14.5pt 相当。朱印も 2mm 右へ）

🔴 **④の副作用の手当てが本体**。99mm 区画は「字を大きくしたら同じだけどこかから返す」世界で、返さないとフッター注記が iText に**無言で捨てられる**（この 4 点だけ入れた時点で守衛が 14 本赤くなった）。
会社名・会社情報の行送りを `setFixedLeading` で固定（既定は Noto の 1.448em で、和字の字面 1.0em に対し欧文用の空きを字号へ回した）／
**`companyInfoSize` を新設** —— 会社の登録番号を設定画面で入れると会社情報が 4 行へ膨らんで脚注が落ちるので、落ちる前に字号を 6.5pt まで自動で下げて 3 行を守る／
`BASE_SLACK_PT` 15.68→**10.0**・`BASELINE_COMPANY_INFO_LINES` 2→**3**（どちらも旧版面での実測値。版面を変えた以上そのままでは嘘になる）／
`CUST_MARGIN_TOP_LONG` 5→2（`PULLDOWN_EXTRA_PT` 11→8pt。縮んだ余白で 11pt を要求すると顧客の登録番号が全伝票から消える）。

**目的地で実測**（配布直後・対照つき）: jar / service active / health 200 / `flyway_max=103 all_ok=t` /
生産の jar から `PdfService.class` を取り出して **陽性** `companyInfoSize` 1・ログ文言「会社情報の字号を」1、
**陰性対照** `companyInfoSizeZZZv99` 0、**他窓の既存機能** `SlipService.cancelPrint` 2 が健在。
手元では PDF を実出力して `PdfLayoutProbe` で採寸: 表の左端 **15.0mm**・表幅 **188.0mm**・住所行の右端 **180.5mm** に対し朱印の左端 **182.5mm**・脚注は 3 区画とも生存・溢れ ERROR ゼロ。backend 全量 **4522 件 0 失敗**。

⚠️ **未実測**: 実際の朱印画像を載せた紙は見ていない（画像は生産 DB にあり手元で取れない。座標では触れないことを確認済み）。
**実紙に印刷して 6 穴の位置を合わせる確認は大王が行う** —— これがこの便の最終検収。
⚠️ CI の Frontend が 1 度赤くなったが `PettyCashPage.cashControl`「`expected '900' to be ''`」＝ 既知の flaky
（[[cash-baseline-dialog-test-is-flaky]] に同じ断言が記録済み・当便の差分に frontend は 0 件）。無変更の再実行で緑。

## ⬛ 2026-09-16 15:29 の便（**もう本番ではない** —— 09-17 22:29 の便に置き換わった。後端 + 前端 2 本・**移行あり V98**）— 会社しらべ 便1

`d578b944`（PR #117）を `DEPLOY_WITH_MIGRATION=1` で配布。後端 jar = **`app-20260916-152214-d578b944.jar`**（rollback 先 `app-20260916-135249-f3004f34.jar`）。
SSM 実測（配布直後）: `flyway_max=98 all_ok=true`（V98 は 15:29:30 適用）・`lookup_devices` / `lookup_activation_codes` / `lookup_keep_items` 実在・制約 25・時刻列に DB DEFAULT 0・陰性対照 0・service active・health 200。
`.env` は `CORS_ORIGINS` に `https://kaisha.recycle-navi.co.jp` を追加し `COMPANY_LOOKUP_ENABLED=true` を足した（備份 `/opt/scrap-metal/.env.bak-20260916-kaisha`。他の行は不変を diff で確認）。
外側からの冒煙: `/company-lookup/session` 無資格 → 401「この端末は登録されていません」／出鱈目なコードで `/activate` → 401 `LOOKUP_CODE_INVALID`（503 でない＝通路は開いている）／`/nta/*` は 401 のまま（車道は別）／CORS 預検は kaisha origin に `Access-Control-Allow-Origin` + credentials、`evil.example` は 403。
前端（注文システム）入口 = **`index-B3_9pwci.js`**（旧 `index-DL-E02BM.js`。15:5x に配布）。86 chunk・fallback 混入 0 で「会社しらべ端末」「settings/lookup-devices」「登録コードを発行しました」実在、他窓の「受付端末」「現金日結」健在、陰性対照 0。
**kaisha-web**: 新 Vercel プロジェクト **`scrap-metal-kaisha`**（team jinwas-projects・`prj_v6SAz6wCFCbF4kiTT87A3KtRukX1`・env `VITE_API_URL=https://api.recycle-navi.co.jp/api`・ドメイン `kaisha.recycle-navi.co.jp` を割当済み）。本番配布 `scrap-metal-kaisha-e80yjrxoa-jinwas-projects.vercel.app`（入口 `index-ClbdQBcy.js`。API 先を同梱・「登録されていません」実在・陰性対照 0）。SSO 保護は custom domain 以外に掛かる（`.vercel.app` は 302）。
🔴 **DNS 未設定**: 権威 NS は お名前.com の dnsv.jp（Vercel でも Route53 でもない）。`kaisha` の **CNAME `cname.vercel-dns.com`**（または A `76.76.21.21`）を大王が追加するまで公開 URL は開かない。
🔴 Vercel の 1 回目（15:3x）は**両プロジェクトとも `TS2307` で落ちた** — テストがパッケージ外の `docs/fixtures/…json` を静的 import しており、CLI 配布はそのディレクトリしか上げない（8/22 の `node:fs` と同じ「tsc -b の射程」）。修復 PR #121（`import.meta.glob` + 件数断言）を合流してから配布し直した。本番は失敗中も旧版のまま（被害なし）。
⚠️ **未実測**: 実 API（**政令市の市級コード 14100 を受けるか**）と iPad Safari の Cookie — 大王が登録コードを 1 枚発行して端末を登録してから。設計書 `docs/DESIGN-company-lookup-2026-09-16.md`。

## ⬛ 2026-09-01 11:30 本番の取引履歴をアーカイブへ退避（商用開始）

**本番 = V71**（`app-20260901-031750-2c616e7d.jar` / 前端入口 `index-StOKK-uv.js`。
いずれも 2026-09-01 に SSM と本番ドメインで実測）。V71 は三勘定現金締め（別窓が当日 03:17 に配布）。

**取引履歴は「削除」ではなく `archive_20260901` スキーマへ退避した**（大王裁定）。
65 表 / 136,539 行を `public` から移し、伝票番号を 100000 から再開。
画面・API・統計は `public` しか見ないので業務上は消えたのと同じだが、
**データは 1 行も失われていない** — 税務照会は `SELECT ... FROM archive_20260901.slips` で答える。
`public` に残したもの: 顧客 9,306 / 品目 67 / **操作員 9（パスワード・PIN 据え置き）** /
経費科目 27 / 会社設定 / 公開価格の主源一式 / 三勘定の定義（`cash_accounts` 等 4 表）/
商品の実物写真・価格連動・競合品目対応・価格中心の投影状態 / お気に入り品目。

⚠️ **アーカイブ後に判明した、まだ終わっていない事項**（詳細は
`docs/RESET-TABLE-LIST.md` と `scripts/restore-receivables.sql`）:
- **未入金の売鉄 16 件 ¥25,356,027 が archive 側にある**（うち 2 件 ¥10,150,965 は
  2026-05-31 期日＝延滞）。`scripts/golive-via-ssm.sh restore-receivables` で戻す。
  ⏰ `shipment_no` は UNIQUE で採番は「public の当日分 +1」なので、
  現場が新しい出荷を切ると同番になり衝突する — 戻すなら早いほど楽
- **8 月の税理士報告は未送付**。8 月の伝票 2,204 枚 ¥498,874,359 は archive 側なので
  **画面から作り直すと「全部 0 件」の空レポートが出来る**（検査は全部緑になる。
  V71 以降は EMPTY_MONTH 検査で止まるが、それ以前の版では止まらない）。
  生成済みの実体は `archive_20260901.monthly_tax_report_files` に完全な形で在る
- Excel(VBA) 経路は**開けたまま**（大王裁定 = 双軌運用）。当日の伝票は全て Excel 由来で
  旧番号帯（51869〜）。Web 経路は 100000〜 なので衝突しない
- **現金管理は 9/30 まで Web で記帳できない** — V71 の初期基準は月末しか開けず、
  旧 `/cash` の書き込み画面は V71 導入時に路由から外れている。詳細は下の該当節

**リポジトリも本番も V70**（← この行は 8/31 時点の記録。上の 9/1 便で本番は V71 へ）（改価リストの作り直し便。2026-08-31 20:16 に `22f96d74` を `DEPLOY_WITH_MIGRATION=1` で配布、SSM 実測 flyway_max=70 all_ok=t・`\d products` に signboard 列 0 件を確認。後端 jar = `app-20260831-201606-22f96d74.jar`（rollback 先 `...-180632-70bd89fe.jar`）／前端入口 = `index-C5PtbBRB.js`（旧 `index-lYeZ1-RW.js`）。実測 grep: chunk `PriceChangeReportButton-B3Dvp2lh.js` に「本日の改価を印刷」が在り、旧「看板価格表」「signboard」は 0 件、偽文字列も 0 件の対照つき。他窓の既存機能（実物写真・关联价格・改价模板 Excel・首次切换核对）が価格中心 chunk に健在なことも確認済み。⚠️ V69（看板品目の標記）は**本番で大王に差し戻され**、同便の V70 で列ごと撤去した — 求められていたのは設定を伴わない「今日直した品目だけの改価リスト」だった）
`DEPLOY_WITH_MIGRATION=1` で配布、SSM 実測 flyway_max=69 all_ok=t・`\d products` で
`signboard_active`(既定 false) / `signboard_sort_order` と部分索引の実在まで確認。看板 ON の品目は
**本番 0 件**＝移行が seed しない設計どおりで、大王が画面で選ぶのを待っている状態。
後端 jar = `app-20260831-180632-70bd89fe.jar`（rollback 先 `...-140153-80f5f10.jar`）/
前端入口 = `index-lYeZ1-RW.js`（旧 `index-CLAjDAvE.js`。chunk `ProductPriceCenterPage-DHHt0JaO.js` に
「看板価格表を印刷」等 4 件・`printPdf-GfMBfKKm.js` に `signboard-report/pdf` を実測 grep、
併せて別窓 9a0f2778 の「官网へ同期中です」の生存も確認・陰性対照 0 件）。それ以前の便: V68 は 14:01 `80f5f10`。**（批4 官网向け実物写真 product_website_images。2026-08-31 14:0x に `80f5f10` を `DEPLOY_WITH_MIGRATION=1` で配布、SSM 実測 flyway_max=68 all_ok=t・表の実在まで確認。後端 jar = `app-20260831-140153-80f5f10.jar`（rollback 先 `...-230942-a0bf9f8.jar`）/ 前端入口 = `index-DDvm9sVP.js`（旧 `index-DrjoxgjB.js`。chunk `ProductPriceCenterPage-DMdgoRSA.js` に「実物写真（官网へ自動送信）」等の本便固有文言を実測 grep・陰性対照 0 件）。官网側の受け口（迁移 074 + product-images 端点 + Vercel rewrite `/catalog-photos/:id`）は同日先行デプロイ済み。⚠️ 既存 22 カードの画像枠は全て精修図帰属（ai-image）なので、訂単側の写真は「人>机」規則で**既存カードを一切上書きしない** — 写真が実際にカードへ載るのは今後の新商品（無図カードの空き枠）から。それ以前の便: V67 は 2026-08-30 23:10 `a0bf9f8`、V64〜V66 は同日 17:09 別窓 `2d08113`。
SSM 実測 `flyway_max=63 all_ok=t` / 後端 jar `app-20260830-104830-24067c0.jar`）。

🔴 **V64〜V66 は 2026-08-30 に振り直した番号**。元は V61/V62/V64 だったが、本番が先に V63 まで
進んだため**本番より低い番号 = 乱序**になっていた。このリポジトリは `spring.flyway.out-of-order` を
設定しておらず既定 false・`validateOnMigrate` は既定 true なので、そのまま出すと
`Detected resolved migration not applied to database` で**後端が起動しない**。
どの環境にも未適用だったので**ファイル名の振り直しだけで済み、SQL は 1 文字も変えていない**。
V49（PIN 関卡）は 2026-08-22 17:32 に本番適用（**PIN 窓の SSM 実測**:
`flyway_schema_history` に `49 | operator pin | success=t | 17:32:07` /
`information_schema` で `operators.pin_hash`(varchar) と `operators.pin_grace_hours`(integer, 既定24) の
**実在を確認**。版番号だけでなく列の実体まで見ている。⚠️ ただしこれは他窓の実測であって
当方は測っていない —— 出す前にもう一度自分で測ること）。
V50（操作員の人事档案 `operator_profiles` + `operators.created_at`）は**リポジトリのみ・未デプロイ**。
V59 は税理士提出資料専用の送信先メールアドレスを追加（既存の一般通知先からは移行しない）。
V60（`V60__three_account_cash_closing.sql`）は**このリポジトリには無い** —
`codex/cash-closing-main-v60` が予約している（三口座現金締め）。**本番にも未適用**なので、
本番の flyway 履歴は V59 の次が V63 になっている。
V64（`V64__competitor_comparability.sql`）は競合他社価格の比較可能性列6本
（prefecture/tax_basis/price_form/source_updated_at/unit/normalized_price）+
対照関係表 `competitor_product_mappings`（旧 Java 静的定数 PRODUCT_MAPPING の DB 化）。
⚠️ **移送 INSERT は本番の `competitor_prices` 921 行（2026-08-30 実測）に対して実際に走る** —
ローカル隔離 DB では当時この表が空で空振りしていたので、**デプロイ後に対照が付いた行数を実測すること**。
V65（`V65__confirm_competitor_mappings.sql`）はオーナーが 2026-08-29 の worksheet で確定した
対照を CONFIRMED(45対照行) / NOT_APPLICABLE(42対照行) へ反映。SUNBEAM は V64 の移送対象外
(旧 Java PRODUCT_MAPPING を持たない)のため UPDATE ではなく INSERT ... ON CONFLICT DO UPDATE を使用。
引き当ては `translate(name,'():','（）：')`、引き当て失敗行は UNCONFIRMED へ差し戻して RAISE WARNING。
V66（`V66__competitor_report_dedup.sql`）は競合価格日報の防重複表 `competitor_daily_report_log`。
「±8% 超が 1 件でもあれば毎朝送る」ままだと、自社の単価が月に数回しか動かず
サンビームが週 1 更新なので、**同じ 10 数件が何日も続けて届く**（この機能の Javadoc 自身が
避けると宣言していた疲弊そのもの）。最後に報告した顔ぶれ
（しきい値超過の `自社品目ID:向き` を並べ替えて連結した signature）を持ち、
**変わった日にだけ送る**。手本は V41 の `shipments.reminder_notified_at/severity`。
**V64〜V66 は 2026-08-30 17:09 に本番適用済み**（`app-20260830-170906-2d08113.jar`、別窓が配布。SSM 実測 66→その後 23:10 の便で 67）。
（当時の採番状況: この便の時点で本番・リポジトリとも V79、V78 は退役、V80 は vehicle-plate 分支が `61d3d57d` で予約済み・未合流だった。**これは 2026-09-06 時点の記録であって、いま取れる番号ではない** —— 採番の正本は `CLAUDE.md` の Flyway 節ただ 1 か所。）（**2026-09-05 08:3x の便でも移行は 1 本も出していない** —— `git diff 50f8483d origin/main -- '*db/migration/*'` が空。以下は 2026-09-04 21:3x SSM 実測 flyway_max=77 all_ok=true。表・列・CHECK の実在まで確認、陰性対照つき）。
✅ **V77（受付の順序を作り直す第 2 便のデータ層 + 後端）は 2026-09-04 21:32 に本番適用済み**（`DEPLOY_WITH_MIGRATION=1`、jar `app-20260904-213217-50f8483d.jar`）。⚠️ この行は**適用の直後に書き換えた** —— 前任の「V76 は未適用」がまさに書き換え忘れで嘘になっていた（この文書で版番号を外したのは 4 回）。 2026-09-04 14:3x に三面実測して取号（リポジトリ V76 / 全分支は `codex/cash-v60-release` の V60 のみ = 既知の欠番 / 他 worktree は V47・V58 / 本番 V76 all_ok=t）。⚠️ 9/3 に「測って空いていた V73」を別窓に先に取られて改番した実績があるので、**取ったら即座に周知する**のが実測とセットの半分。
⚠️ **「V76 は未適用」と書いてあったのは嘘だった。** 前の行を書いた窓は 18:54 に測った値をそのまま置き、その 1 時間後に別窓が適用したことを知らなかった。**この文書で版番号を外したのは 4 回目**（V10・V25・0a67f82・今回）。版番号を書き写すな、測れ。

🔴 **2026-09-03: V73 を取り合った。** 当窓は身分証写しを V73 として作っていたが、伝票の写真窓が先に
main へ合流し本番まで配ってしまったため、**後から出す当窓が V74/V75 へ改番した**（規矩どおり — 番号は全窓で 1 本の資源、
先に出した側が後から出す側に改番を強いる）。3 面実測は取号時点では正しかった。**正しかったのに追い越された**
——「取ったら即座に大王へ報告して他窓へ回す」のもう半分を怠ると、実測しても防げない。


## ⬛ 2026-09-06 23:3x の便（**もう本番ではない** —— 何便も後に置き換わった。後端+前端・**移行なし**）— Codex 複核が出した 2 件の収尾

`c06b6323`（PR #85。CI run 34038743221 が **3 job とも success** —— 9/4 以来はじめて実際に走った）。
後端 jar = **`app-20260906-232919-c06b6323.jar`**（rollback 先 `app-20260906-185251-00eb805d.jar`）/
前端入口 = **`index-BkkJVofm.js`**（旧 `index-BWuvBr3L.js`。**CSS は `index-vVSBsTF3.css` のまま不変**）。
service active・health 200。**Flyway は V79 のまま**（この便に移行は無い）。

**中身 2 件**（どちらも V79 の退行ではなく、基線が入って数字が出るようになったことで見えた既存欠陥）:
① **顧客一覧の既定並びが NULLS FIRST だった** —— PostgreSQL の DESC は既定 NULLS FIRST なので、
   取引ゼロの顧客が「最終取引▼」の 1 頁目を占めていた。`applySortOrder` の既定分岐を
   `last("ORDER BY last_transaction_at DESC NULLS LAST, id DESC")` へ（`LambdaQueryWrapper.orderByDesc` は
   方法参照しか受けず NULLS LAST を書けない）。`id DESC` は頁跨ぎの重複/欠落止め。
② **出納帳の折り畳み要約が別の指標を「新規」と呼んでいた** —— `firstInRangeCount`（期間内初出）→
   `firstEverCount`（通算初回）。単位も 社/家 → 件/笔。

**目的地で実測**（配布直後・対照つき）: jar / health 200 / `flyway_max=79 all_ok=true`。
並びは**新旧を同時に流して比較**した —— 修正後の先頭 5 件は
`（株）cools(19:08)｜アサクマ設備(18:56)｜山口(18:07)｜小野(18:06)｜小野寺(17:47)`、
同じ瞬間に**旧い書き方**で引くと `ADVAWCE(NULL)｜アリル(NULL)｜久保田(NULL)｜afda(NULL)｜abc(NULL)`。
住所未入力は JST セッションで **4,969**。
前端は 79 chunk・fallback 混入 0 で、新文言 `初回{fresh}件` / `首次交易 {fresh} 笔` が実在、
**旧文言 `新規{fresh}社` / `新客 {fresh} 家` は 0 件**（消えたことまで確認）、
前便の `うち移行前`・他窓の `現金日結`・`Invoice — none` は健在、陰性対照 0。

⚠️ **未実測**: 実ブラウザで本番画面は見ていない（PinGate）。隔離 DB では確認済み。
⚠️ 227/49・4,969 は**その時点の値**。未来の検収の定数として使わないこと（Codex の指摘）。

## ⬛ 2026-09-06 19:0x の便（**もう本番ではない** —— 23:3x の便に置き換わった）— 履歴退避で消えた「初回」判定を退避基線で復元

`00eb805d`（PR #80、本窓 zen-blackwell-246c42。大王が 09-06 に発布を承認、vehicle-plate 窓が V78 を V80 へ改番して道を譲った）。
後端 jar = **`app-20260906-185251-00eb805d.jar`**（`DEPLOY_WITH_MIGRATION=1`。rollback 先 `app-20260905-103551-e54aa867.jar`）/
前端入口 = **`index-BWuvBr3L.js`**（旧 `index-UIg_P_9i.js`。**CSS は `index-vVSBsTF3.css` のまま不変** —— この便は CSS を触っていない）。
service active・health 200。Vercel の本番デプロイ `dpl_7M1iojwQ…` は `00eb805d` から構築（gitDirty 無し）。

**中身**: 2026-09-01 の退避で `UPDATE customers SET total_transactions=0…` を撃ち 9,076 人が「初回」に化けた事故の修復。
`customers.archived_*` 5 列 + `recompute_customer_archived_baseline()`（退避スキーマから絶対値・幂等・merged_into を辿る）、
`total_*` = public の集計 + 基線、`findCustomerSequences` = ROW_NUMBER + 基線、顧客統合は印を立てた後に基線を再計算、
`reset-for-golive.sh` は 0 潰しを結転に置換（V79 未適用なら前置門で止まる）。顧客詳細に「うち移行前 N回」の注記。

**目的地で実測**（配布直後、SSM・全部陽性/陰性対照つき）: `flyway_max=79 all_ok=true`・V79 行 success 19:00:12 /
関数 `to_regprocedure` 実在 / **陽性対照** 37298→archived 531・total 534、38952→484・486、43168→285・287（配布前に
archive から算出した期待値と 1 も違わない）/ **陰性対照** 7260・7263・7264 は 0 のまま / 累計を持つ顧客 **281 → 7,546**・
基線を持つ顧客 7,497・`sum(archived_transactions)=36,083`（退避の成立伝票数と一致）/ **関数を呼び直して 0 行**（幂等）/
`total == archived + public 成立` の不一致 **0 人** / customer_id NULL の成立伝票 1,203 枚は算入せず（設計どおり）/
Dashboard「住所が未入力」の母数 **4,969**（日本の業務時区・実測時刻。配布前の予告 ≈4,985 —— 予期した増加であって退行ではない）。
⚠️ **同じ問い合わせが接続の時区で 15 人ぶれる**: `psql` の既定セッションは **UTC** なので 4,984、
`SET TIME ZONE 'Asia/Tokyo'` にすると **4,969**（差の 15 人は 365 日の境界に居る）。
正式 API と画面が返すのは後者。**この数を測るときは業務時区を明示すること** —— 揃えるために
業務側の絞り込み条件を書き換えてはいけない（Codex の第三者複核が 2026-09-06 に指摘・当窓が再現確認）。
前端は入口から **79 chunk**・fallback 混入 0 で本便の新語 3 種（`うち移行前` / `履歴退避済み` / `archived-baseline-note`）実在、
他窓の既存機能（`現金日結` / `本日の改価を印刷` / `この取引の写真` / `免許証` / `Invoice — none`）健在、陰性対照 2 種 0。

⚠️ **未実測**: 実ブラウザで本番画面は見ていない（PinGate が自動ブラウザを施錠する）。隔離 DB では取引履歴「6回目」/「初回」、
顧客詳細「うち移行前 5回」まで目視済み。**最初に本番画面を見る人**は、老客の次の伝票が「N回目」になっていること・
顧客一覧の既定順が最終取引日順に戻っていることを確かめること。
🔴 **V78 は本番で使えない番号になった**（`out-of-order` 既定 false）。vehicle-plate 窓は V80 へ改番して push する。

## ⬛ 2026-09-05 10:3x の便（**もう本番ではない** —— 09-06 19:0x の便に置き換わった。後端+前端・**移行なし**）— 監査で出た 3 件を塞ぐ

`e54aa867`。後端 jar = **`app-20260905-103551-e54aa867.jar`**
（rollback 先 `app-20260905-083747-2366693b.jar`）/ 前端入口 = **`index-XTTAeru_.js`**
（旧 `index-Dp6Mafmx.js`。**CSS は `index-BnVbCHYq.css` のまま不変** —— この便は CSS を 1 バイトも触っていないので
**CSS ハッシュを判定材料にしない**）。service active・health 200。**Flyway 移行 0 本**（リポジトリも本番も V77・次は V78）。

**中身 3 件**（どれも「黙って壊れる」型。配布後の独立実測と相互複核で出た）:

1. **ダッシュボードのパネルが永久に消えなかった** —— 住所が空の顧客が **9,257 人**で、
   「1 件も無い日は描かない」の条件が**成立し得なかった**。`last_transaction_at` の窓で絞って **197 件**へ。
   ⚠️ **窓は日数では削っていない**（本番実測: 30 日も 365 日も同じ。`last_transaction_at` が **9,060/9,258＝97.9% で NULL**
   ＝ 9/1 の履歴退避で消えたため）。365 日を定数 1 行へ隔離し、その事実を javadoc に実測値つきで記録
2. **OCR 失敗が誰にも伝わらなかった**（本番の写し 3 枚中 **2 枚が FAILED**）→ `Kind.ID_DOCUMENT_FAILED` と
   **出口（対応済みにする釦）**。既存の `POST /{side}/ocr/review` が `DONE` を要求しないので**後端の端点追加ゼロ**
3. **顧客区分の推定が 3 つ目の実装だった** —— 前端に書いた `inferCustomerKind` を削除し、
   後端 `CustomerCategoryResolver` の 1 つへ寄せた。併せて**法人語彙を後端の 1 か所へ追加**
   （`NPO法人｜特定非営利活動法人｜信用金庫｜信用組合` + 語境界つき `LTD|INC|LLC|K.K`）。
   `Basis`/`Certain` に**読み手**（顧客詳細に根拠と「確かめた判定ではありません」）

**目的地で実測**（陰性対照つき）: 後端は jar を解いて `.class` を grep —— `NPO法人` 1・英文正則 1・
`customer-profile-gaps` 1・`ocr/review` 1、対照 `INTAKE_ATTACHED_ELSEWHERE` 1、陰性対照 0。
前端は **75 chunk・fallback 混入 0** で本便の新語 2 種が実在、**他窓の既存機能 5 種**
（`免許証 要確認` / `住所が未入力の顧客` / `本日の改価を印刷` / `この取引の写真` / `現金日結`）すべて健在、陰性対照 2 種とも 0。

**本番の顧客 4 人が救われた**（`39251 NPO法人ポムポム` / `41687`・`42809 FEEL CO LTD` /
`44310 JAPAN EXPORT IMPORT CO：LTD`）—— 法人と判定される総数 **1,176 → 1,180（増分ちょうど 4・5 人目は居ない）**。
⚠️ **本便の退行はこのうち 1 人だけ**（`NPO法人`）。英文 3 件は**前端の旧語彙でも当たっていなかった**
（旧 marker の英文形は全部ピリオド付きで、実物には句読点が無い）＝ **前から在る欠陥**。
🔴 **実物の表記に注意**: `FEEL CO LTD`（区切りは空白だけ）/ `JAPAN EXPORT IMPORT CO：LTD`（**全角コロン**）——
`Co\., Ltd\.` と書くと**4 人中 3 人を取りこぼし、しかもテストは緑になる**。

⚠️ **未実測**: **実ブラウザで誰も見ていない**（`PinGate` が自動ブラウザを即施錠する。共有 DB の
`pin_policy.paused_until` には**誰も触っていない**）。**顧客詳細に 2 行増えている**ので、
最初に見る人が確かめること。ダッシュボードのパネル（**確認待ち 1 / 失敗 2 / 住所 197**）も同様。


## ⬛ 2026-09-05 08:3x の便（**もう本番ではない** —— 10:3x の便に置き換わった。後端+前端・**移行なし**）— 受付の順序を作り直す 第 2 便の残り全部

`2366693b`。後端 jar = **`app-20260905-083747-2366693b.jar`**
（rollback 先 `app-20260904-213217-50f8483d.jar`）/ 前端入口 = **`index-Dp6Mafmx.js`**
（旧 `index-Dvy-zOUO.js`。CSS `index-BnVbCHYq.css`、旧 `index-B2YA13Zl.css`）。
service active・health 200。

🔴 **この便に Flyway 移行は 1 本も無い。** リポジトリも本番も **V77 のまま**（当時。V78 以降はまだ無かった）。
総窓口は当初「V77 一式を出す便」と伝えていたが**誤り** —— 複核窓（1.2）が訂正し、
総窓口も独立に実測した（`git diff 50f8483d origin/main -- '*db/migration/*'` が**空**。
本番 jar `50f8483d` の題そのものが「V77 の後端」）。
⇒ `DEPLOY_WITH_MIGRATION=1` は**使っていない**。門④は開いていない。**不可逆な操作はゼロ**。

**中身**: 2-B の前端まるごと（受付の帯・一键/▾・顧客未定の受付・紐付け・琥珀・預かり一覧・
免許証の小札の「常年表示」）+ **待办一覧** `GET /customer-profile-gaps` とダッシュボードの入口 +
`POST …/ocr/review`（「変更不要」）+ `/scanner-agent/poll` の long-poll（`DeferredResult`・最大 25 秒）。
`scanner-agent/` の彩色は main に在るが**配布対象外**（代理は事務所に未導入）。

**発布前の独立複核**（窓口 1.2、`docs/REVIEW-predeploy-2026-09-05.md`）: 「壊せなかった」。
巻き添え無し（54 ファイルに現金・買掛金・税理士報告・在庫・売掛金・印刷が 1 つも無い）/
`application.properties` は追加 1 行のみ / 守衛が `?raw` で読む先 37 個すべて実在 /
i18n ja/en/zh とも 1736 鍵で完全一致 / 代理 `POLL_TIMEOUT_MS=35s` > 後端 25s。

**目的地で実測**（陰性対照つき）: 後端は jar を解いて `.class` を直接 grep ——
`ocr/review` 1・`customer-profile-gaps` 1・`maxLongPollMillis` 3、
対照 `INTAKE_ATTACHED_ELSEWHERE` 1、陰性対照 0。
前端は入口から **75 chunk** を落として grep —— 本便の新語 7 種（`免許証 要確認` /
`免許証 読み取り中…` / `住所が未入力の顧客` / `この便は {who} 様あて` / `お客様へ登録` /
`他の登録方法` / `インボイス番号 未入力`）すべて実在、
**他窓の既存機能 5 種**（`本日の改価を印刷` / `この取引の写真` / `現金日結` / `一括作廃` / `計上する`）
すべて健在、陰性対照 3 種すべて 0。

🔴 **この検証で手法が一度壊れた（次に測る人へ）**: chunk 名を JS から正規表現で拾って `curl` すると、
**存在しない名前にも Vercel の SPA rewrite が 200 + `index.html` を返す**。最初の 77 本のうち
**45 本が index.html** だった。その汚れた集合では**本便の新語は当たり、陽性対照だけが 0 になる**
——`本日の改価を印刷` が 0 件で「既存機能を壊した」と誤読しかけた。
**陰性対照では露見しない**（汚れていても 0 のまま）。
直し方: 落とすたびに `grep -q '<!DOCTYPE'` で弾き、**弾いた後の集合からだけ次の名前を拾って**
収束させる（75 本・fallback 混入 0）。退役した chunk の URL を直に叩いて「まだ在る」を確かめるのも
同じ理由で無意味（`PriceChangeReportButton-B3Dvp2lh.js` は 200 / 1331 bytes を返したが中身は index.html）。

⚠️ **未実測**: **実ブラウザで誰も見ていない。** 3 窓とも同じ理由で見られなかった ——
`PinGate` が自動ブラウザを「離席」と見なして即施錠する（共有 DB の `pin_policy.paused_until` には
**誰も触っていない**。正しい判断）。**最初に画面を見る人は大王か従業員**。
一番危ない箇所（顧客名の行・375px）は `IdScanLauncher` の javadoc に実数つきの測定があり
（98+174+50=343px、見出しが 51→24px に潰れる）、**手機は一键を諦めて小札が一覧を開く /
PC は一键+▾** で決着、守衛は緩めずに通っている。

🔴 **残った断線 1 本**: `customers.customer_kind` は後端が完備なのに**前端の消費者がゼロ**
（実測: 前端 0 ファイル / 後端 4 ファイル）。列は永久に NULL で、
**大王の裁定「推定を既定にし、人が上書きできる」に画面の口が無い**。1.1 へ発注済み（移行不要）。


## ⬛ 2026-09-04 21:3x の便（**もう本番ではない** —— 09-05 08:3x の便に置き換わった。後端のみ・**移行あり V77**）— 受付の順序を作り直す

`d7008713`（PR #38）。後端 jar = **`app-20260904-213217-50f8483d.jar`**
（rollback 先 `app-20260904-132631-cd96df23.jar`）。**前端は 1 バイトも触っていない**
（入口は `index-Dvy-zOUO.js` のまま）。service active・health 200。

現場は「証件を受け取る → **まず複合機に載せる**（顧客名はまだ空）→ 証件を即返す → 見た氏名を打つ」
の順に動くのに、系はその逆だった。その順序へ合わせ直すデータ層と後端。

🔴 **移行だけでは後端の 4 か所が壊れる**（V77 のファイル自身が名指ししている）。同便で全部塞いだ:
① `ClaimedJob.customerId` が primitive long —— JDBC の `getLong` が NULL を **0** で返し「顧客 0 番」として代理へ届く
② 完了経路 2 本が `(Number) null` を素で参照して NPE で 500 ——**走査は成功しているのに画像が捨てられる**
③ 占用門の `customer_id <> ?` は NULL の行に当たらない（三値論理）——**門は在るように見えて片側だけ開く**
④ 「押し直しは前のを取り消す」の `customer_id = ?` が NULL に当たらず、古い依頼が生き残る

③④ は**実 PostgreSQL 15 で実測**（陽性対照つき）: 旧口径の占用門は 2 件のうち **1 件しか見えず**、
旧口径の取消は **0 行**しか当たらない。単体テストは jdbc が替え玉なので三値論理を 1 行も走らせない
—— `sql-guard-tests-never-execute-sql` と同じ限界。

**新しくできること**: 預かり（顧客未定の写し）`/id-document-intake`（取り込み・一覧・
画像〔ADMIN 二重門 + 閲覧監査〕・削除〔ADMIN〕・顧客未定のスキャン作業）/
紐付け `POST /customers/{id}/id-document/attach`（1 tx・`FOR UPDATE`・冪等・別顧客は 409）/
顧客区分 `customers.customer_kind`（NULL 既定・移行で埋めない）。

**大王の裁定を実装**: ①「標記はする。削除門は『画像かスキャン記録が在る顧客』だけを止める」
—— 判定材料を「印が在るか」から「実体が在るか」へ。監査の行数は**使わない**（印を立てる操作
それ自体が監査を書くので裁定が静かに反転する）。スキャン作業は `status='DONE'` だけ数える
（失敗まで数えると**一度押して失敗しただけで 3 年ロック**）。
②「推定を既定にし、人が上書きできる」—— `customer_kind` は独自の意図フラグで書く
（既存の `profileFieldsUpdate` へ相乗りさせると、証件を反映するたびに区分が黙って消える）。

🔴 **契約は三者同時に**: 後端は `non_null` なので `customerId: null` は**鍵ごと応答から消える**。
代理の `isScanJob` が number 必須のままだと顧客未定の派単を丸ごと弾き、依頼は CLAIMED のまま
**二度と配られない**（人からは「押したのに何も起きない」に見え、原因はどのログにも出ない）。

**目的地で実測**（陰性対照つき）: `flyway_max=77 all_ok=true` /
`customer_id_document_intake` 実在（対照 `customer_id_documents` も実在・
実在しない `customer_id_nonexistent_v99` は false）/ `customers.customer_kind` 1 列 /
`customer_id_scan_jobs.customer_id` と `customer_id_document_audit.customer_id` が **YES**（NULL 可）/
監査 CHECK に `PAPER_ONLY`（**V76 の値を落としていない**）と `ATTACH`・`REVIEW` /
預かり 0 行（seed しない設計どおり）/ `idx_customer_id_scan_jobs_active_any` 実在 /
`ocr_reviewed_at` は 2 表に在る。
jar の中身も直接見た: `CustomerIdDocumentIntakeService.class` / `...Controller.class` /
`V77__*.sql` が各 1、`IS DISTINCT FROM`・`customer_id_document_intake`・
`INTAKE_ATTACHED_ELSEWHERE`・`customer_kind` が実在。**他窓の既存機能も健在**
（`PAPER_ONLY` 4・`sweepStalled` 1・`markPaperCopyOnly` 2）。陰性対照 2 種とも 0。

⚠️ **curl で端点の有無は判定できない** —— 実在する `/api/id-document-intake` も
実在しない `/api/id-document-intake-zzz-v99` も**どちらも 401** を返す
（`api-401-hides-missing-endpoint`）。証拠は上の jar の中身。

⚠️ **未実測**: 画面はまだこの経路を 1 度も叩いていない（第 2 便 2-B）。
実機の複合機で顧客未定の走査を通したこともない（代理が事務所に未導入）。
検証は後端 3488 例 / 代理 422 例 + **変異で赤を 12 件**確認。


## ⬛ 2026-09-04 13:2x の便（**もう本番ではない**。後端+前端・移行なし）— 監査の D 組

`cd96df23`（PR #37）。**Flyway 移行なし**（リポジトリの最大は V76 のまま。⚠️ 当初ここに「未適用」と書いたが誤り —— V76 は 9/3 19:56 に適用済みだった）。
後端 jar = **`app-20260904-132631-cd96df23.jar`**（rollback 先 `app-20260904-105226-9bdf1a19.jar`）/
前端入口 = **`index-Dvy-zOUO.js`**（旧 `index-C7wHk_Eg.js`）。service active・health 200（内外とも）。

内容は「黙って壊れる」型の 4 件（詳細は上の 3 節: 紙は「受け付けた」だけ / 証件の種別 /
取り残しの拾い直し）+ 停用された操作員のトークンで<b>無名の記録</b>が残っていた件。

**目的地で実測**: 後端は jar を解いて `.class` を直接 grep ——
`sweepStalled` / `recoverStalled` / `inFlight` / `bootedAt` / `STALLED_AFTER_MINUTES` /
`doc_type` / `fillDocumentTypeIfBlank` / `id_document_copied_at IS NULL` / 監査文面の「未確認」/
`requireActor` が各 1 件、`application.properties` に
`app.id-document.ocr.sweep.enabled` が在る。陰性対照 0 件。
前端は入口から 77 chunk を再帰的に落として grep ——
`種類：{type}` / `证件种类：{type}` / `Type: {type}` / `id-doc-type` が実在。
他窓の既存機能（`免許証 ✓`・`この取引の写真`・`現金日結`・`本日の改価を印刷`）も健在。
陰性対照は 3 種とも 0 件で、そのうち 1 つは<b>採用しなかった半角版 `種類: {type}`</b>
——「grep が効いている」と「全角化が載っている」を同時に取っている。

**本番の数字（この便が直した欠陥の実測）**: `customers` は写し済 6 人に対し
**証件の種別が入っている行 0** —— 一度も記録されていなかった（OCR が成功した 1 枚を含む）。
`customer_id_documents` は DONE 1 / FAILED 2 / **PENDING 0**、
なので掃除の「拾い直し 0 件」は<b>拾う物が無かった</b>ほうであって、観測が壊れているのではない
（ログ経路の妥当性は `Started ScrapMetalApplication` が拾えることで先に取った）。


## ⬛ 2026-09-03 19:2x の便（前端のみ・移行なし）— インボイス番号の小札

`c4cc83ad`（PR #26）を Vercel だけへ配布。**後端は 1 バイトも触っていない**
（`app-20260903-173123-2af76a31.jar` / Flyway V75 のまま）。
前端入口 = **`index-DCqaIGcw.js`**（旧 `index-GBa0YPOP.js`）。

内容: ①伝票画面のインボイス登録番号を、隣の `免許証` と同じ作法の**名乗る小札**へ
（名目のない `登録なし` は押すまで何の番号か判らなかった）②`undefined`（まだ引けていない）と
`''`（引いた結果として無い）の取り違えを解消 ③引けなかったときは「なし」と言わず「未取得」、
押せば引き直す ④`<label>` の `min-w-0` で見出しの「顧客名」が縦書きに潰れて行が 18→45px へ
育つのを `shrink-0` で止めた（**改修前から 30px に育っていた**ので、この便で 18px へ戻る）。
併せて別セッションの `60606ef2`（国税庁 API が 200 で形だけ違うときの picker 白画面防御。直下の
19:15 実測の内容）が相乗り。

実測 grep（76 chunk 全落とし・陰性対照つき）: `インボイス番号` 8 件（配布前 0）/
3 状態の文言と tooltip「法人名から国税庁の一覧」各 2 件 / 中文 `发票登记号` 10 件。
**他窓の分の生存も確認**: `NTA_MALFORMED_RESPONSE` 1・`免許証 ✓` 4・`この取引の写真` 2・
`max-md:min-h-touch` 171・`本日の改価を印刷` 1・`現金日結` 10、禁じ手 `md:min-h-0` は 0。
陰性対照は `zzz_never_exists` と**採用しなかった文案「未登録」**の両方が 0（grep が効いている証拠）。
本番ドメインを実際に開いて白画面でないこと・console エラー 0 件も確認。

🔴 **この worktree には `.vercel/project.json` が無かった。** 同アカウントに
`frontend`（= `frontend-two-bice-51.vercel.app`・過去 2 回誤爆した罠）が実在するので、
`vercel link --project scrap-metal-frontend` で**明示的に**繋いでから出した
（`prj_7GyxEbvWdy2ycpFpK7QzJXucUITT` を目視確認）。新しい worktree から出す窓は必ず同じ確認を。
⚠️ `vercel link` は `.env.local` を作る。中身が `VERCEL_OIDC_TOKEN` だけで
`VITE_*` を含まないことを確認してから出すこと（含むとビルドの向き先が変わる）。

## ⬛ 2026-09-03 19:15 実測

当窓（`lucid-pare-724a65` / PR [#25](https://github.com/xiongchenghou/scrap-metal-system/pull/25)）が
発布後に実測した値。**この節より新しい便が出ている可能性は常にある。**

| 項 | 実測値 | 備考 |
|---|---|---|
| 前端入口 | **`index-GBa0YPOP.js`**（旧 `index-BRMwSR6l.js`） | 本番ドメインから取得。旧値は直下 18:54 実測と一致 |
| 後端 jar / Flyway | 無変更のはず（`app-20260903-173123-2af76a31.jar` / V75） | 本便は前端2ファイルのみ・後端0ファイル・移行0本。**今回 SSM 再実測はしていない**（自分が後端デプロイを一切走らせていない以上の裏取りはなし） |

**内容**: `components/customer/InvoiceRegistrationPicker.tsx` が国税庁 API
（`/nta/corporations` `/nta/registrations`）から **200 だが約束の形と違う本文**
（串のエラーページ・部分障害・契約ずれ）を受けると、`res.data.hits.length` 等への無防備な参照が
render 中に `TypeError` を投げ、`App.tsx` の ErrorBoundary が **`/new-slip`（OPERATOR の着地画面）
ごと白画面**にしていた欠陥を修正。`NTA_APP_ID` 未設定（現状）の間は後端が全 503 を返すため
今まで気付かれなかった穴 — アプリケーションIDが発行され 200 が返り始めた瞬間に開く。
検索・照会それぞれの消費点へ `Array.isArray` の形チェックを足し、崩れていれば既存の
`ntaErrorFace()` の `'other'` 面へ倒す（後端・503/unconfigured 経路は無変更）。`results:[]`
（その番号が見つからないだけ）は形の違いと区別し、誤って弾かない。

TDD で先に壊れた 200 応答を再現するテスト3例を追加して実際に red を確認 → 実装 → green。
変異テスト（片方のガードを外す／過剰防衛にする）で両ガードが実際に効くことも確認済み
（`InvoiceRegistrationPicker.render.test.tsx` 22例）。

実測 grep（生产が実サーブしている chunk を入口から再帰的に77本クロールして全部落とし、
陽性/陰性対照つき）: 本便固有の `NTA_MALFORMED_RESPONSE` が `InvoiceRegistrationPicker-BxuM9l3N.js`
に実在（単独 chunk に分割されている）、実在しない偽文字列は0件。他窓の既存機能
（「この取引の写真」「身分証」「現金日結」「国税庁 登録番号検索」）も健在。
**17:5x の Escape 修復便（`a9159d3c`）は本便の部署元コミットの祖先に含まれており正しく収録
済み**（`git merge-base --is-ancestor a9159d3c 16c88de8` で確認）。

⚠️ **本便の部署元は `16c88de8` + 本 PR 1 コミットのみ**（マージ commit `46f6f3e9`、
19:06:47 作成）。**PR [#26](https://github.com/xiongchenghou/scrap-metal-system/pull/26)
（`c4cc83ad`「インボイス番号を名乗る小札」`resolveInvoiceBadge`、19:12:06 合流）は
本便のわずか5分後に main へ合流したため未収録** — 本便の欠落ではなく、まだ誰も
デプロイしていないだけ（次に出す窓が拾うこと）。

## ⬛ 2026-09-03 18:54 実測

当窓（インボイス番号の小札）が発布前に実測した値。

| 項 | 実測値 | 測り方 |
|---|---|---|
| 後端 jar | **`app-20260903-173123-2af76a31.jar`** | SSM `readlink -f /opt/scrap-metal/app.jar`（service active） |
| Flyway | **V75 / all_ok = t** | SSM 経由で `flyway_schema_history` を直接 |
| 前端入口 | **`index-BRMwSR6l.js`** / CSS `index-B15OWGAz.css` | 本番ドメインから取得 |
| health | 200 | `GET /api/auth/branding` |

**V74/V75（身分証写し・登録番号照会）は本番稼働中。** 生産で動く `2af76a31` は
`origin/main`（`16c88de8`）から **10 コミット後ろ**だが、その 10 件は
**前端 28 ファイル + CLAUDE.md のみで、backend 0 ファイル・Flyway 移行 0 件** ——
つまり**後端に出し忘れは無い**。前端は既に追い越して配布済みで、生産の 76 chunk を
全部落として実測したところ禁じ手 `md:min-h-0` / `md:min-w-0` は **0 件**
（陽性対照 `max-md:min-h-touch` 171 件・陰性対照 0 件）＝ `f593306c` の押下寸法便は載っている。

**⬛ 2026-09-03 17:5x の便（前端のみ・移行なし）**: `a9159d3c`。Vercel のみへ配布
（**V74/V75・身分証写し・登録番号照会の合流とは無関係** — この便を出した時点では
まだ main に無く、後から origin/main へ 41 コミット・196 ファイルまとめて着地したのを
別途 fast-forward で取り込んだだけ。後端は V73 のまま触っていない）。
前端入口 = **`index-TtsTHqVZ.js`**（旧 `index-BXG-b0SQ.js`）。
内容: 取引履歴×顧客詳細の **Escape 2 段閉じ**を根治。宿主（TransactionHistory）と子
（CustomerDetailModal）がどちらも document に bubble 段の keydown を張っており、
子の内側の層（インライン編集・特徴メモ）が開いている間の Escape が、子だけでなく
顧客ページごと閉じていた。宿主に「この状態は早退」を書き並べる方式では子が持つ層に
原理的に届かないため、新設した `utils/layerStack.ts`（開いている層を開いた順に積む
帳簿）+ `hooks/useLayer.ts` に一本化。`useBackClosesLayer.ts` も同じ帳簿を読むので、
戻ると Escape の順序が食い違うこともなくなった。
実測 grep（75 chunk 全落とし、陰性対照つき）: 新設した層 token
（`history:permDelete` / `history:ledgerCancel` / `customer-detail:inner`）が
`TransactionHistory-*.js` / `CustomerDetailModal-*.js` に実在、旧い早退の書き方
（`cashReturnPayoutEventId !== null) return` 等）は 0 件。他窓の既存機能
（伝票写真「この取引の写真」・押下寸法 `max-md:min-w-touch`）も健在を確認。
⚠️ `ui/Modal` は自前で Escape を持つが帳簿へは登記しない落とし穴を、この便を合流した
対面窓（登録番号照会 picker）が実地で発見。`useLayer.ts` の doc comment へ追記済み
（`a9159d3c` に含む）。次に `ui/Modal` で層を足す人はそちらを読むこと。
⚠️ ~~この便の後に V74/V75（身分証写し・登録番号照会、PR #23/#24）が main へ合流したが、
どちらもまだ本番へは出していない~~ → **17:31 の便で本番適用済み**（下の節を見よ）。
この取り消し線は「未デプロイと書いてあるのを読んで二度目を出す」のを防ぐために残している。


**⬛ 2026-09-03 15:0x の便（前端のみ・移行なし）**: `36b1e4a4`。別窓 modest-tu-c86931 の 3 コミットを
当窓が合流して Vercel だけへ配布（並行窓口の作法 ③ — 合流と配布は 1 窓に一本化）。
前端入口 = **`index-CIhss-gQ.js`**（旧 `index-CUqV-orZ.js`）。後端は V73 のまま触っていない。
内容: ①`findSmallTouchTargets()` が「押せる行の中の本物のボタン」を飛ばしていた盲点の修正
（`/history` で交互要素 392 個中 119 個が未計測。**0 件は合格ではなく未計測だった**）
②手機カードの操作帯を 2 段へ折り返して 6 個すべて 48×48 ③押下寸法の節の自己矛盾を訂正。
実測 grep（75 chunk 全落とし）: `max-md:min-w-touch` 13 件 / `max-md:min-h-touch` 21 件 /
`max-md:gap-y-0` 1 件、前便の「この取引の写真」「photo-thumbs」も健在、偽文字列 3 種は 0 件。
🔴 **`findSmallTouchTargets()` は「検証の道具」であって出荷されるコードではない。**
`utils/touchTarget.ts` を import しているのは `touchTarget.test.ts` **1 本だけ**で、
画面側の importer は 0。だから production bundle には**構造上絶対に入らない** —
本番を grep して `isSwallowedByAncestor` が 0 件なのは永遠に正常で、何の証拠にもならない。
⚠️ 当初ここに「テスト 2 本から import されている」と書いたが誤り。
`grep -ln touchTarget` が `pageHeader.guard.test.ts:19` の**コメント内の言及**を拾っていた。
**同じ日に 3 回、コメントとコードを区別せずに grep して誤読している**
（① SQL 口径ガードが自分の注意書きの `SELECT *` で落ちた ② 「補計上」が消えたと誤読 —
あれもソースではコメントにしか無い ③ これ）。**否定・存在の判定は必ずコメントを外してから。**
⚠️ 残る `md:min-h-0` 12 件 / `md:min-w-0` 3 件は**意図的に未着手**（別タスク lucid-pare が担当）。

**⬛ 2026-09-03 14:00 の便（V73 伝票の写真）**: `49a214f4` を `DEPLOY_WITH_MIGRATION=1` で配布。
後端 jar = **`app-20260903-140026-49a214f4.jar`**（rollback 先 `app-20260902-191443-189288a1.jar`）/
前端入口 = **`index-CUqV-orZ.js`**（旧 `index-D8dFVTkv.js`）。
SSM 実測: flyway_max=73 all_ok=t・`slip_photos` の 14 列と 9 制約（CHECK 5 / UNIQUE 2 / PK / FK）の実在・
行数 0（seed しない設計どおり）。jar の中身も直接見た — `SlipPhotoController.class` /
`SlipPhotoService.class` / `V73__slip_photos.sql` が入っており、`photo-thumbs` `assertPhotoMutable`
`PHOTO_ADD` `PHOTO_DELETE` が各 1 件、偽文字列 `photo_v99` は 0 件の対照つき。
前端は 75 chunk を全部落として grep — 本便固有の「この取引の写真」「作廃済みのため変更できません」
「上限です。足すには先に」「photo-thumbs」が在り、偽文字列 3 種は 0 件。
他窓の既存機能（「計上する」「へ訂正する」「一括作廃」「この伝票の経過」「本日の改価を印刷」「現金日結」）も健在。
⚠️ **この検証で 1 度手法に足をすくわれた**: 最初 `TransactionHistory` chunk 1 本だけを grep して
「補計上・取引区分の一括訂正が消えた」と誤読しかけた。①部品は別 chunk に分かれる
②その 2 語はソースでは**コメントにしか無い**（圧縮で消えて当然）。
**0 件を見たら、実在すると分かっている語で手法の妥当性を先に取る。**
当リポジトリの最大も V73（伝票の写真）。
本番の適用版は毎回再実測すること。**

**⬛ 22:30 / 22:5x の 2 便**（PIN 方針の読み出し欠陥の修正と、弾窓の簡略化）:
後端 = **`app-20260822-223021-2c78506.jar`**（rollback 先 `...-220241-1a1e910.jar`。移行なし）
/ 前端入口 = **`index-CBnL_7dP.js`**。Flyway は **V52 のまま**。
① 保存した方針が読み返すと既定へ戻る欠陥を修正（上の typeHandler の節を参照）。
本番で往復を実測 —— ⚠️ **保護を「足す」方向で検証した**（`/sync-health` を追加して 11 本、
読み返して 11 本、その後 10 本へ戻す）。減らす方向だと検証中に保護が緩む。
② 大王裁定で PIN 弾窓を簡略化: 「入力せずに戻る」（×と重複）と パスワード直通の導線を削除。
⚠️ 取り込み時に独立して変異を当てたら、添えられていたテストは「削った物が無いこと」しか
見ておらず、**Escape と「誰としてログイン中か」を壊す変異が素通りした**（どちらも同じ日に
大王が要求したもの・同じファイルに同居＝巻き添えで消えやすい）。守衛を5例足した。

**⬛ 22:02 に出納帳窓の便**（別窓が大王の許可を得て配布・移行 0 本）:
後端 = **`app-20260822-220241-1a1e910.jar`**（rollback 先 `...-213710-7aed6fc.jar`）
/ 前端入口 = **`index-DT9zoac9.js`**。Flyway は **V52 のまま**。2026-08-22 22:0x に当窓が独立実測
（SSM で jar・`flyway_max=52 all_ok=true`・PIN は稼働中を確認。加えて**当窓の分が消えていないこと**も
配信バンドルから確認: `としてログイン中`/`ログインパスワードで入る`/`pin-policy/pause`/
`prefers-color-scheme`/`入力せずに戻る` が各1〜2件、V49 の残骸 `pin-verified-until` は 0 件、陰性対照 0 件）。
⚠️ **数時間で古くなる。** 別窓は準備中に本番が 2 便進んでいて、出す直前に測り直している。
**効果を本番で三方突き合わせ済み（配布した窓の実測）**: 2026-03-13 の出納帳が
DB 全体 70 件 ¥4,005,253 に対し **API は 68 件 ¥3,567,833** ＝「SALE を除いた DB の値」と一字一句一致。
差の 2 件 ¥437,420 は 39979 富山繫 / 39991 西田金属（V48 の項に既出の残骸）。
「消えるべきものが消えた」だけでなく「**消えてはいけない 68 件が全部残っている**」も見ている
（片方だけだとフィルタが効きすぎていても気づけない）。
⚠️ 過去月で数字が動くのは**この 1 日だけ**。依頼元の事前推定「V19 の買主 8 社ぶん動く」は**外れていた**。
⚠️ その SQL を SSM 経由で流すときは **`2>&1` を付ける** —— エラーは stderr に出るので、
StandardOutputContent だけ読むと**壊れたクエリと「該当 0 件」が見分けられない**（実際に一度誤断しかけた）。

**V52 は 2026-08-22 21:37 に本番適用済み**（`7aed6fc` を `DEPLOY_WITH_MIGRATION=1` で配布。
SSM 実測 `flyway_max=52`）。後端 jar = **`app-20260822-213710-7aed6fc.jar`**
（rollback 先 `...-200248-0615446.jar`）／前端入口 = **`index-B7T5vGtp.js`** / CSS `index-CypBrM2h.css`。

同便で: 画面の明暗を端末に従わせる（既定 `'system'`）／PIN モーダルに「誰としてログイン中か」／
PIN の代わりにログインパスワード（通過は WARN に記録）。

🔴 **この便で `tsc -b` の射程に足をすくわれた**: 守衛テストが `node:fs` を import していて、
**ローカルの `npm run build` は通るのに Vercel の本番ビルドだけが落ち、前端が出ていなかった**。
`tsc -b` はテストも型検査するので、ブラウザ向けの設定では node の型が引けない。
`import.meta.glob` へ置き換えて解決。⚠️ 気づいたのは `vercel --prod` の戻り値ではなく
**生産ドメインのハッシュが変わっていない**ことから ——「目的地を見る」の規則がまた効いた。

**V52（`pin_policy.paused_until` — 関所の期限つき一時停止）**:
大王「如果有一个全局设置可以一键停止 Pin 码验证的话，是不是也挺好的呢？」への回答。
🔴 **期限つきにしたのが肝**: ただの ON/OFF だと戻し忘れに誰も気づかない ——
「PIN を聞かれない」は「さっき入れたばかり」と見分けがつかず、保護が消えたまま何日も走る。
🔴 **停止スイッチは関所の内側**（方針画面が `ALWAYS_PIN_PROTECTED` なので、
止めるには一度 PIN を通す必要がある）。外に置くと、座った人が最初にそれを押すだけで関所が無意味になる。
⚠️ 列に DEFAULT を付けていない（DB の `now()` は UTC で 9 時間ずれる。V51 の回填で実際に踏んだ）。

**V50・V51 は 2026-08-22 19:44 に本番適用済み**（`679a122` を `DEPLOY_WITH_MIGRATION=1` で配布。
SSM 実測: `flyway_max=51 all_ok=true` / `information_schema` で
`operators.pin_set_at` = **timestamp without time zone**・`pin_policy` の全列の実在・
初期行 `paths=10 idle=180 age=10`・`operator_capabilities` に `makoto|PIN_RESET` を確認）。
後端 jar = **`app-20260822-194411-679a122.jar`**（rollback 先 `...-182246-d0424fd.jar`）。
前端 bundle = 入口 `index-Z9qA3Ixx.js` / CSS `index-CbH16sGe.css`（両方変わった）。

**⬛ 20:02 に追い便**（本番実測で PIN の自動施錠が効いていなかったため）:
後端 jar = **`app-20260822-200248-0615446.jar`**（rollback 先 `...-194411-679a122.jar`。移行なし）
/ 前端入口 = **`index-4EKKLHe5.js`**。
🔴 **無操作タイマーの再武装を `visibilitychange` に掛けていたのが原因** —— 裏に回った瞬間にも
このイベントは起きるので、「席を離れて別のアプリへ切り替えた」＝一番守りたい場面で
タイマーが<b>リセットされていた</b>（本番で 205 秒開いたまま・現金の中身も出たまま）。
加えて裏タブの `setTimeout` はブラウザに絞られるので、裏に居る間は数えること自体が信用できない。
直した形は「**見えなくなったら待たずに施錠**」（`document.hidden ? lock() : arm()`）。
⚠️ 既存の無操作テストは `advanceTimersByTime` で時計を進めるだけで、**可視性を一度も変えていなかった** ——
「タイマーが動くこと」は見ていたが「タイマーが**消されない**こと」は一度も見ていなかった。
本番実測で両方の路を確認済み: ①切り替えた瞬間に施錠 ②無操作 210 秒で施錠（可視性の変化 0 回＝
確かにタイマー由来）。

**⬛ 20:5x にもう一便**（前端のみ・移行なし）: 入口 **`index-Bum_DwaO.js`**。
① **PIN を入れずに閉じられるようにした**（大王「怎么连个返回或关闭按钮都没有呢」）。
それまでの出口は「PIN を再設定」か「ログアウト」の 2 つだけで、**間違って現金画面に
入っただけで自分を丸ごとログアウトさせるしかなかった**。`×` /「入力せずに戻る」/ Escape。
行き先は **PinGate が覚えている「直前に実際に開けていた画面」**、無ければ `safeExitPath()` が
方針に照らして必ず開ける画面を選ぶ。
🔴 最初の実装は実機で**押しても何も起きなかった** —— `history.pushState` を監視して
「`/` を開けていた画面として覚えていた」と判明。`/` は画面ではなく **`RoleLanding` の転送器**で、
ADMIN を `/dashboard`（保護対象）へ送り返すので**関所に帰着**していた。覚える対象から除外した。
② 手機で名簿の最終行が底部ナビに 28px 隠れていた（操作員管理窓が発見）。`max-md:pb-24`。
実測: 隠れ +28px → 余り 52px。⚠️ `md:pb-0` ではなく `max-md:` を使う理由は既知の落とし穴の節。

⚠️ **`pin_set_at` の回填（V51 の `SET pin_set_at = now()`）だけ UTC**。DB の `now()` は RDS の
タイムゾーン（UTC）で、アプリ側の `LocalDateTime.now()`（JST）と 9 時間ずれる。
影響は**回填されたその行だけ**（本番では makoto 1 人。PIN 更新を 9 時間早く求められる＝無害）で、
列に DEFAULT は付いていないので以後の INSERT は汚れない。
これは `DEFAULT CURRENT_TIMESTAMP` が全移行に 71 箇所ある既存の系統的問題の一部
（操作員管理窓が発見・`56b5567` で自分の1箇所を修正）。`TemporalColumnTypeGuardTest` は
**型**（TIMESTAMP か TIMESTAMPTZ か）を守るが、**時区の基準**は守れない — 別の層の問題。

**V50**（`operator_profiles` 人事档案 + `operators.created_at`。操作員管理窓）と
**V51**（`operators.pin_set_at` + `pin_policy` + makoto へ `PIN_RESET`。PIN 実時間化）は
**どちらも未デプロイ**。生産は V49 のまま（2026-08-22 19:xx SSM 実測）。
出すときは同一便・`DEPLOY_WITH_MIGRATION=1`。V50 は建表と列追加だけで回填 UPDATE を持たない。

🔴 **V51 で「列の型」の罠を踏んだ（ブラウザ実測で発見）。** `operators.pin_set_at` を
`TIMESTAMPTZ` で作ったが、実体 `Operator.pinSetAt` は `LocalDateTime`。PostgreSQL の JDBC は
この組み合わせを拒否し（`Cannot convert the column of type TIMESTAMPTZ to requested type
java.time.LocalDateTime`）、**operators を読むすべての API が 500** になった。
単体テストは Mapper を Mockito で差し替えるので**一件も落ちない**。
表ごとに口径が違う —— `operators` 系は `TIMESTAMP` ↔ `LocalDateTime`、
`operator_capabilities`(V44 以降) は `TIMESTAMPTZ` ↔ `OffsetDateTime`。
再発防止に `TemporalColumnTypeGuardTest` を置いた（実体の時刻型と schema.sql の列型を
全エンティティで突き合わせる。突き合わせ0件なら自分から落ちる恒真対策つき）。
（2026-08-22 に全分支・全 worktree を走査。当時の文書は「次は V49」と配っていたが
`feat/pin-gate` が既に V49 を押さえており、**文書に従っていたら正面衝突していた** ——
3面実測が実際に事故を止めた一例）。
経緯: V47 は 2026-08-16 09:31 適用 `10600dc`（SSM 実測 flyway_max=47 success=t・
埋め戻し対賬: 対象21→0/衝突0/湘南40→51・相模45→49・横浜21→25）。V44〜46 は 01:16 適用（同日・SSM 実測 flyway_schema_history
44/45/46 全部 success=t）。price-source 3本は Codex 復審003 C0-C3 GO 後に合流。
⚠️ V42 は 8/14 13:17 に**未 push のブランチから**本番へ適用されており、main に載ったのは 14:23。
**「main に無い＝本番に無い」は成り立たない** — デプロイ前の走査は push 済みブランチだけでは足りない。
⚠️ **Flyway の空き番号は「本番 + 全分支 + 全 worktree 作業区」の3面を測る** — 本番と main だけ見て
「次は V43」と配り、未合流の `fix/ledger-cancel-semantics` が押さえていた事故が 8/14 に起きた。
**V48（売りの計上列）は 8/19 00:37 に本番適用済み**（上の SSM 実測で確認。
⚠️ この行は長らく「リポジトリのみ・未デプロイ」と書かれていたが**実態と食い違っていた** — 記載を信じず実測すること）。
⚠️ **V50 を出すときは差分に移行が含まれるので `DEPLOY_WITH_MIGRATION=1` が要る**（状態は上を参照）。

**V49（operators.pin_hash / pin_grace_hours、PIN 関卡・ナビ改修 Phase B）は 2026-08-22 17:32 本番適用済み**
（`feat/pin-gate` → `3e80a7f` で main 合流 → `3579a43` を `DEPLOY_WITH_MIGRATION=1` で配布）。
**17:32 の便**: 後端 jar `app-20260822-172938-3579a43.jar` / 前端 bundle 入口 `index-DrXQ5PSw.js`
（本番から実物を落として PIN 固有の文字列 `PIN を入力` / `pin-verified-until` / `/auth/pin/verify` を
grep 確認 + 実在しない偽文字列 0 件の対照）。

**⬛ いま本番で動いているのはこの 2 つ（2026-08-22 18:26 の便・実測）**
- 後端 jar = **`app-20260822-182246-d0424fd.jar`**（rollback 先 `...-172938-3579a43.jar`）。
  移行は含まない（V49 のまま）。**版番号ではなくクラス単位のバイトで照合**した —
  本番の jar から `ShipmentPdfService.class` / `PdfService.class` を取り出した sha256 が
  手元 build と一致（`450426b2d7b9c8aa` / `12ad1cc84f134d5d`）。jar 全体の sha は
  タイムスタンプ入りで毎回変わるので使えない。service active・health 200。
- 前端 bundle = 入口 **`index-CmLeuyZK.js`** / CSS `index-D_X0OCdS.css`（**CSS は不変** —
  この便は CSS を 1 バイトも触っていないので、**CSS ハッシュを判定材料にしないこと**）。
  本番ドメインから実体を落として `pinGrace` の**新しい形そのもの**を目視した
  （`k0=1` が PIN_EPOCH、`s!==k0?null:` が世代の一致判定、書き込みが `JSON.stringify({until,epoch:k0})`）。
  ⚠️ 最初 `epoch:1` で grep して **0 件**だったが、これは載っていないのではなく
  **esbuild が定数を `k0` へ畳んでいた**だけ。0 件を見たら手法の妥当性を先に取ること
  （`epoch:s`/`until:r` が 2 件、実在しない `pin-verified-forever`/`epoch:99` が 0 件で対照）。

内容: ① 出荷伝票の `tdBold` が名前だけで一度も太字にしていなかった（`5e7ab35`）
② **PIN の免除状態に世代 `PIN_EPOCH` を持たせた**（`d0424fd`）——
免除は `pin-verified-until:<operatorId>` の鍵だけで持っており、9/01 の本番リセットは
`operators` を `TRUNCATE ... RESTART IDENTITY` するので、**同じ id を貰った別人が
同じ端末で前任者の免除（最長 72h）を引き継ぎ、金の 10 画面が PIN 無しで開く**。
値の形を生の数値から `{until, epoch}` へ変えて、世代違い・旧形式・壊れた値を
全部「未検証」へ倒し、読み出しのついでに鍵ごと消す。`draftStorage.ts` の `DRAFT_EPOCH` と同じ手口。
初回リセットでは番号を触らなくてよい（今の端末に入っているのは世代を持たない生の数値）が、
**2 回目以降は +1**。手順は `scripts/reset-for-golive.sh` の「この後にやること」2 番に併記した。

🔴 **この便で「Vercel の同名プロジェクト」の罠をまた踏んだ（8/21 に続き 2 回目）。**
1 回目の `vercel --prod` は `READY` / `target: production` を返したのに
**`app.recycle-navi.co.jp` は 1 バイトも変わらなかった**。worktree の
`.vercel/project.json` が同一アカウント内の**同名の別プロジェクト** `frontend`
（= `frontend-two-bice-51.vercel.app`）を指していたため。
**本番ドメインに紐づくのは `scrap-metal-frontend`**（`prj_7GyxEbvWdy2ycpFpK7QzJXucUITT`）。
⚠️ **`vercel --prod` の戻り値は「どこかに出た」しか言わない。**
必ず `curl https://app.recycle-navi.co.jp/ | grep index-` で**ドメイン側**を見ること。
新しい worktree から出すときは `.vercel/project.json` の `projectName` を先に確認する。

8/14夜〜8/17に16便（末尾2便）: … → 1307109(6本一括: PDFフッター注記・手機の画面外UI・
入力の記録層・codeOnly共通化・描画守衛・コピータブ無音消失) → **05e5b61(ナビ改修 + 手機の押下寸法48px)**。
以下は経緯:
8/14夜〜8/16に14便: ea80571(下書き売上の除外) → a6abef7(印刷鮮明度根治) →
886a8fd(伝票テンプレv2) → ee9260d(車牌分類の可視化+地名2列統一) → 61725b3(分類番号の赤字提示)
→ 037bedc(顧客絞り込み無反応fix) → b839947(候補「いつも○○」) → 7931832(ふりがな)
→ 12eed55(price-source V44〜46 + pepper 環境変数 + publisher無効実測) → 10600dc(V47 地域21人埋め戻し)
→ 9f593f2(ふりがなの穴3件: VBA同期に読みが付かない/保存で読みが消える/誤読を書かない番人)
→ f4c81f2(「見分けがつかない客」の絞り込み 本番5,757人 + 取引回数の並びを後端へ)
→ 1ab96bd(3本同時: 新規客の車牌が1枚目の伝票に載らない**データ欠落**修正 / 写真の最後1枚が
  消せない(updateById の null 落ち) / 拼音で日本の名字を入力 + 番人が弾いた誤読を実際に消す)
→ 32c244f(**確認ダイアログのキャンセルがダークで不可視(1.05:1)** — `bg-white` の消し忘れ1語。
  18箇所の破壊的操作で共用。併せてクリアの確認 OFF + 「元に戻す」8秒)。
⚠️ CSS は `index-BG_roKvQ.css` のまま**変わっていない**（このデプロイは CSS を触っていない）ので、
**CSS ハッシュを「載ったか」の判定材料に使わないこと**。**両方とも実測**
（版番号だけでなく、配信バンドルから当該変更に固有の文字列を grep して確認済み）。
このうち V33・V36〜V38 は全角正規化や重複統合の **UPDATE を含む** — メタデータ操作では
終わらないので、行数に応じた所要時間を見込むこと（V33 だけで顧客 823 件・伝票品名 74,851 行）。
⚠️ 本番バージョンは推測で書かない — API か `flyway_schema_history` で実測すること。
過去に 2 回外している（「本番は V10」実は V16、「本番は V25」実は V28）。

**番号は全体で 1 本の資源。** `MigrationVersionRegistryTest` が
①重複なし ②V1 からの連番（欠番禁止）③この文書の「新 DDL は V◯◯」が最大+1 を指す、を強制する。
判定材料は**ファイルだけ**で、DB の `flyway_schema_history` は見ない。
並行セッションが別ブランチで番号を取っていることがあるので、**取ったら即座に大王へ報告**する。

**Flyway は fail-fast**: 適用済みなのにファイルが無い版が 1 つでもあると
`Detected applied migration not resolved locally` で起動を拒否する。
ローカル DB に別ブランチの移行を当てたまま main に戻ると、これで起動しなくなる。

**データを書く移行は「2 回起動して」確かめる。** `DataInitializer` は毎回起動時に走り、
`backfillMetalType` / `backfillRecoveryRate` が `.isNull(...)` 条件で埋め戻す。
つまり**列を NULL にする移行は静かに取り消される**（V30 のタイヤ解除がこれで消え、V31 で直した）。

取号時は `schema.sql` も一緒に直す — 更新が止まって見えるが、`EntityColumnMappingTest` が
「エンティティ項目 ↔ 実在する列」の唯一の照合先に使っている。
