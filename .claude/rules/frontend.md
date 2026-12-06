---
paths:
  - "**/frontend/src/**"
---
# 前端の規則（frontend/src/ を読むと自動装载。清单は skills/SKILL-frontend.md）

- **判断を JSX に直接書かない**：これらの画面には描画テストが無く、条件を JSX に埋めると誰も守れない。判断は `utils/` の純関数へ出してテストで釘を刺す。例: 身分証写しの判断は全部 `utils/idDocument.ts`（徽章状態は `customerId` 空なら hidden・取得失敗で「未コピー」を出さない / OCR 反映の既定勾選は現在値が空のときだけ / job 状態と超时 / 代理在线 / 番号遮蔽）。`idDocumentSlipWiring.guard.test.ts` が `?raw` で SlipForm の接線を固定する
- 🔴 **新しい操作には快捷键の設定を付ける**（裁定 234〔仮番〕・大王「这是一种自觉性」）：操作員が押す釦・菜単項を足したら、頼まれなくても `utils/orderShortcuts.ts` の `SHORTCUT_ACTIONS` / `DEFAULT_SHORTCUTS`（既定は null）/ `SHORTCUT_LABEL_KEY`＋三語の `shortcutSettings.action.*` へ足し、`TabBar` の `useOrderShortcuts` に「押されたら何をするか」を書く。設定窓・? 一覧は自動で拾う。**開単頁の外の画面**は共通の仕組み `utils/pageShortcuts.ts`（画面ごとの帳面＝prefKey・操作・名前）＋ `hooks/usePageShortcuts.ts` ＋ `components/PageShortcutDialog.tsx`（「⌨ ショートカット」の釦から開く）を使う。手本は `utils/storeAgentShortcuts.ts`。🔴 帳面の prefKey は後端 `UiPrefsService.ALLOWED_KEYS` へ 1 行足す（大王 2026-11-12「按推荐的来」）
- 🔴 **操作員の目に見える変更には「更新内容」を 1 枚添える**（大王 2026-11-19「你让我点更新就点更新了，但是更新哪里呀、也没地方说」）：画面・操作・印刷物・通知が変わる PR は `frontend/release-notes/YYYYMMDD-<slug>.json` を 1 ファイル足す（1 変更＝1 ファイル・書き方は同じ場所の README）。日本語と中文で 1 句ずつ、操作員の言葉で（PR 番号・部品名・「修正しました」だけ、は書かない）。目に見えない修正だけなら `"visible": false` で 1 枚（句は要らない・件数だけ出る）。「新しい版」の小窓・読み込み直した後の「更新済み」・会社ロゴの回看がこれを読む（判断は `utils/releaseNotes.ts`・守衛 `releaseNotes.files.guard.test.ts`）。書き忘れた便は「今回は内部の修正です」と出てしまうので、A・1.0 は合流前に有無を見る
- **権限は三层一致**：菜单 `navConfig.ts`（唯一数据源）= 路由 `RequireRole`（App.tsx で包む）= 後端 `@RequireRole`。`navConfig.test.ts` が ADMIN 指定を一字一句突き合わせる。`"/"` index は `RoleLanding` → `currentLandingPath(role)`（既定は全員 `/new-slip`・**幅 768 未満の ADMIN だけ `/dashboard`**＝首页改版 P2。ログイン・パスワード変更後も同じ関数）
- **PIN 関卡**（大王裁定 2026-08-22 夜「无论何时…没有任何情况可以不输入 pin 码，包括 admin」）：判定は `components/PinGate.tsx`（`/` route の Layout 外層）に一本化。「通った」状態は **React state のみ**（localStorage/sessionStorage 不使用）。再読込・タブを閉じる・別の保護画面へ移る・無操作（既定 3 分）のいずれでも再度聞く。V49 由来の「一度通せば 24〜72 時間は聞かない」免除方式と `pinGrace`/`PIN_EPOCH` は廃止済み、復活させない。受保护路径の既定は `src/pinProtectedRoutes.ts`、全局暂停は `utils/pinPause.ts`、安全な出口は `utils/pinExit.ts`
- **下書き**：`utils/draftStorage.ts` の `DRAFT_EPOCH` は本番リセット時にブラウザ内の旧下書きを捨てる世代番号 —— 番号を上げた版を**リセット前に**配ること。サーバ側下書きは `utils/serverDraft.ts` / `utils/slipDraftSave.ts`
- **過期応答の守衛**は `utils/epochGuard.ts` を共用（TaxReportPage / SyncHealthPage / CustomerMergeWizard）。`taxReport.ts` は `createEpochGuard` を再輸出しない
- **税理士報告の預検 12 の補完**は `utils/taxReportBackfill.ts` の純関数：件数は後端の `count` を通し、作廃済み派生出荷は `blocked` として成功数から外す（混ぜると偽成功ループに戻る）
- **出納帳**：列定義・幅・見出しは `utils/cashLedgerColumns.ts` が唯一の出処、1 行の判断は `cashLedgerRow.ts`、CSV は `cashLedgerCsv.ts`（BOM+CRLF+RFC4180。税理士 CSV とは完全に別の口径、混ぜない）
- **数字 input は全角→半角**（`utils/toHalfWidth.ts`）、金額表示は `utils/money.ts` に寄せる、印刷は PDF iframe（`utils/printPdf.ts`、`SlipPrintPreview` は廃止）
- **移动端底部导航**は固定 4 个ではなく `nav/` で可拖拽自定义（`navPrefs.ts`）。`MobileBottomNav` / `MobileSlipItemCard` はモバイル専用

