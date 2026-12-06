# 現金管理ページ 再設計 — 設計パネルの結論

作成: 2026-08-03 / 独立3案 → 3レンズ採点 → 統合（14エージェント）

第1弾（残高の呼び名 / 締めバッジ / 入金・費用の入口）は **コミット 7dc826d で実装・上線済み**。
本書に残っているのは主に Phase 2 以降（一日一枚レイアウト）。

> 注: 生成過程でオーナー発言とされる引用が1箇所紛れ込んでいたが、実際には発言されていない。
> 該当箇所の主張は技術的な妥当性のみで採否を判断した。

---

# 現金管理画面 改修 実装計画 v1

対象: `/Users/kuma/recycle-navi/scrap-metal-system/excel/scrap-metal-system/frontend/src/pages/CashManagementPage.tsx`（3013 行）ほか
採用案: **「今日の現金 ― 一日一枚（朝 → 日中 → 夕）」** を軸に、他案の「良い発想」を接ぎ木し、各レンズの指摘を潰した版。

---

## 0. 着手前に確定しておく事実（2つの訂正 + 1つの設計判断）

### 訂正1: 「締め済み日の編集ブロック」は**存在しない**
制約に「既存の安全機構は残す: … 締め済み日の編集ブロック」とあるが、コードには存在しない。実在するのは文言のみ:
- `CashManagementPage.tsx:2925` / `:2988`（削除モーダル内「締め済みの日の場合は、精算タブで『精算確定』のやり直しが必要です」）
- `CashManagementPage.tsx:261-265`（精算確定ダイアログ「既に … 確定済みです。確定すると上書きされ、元には戻せません」）
- 後端 `CashManagementService` / `CashManagementController` に締め済み判定による書込拒否は無い。

本計画では **新規にガードを作らない**（後端変更が要るため）。Phase 2 で追加するのは確認ダイアログ 1 枚だけで、これは**別端末・別セッションからは素通りする**。オーナーへの説明でも「安全機構」と呼ばない。

### 訂正2: `openingBalanceDate === null` は回線上に**現れない**（実測確認済み）
`backend/src/main/resources/application.properties:40`
```
spring.jackson.default-property-inclusion=non_null
```
`CashManagementService.java:636-638` は締め実績が無いとき `summary.put("openingBalanceDate", null)` を実行するが、この設定により **キーごと JSON から消える**。フロントには常に `undefined` で届き、`null` では届かない。
（`prevCloseWarning` も `:641-643` で「あるときだけ put」なので同じく欠落し得る。`types.ts:642-660` は両方 optional 宣言済みで型は正しい。）

→ 判定は **`null` / `undefined` を区別しない**。しかも下の設計では、そもそも「値の有無」ではなく**文字列が入っているか**だけを見る形にして、この罠を構造的に踏めなくする。

### 設計判断: 数字は**消さない**。名前を正す
落選案は「信用できない日は金額を出さない」だったが、オーナーは明確に拒否した（「告诉我数字，同时告诉我它有多不靠谱，不是不给你看」）。かつ生産の `daily_cash_count` は 0 行なので、出さない設計は初日から全日空白になる。

したがって本計画の不変条件は 1 つだけ:

> **`expectedRemaining` は常に画面に出す。繰越の鎖が繋がっていない日は、その数字を「残高」と呼ばず「本日の現金の動き（増減）」と呼ぶ。**

口径も式も API も変えない。変えるのは**呼び名と並べ方**だけ。これで「画面で一番大きい数字が毎日ウソをつく」が止まり、かつ本物の現金不足が灰色に塗り潰されることも無い。

---

## 1. 画面の最終形

### 1-1. Phase 1（タブ構成はそのまま。出納帳タブの上半分だけ差し替え）

実データ = 2026-06-07（入金 0 件、現金伝票 ¥5,512,300 / 107 件、費用 ¥54,509 / 3 件、買掛金現金 ¥0、`expectedRemaining` = −¥5,566,809、締め記録 0 行）。

