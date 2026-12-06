---
paths:
  - "**/excel/vba/**"
  - "**/*.xlsm"
  - "**/vba-analysis.md"
  - "**/system-diagrams.md"
---
# VBA / Excel 源码（excel/vba/ や xlsm を読むと自動装载）

> **範囲凍結**: App と Excel/VBA の開発は停止、Web だけを作る。ここは読むための知識。

- **`excel/最新伝票印刷 .xlsm`**（名前に空白あり・15.6MB）が本番稼働中の Excel 本体。2026-08-11 に初めて git へ（それまで 1 度も追跡されておらず、このマシンが壊れたら復元できない状態だった）。⚠️ 大王いわく**これは最新版ではない**（更新日時 2026-07-26）。VBA 同期は今日も毎日 50〜90 件通っており運用は現役なので、実際に使われている版はこれより新しい可能性がある
- **`excel/vba/`** は本番稼働中の xlsm からの書き出し（114 モジュール: .bas 34 / .cls 69 / .frm 11、**UTF-8**）。Slack 通知は `SendEmail.bas` の `SendSlackMessage`
  - ⚠️ **読むための写し**。Excel へ戻すのは xlsm 側の仕事で、このフォルダから import しない。encoding は Excel の動作に影響しない
  - ⚠️ `.frx`（フォームのバイナリ資源）は含まれない —— この書き出し方式では取り出せない
  - ⚠️ workbook は VBA 工程の codepage が **936（簡体字）と記録されているが実体は混在** —— 同じモジュール内に日本語（cp932）と中国語（cp936）が同居する。書き出しは**行単位**でどちらか読めるほうを選んでいる（モジュール単位で選ぶと必ず片方が壊れる）
  - 2026-08-08 より前は cp932 のままで Mac では文字化けして読めず、**旧コードを読み違えて設計判断を誤ったことがある**
- 分割前の旧モジュール群（`excel/vba_before_refactor/` `Print3VBA/` `Print3VBA_backup/` `vba_sjis/`）は 2026-08-11 に作業区から整理した（同じものの 4 重コピー）。git の履歴には残っている：`git log --all -- excel/vba_before_refactor/` から辿って `git checkout <sha> -- <path>`
- `VBA-MODULE-GUIDE.md` / `VBA-SETUP-GUIDE.md` は現在の作業区に**無い**（`git log --all -- excel/vba/VBA-MODULE-GUIDE.md` で履歴から取れる）

## 主要モジュール
- **`modSlipData.bas`** — 核心業務: 伝票保存/読込、客户登録、伝票番号±（旧 `Module1.bas` 相当。`AutoSaveWorkbook` のみ `modUtils.bas` へ）。客户搜索は `modSearch.bas`、商品選択 UI は `modUI.bas`、データ清空は `modFormClear.bas`
- **`modPrint.bas`** — 印刷流程（`PrintSheetWithConfirmation()` → `PrintWithWhiteBackground()`。v3.3: `GetSlipSheet()` 化）
- **`Sheet7.cls`** — 伝票入力の核心イベントエンジン（v3.3: `Me` で硬編碼参照を置換）
- **`modDust.bas`** — ダスト率核心庫（v3.3: 通用化、Worksheet 引数）
- **`modSlipSheet.bas`** — v3.3: Sheet 複製補助（`GetSlipSheet()`, `FindCB()`, `IsSlipSheet()`）/ **`modDuplicateSheet.bas`** — 一键複製 Printer7 宏
- **`SyncToWeb.bas`** — v3.2: Excel↔Web 双向同期（日付だけ送り、時刻は後端が埋める。遅れて再送した伝票は取引時刻がずれる）
- **`modNotify.bas`** — メール（Gmail SMTP）+ LINE 通知（旧名 `SendEmail.bas`）。**Excel の通知は Web API を通らない**：同期が全滅した日でも Slack/メールには伝票の中身が飛んでいて、そこが唯一の控え
- **`modExternal.bas`** — WordPress 価格同期（`GetLatestToken()` / `UploadPricesToWordPress()`、旧 `UploadPrices.bas`。不迁移）+ 銅価取得 `GetCopperPrice()`（JX金属サイト、旧 `GetCooperPrice.bas`）

## VBA v3.3 改造要点（2026-03-21）
- 全 77 処の `Sheet7` 硬編碼参照 → `GetSlipSheet()`（ActiveSheet 感知）
- CheckBox 参照 → `FindCB(ws, "CB_xxx")`（AlternativeText で識別、Sheet 複製後も失効しない）
- 計算関数 → Worksheet 引数の通用版、旧版は後方互換 wrapper として保留
- Printer7 を複製しても印刷・自動計算・保存・通知が全部動く

完整功能分析は `excel/vba-analysis.md`、工程図は `excel/system-diagrams.md`。