## CSS 主题（index.css）
- 配色宪法 `docs/DESIGN-color-system.md`（2026-08-08）：状态色 = TabBar `STATE_COLORS` 一本化 / CTA 蓝一色 / 识别色中性化 / 图表色板 `utils/chartColors.ts`
- CSS 变量 `--hover-bg`, `--card-bg`, `--text-primary` 等は**空格分隔 RGB 值**、用法 `rgb(var(--card-alt) / 0.6)`
- 🔴 **`t-*` の工具類は死んでいる**（どの CSS にも定義が無く、付けても何も起きない）。現行は Tailwind の素のトークン: 背景 `bg-surface-card` / `bg-surface-alt`、文字 `text-content` / `text-content-secondary`、枠 `border-line`、hover は `hover:bg-surface-hover`。2026-09-19 に残り 17 か所を直し、`utils/deadThemeClasses.guard.test.ts` が再発を止める
- light/dark 両対応（`useLayoutStore.theme`）。文字トークンをこれ以上暗くして対比を直さない（階層が逆転する。地を動かすのは大王の保留事項）
- UI 原語は `components/ui/`（Alert / Badge / Button / Card / Input / Modal / Skeleton / Spinner、`ui/index.ts` 経由。Modal の Escape は IME 守衛つき）

## レスポンシブ
- ブレークポイント md(768px)、Tailwind `md:` プレフィックス。`useIsMobile` は matchMedia
- テーブル→カード変換: TransactionHistory / SlipForm。モーダル全画面化: CustomerDetailModal / ConfirmDialog 等
- `viewport-fit=cover` + `env(safe-area-inset-bottom)` 対応。`md:min-h-0` を消すときは `max-md:` へ**成对**で書き換える（片方だけ消すと PC 側が 28px→48px に膨らむ）
- 実ブラウザで測ること：クラスは正しくても隠れたペインは CSS 遷移が凍り、計算値が前の色のまま見える

## レスポンシブ（大 CLAUDE.md から 2026-09-07 に移した全文）

### ブレークポイント
- `md:` (768px) — Tailwind CSSのプレフィックスで統一
- `useIsMobile()` フック — matchMedia APIでJS側からも判定

### モバイル専用コンポーネント
| コンポーネント | 用途 |
|-------------|------|
| MobileBottomNav | 底部固定ナビゲーション(5タブ+その他メニュー) |
| MobileSlipItemCard | カード式品目入力(テーブル代替) |
| SearchHistoryDropdown | 検索履歴ドロップダウン |

### ⚠️ MobileSlipItemCard の2つの規約（2026-08-14 / `a9106fc`）

**① 入力欄を包む要素に `onClick` を付けない。**
以前は品名の `<input>` を `<div role="button" onClick={商品選択を開く}>` が包んでいて、
**モバイルだけ文字を打てなかった**。落ちていたのは曖昧検索だけではなく、
**マスタに無い品名をその場で新商品として入れる運用**（保存時に後端が `auto_created` で作る）が
丸ごと使えなかった。大王の規則:「**pc も手機も、商品選択を出すのはボタンを押したときだけ**」。
候補の母数・並びは PC の `acSuggestions` を親から受けて共有する（別実装にすると同じ文字で
PC と手機に違う物が出る）。候補の確定は **`onPointerDown`** — `onMouseDown` は端末により
`onClick` が来ず、`onBlur` に負けて「押しても入らない」。