```
現金管理                       2026-06-07 (日) [昨日][今日][今月]… [🔄更新]
┌ 📋出納帳 │ 💰入金 │ 📊精算 ┐   ← タブは Phase 1 では触らない
└─────────────────────────────────────────────────────────────────────────┘

┌═ 締めステータス帯（新規 DayStatusBar）══════════════════════════════════┐
│ ● まだ締めていません          次にやること →                            │
│                       ① 朝の入金が1件も記録されていません [ 入金へ ]    │
│                       ② 夕の点鈔がまだです           [ 点鈔へ ]        │
└═════════════════════════════════════════════════════════════════════════┘

┌═ 理論残高の式（新規 BalanceFormulaStrip。KPI 4枚を置き換える）══════════┐
│   繰　越      ＋ 入　金     − 現金伝票     − 費　用    − 買掛金現金     │
│ ┌─────────┐ ┌──────────┐ ┌────────────┐ ┌─────────┐ ┌──────────┐      │
│ │   ¥0    │ │    ¥0  ⚠ │ │ ¥5,512,300 │ │ ¥54,509 │ │    ¥0    │      │
│ │実測記録 │ │  0 件    │ │   107 件   │ │  3 件   │ │ 理論残高 │      │
│ │ なし    │ │ [＋入金] │ │非現金¥310k │ │[＋費用] │ │ から控除 │      │
│ └─────────┘ └──────────┘ └────────────┘ └─────────┘ └──────────┘      │
│ ───────────────────────────────────────────────────────────────────────│
│  ＝ 本日の現金の動き（増減）                            −¥5,566,809     │
│     金庫にあるはずの額はまだ出せません。繰越の起点になる実測（点鈔）が   │
│     1件もないためです。今夜1回 点鈔すれば、明日から「金庫にあるはず」に  │
│     変わります。                            [ 点鈔して基準をつくる → ]  │
└═════════════════════════════════════════════════════════════════════════┘
  ▸ 詳細（平均単価・最高額・最低額・担当者数・担当者別集計）   ← 既定は畳む

（以下、既存のまま）
  前日未締め警告バー（赤）… summary.prevCloseWarning があるときだけ
  DifferenceWarning（差額 / 締め後変更）
  出納帳テーブル 107 行（検索・ソート・記帳取消・削除すべて現状のまま）
  費用一覧（＋費用追加ボタン・インラインフォームも現状のまま）
```

**繰越の鎖が繋がっている日（＝締め実績がある日）はこう出る**（例: 前日 6/6 に ¥1,240,000 で締め済み、入金 ¥5,800,000 を記録済み）:

```
│   繰　越      ＋ 入　金     − 現金伝票     − 費　用    − 買掛金現金     │
│ ¥1,240,000    ¥5,800,000    ¥5,512,300     ¥54,509        ¥0           │
│ 6/6 の実測      3 件          107 件         3 件                       │
│ ───────────────────────────────────────────────────────────────────────│
│  ＝ 金庫にあるはず                                      ¥1,473,191      │
│     6/6 の実測 ¥1,240,000 から追跡中 ・ 今日はまだ未締め                │
└─────────────────────────────────────────────────────────────────────────┘
```

**締め飛ばしの日（繰越元が前日でない）** — 数字は出す。繰越セルだけ amber:

```
│ ┌──────────────┐
│ │ ¥1,240,000 ⚠ │  繰越は 6/2 の実測です。6/3〜6/6 が締められていません
│ └──────────────┘  （＝既存 prevCloseWarning の文面をこのセルにも昇格）
│  ＝ 金庫にあるはず  ¥1,473,191    ← 封鎖しない。赤バーは従来どおり別途出る
```

**締めた後**:

```
┌═ 締めステータス帯 ══════════════════════════════════════════════════════┐
│ ✓ 6月7日 18:42 に締め済み（田中）  実測 ¥1,473,191 ／ 理論 ¥1,473,191   │
│                                    差額 ¥0                              │
└═════════════════════════════════════════════════════════════════════════┘
```

**初回の点鈔をした当日**（＝繰越の基準を作った日。ここが実装者レンズの指摘した穴）:

```
│  ＝ 本日の現金の動き（増減）                            −¥5,566,809     │
│  ＝ 本日の実測（点鈔）              18:42               ¥1,864,700      │
│     本日が最初の点鈔です。この実測が明日からの繰越の基準になります。     │
│     差額は出しません（比べる相手の繰越がまだ無いためです）。            │
```
→ **差額 +¥5,566,809 という新しいウソを主役の位置に出さない**。ステータス帯も精算タブの対照結果も、この日は差額を `—` にする。

### 1-2. Phase 1 モバイル（375px）

```
┌──────────────────────────┐
│ 現金管理  6/7(日) [今日]  │
│ 📋出納帳│💰入金│📊精算    │
├──────────────────────────┤
│ ● 未締め  ①入金 ②点鈔   │  ← ステータス帯は 1 行に圧縮、CTA は横スクロール
├──────────────────────────┤
│ 繰越 ¥0     実測記録なし │  ← 式は 1 列×5 行（縦積み）。横スクロールしない
│ ＋入金 ¥0 ⚠ 0件 [＋]     │
│ −現金伝票 ¥5,512,300 107件│
│ −費用 ¥54,509 3件 [＋]    │
│ −買掛金現金 ¥0            │
│ ═════════════════════════ │
│ ＝本日の現金の動き（増減）│
│      −¥5,566,809          │
│ [ 点鈔して基準をつくる → ]│
└──────────────────────────┘
```

### 1-3. Phase 2（一日一枚。タブ廃止）

