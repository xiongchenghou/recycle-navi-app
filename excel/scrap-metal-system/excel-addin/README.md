# Excel v4 開単パネル（Office 加载项・最小可用版）

設計: `docs/DESIGN-excel-v4-bidirectional-2026-11-17.md`（路线变更・速度目標）／版面: `docs/drafts/excel-v4-draft.html`。
後端: `/api/excel/*`（PR #1689）。**金額は `frontend/src/utils/calculation.ts` を別名 `@calc` で直接 import**（複製しない）。保存後はサーバーの金額で上書きし、違えば画面で名乗る。

範囲（MVP）: 本人ログイン（JWT）→ 開単（右の面板の「開単」で大きい窓を開いて打つ。面板は起動と同期の見張りだけ・11-18 大王裁定で面板の小画面は廃止）→ 保存（`POST /excel/slips`・clientId・押さえた番号）→ 印刷（後端の伝票 PDF `/slips/{id}/pdf`）。
範囲外: 同期轮询（changes）・離線キュー・冲突弹窗・本日一覧・統計。

## 本地で動かす（Mac）

```bash
npm install
npx office-addin-dev-certs install     # 1 回だけ・本人が実行（鍵束に localhost 用の根証書を入れる）
VITE_API_BASE=/api API_PROXY=http://localhost:8080 npm run dev   # https://localhost:3100（/api は本地後端へ転送。https→http 直は混在内容で止まる）
npm run sideload:mac                    # manifest を ~/Library/Containers/com.microsoft.Excel/Data/Documents/wef/ へ
```

Excel を再起動 → ホーム タブの「開単」（または 挿入 → アドイン → 個人用アドイン → 開単パネル（外出・断網用））。
後端は `CORS_ORIGINS` 未設定なら `https://localhost:*` を通す（`CorsConfig`）。

## 正式版（網上・1 台ずつ登録・大王 11-20）

面板は網上（`https://excel.recycle-navi.co.jp`）に置く。店の PC には本機小服務も証書も入れず、**網上版の manifest を 1 台ずつ登録するだけ**
（`npm run pack:web-installer` → `dist-installer/win`・`dist-installer/mac` の双撃安装器）。
M365 後台の統一配信は使わない: 店の Office は第三方の共用号（別会社の租户）で、我々に管理後台が無い（11-20 訂正）。
商用で客が自社の M365 号を持つなら、客の管理者が統一配信する（または微軟商店に出す）——それは後の話。
本機版（`manifest.xml`・`local-host/`）は外出用 Mac だけ。2 つは Id と表示名が違う（同じ账号に両方あってよい）。

| | 正式版 | 本機版（外出 Mac） |
|---|---|---|
| manifest | `manifest.prod.xml`（Id 別・版 1.0.0.0〜） | `manifest.xml`（版 0.2.0.1 固定） |
| 表示名 | 開単パネル | 開単パネル（外出・断網用） |
| 構築 | `npm run build:hosted`（`VITE_HOSTED=1`） | `npm run build` |
| office.js | 微軟 CDN | 本機小服務の写し `/office/` |
| 後端 | `VITE_API_BASE`（既定 `https://api.recycle-navi.co.jp/api`・後端 `CORS_ORIGINS` に配信元を追記） | `/api`（本機小服務が転送） |
| 台帳 D1 の出口 | 「リソースをダウンロードできません」と出たら表に直接 | スタート「Excel パネル修復」 |

微軟の検査は `npm run validate:manifest`（manifest を微軟の検査サービスへ送る・11-20 「The manifest is valid.」。本機版は版 0.2.0.1 が「1.0 未満」と言われるが、固定のまま＝商店提出用の規則で侧载には効かない）。
`build:hosted` は後端の住所が https の絶対住所でないと止まる（`scripts/hosted.mjs`）。`manifestProd.test.ts` が「localhost が無い」「Id が別」「ほかは本機版と同じ」を見張る。
版を上げるのは manifest 自体を変えたときだけ（画面・逻辑の更新は配信元の差し替えだけで全台に届く）。