**② 詳細欄（皮重・ダスト%・ダスト引・重量引）の開閉は「行」ではなく「伝票」単位。**
状態は `SlipForm` が1つ持ち、全行が共有する（`utils/slipItemDetail.ts` の
`shouldExpandDetailForSlip()` が初期値を決める）。本番実測（直近1年・作廃を除く 43,000 行）:
83.1% の行はこの3項目を1つも使わない一方、**使う伝票では 55.6% が全行で使い、
平均 73.2% の行が使う**。＝「たまに1行だけ」ではなく「この伝票は使う／使わない」が実態。
トグルに「全行」と名乗らせてあるのは、黙って他の行が動くのを防ぐため。
**値が入ったら開く片方向の同期は外さないこと**（畳んだせいで入力済みが隠れるのが最悪）。

### パターン
- **表示切替**: `hidden md:block` / `md:hidden` でデスクトップ/モバイル分離
- **テーブル→カード**: TransactionHistory, SlipFormで採用
- **モーダル全画面化**: `w-full h-full md:w-[XXXpx] md:h-auto rounded-none md:rounded-2xl`
- **固定幅→レスポンシブ**: `w-full md:w-[200px]`
- **タッチターゲット**: **48px**（`max-md:min-h-touch`。`--touch-min` が正本）
  - 大王の裁定 2026-08-16。廃鉄場で手が汚れていても、立ったまま片手でも押せること
  - ⚠️ **この規則は前から在って守られていなかった**（旧記載 44px・遵守 約 10%）。
    全画面を数えたら押される物 798 個のうち **444 個(56%)が 44px 未満**、148 個は 28px 以下だった
  - だから**書くだけでは効かない**。効くのは 2 つ:
    ① 既定値そのもの（`ui/Button` の 3 サイズ・`--touch-min`）
    ② **機械で数えて落とす** — `utils/touchTarget.ts` の `findSmallTouchTargets()` を
       375px の実ブラウザで走らせて 0 件を確認する
  - 🔴 **「0 件」を信じる前に、測る物が本当に画面に在ることを先に示す。**
    この走査は **0 件と「1 つも数えなかった」を区別できない**。2026-09-03 に 2 通り踏んだ:
    - **走査の穴**（修正済み）: 一覧カードが `<div role="button" onClick={…}>` で中身を包むと、
      「押せる祖先が在る」だけで中の**本物のボタン**まで飛ばしていた。`/history` で
      交互要素 392 のうち **119 個**が未計測、走査は 0 件・`judgeSize` は同じボタンに
      `short:'both'`（詳細 24×16）という食い違いで露見した。呑ませてよいのは `<label>` だけ
      （`isSwallowedByAncestor`）。修正後、同じ画面が 0 → **78 件**
    - **データが空**: 後端が落ちて一覧が「伝票データがありません」になった状態でも、走査は
      同じ緑の 0 件を返す。**空と合格は計数では見分けがつかない**
    だから 0 件を報告するときは「対象が N 個描かれていて、そのうち小さい物が 0」と数を添える。
    ⚠️ **条件付きで出るボタンは、その条件を満たす行を作ってから測る。** 本番同型の種データが
    全部 仕入 だと 売鉄 専用の「計上する」が出ず、**いちばん混む行を一度も測らないまま**
    「収まっている」と結論できてしまう（実際に 6 個ではなく 5 個で測りかけた）
  - ⚠️ **高さだけでは足りない。** 幅が親に奪われて「高さ 46px・幅 39px の細い棒」になる型が実在した
    （`flex` に手機分岐が無く `shrink-0` の兄弟が幅を独占する形。実測で 30 箇所、
     うち 14 箇所は `flex-1` 側に 200px も残らない）。**class 走査では 1 件も数えられない**ので実測で見る
  - PC は 950px 以上で 1px も変えない約束。**そのための書き方は `max-md:` 一択**
    （下の ⚠️⚠️ を見よ。`md:min-h-0` を「対で置く」のは**旧い書き方で、もう使わない**）
  - ⚠️ **既存の `md:*-0` を片付けるときは、対で書き換える。片方だけ削ると育つ。**
    無条件の `min-*-touch` が残っている要素から `md:min-w-0 md:min-h-0` だけ削ると、
    PC で **28×28 → 48×48 に育つ**（2026-09-03、取引履歴の分頁の矢印で実測）。
    正しい形は `min-w-touch min-h-touch … md:min-w-0 md:min-h-0` →
    `max-md:min-w-touch max-md:min-h-touch`（PC 実測で前後とも 28×28）
  - ⚠️ 実測で class を差し替えて比べるときは、**`getComputedStyle` の値を先に文字列へ写す**。
    返るのは**生きたオブジェクト**なので、class を変えた後に読むと変更後の値が返り、
    「幅 28px なのに min-width 48px」のような矛盾した記録ができる
  - ⚠️⚠️ **`md:min-h-0` / `md:min-w-0` を使わない。`max-md:` を使う。**
    `md:xxx-0` は「元に戻す」ではなく **PC 側に `min-height:0` を出力する**ので、
    **呼び出し側が渡した指定を後勝ちで打ち消す**。実測で 2 件事故った:
    - `ui/Button` の `md:min-h-0` が呼び出し側の `min-h-[50px]` を消し、
      **ログイン送信が PC で 50 → 44px**（当該ページは差分に含まれてすらいない巻き添え）
    - `md:min-w-0` は flex item の既定 `min-width: auto`(min-content) を 0 にするので
      **縮む余地を新しく与える** → `RemarkDropdown` の ▼ が PC で 38 → 36.7px
    **`max-md:min-h-touch` なら PC に宣言が 1 行も出ない**ので、どちらも原理的に起きない。
  - ⚠️ **共通部品に下限を足す前に、呼び出し側が自前の寸法を渡していないか grep する。**
    既に基準以上の指定（`min-h-[50px]`）が在る所へ足すと**逆に縮める**
  - ⚠️ **インライン style は class に必ず勝つ。** `MobileSlipItemCard` が
    `style={{ minHeight: 44 }}` を JS で書いていて、`min-h-touch` を足しても
    計算値は 44 のままだった。**CSS 規則を全部走査しても 1 件も当たらない**ので、
    「クラスが効かない」ときは `getAttribute('style')` を見る
  - **小さいまま残したいもの（チェックボックス等）は `<label>` で包む。**
    click は中の input へ転送されるので、**見た目 16px・的 48px** が両立する
    （負マージン `-m-2 md:m-0` で行の高さも増えない）
  - ⚠️ **`role` もタグの意味も持たない押下対象は、走査から見えない。**
    React の `onClick`/`onMouseDown` は属性として書き出されないので、
    `<p onMouseDown>` `<tr onClick>` `<div onClick>` は**一件も現れない**。
    `findGhostTargets()`（`cursor:pointer` を手掛かりに拾う）で別途数えること。
    ⚠️ `cursor` は**継承する**ので「指針領域の最外側だけ」を数える —
    素朴に数えると /ledger で **3131 件**に化けた（2026-08-17 実測）
  - ⚠️ **表の行の高さは `<tr>` ではなく `<td>` に置く。** 実ブラウザで 3 通り試した:
    `tr` に `height` → 効かない／`td` に `min-height` → 効かない／
    **`td` に `height` → 効く**（行の高さ = セルの最大値）。令牌は `h-touch md:h-auto`
  - ⚠️ **`tailwind.config.js` を変えたら dev server を再起動する。** 設定は熱更新されず、
    クラスを書いても**規則が CSS に 1 行も出ない**まま「効かない」に見える
    （`.h-touch` が生成されず 30 分溶かした）
  - ⚠️ **「0 件」と書くときは射程も書く。** 走査は「伏せてある物は数えない」ので、
    ポップアップ・展開した一覧・選択して初めて出るバーは**そもそも出ない**。
    5 画面を「0 件」にした後、独立査読が**開いていない状態に 29 件**見つけた。
    正しくは「**既定の姿で 0 件**」
- **セーフエリア**: `viewport-fit=cover` + `env(safe-area-inset-bottom)`
- **ポップアップ overflow**: fixed定位で親コンテナのoverflow影響を回避