```
今日の現金   2026-06-07 (日)  [◀前日][今日][翌日▶]        [別の日 / 期間 ▾]
┌═ sticky: ステータス帯 + 式の帯（Phase 1 の成果物をそのまま上端に固定）══┐
└═════════════════════════════════════════════════════════════════════════┘

┌ 🌅 朝 ── 金庫から出した現金 ──────────── 合計 ¥0 ── [ ＋ 開始入金 ⬇ ] ─┐
│  まだ1件も記録されていません。束を1つ入れるたびに1件記録してください。  │
│  08:12  ¥2,000,000  [開始入金]  1万円札 2束        田中     [削除]      │
└─────────────────────────────────────────────────────────────────────────┘

┌ ☀️ 日中 ─────────────────────────────────────────────────────────────────┐
│ ┌ 伝票（機械が作った行）107件 ┐ ┌ 手で入れた記録 3件 ───────────────┐  │
│ │ [検索: 伝票No/顧客/車号 ]   │ │ ⬇ 金庫に入れる  [＋ 追加入金]      │  │
│ │ # No.   顧客   支払 金額    │ │ ⬆ 金庫から出す  [＋ 費　用]        │  │
│ │ 1 23145 山田運送 現金 128,400│ │ ─────────────────────────────────  │  │
│ │ 2 23146 A商店   月結  94,200│ │ 09:40 ⬆費用 燃料     −¥18,000 [削]│  │
│ │   ↑amber「現金は動いていま  │ │ 14:22 ⬆費用 銀行手数料 −¥1,509[削]│  │
│ │     せん」                  │ │ 16:30 ⬆費用 部品     −¥35,000 [削]│  │
│ │ …内部スクロール max-h       │ │ 合計  入 ＋¥0 ／ 出 −¥54,509      │  │
│ │ 現金累計 ¥5,512,300         │ │  ← ＋ボタンは伝票の行数と無関係に  │  │
│ │ ▸ 詳細（担当者別集計・平均）│ │     常にこの位置                   │  │
│ └─────────────────────────────┘ └────────────────────────────────────┘  │
│  lg 未満は縦積み。**「手で入れた記録」が先、伝票テーブルが後**           │
└─────────────────────────────────────────────────────────────────────────┘

┌ 🌙 夕 ── 点鈔して締める ────────────────────────────────────────────────┐
│  ● まだ点鈔していません。金種ごとに数えて理論値と突き合わせます。       │
│                    [ 点鈔をはじめる ]                                   │
│  （開くと既存の精算タブ相当。lg 未満では「対照結果」を先、金種を後ろ）  │
└─────────────────────────────────────────────────────────────────────────┘

モバイル: 画面下端に固定バー [＋入金 ⬇][＋費用 ⬆][🌙点鈔]（safe-area 対応）
```

**⬇/⬆ と色（emerald / amber）は必須**。「＋入金」と「＋費用」は符号が逆で、EXPENSE_FUND の入金だけが税理士 CSV の借方に載る。今はタブが物理的に分かれていることが事実上の誤操作ガードになっているので、それを取り払う以上、方向の視覚差・ラベル差・フォーム見出しの反復で代替する（operator レンズの指摘①への回答）。

---

## 2. 判定ロジック（純関数に切り出す＝ここがテストの本体）

### 2-1. `frontend/src/utils/cashBalanceStrip.ts`（新規）

```ts
export type CarryStatus = 'ok' | 'gapped' | 'none' | 'unknown-date';

export type BalanceStrip =
  | { kind: 'range'; net: number }              // 期間表示: 「期間純増減」
  | { kind: 'tracked'; carry: CarryStatus; carryDate: string | null;
      opening: number; expected: number }       // 「金庫にあるはず」
  | { kind: 'no-baseline'; opening: 0; net: number;
      countedToday: number | null; closedAt: string | null };  // 「本日の現金の動き（増減）」

export function deriveBalanceStrip(
  summary: DailyCashSummary | null,
  isRangeMode: boolean
): BalanceStrip | null;
```

規則（この順に評価する）:

1. `summary == null` → `null`（描画しない）。
2. `isRangeMode` → `{ kind: 'range', net: expectedRemaining }`。
   期間の `getRangeSummary`（`CashManagementService.java:430-456`）は `openingBalance` も `openingBalanceDate` も `cashCount` も返さない。**期間モードで基準判定を絶対にしない**こと。
3. `hasCarryDate = typeof summary.openingBalanceDate === 'string' && summary.openingBalanceDate !== ''`
   `opening = summary.openingBalance ?? 0`
4. `!hasCarryDate && opening === 0` → `kind: 'no-baseline'`。
   `countedToday` / `closedAt` は `summary.cashCount` から（初回点鈔当日の表示用）。
5. それ以外 → `kind: 'tracked'`。
   `carry = !hasCarryDate ? 'unknown-date' : summary.prevCloseWarning ? 'gapped' : 'ok'`

**なぜ「文字列が入っているか」で見るのか**: `null` と `undefined` の区別に依存させないため（訂正2）。加えて `opening === 0` を併用することで、万一フィールドだけ欠落しても `openingBalance` に金額が乗っていれば `tracked` に倒れ、**画面上の足し算が合わなくなること（繰越セル ¥0 なのに右端に繰越込みの額が出る）を構造的に防ぐ**。
判定を誤る方向も選んである: 迷ったら `no-baseline` 側（＝数字は出すが「残高」と名乗らない）。逆向きの誤り（本当は基準が無いのに「金庫にあるはず」と名乗る）だけは起こさない。

`kind: 'no-baseline'` は 5 項の内訳セルの描画には**一切影響しない**（繰越 ¥0 も含めて全項を常に出す）。影響するのは右端の**呼び名**と補足文と CTA だけ。