### 上線の清单（店の PC 1 台ずつ）

0. Excel を全部閉じ、`dist-installer/win` を PC に置いて **`1-install.cmd` を双撃**（管理者不要・確認なし）。
   登録（HKCU `WEF\Developer`）と、デスクトップに **「開単台帳.xlsx」（面板の印入り）＝開くと押さずに「開単」タブが出る**〔Windows 未実測・jinwa-pc で確かめる〕。
   既にあれば上書きしない（伝票が入っている）。空白の新しいブックは触らない（XLSTART の既定ブックは PC の全新規ブックを変える＝統括窓 11-20）。
   どうしても空白ブックにも出したい PC だけ `8-optional-new-book-template.cmd`（任意・既定は入れない）。
1. **網のある所で一度「開単」を開いてログイン**する
   → 名簿・品目・端末記号が工作簿に入る。台帳 D2 が「断網用の控え：名簿 ○月○日 ○:○○ ／ 品目 … 更新」になったのを見る（「まだありません」のままなら断網時に何も引けない）。
2. 工作簿を保存する。
3. 本機版（h 包）が入っている PC は **`3-remove-old-local.cmd` を双撃**（配信役・自動起動・登録・スタートの「Excel パネル修復」を外す。証書は触らない＝「はい」は出ない）。
4. 前に本機版で開いたブックは、そのブックを **`2-fix-book.cmd` のアイコンの上にドラッグ**（本機版の印 → 正式版の Id・版。元は .bak-日時）。
   Mac・開発機では同じことを `node local-host/install.mjs --fix-book <ブック.xlsx> --manifest manifest.prod.xml --from-id 6f0f4c2e-6d1e-4f43-9a8a-3b7f2e51c4a1`。
5. 外すときは `9-uninstall.cmd`（登録と、我々が置いた既定ブックだけ消す。デスクトップの開単台帳は残す）。
外出 Mac（方案甲）は `dist-installer/mac` の「開単パネル（網上版）を入れる.command」を双撃（本機版と並ぶ。模板は置かない＝断網の多い Mac で新しいブックのたびに Excel のエラーが出ないように）。

## 断網で開単（台帳）

工作簿は .xlsx のまま（宏なし）。面板が初回に 5 枚のシートを作る:

| シート | 中身 |
|---|---|
| 伝票台帳 | 表 `tblLedger`（1 行 = 明細 1 行）。A1:B1「次の手書き仮番」・A2 手書きが 7 行を超えたときの注意・D1 開けないときの出口・D2 断網用の控えの時刻。品名は `_品目` の ▼（違う名前は注意だけ）。金額・ダスト引・正味・伝票合計・消費税は式（`src/formulas.ts`。calculation.ts と同じ口径を `formulas.test.ts` が 5,000 行の乱数で照合） |
| 印刷 | B1 に伝票番号 → FILTER/XLOOKUP で台帳から並べる。⌘P / Ctrl+P（プリンタが無ければ PDF 保存） |
| _顧客 / _品目 | 手元の名簿と品目（有網時に面板が更新）。車号 → お客様は **1 人に決まるときだけ**。撞号は「※n人該当」 |
| _予約番号 | 押さえた番号（常に 30 個）と、この工作簿の端末 ID（B1）。**工作簿をコピーして別の PC で使わない**（端末 ID が同じになる） |

保存 = 先に台帳へ「未同期」で書く → 送る → 同期済・系統金額・version を書き戻す。系統と台帳の金額が違えば赤（直さない）。
409・400 は「要確認」（自動では送り直さない）。断網・5xx は未同期のまま、起動時・来網時・送り残しがある間 20 秒ごとに補発（`src/sync.ts`）。
面板なしで台帳に手で書いた行（状態が空・番号と品名あり）も同じく補発する（送る前に clientId を書く）。

## 速度の実測

面板は各操作の所要時間を `console.info('[metric]', …)` に出し、dev では vite の `/__metrics` 経由で `logs/metrics.jsonl` に残す
（Mac の Excel 内は devtools が見えないため）。`panel_ready` / `keystroke_to_amount` / `plate_lookup` / `sheet_write` / `save` / `print_pdf_fetched` / `print_pdf_shown` / `ledger_write` / `save_offline` / `resync` / `customers_refresh` / `reserve_block`。

## テスト

`npm test`（vitest）。口径（calculation.ts）は Web の vitest と後端の JUnit が別に守っている。

## 断網でも開く：本機常駐の配信役（`local-host/server.mjs`）

大王 2026-11-17 裁定「A 本机常驻小服务」。面板の画面（`dist/`）と office.js を **本機の https://localhost:3100** から出すので、
網が切れていても Excel の加载项が開く。依存は Node 標準だけ。

- 127.0.0.1 だけで待ち受ける。出すのは静的ファイルと office.js の写しだけ（書き込みの方法は 405）。
- `/office/*` は微軟 CDN（`appsforoffice.microsoft.com/lib/1/hosted/`）の写し。写しがあれば即返し、office.js が読まれたら（多くて 1 時間に 1 回）裏で一式を取り直して**全部そろったときだけ**入れ替え、
  無ければ取って保存する。網も写しも無ければ 504（空や偽物は返さない）。
  微軟の npm 版 office.js は「もう公式に支持しない」と出ているので使わない（常に CDN の最新版を写す）。
- office.js は自分の位置から追加の文件を読む（Mac は `excel-mac-16.00.js`・`ja-jp/office_strings.js`・`telemetry/oteljs_agave.js`、実測）。
  要求された名前は `seen.json` に残り、次の `--seed` で先取りされる。

```bash
VITE_API_BASE=/api npx vite build                       # dist/ を作る
node local-host/server.mjs --seed                       # 網があるうちに office.js の写しを取る（~/.recycle-navi-excel）
OFFLINE=1 API_PROXY=http://localhost:8091 node local-host/server.mjs   # OFFLINE=1 は CDN へ一切出ない試験用
```

2026-11-17 Mac 実測：`OFFLINE=1`（CDN へ一度も出ない）で面板・大窓とも開き、写しの欠けは 0 件。
**まだ確かめていないこと**：Wi-Fi を切った状態の Excel 自体の挙動、Windows（虚拟机）、開機自動起動と証明書の配り方。

## 一键安装（店の PC へ入れる）

```
npm ci && npm run build
node local-host/install.mjs            # 入れる（何度でも。壊れた所だけ直す）
node local-host/install.mjs --check    # 状態を見るだけ
node local-host/install.mjs --uninstall
```

| 手順 | Mac | Windows（⚠️未実測） |
|---|---|---|
| 置き場 | `~/Library/Application Support/RecycleNavi/ExcelPanel` | `%LOCALAPPDATA%\RecycleNavi\ExcelPanel` |
| node | 写して試す。動かなければ `/opt/homebrew/bin/node` 等（画面に⚠️） | 公式 node.exe は単体なので写す想定 |
| 証書（本機だけの CA・800 日） | ログインキーチェーン。**Mac のパスワードは本人が入力** | CurrentUser\Root。「インストールしますか」に「はい」 |
| office.js の写し | 先に 7 件取る | 同じ |
| 自動起動（管理者不要） | `~/Library/LaunchAgents/jp.recycle-navi.excel-panel.plist`（落ちたら起こし直す） | `HKCU\…\Run` → `start-hidden.vbs`（窓を出さず、落ちたら 10 秒後に起こす） |
| Excel へ登録 | wef フォルダへ manifest | `HKCU\Software\Microsoft\Office\16.0\WEF\Developer` |
| 確認 | `https://localhost:3100/__health` | 同じ |

⚠️ **manifest の `<Version>` を上げたら、manifest の差し替えと Wef キャッシュの削除を必ず同時に行う**（片方だけだと Excel が古い manifest を使い続けるか、加载项ごと黙って出なくなる）。手順: Excel を終了 → manifest を入れ替え（`install.mjs` を再実行）→ Mac は `~/Library/Containers/com.microsoft.Excel/Data/Library/Application Support/Microsoft/Office/16.0/Wef`、Windows は `%LOCALAPPDATA%\Microsoft\Office\16.0\Wef` を退避（消さずに別名へ移す）→ Excel を起動して「アドイン→開発者向けアドイン」に出ることを確かめる。