### 2-2. `frontend/src/utils/cashDayStatus.ts`（新規）

```ts
export type CashDayStatus =
  | { kind: 'range' }
  | { kind: 'open' }                                     // 未締め
  | { kind: 'closed-stale'; closedAt: string; savedExpected: number; currentExpected: number }
  | { kind: 'closed'; closedAt: string; closedBy: string;
      counted: number; expected: number; difference: number | null };  // null = 基準日で差額なし

export function deriveDayStatus(summary, isRangeMode, strip): CashDayStatus | null;

export interface NextAction { id: string; label: string; target: 'deposit'|'expense'|'settlement' }
export function buildNextActions(summary, strip, status): NextAction[];
```

- 評価順は既存 `DifferenceWarning`（`:517-585`）と同じく **stale を先**。`cashCount.expectedTotal !== summary.expectedRemaining` で stale。
- `closed` の `difference` は `strip.kind === 'no-baseline'` のとき **`null`**（＝初回点鈔当日は差額を出さない）。それ以外は `cashCount.difference`。
- `buildNextActions` の候補（最大 2 件表示 + 「他 N 件」）:
  | 条件 | ラベル | 遷移先 |
  |---|---|---|
  | `strip.kind==='no-baseline'` かつ `!cashCount` | 繰越の基準がありません。今夜の点鈔で作れます | settlement |
  | `totalDeposits === 0`（単日のみ） | 朝の入金が1件も記録されていません | deposit |
  | `prevCloseWarning` あり | 前日の締めが済んでいません | settlement |
  | `status.kind==='closed-stale'` | 締めた後に伝票が変わりました。点鈔をやり直してください | settlement |
  | `status.kind==='open'` | 夕の点鈔がまだです | settlement |
- **`totalDeposits === 0` はヒューリスティック**。数字の出し方には一切影響させず、ヒントの表示だけに使う（残高の名前は 2-1 の規則だけで決まる）。

### 2-3. `frontend/src/utils/cashManualEntries.ts`（新規 / Phase 2）

```ts
export type ManualEntry =
  | { kind:'deposit'; id:number; time:string; direction:'in';  amount:number; label:string; sub:string; raw:CashDeposit }
  | { kind:'expense'; id:number; time:string; direction:'out'; amount:number; label:string; sub:string; raw:CashExpense };

export function mergeManualEntries(deposits: CashDeposit[], expenses: CashExpense[]): ManualEntry[];
export function manualTotals(entries: ManualEntry[]): { in: number; out: number };
```
時刻昇順。同時刻は 入金→費用 の順（符号が混ざる列で並びが揺れないように固定）。`label` は入金なら `DEPOSIT_TYPES` のラベル、費用ならカテゴリ名。`sub` は入金なら `describeCounts()`（`denominations.ts:97-111`）の束内訳。

---

## 3. 変更するファイルと、その中の何を

### Phase 1

| ファイル | 変更 |
|---|---|
| `frontend/src/utils/cashBalanceStrip.ts` | **新規**（2-1） |
| `frontend/src/utils/cashBalanceStrip.test.ts` | **新規** |
| `frontend/src/utils/cashDayStatus.ts` | **新規**（2-2） |
| `frontend/src/utils/cashDayStatus.test.ts` | **新規** |
| `frontend/src/components/cash/BalanceFormulaStrip.tsx` | **新規**。`deriveBalanceStrip` の結果と 5 項の内訳を描画。既存トークン（`bg-surface-card` / `text-content` / `accent-red` / `accent-amber` / `accent-purple` / `border-line`）のみ使用。`onGo(target)` を props で受ける |
| `frontend/src/components/cash/DayStatusBar.tsx` | **新規**。`deriveDayStatus` + `buildNextActions` を描画 |
| `frontend/src/pages/CashManagementPage.tsx` | 下表 |

`CashManagementPage.tsx` の具体的な手当て:

| 行 | 現状 | 変更 |
|---|---|---|
| 1-46 | import 群 | `deriveBalanceStrip` / `deriveDayStatus` / `buildNextActions` / 新 2 コンポーネントを追加 |
| `354-513` `SummaryCards` | KPI 4枚 grid（`457`）＋ 買掛金行（`477-483`）＋ 補助統計 4枚（`485-510`） | KPI 4枚と買掛金行を **削除**し `<BalanceFormulaStrip>` に置換。補助統計 4枚は `<details>` に入れて既定で畳む（**計算式・口径は一切触らない**。平均単価が `totalSlipPayments / ledger.length`（`356`）で隣と口径が違う件も今回は直さず畳むだけ — 口径変更は別件） |
| `680-686` `LedgerTabProps` | — | `onGo: (t:'deposit'\|'expense'\|'settlement') => void` を追加 |
| `810-813` `LedgerTab` return 冒頭 | `<SummaryCards>` から始まる | 先頭に `<DayStatusBar … onGo={onGo} />` を挿入。`SummaryCards` に `onGo` を渡す |
| `814-831` 前日未締め赤バー | 単日モードのみ表示 | **そのまま維持**（帯の繰越セル amber と二重に出るが、バーは文面が長く、消すと可視性の純損失になる） |
| `832` `DifferenceWarning` | 差額≠0 と stale のみ | **そのまま維持**（差額 0 の日の「締めた」表示は DayStatusBar が担う。`550` の `difference === 0 → return null` は触らない） |
| `1122-1160` 担当者別集計 | 常時表示 | `<details>`「▸ 詳細」に格納（**削除しない** — 差額が出た日に誰に聞くかの情報） |
| `1163-1324` 費用一覧 | 現状のまま | 変更なし。ただし帯の [＋費用] から `id="cash-expense-card"` へ `scrollIntoView` + `setShowExpenseForm(true)` できるよう、カード div に id と、フォーム開閉を外から起こす仕組み（`LedgerTab` 内の既存 `showExpenseForm` state を `onGo('expense')` で立てる）を追加 |
| `176-291` `SettlementConfirmButton` | 差額行 `255-260` / 締め済み文言 `261-265` | props に `noBaseline: boolean` を追加。true のとき差額行を `—` にし、「本日が最初の点鈔です。この実測が明日からの繰越の基準になります。差額は出しません（比べる相手の繰越がまだ無いため）」を出す。**既存の「取り消せません」「既に確定済みです」文言、`targetDate !== todayStr()` の過去日警告（`245-249`）、`WriteBlockedBanner`（`208`）はすべて残す** |
| `1745-1806` 精算タブ 対照結果 | 前日繰越 `1754` は `openingBalance ?? 0` | 前日繰越行に **`openingBalanceDate` を併記**（「6/6 の実測」）。`no-baseline` のときは「実測記録なし（本日が基準日）」。差額ブロック（`1781-1804`）は `no-baseline` のとき `—` + 基準日の説明に差し替え |
| `1809-1829` | `SettlementConfirmButton` 呼び出し | `noBaseline` を渡す |
| `2461-2500` タブ本体 | — | `LedgerTab` に `onGo` を渡す。`onGo` は `'deposit'|'settlement'` で `setActiveTab`、`'expense'` は `activeTab` を `ledger` のままスクロール |

Phase 1 で**触らない**もの: タブ構成、`loadAll`、全書込ハンドラ、全削除モーダル、`DepositTab` 本体、出納帳テーブル、`cashWriteGuard.ts`、後端。

### Phase 2

| ファイル | 変更 |
|---|---|
| `frontend/src/utils/cashManualEntries.ts` + `.test.ts` | 新規（2-3） |
| `frontend/src/components/cash/MorningSection.tsx` | 新規。`DepositTab`（`1345-1650`）の入金フォームのうち **OPENING** 用と、当日の OPENING 一覧 |
| `frontend/src/components/cash/DaytimeSection.tsx` | 新規。左＝伝票テーブル（`835-1119` をそのまま移設）、右＝手入力タイムライン（`mergeManualEntries`）＋ ＋入金/＋費用 |
| `frontend/src/components/cash/EveningSection.tsx` | 新規。`SettlementTab`（`1668-1833`）を折りたたみに包んで移設 |
| `frontend/src/components/cash/MobileActionBar.tsx` | 新規。`fixed bottom-0` + `env(safe-area-inset-bottom)`、`md:hidden`。3 ボタン各 `min-h-[44px]` |
| `CashManagementPage.tsx` | タブバー（`2439-2457`）と `TABS`（`51-55`）を削除。`CashWriteGuardContext.Provider`（`2461`）は**残したまま**中身をセクション 3 つに差し替え。モーダル群（`2503-3010`）はノータッチ |
| `DepositTab` 束入力グリッド `1459-1503` | 親の `overflow-hidden` を `overflow-x-auto` に。固定幅（`w-20/w-16/w-14/w-16/w-10`）合計 ≈370px + 小計で 375px から溢れている実バグの修正 |
| 出納帳テーブル操作列 `992-1012` / `1064-1084` | `text-xs` のテキストリンク（記帳取消 / 削除）を `min-h-[44px] min-w-[44px]` のボタンに。`stopPropagation` は維持 |
| 入金・費用の「削除」リンク `1293` / `1616` | `isAdmin` で `disabled + title`（後端は `@RequireRole("ADMIN")`、Controller `85/132/143/182`）。**現状は非 ADMIN にも押せて 403 になる** |

### Phase 3
`frontend/src/pages/CashPeriodPage.tsx`（または同ページ内の別ビュー）へ期間集計を分離。一日一枚から「別の日 / 期間 ▾ → 期間で集計する」で遷移。期間ビューでは `M6` 書込ガードにより全書込ボタンが disabled になる現状を、そもそもボタンを置かない形にする。

---

## 4. 既存の安全機構 — 1つも落とさないことの確認