面板の `/api` は配信役が転送する（既定 `https://api.recycle-navi.co.jp`、試験は `--api http://localhost:8091`）。

**2026-11-17 Mac 実測**: `--skip-certs --api http://localhost:8091` で ①〜⑥ 通過・2 回目も通過（入れ直し可）・配信役を kill → 約 10 秒で別 PID で復帰・`office.js` は `x-served-from: cache`。
見つけて直したこと: Homebrew の node は共有ライブラリが 20 個要り、写すと起動しない（dyld）→ 写して試し、駄目なら変わらない場所の node を使う。
**未実測**: 証書の作り直し（800 日。Mac パスワードが要る）／Windows 全部／電源を入れ直してログインしたときの自動起動。

⚠️ 今までの `npm run certs`（office-addin-dev-certs の既定）は **有効 30 日** で、店に入れると 1 か月で面板が開かなくなる。安装は残り 60 日を切ると作り直す。

## 店の Windows（jinwa-pc）へ入れる計画（2026-11-19 統括窓の実測を受けて・未実施）

統括窓の実測（11-19・Chrome リモートデスクトップ経由）: Microsoft 365 Apps for enterprise（日本語 UI・第三者販売店の租户で管理後台は無い）／
「個人用アドイン」に「マイ アドインのアップロード」が**無い**／トラスト センター「信頼できるアドイン カタログ」は編集できて今は空。

1. **面板の HTTPS 地址＝`https://localhost:3100`（本機の配信役）**。大王 11-17 裁定「A 本机常驻小服务」のとおり Vercel には載せない
   （載せると断網で面板が開かない）。`/api` は配信役が `https://api.recycle-navi.co.jp` へ転送する → **後端 #1689 が先に本番に載っていること**。
   証書は本機だけの CA（`install.mjs` が CurrentUser\Root へ入れる。「インストールしますか」は**人が**「はい」）。
2. **Excel への登録（Windows）**：
   - 先に試す：`install.mjs` の `HKCU\Software\Microsoft\Office\16.0\WEF\Developer`（共有設定を触らない）。挿入→アドイン→個人用アドインに出れば終わり。
   - 出なければ**共有フォルダー目録**：① `%LOCALAPPDATA%\RecycleNavi\ExcelPanel\catalog` に manifest.xml を置く ② そのフォルダーを自分だけに共有し UNC（`\\jinwa-pc\<共有名>`）を得る
     ③ ファイル→オプション→トラスト センター→トラスト センターの設定→信頼できるアドイン カタログ→「カタログの URL」に UNC →「カタログの追加」→「メニューに表示する」に✓→OK
     ④ Excel を再起動 → 挿入→アドイン→個人用アドイン→「共有フォルダー」タブから追加。
   - ⚠️ フォルダー共有とトラスト センターの目録追加は**店の PC のセキュリティ設定の変更**。
4. **誰が押すか（規矩）**：①根証書の「はい」（自签 CA）②フォルダー共有 ③信頼できるアドイン カタログの追加 —— この 3 つは
   **どの Claude 窓口も、大王が同意していても代わりに押さない**。安装当日に大王本人が自分の Mac から Chrome リモートデスクトップで押す（店へ行かなくてよい）。
   それ以外（ファイルを置く・Node／配信役を入れる・HKCU 注册表・実測）は窓口が行う。何かを下載するときは先に「ファイル名・入手元・大きさ」を並べて大王に聞く。
   日程は #1689／#1690 が本番に載ってから組む。
3. **実測は営業していない時間だけ**（jinwa-pc は昼間営業で使用中）。生産実測の範囲（大王裁定）：`qaadmin`＋先に空きを確かめた試験車号で
   開単→PDF→改単→全部作廃。通知は出さない・真の客と現金に触らない。断网実測（LAN を抜く）もこの時間帯に。