| # | 機構 | 現在地 | Phase 1 後 | Phase 2 後 |
|---|---|---|---|---|
| 1 | **伝票の二段階削除**（第1段 `slipApi.delete` → 第2段 `permanentDelete`、第2段失敗時 `toast.warning`、`finally` で `loadAll`） | `executeDeleteSlip` `2110-2139` | **無変更**（ハンドラは親、タブ外） | **無変更**。セクション化してもハンドラは親のまま |
| 2 | **削除前の確認モーダル 4種**（記帳取消 `2743-2814` / 伝票完全削除 `2817-2882` / 入金削除 `2885-2947` / 費用削除 `2950-3010`）と「押す＝state を立てるだけ」パターン（`2026-2029`/`2069-2072`/`2085-2088`/`2106-2108`） | ページ末尾に平置き | **無変更** | **無変更**（`2503-3010` はタブ分岐の外にあり、レイアウト差し替えの影響を受けない） |
| 3 | 上記モーダルの「何が変わるか」明記（例: 入金削除「この日の理論残高が {金額} 下がります」`2924`） | 同上 | **無変更** | **無変更** |
| 4 | **前日未締め警告 — 画面バー** | `814-831`（単日のみ） | **無変更で残す** + 帯の繰越セルにも amber で反映（追加であって置換ではない） | 同左。sticky 帯の直下に置く |
| 5 | **前日未締め警告 — 精算確定時の確認** `window.confirm`（`2156-2162`） | `handleSaveCashCount` | **無変更** | Phase 2 で `SettlementConfirmButton` の確認モーダル本文に統合（`window.confirm` を消すのは**文面を移設した後**。チェックは削らない） |
| 6 | **精算確定前の確認モーダル**（対象日 / 過去日警告 / 実数 / 理論 / 差額 / 「取り消せません」/「既に確定済みです」） | `176-291` | props `noBaseline` 追加のみ。**既存 6 要素すべて維持**。差額行だけ基準日に限り `—` | 全画面シート化しても同一コンポーネントを使う |
| 7 | **締め後 stale 検知** | `DifferenceWarning` `520-548` | **無変更** + ステータス帯にも `closed-stale` として昇格 | 同左 |
| 8 | **M6 書込ガード**（`resolveCashWriteTarget` / `CashWriteGuardContext` / `WriteGuarded` / `WriteBlockedBanner` / 送信直前の二重ガード `2003-2006`・`2049-2052`・`2150-2153`） | `cashWriteGuard.ts` + `2461` Provider | **無変更** | Provider をセクション全体に掛け替えるだけ。**純関数もテストもそのまま** |
| 9 | Escape キーで閉じる（`2203-2212` の優先順、`197-204`） | 親 | **無変更** | **無変更** |
| 10 | 削除系 API の `@RequireRole("ADMIN")` + `cash_audit_log`（V22） | 後端 | **無変更** | 後端無変更。フロント側で非 ADMIN のリンクを disabled にして 403 を事前に見せる（強化） |
| 11 | 「締め済み日の編集ブロック」 | **存在しない**（§0 訂正1） | 新設しない | 確認ダイアログのみ追加。**ガードとは呼ばない**（別端末からは素通り） |

**朝に点鈔してしまう事故について**: 落選案 2 の致命傷（朝の点鈔を主役 CTA に置くと、夕方の上書きを忘れた瞬間に翌日の繰越が朝の金額になり、当日1日分が式から消える）は、本計画では次の 2 点で塞ぐ。
- CTA の文言を **「点鈔して基準をつくる」→ 夕セクション/精算タブへ誘導**とし、朝にやる特別操作として設計しない。
- 万一朝に締めた場合、その後の伝票・費用で `cashCount.expectedTotal !== expectedRemaining` になるため、**既存の stale 検知（`520-548`）が必ず発火**し、ステータス帯が「締めた後に伝票が変わりました。点鈔をやり直してください」を出し続ける。新規機構ではなく既存機構が効く。

---

## 5. テスト

現状のフロントテストは **すべて `src/utils/*.test.ts` の純関数テスト**。`jsdom` も `@testing-library` も入っておらず、制約により**新規ライブラリは追加しない**。したがって「判定」はすべて純関数に押し出し、そこを厚く守る。描画は手動確認とする（正直に、そう書く）。

### 追加するテスト

**`src/utils/cashBalanceStrip.test.ts`（新規・約 16 例）**

| # | 入力 | 期待 |
|---|---|---|
| 1 | `summary = null` | `null` |
| 2 | `isRangeMode = true`（`openingBalance` キー無し） | `kind:'range'`。**基準判定に入らない** |
| 3 | `isRangeMode = true` かつ `openingBalanceDate` が偶然あっても | `kind:'range'` |
| 4 | `openingBalanceDate` **キー自体が無い**（Jackson non_null の実際の姿）+ `openingBalance` 無し | `kind:'no-baseline'` |
| 5 | `openingBalanceDate: null`（明示 null が来た場合） | `kind:'no-baseline'`（#4 と同じ結果） |
| 6 | `openingBalanceDate: ''` | `kind:'no-baseline'` |
| 7 | `openingBalanceDate:'2026-06-06'`, `openingBalance:1240000`, `prevCloseWarning` 無し | `kind:'tracked'`, `carry:'ok'`, `carryDate:'2026-06-06'` |
| 8 | 同上 + `prevCloseWarning` あり | `carry:'gapped'` |
| 9 | `openingBalanceDate` 欠落 だが `openingBalance: 1240000` | `kind:'tracked'`, `carry:'unknown-date'`（**画面の足し算が壊れない側に倒す**） |
| 10 | 実データ 2026-06-07 一式 | `kind:'no-baseline'`, `net: -5566809` |
| 11 | #10 + `cashCount`（counted 1,864,700 / closedAt 18:42） | `countedToday: 1864700`, `closedAt` セット |
| 12 | 締め済みで `openingBalance: 0` かつ `openingBalanceDate:'2026-06-06'`（実測 ¥0 で正当に締めた日） | `kind:'tracked'`（**`openingBalance === 0` 単独で基準無しと判定しない**） |
| 13-16 | 各項が `undefined`（`totalCashSlipPayments` / `totalCashPayablePayments` の旧後端欠落） | 既存フォールバック（`?? totalSlipPayments` / `?? 0`）どおり。**NaN を作らない** |

**`src/utils/cashDayStatus.test.ts`（新規・約 12 例）**

- 期間モード → `kind:'range'`（締め状態を出さない）
- `cashCount` 無し → `'open'`
- `cashCount` あり・差額 0 → `'closed'`, `difference: 0`（**現状はここが画面に何も出ない = 不満④の穴**）
- `cashCount` あり・差額 −3000 → `'closed'`, `difference: -3000`
- `expectedTotal !== expectedRemaining` → `'closed-stale'`（差額 0 でも stale を優先）
- `strip.kind==='no-baseline'` かつ `cashCount` あり → `'closed'`, **`difference: null`**（初回点鈔当日）
- `buildNextActions`: 入金 0 件 / 基準なし / prevCloseWarning / stale / 未締め の各組合せで順序と最大 2 件

**`src/utils/cashManualEntries.test.ts`（Phase 2・約 10 例）**
時刻昇順、同時刻の入金→費用固定、`direction` の符号、`manualTotals` の in/out 分離、空配列、`describeCounts` 由来の `sub`。

### 既存テスト
`cashWriteGuard.test.ts` / `denominations.test.ts` は**無変更で通ること**が回帰条件。

### 検証コマンド（各 Phase の完了条件）
```bash
cd .../frontend
npm run test        # 既存 301 例 + 新規（Phase1 ≈ +28、Phase2 ≈ +10）が全通過
npm run lint        # 0 error（CI 門禁）
npm run build       # tsc -b が通ること
```

### 手動確認（自動化できない部分。ここは「テスト済み」と言わない）
本地 dev（生産ミラーデータ）で以下 5 ケース:
1. 2026-06-07（締め記録なし）→ 右端が「本日の現金の動き（増減）−¥5,566,809」で、**赤い「残高」ではない**
2. その日に点鈔確定 → 差額が `—` になり、「本日が最初の点鈔です」が出る
3. 翌日を表示 → 右端が「金庫にあるはず」に変わり、繰越セルに前日の日付が出る
4. 期間モード（今月）→ `kind:'range'`。基準判定に入らず、書込ボタンは従来どおり全部 disabled + 理由バー
5. 375px 幅 → 式が縦 5 行、横スクロールなし

---

## 6. 段階

### Phase 1 — 「一番効く1つ」だけ。単独デプロイ可
**やること**: 締めステータス帯 + 理論残高の式の帯 で KPI 4枚を置き換える。補助統計と担当者別集計を畳む。初回点鈔当日の差額を抑止する。
**やらないこと**: タブ廃止、レイアウト再構成、`loadAll` まわり、モバイル固定バー、削除・確認モーダル、後端。

- 差分規模: 新規 4 ファイル（≈320 行）+ `CashManagementPage.tsx` 内 ≈180 行の置換。3013 行の再構成は**しない**。
- なぜ単独で出せるか: タブ・ハンドラ・モーダル・書込ガードに触らないので、壊れる面が「出納帳タブの上半分」に閉じる。ロールバックはこのコミットの revert だけで済む。
- 受け入れ基準:
  1. 2026-06-07 を開いて **「残高 −¥5,566,809」という表示が画面のどこにも無い**こと
  2. 同日、5 項の内訳（繰越/入金/現金伝票/費用/買掛金）が全部見えていて、−¥5,566,809 が「本日の現金の動き（増減）」として小さく出ていること
  3. 差額 0 で締めた日に「✓ HH:MM に締め済み」が画面上部に出ること（現状は何も出ない）
  4. 期間モードで「金庫にあるはず」を名乗らないこと
  5. `npm run test` / `lint` / `build` が通ること

### Phase 2 — 一日一枚（朝 → 日中 → 夕）
- タブ廃止、5 コンポーネントへの分割、手入力タイムライン、＋ボタンの常駐、モバイル固定バー。
- **必須の付帯実装（これが無ければ Phase 2 は出さない）**:
  - **スクロール位置の保全**: 書込ハンドラは全て最後に `loadAll()`（`2019/2036/2063/2079/2100/2137/2175`）を呼び、1 画面化するとフォーム位置が飛ぶ → 二重登録の道になる。送信前に `window.scrollY` を保存し、`loading` が落ちた後に復元。加えて **送信中はボタンを disabled**（多重 POST 防止）、追加直後の 1 件を手入力リストで 3 秒ハイライト（「入ったか分からない」を消す）。
  - **方向の視覚差**: 入金 = emerald + ⬇「金庫に入れる」、費用 = amber + ⬆「金庫から出す」。両ボタンは同じ行に並べず、開いたフォームの見出しでも方向を反復。EXPENSE_FUND は「経費補充 — 税理士の経費一覧の借方に載ります」を選択時に常時表示。
  - **連続入力の 5 秒 toast 取消は採用しない**（落選案 3 の準致命項）。削除は従来どおり確認モーダル経由。
  - 束入力グリッドの 375px 溢れ修正、操作リンクの 44px 化、入金/費用の削除リンクの `isAdmin` disabled。
- 受け入れ基準: Phase 1 の 5 項に加えて、(6) 費用 1 件の追加でスクロール位置が動かない、(7) 375px で束入力の小計が切れない、(8) 既存モーダル 5 種と Escape 優先順が全部生きている。

### Phase 3 — 期間集計の分離 + 後端の任意強化
- 期間モードを一日一枚から降ろし、集計専用ビューへ。日次側と期間側で「残高」の意味が二重に保守される状態を解消する。
- 後端の任意強化（§7）。

---

## 7. 後端 API 変更

### Phase 1 / 2 では **不要**。

必要な信号はすべて `GET /cash/summary` の既存戻り値に揃っている:
`openingBalance` / `openingBalanceDate`（`CashManagementService.java:636-638`）/ `prevCloseWarning`（`:641-643`）/ `expectedRemaining` / `cashCount` / `totalCashSlipPayments` / `totalCashPayablePayments`。`types.ts:642-660` に型も既にある。**`openingBalanceDate` は後端が返しているのに画面から参照ゼロ**という状態を解消するだけ。

### 将来やるなら（Phase 3 の任意項目）と、その代替案

| # | 変更案 | 理由 | 採用中の代替案 |
|---|---|---|---|
| A | `summary.put("hasOpeningBaseline", prevCount != null)` を追加（boolean は non_null で消えない） | `default-property-inclusion=non_null` により `openingBalanceDate` は「基準なし」と「旧後端」の区別が付かない | **フロントで文字列有無 + `openingBalance` 併用で判定**（§2-1）。誤判定は「数字は出すが残高と名乗らない」側にしか倒れないので無害。**Phase 1 は後端に触らない** |
| B | 初回点鈔の `difference` を保存しない / フラグを立てる | `saveCashCount`（`:692-740`）はサーバ側で `difference = counted − expected` を再計算するため、繰越の基準が無い日は DB に +5,566,809 級の意味のない差額が残る | **表示側で抑止のみ**。DB には値が残る = **既知の傷として受け入れる**（画面上は一切「差額」と呼ばない）。日次帳票や税理士 CSV はこの列を使っていないことを確認済みなら実害なし — 使っている場合は A/B をまとめて Phase 3 で入れる |
| C | 買掛金現金支払の**明細行**を返す | 式の「− 買掛金現金」セルに件数やドリルダウンを付けたい | **付けない**。`summary` は合計 `totalCashPayablePayments` しか返さず、`/cash` 系に行データが無い。**件数を推測で出さない**（合わない数字を作るのは、直そうとしている壊れ方そのもの）。セルは金額 + 「理論残高から控除」だけ |
| D | 締め済み日の書込ブロック | §0 訂正1 | **やらない**。UI の確認ダイアログはガードではないと明記して出す |

---

## 8. この計画で**直らない**もの（正直な申告）

1. **入金を記録しない限り、繰越が繋がった日でも右端は赤い大きな数字になる**。繰越 ¥1,240,000 ＋入金 ¥0 −現金伝票 ¥5,512,300 なら「金庫にあるはず −¥4,326,809」。これは**ウソではなく、記録が足りていない事実の正しい表示**。式の帯は「入金 ¥0 / 0 件」を結果の左に並べるので原因は読めるが、数字が赤いこと自体は入金を記録する運用が始まるまで直らない。Phase 2 の常駐 [＋入金] がその主力。
2. **締め済み日への追記は止まらない**（§0 訂正1）。ステータス帯に「✓ 締め済み」を大きく出すぶん矛盾は目立つようになる。緩和は既存 stale 検知の昇格のみ。
3. **描画層の自動テストが無い**。判定は純関数で守るが、レイアウト・sticky・固定バー・モーダルの生存は手動確認に依存する。Phase 2 は Phase 1 と別デプロイにして、リスクを 1 回ずつに分ける。
4. **平均単価の口径ズレ**（`356` の分子が非現金込み）は今回**直さず畳むだけ**。口径変更は別件として切り出す。
5. Phase 3 まで、期間集計は日次と同じ画面に同居する。期間側の「期間純増減」表示（`429-432`）は既に正直な名前なので、この間も嘘はつかない。