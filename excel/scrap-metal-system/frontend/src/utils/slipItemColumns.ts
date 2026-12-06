/**
 * 品目明細テーブル（SlipForm デスクトップ表）の列幅契約。
 *
 * 背景: この表は長らく auto layout（table-fixed 無し）で、thead の w-* は
 * 「参考値」でしかなかった。ブラウザが max-content で幅を再配分するため、
 * 長い表頭と flex 入力を持つダスト列が余剰幅を吸い、数字列は圧縮されて
 * 「8888 が 888 に見える」「¥1,422,080 が ¥1,422 に切れる」が起きていた。
 *
 * 対策は 3 点セット:
 *  1. table-fixed — 列幅はここで決めた値で固定し、内容に左右されない
 *  2. padding 恒定 — 値の有無で pr が動くと数字の残り幅が変わる。
 *     重量欄の釦は単位の帯を共有し、単価・金額は釦用の帯を別に確保する。
 *  3. min-width 底線 — これ未満の視口では容器の overflow-x-auto に逃がす
 *     （黙って数字を切り捨てるより、スクロールで全桁見えるほうがまし）
 *
 * このファイルは「幅の予算書」。SlipForm.tsx の th の w-* を変えるときは
 * 必ずここも同時に変える — テストが予算超過を検知する。
 */

export interface SlipItemColumnDef {
  id: string;
  label: string;
  /**
   * Tailwind の幅クラス。**全列が固定**。
   *
   * ⚠️ かつて品名だけ null（弾性列）で、`table-fixed` の余剰を**全部**受けていた。
   * その結果 1440 の画面で品名が 459px（全角32文字ぶん）を占め、実在する最長品名
   * 「タイヤ小（15インチ以下）」= 全角12文字（192px）の 2.4 倍を空けていた。
   * 数字列は固定値のままなので相対的に痩せて見え、実際どの列も余裕 5.5〜8.5px しか無かった
   * （大王の指摘 2026-08-08:「品名这个输入框留的太长了…后面的其它输入框的长度都被压缩了」）。
   *
   * 全列を固定にすると `table-fixed` は**余剰を比例配分**するので、画面が広いほど
   * 全列が一緒に太る。品名だけが独り占めする形にはならない。
   */
  widthClass: string | null;
  /** widthClass のピクセル値（w-8=32, w-24=96, w-28=112, w-36=144, w-40=160） */
  widthPx: number | null;
  /**
   * この列に入る現実的な最大表示（例: 総重量 "99999.9"）。
   * テストが「幅からセル/入力の padding を引いた残りに収まるか」を検算する。
   */
  maxContent: string;
  /** 入力のpadding、固定の兄弟要素、明記した枠の幅（td の px-1=8px は別勘定） */
  innerPaddingPx: number;
  /**
   * 実行時に<b>実際の表示値ぶん動的に広がる</b>列（{@link fitFinancialColumnWidths}）。
   * 静的な幅予算の検算では、この列だけは基礎幅ではなく動的に広げた後の幅で見る —
   * さもないと「基礎幅では入らないが実行時には必ず広がる」列を永久に赤にしてしまう。
   */
  growsToFit?: boolean;
}

/** 読みやすい 16px 字の幅を確保するため、td は px-1（左右 4px ずつ）。 */
export const CELL_PADDING_PX = 8;

/** kg/％ 接尾辞（text-xs + right-1.5）のための入力内予約 = pr-6 */
const SUFFIX_RESERVE_PX = 24;

/**
 * 16px system-ui の安全側文字幅。実ブラウザの最大桁チェックと対で使う。
 *
 * <p><b>数値は実測値</b>（2026-09-16、実ブラウザで `font-variant-numeric: tabular-nums` を
 * 効かせた状態で「同じ字を 20 個並べて 20 で割る」方法で採取）。
 * ⚠️ <b>字重ごとに違う</b> — 16px の数字幅は 400:9.766 / 500:9.984 / 600:10.211 / <b>700:10.430</b>。
 * この表で一番重いのは<b>金額欄の 700</b>なので、そこに合わせて標定する。
 * 600（他の数字欄）に合わせた 10.25 の版では、金額欄だけ模型が実物より短く、
 * 「モデルは必ず実測以上」と謳った断言が 700 では成立していなかった。</p>
 *
 * <p>⚠️ <b>数字を 9.5 に戻さないこと。</b> それが元の値だったが実測より 7% 短く、
 * 予算書の全ての桁数チェックが<b>通るはずのない列を通していた</b>
 * （例: 単価の `¥-99,999.99` は 95px と算出されるが実際は 99.01px 要る）。
 * 尺が短いと、門番は緑のまま「切れていない」と言い続ける。</p>
 */
export function contentWidthPx(s: string): number {
  let w = 0;
  for (const ch of s) {
    if (ch >= '0' && ch <= '9') w += 10.5;
    else if (ch === '.' || ch === ',') w += 5.15;
    else if (ch === '¥') w += 10.5;
    else if (ch === '-') w += 7.6;
    else if (ch.charCodeAt(0) > 0x7f) w += 16.05;
    else w += 9.25;
  }
  return w;
}

export const SLIP_ITEM_COLUMNS: SlipItemColumnDef[] = [
  { id: 'rowNo', label: '#', widthClass: 'w-8', widthPx: 32, maxContent: '7', innerPaddingPx: 0 },
  // Clear owns a separate 24px target + 6px margins; never overlap the name or unit.
  // 300 → 316（2026-11-08 実測）: 枠2 + 入力 px-1 8 + 消去釦 24+余白6 + 単位札 20+2 + 一覧釦 40+余白4 = 106。
  // ⚠️ 10-06 に一覧釦を 28 → 40×40（＋右 4）にしたとき、この予算が 28 のままだった（16px の食い違い）。
  //    そのため最長の品名が 1366 幅の 16px で 15px・1280 幅の 14px で 15px 切れていた。尺の上の必要は 8 + 106 + 197.55 = 311.55。
  //    ただし実物の字（ヒラギノ角ゴ semibold 16px）は 198.78 で尺より 1.2px 太く、312 だと最狭で 1px 切れる（1100 幅 13px で 2px 実測）。
  //    Windows の字（游ゴシック／メイリオ）はここで測れないので 4px の余裕を持たせて 316。
  { id: 'productName', label: '品名', widthClass: 'w-[316px]', widthPx: 316, maxContent: 'タイヤ小（15インチ以下）', innerPaddingPx: 2 + 8 + 30 + 22 + 44 },
  // 総重量/皮重: 現実最大 5 桁 + 小数 1 位。px-2(8) + pr-6(kg 接尾)
  { id: 'grossWeight', label: '総重量', widthClass: 'w-28', widthPx: 112, maxContent: '99999.9', innerPaddingPx: 8 + SUFFIX_RESERVE_PX + 2 },
  { id: 'emptyWeight', label: '皮重', widthClass: 'w-28', widthPx: 112, maxContent: '99999.9', innerPaddingPx: 8 + SUFFIX_RESERVE_PX + 2 },
  // ダスト: 率76 + gap4 + 共有クリア24 + kg入力(pl-1 4 + pr-6 の kg 接尾 24 + 枠2)。
  // ⚠️ 10-09 に kg 接尾を足したとき入力の右余白が pr-7(28) になったが、この予算は「左右8」のまま
  //    だった（22px の食い違い）。そのため 1280 幅の 14px で '777.7' が 11px 切れていた（2026-11-08 実測）。
  // maxContent は本番の実績で決める: 1,978 行中 1,000kg 以上は 1 行だけ（最大 1227.5）・99.9% 点 497kg。
  // '99999.9' はダスト kg として現実に無く、これに合わせると列が 22px 太り 1366 幅の裁定（許容 12px）を破る。
  { id: 'dust', label: 'ダスト%→引kg', widthClass: 'w-[192px]', widthPx: 192, maxContent: '999.9', innerPaddingPx: 76 + 4 + 24 + 4 + SUFFIX_RESERVE_PX + 2 },
  // 余っていた 4px を返上（'999.9' に対し 96px は過大だった）。枠 2px も勘定に入れる
  { id: 'weightDeduction', label: '重量引', widthClass: 'w-[92px]', widthPx: 92, maxContent: '999.9', innerPaddingPx: 8 + SUFFIX_RESERVE_PX + 2 },
  // 正味: 表示専用 div px-2.5 両側 + kg 接尾（値文字列の一部）
  // 右寄せ表示なので左の余白は使われない。pl-1 pr-2.5 = 4+10 で、列を太らせずに 6px 返した
  // 112 → 110（2026-11-08）: 必要は 8 + 14 + 86.65 = 108.65。同じく 1280 幅の 14px のために 2px 返した
  { id: 'netWeight', label: '正味', widthClass: 'w-[110px]', widthPx: 110, maxContent: '99999.9kg', innerPaddingPx: 14 },
  // 逆算した小数単価・負額と、クリア釦の28pxを同時に確保する。
  { id: 'unitPrice', label: '単価', widthClass: 'w-[150px]', widthPx: 150, maxContent: '¥-99,999.99', innerPaddingPx: 8 + 28 + 2, growsToFit: true },
  // 金額: 8桁、桁区切り、負号。右28pxはクリア釦専用（数字に重ねない）。
  { id: 'amount', label: '金額', widthClass: 'w-40', widthPx: 160, maxContent: '¥-99,999,999', innerPaddingPx: 8 + 28 + 2, growsToFit: true },
  { id: 'clear', label: '', widthClass: 'w-8', widthPx: 32, maxContent: '', innerPaddingPx: 0 },
];

/**
 * テーブルの min-width（これ未満は overflow-x-auto に逃がす）。
 * 全列固定になったので、**固定列の合計そのもの**が底線になる。
 * これ未満に押し込むと table-fixed が全列を比例縮小し、数字が切れ始める —
 * 黙って切るよりスクロールさせる、というこの表の方針は変えていない。
 */
/*
 * ⚠️ 1288 → 1294（2026-09-16）。字幅の尺（contentWidthPx）を実測で校正したところ、
 * ダスト引 kg と 正味 の 2 列は<b>16px の時点で自分の maxContent を 3〜4px 収められていなかった</b>。
 * 旧い尺は数字を 9.5px（実測 10.2px）としていたため、この不足を 7% ぶん帳消しにして
 * 門番を緑のまま通していた。
 * 内訳: ダスト +6 / 単価 +6（16px の時点で 1.5px 足りず、growsToFit の免除で隠れていた）
 * / 正味は右寄せの左余白 6px を返上して据え置き / 品名 −4・重量引 −4（余っていたぶんを返上）
 * / 重量 3 列は入力枠 1px×2 を勘定に追加。
 * ⚠️ 差引 +4px は 1366px 幅で 4px の横スクロールになる。それでも広げるのは、
 * この表の方針が<b>「黙って切り捨てるより、スクロールで全桁見えるほうがまし」</b>だから。
 */
/*
 * ⚠️ 1294 → 1308（2026-11-08）。正味 −2（余っていたぶん）・品名 +16（300 → 316）。
 * 品名は 10-06 に一覧釦を 40×40＋右 4 にしたとき予算が 28 のままで、最長の品名が 16px でも 15px 切れていた。
 * 1366px 幅（容器 1284 実測）では 24px の横スクロールになるが、金額と行末の消去釦は右に留めてあるので
 * 横スクロール中も金額は見える（大王 11-08 問答卡「金額钉在右边」の連帯変更・裁定 {@link FONT_STEPS_DOWN}）。
 */
export const TABLE_MIN_WIDTH_PX = 1308;

/**
 * 明細の字号の段。**CSS の容器クエリと同じ値**でなければならない
 * （`slipItemColumns.test.ts` が index.css を読んで一致を強制する）。
 *
 * <p>しきい値の出どころ: 列幅は 16px 基準で組んであり、字を n 倍にすると
 * 必要幅も n 倍になる。`table-fixed` は余剰を比例配分するので、
 * <b>表が `TABLE_MIN_WIDTH_PX × n` まで広がれば全列が同時に足りる</b>。
 * 18px なら 1308×1.125 = 1472、20px なら 1635。容器がそれ以上あって初めて
 * 「広げても横スクロールが出ない」ので、そこを段の入口にする。</p>
 *
 * <p>⚠️ しきい値を下げると、その段で<b>金額以外の列</b>（総重量・ダスト引・品名）が
 * 静かに切れる。2026-09-16 に 1400/1520 で切っていた — 実データで
 * 総重量 `15536.0` が `15536.` に、ダスト引が 1 桁欠けた。</p>
 */
export const FONT_STEPS: readonly { minContainerPx: number; fontPx: number }[] = [
  { minContainerPx: 1472, fontPx: 18 },
  { minContainerPx: 1635, fontPx: 20 },
];

/**
 * 明細の字号の<b>下向き</b>の段。**CSS の容器クエリと同じ値**でなければならない
 * （`slipItemColumns.test.ts` が index.css を読んで一致を強制する）。
 *
 * <p>16px の予算は容器 1294px 要った（11-08 に 1288 へ）。1366px 幅（容器 1288）では 6px 足りなかったが、
 * 大王が「7px の横スクロールは飲む、切り捨てるほうが困る」と裁定したので
 * <b>16px は据え置く</b>（許容 12px ＝ 容器 1282 以上なら 16px のまま）。</p>
 *
 * <p>それより狭い所は<b>横スクロールを出さずに収まる最大の字号</b>を選ぶ。
 * 必要幅は `requiredTableWidth(f)`（列幅の合計）: 15px→1216 / 14px→1139 / 13px→1061。
 * よって 15px は容器 1216 以上、つまり 1215 以下なら 14px、1138 以下なら 13px。</p>
 *
 * <p>これが無いと 1280×720 で容器 1202 に対し表が 1294 になり、
 * <b>93px はみ出して金額列が切れる</b>（2026-09-17 実測）。
 * 13px を下限とし、それ未満の容器では横スクロールを受け入れる
 * （字をこれ以上小さくするほうが実務では危ない）。</p>
 */
/*
 * ⚠️ 2026-11-08 に段を引き直した。縮める段で固定部分（td の余白・kg の帯・消去釦）まで縮めていた式を
 * 直したので（{@link scaledColumnWidth}）、各段の必要幅が増えた: 15px→1244 / 14px→1198 / 13px→1151。
 * 旧い段（1216/1139/1061）は列を細く見積もっていたので、1100 幅で総重量が、1280 幅でダスト kg が切れていた。
 * ⚠️ 同日さらに品名を 316 に正した（予算が一覧釦の 40×40＋4 を 28 と数えていた）ので
 * 16px→1308 / 15px→1264 / 14px→1217 / 13px→1171。16px の許容は 12px → <b>24px</b>（容器 1284 以上は 16px）。
 * 1366 幅（容器 1284 実測）で 16px を保つための数で、横スクロール中も金額は右に留まって見える。
 * 1280 幅（容器 1199）は 13px になる（14px は 1217 要る）。
 */
export const FONT_STEPS_DOWN: readonly { maxContainerPx: number; fontPx: number }[] = [
  { maxContainerPx: 1283, fontPx: 15 },
  { maxContainerPx: 1263, fontPx: 14 },
  { maxContainerPx: 1216, fontPx: 13 },
];

/** 容器幅から、いま効いている明細の字号を引く（CSS の容器クエリと同じ判定） */
export function entryFontPxForContainer(containerWidthPx: number): number {
  let font = 16;
  // 下向きの段は「広い順」に並んでいるので、当たるたびに上書きすれば最も狭い段が残る
  // （CSS で narrower を後に書いて後勝ちにしているのと同じ順序）
  for (const step of FONT_STEPS_DOWN) if (containerWidthPx <= step.maxContainerPx) font = step.fontPx;
  for (const step of FONT_STEPS) if (containerWidthPx >= step.minContainerPx) font = step.fontPx;
  return font;
}

/** Grow only financial columns that need more room for their actual formatted display text. */
export function fitFinancialColumnWidths(
  formattedRows: readonly { unitPrice: string; amount: string }[],
  fontPx = 16,
): { unitPrice: number; amount: number; tableMinWidth: number } {
  const priceColumn = SLIP_ITEM_COLUMNS.find(column => column.id === 'unitPrice')!;
  const amountColumn = SLIP_ITEM_COLUMNS.find(column => column.id === 'amount')!;
  const basePriceWidth = priceColumn.widthPx!;
  const baseAmountWidth = amountColumn.widthPx!;
  const textSafetyPx = 12;
  // 縮める段は固定部分（消去釦の帯）を縮めない基礎幅から始める（scaledColumnWidth と同じ式）
  const startPrice = fontPx >= 16 ? Math.ceil(basePriceWidth * fontPx / 16) : scaledColumnWidth(priceColumn, fontPx);
  const startAmount = fontPx >= 16 ? Math.ceil(baseAmountWidth * fontPx / 16) : scaledColumnWidth(amountColumn, fontPx);
  let unitPrice = startPrice;
  let amount = startAmount;
  for (const row of formattedRows) {
    // Browser measurements need up to 9px beyond the model; keep a small extra margin.
    unitPrice = Math.max(unitPrice, Math.ceil(
      contentWidthPx(row.unitPrice) * fontPx / 16 + CELL_PADDING_PX + priceColumn.innerPaddingPx + textSafetyPx,
    ));
    amount = Math.max(amount, Math.ceil(
      contentWidthPx(row.amount) * fontPx / 16 + CELL_PADDING_PX + amountColumn.innerPaddingPx + textSafetyPx,
    ));
  }
  return {
    unitPrice,
    amount,
    /*
     * ⚠️ 基線も字号で伸ばす。金額列だけ伸ばした版では、長い金額が入った瞬間に
     * minWidth が上がり、`table-fixed` が他の 8 列へ配っていた余剰を食い潰して、
     * <b>総重量やダスト引のほうが切れた</b>（18px 档・実データで実測）。
     * 字が n 倍なら表も n 倍要る、というだけの話を、2 列だけに適用していたのが誤り。
     */
    tableMinWidth: requiredTableWidth(fontPx)
      + (unitPrice - scaledColumnWidth(priceColumn, fontPx))
      + (amount - scaledColumnWidth(amountColumn, fontPx)),
  };
}

/**
 * 品名の可読底線。これ未満だと品名が切れて誤認する。
 * 実在する最長品名は全角12文字＝192px なので、それを下回らせない。
 */
export const PRODUCT_NAME_FLOOR_PX = 194;

/** 固定幅列の合計 */
export function fixedColumnsTotal(cols: SlipItemColumnDef[] = SLIP_ITEM_COLUMNS): number {
  return cols.reduce((sum, c) => sum + (c.widthPx ?? 0), 0);
}

/**
 * min-width 時に品名列が持つ幅（= 品名の最低保証幅）。
 * 全列固定になったので、品名自身の widthPx がそのまま保証幅になる。
 */
/**
 * 字号で縮めてはいけない列。中身が文字ではなく<b>固定寸法の図像</b>だから
 * （行番号の枠と行末の消去釦はどちらも 28px の div）。
 * 縮めると中身が枠からはみ出し、表全体が 3px 横へ溢れる（2026-09-17 実測）。
 */
const NON_SCALING_COLUMNS = new Set(['rowNo', 'clear']);

export function productNameGuaranteedWidth(fontPx = 16): number {
  const col = SLIP_ITEM_COLUMNS.find((c) => c.id === 'productName');
  if (!col) return 0;
  // 縮める段は scaledColumnWidth と同じ式（固定部分は縮めない）。広げる段は従来の切り上げ
  return fontPx >= 16 ? Math.ceil((col.widthPx ?? 0) * fontPx / 16) : scaledColumnWidth(col, fontPx);
}

/**
 * 各列の実効幅。**字号に比例させる**（予算書は 16px 基準で組んである）。
 *
 * <p>⚠️ これが無いと<b>下向きの字号の段が効かない</b>。列幅は JSX の `w-28` 等で
 * 16px 基準に固定されていたので、字を 14px へ落としても表の幅は 1294px のまま残り、
 * 1280×720 で 55px はみ出したままだった（2026-09-17 実測）。
 * 「幅は予算書が正本」と註釈にはあったが、実際は JSX が持っていた。</p>
 *
 * <p>`fitFinancialColumnWidths` が返す単価・金額はここより優先される
 * （実データの桁で伸びるため）。</p>
 */
export function scaledColumnWidths(fontPx = 16, cols: SlipItemColumnDef[] = SLIP_ITEM_COLUMNS): Record<string, number> {
  return Object.fromEntries(cols.map((c) => [c.id, scaledColumnWidth(c, fontPx)]));
}

/**
 * 1 列の実効幅。
 *
 * <p>⚠️ <b>縮めるときは文字の部分だけを縮める</b>（2026-11-08）。列の中には字号に関係なく
 * 大きさが決まっている物がある —— td の px-1、kg の接尾の帯（pr-6）、消去釦の 28px、枠。
 * 以前は列幅を丸ごと f/16 倍していたので、これらまで縮めたことになり、
 * <b>文字が使える幅は字より速く痩せた</b>。実測: 1100 幅（13px）で総重量 `15536.0` が 7px・
 * 重量引 `999.9` が切れ、1280 幅（14px）でダスト kg `777.7` が 11px 切れた。
 * 門番（{@link overflowingColumns}）も 16px の列幅で検算していたので緑のままだった。</p>
 *
 * <p>広げる段（18/20px）は従来どおり丸ごと比例させる —— 余白も一緒に太るぶんには切れない。</p>
 */
function scaledColumnWidth(c: SlipItemColumnDef, fontPx: number): number {
  const w = c.widthPx ?? 0;
  if (NON_SCALING_COLUMNS.has(c.id)) return w;
  if (fontPx >= 16) return Math.floor(w * fontPx / 16);
  const fixed = Math.min(w, CELL_PADDING_PX + c.innerPaddingPx);
  return fixed + Math.ceil((w - fixed) * fontPx / 16);
}

/**
 * その字号で表が要る幅。**列幅の合計そのもの**（別式で近似しない）。
 *
 * <p>⚠️ 以前は `ceil(TABLE_MIN_WIDTH_PX × f / 16)` で近似していたが、
 * 行番号と行末の釦は字号で縮まない（中身が 28px の図像）ので合計と食い違う。
 * 食い違ったぶんがそのまま横スクロールになる（14px で 3px、実測 2026-09-17）。</p>
 */
export function requiredTableWidth(fontPx = 16): number {
  const w = scaledColumnWidths(fontPx);
  return Object.values(w).reduce((sum, v) => sum + v, 0);
}

/**
 * 表幅 `tableWidthPx` のときに各列が実際に得る幅。
 * `table-fixed` は指定幅の合計が表幅に満たないとき**余剰を比例配分**する。
 * 「広い画面では品名だけが太る」を防いだことの検算に使う。
 */
export function distributedWidths(
  tableWidthPx: number,
  cols: SlipItemColumnDef[] = SLIP_ITEM_COLUMNS,
): Record<string, number> {
  const total = fixedColumnsTotal(cols);
  const ratio = tableWidthPx > total ? tableWidthPx / total : 1;
  const out: Record<string, number> = {};
  for (const c of cols) {
    if (c.widthPx !== null) out[c.id] = Math.round(c.widthPx * ratio);
  }
  return out;
}

/**
 * その列の幅に maxContent が収まるか。収まらない列 id の配列を返す（空 = 予算合格）。
 *
 * @param tableWidthPx 表の実幅。既定は min-width（＝一番苦しい状態）
 * @param fontPx       明細の字号。⚠️ <b>必ず渡すこと</b> — 既定の 16px のまま
 *                     18/20px の段を検算すると、門番が字号を知らないまま緑を出す
 *                     （2026-09-16 の事故そのもの）
 */
export function overflowingColumns(
  cols: SlipItemColumnDef[] = SLIP_ITEM_COLUMNS,
  tableWidthPx: number = TABLE_MIN_WIDTH_PX,
  fontPx = 16,
): string[] {
  // ⚠️ 検算は<b>その字号で実際に描く列幅</b>から始める。以前は 16px の列幅を配っていたので、
  //    13〜15px の段で列が細くなっても門番には見えなかった（2026-11-08）。
  const base = scaledColumnWidths(fontPx, cols);
  const baseTotal = Object.values(base).reduce((sum, v) => sum + v, 0);
  const ratio = tableWidthPx > baseTotal ? tableWidthPx / baseTotal : 1;
  const spread: Record<string, number> = Object.fromEntries(
    Object.entries(base).map(([id, w]) => [id, Math.round(w * ratio)]),
  );
  // ⚠️ growsToFit の列を「実行時に広がるから」と<b>免除してはいけない</b>。
  //    免除した版（2026-09-16 の一時期）では、判定が
  //    `inner = need + 安全余裕` となって<b>恒真</b>になり、単価の幅を 144 → 40 に
  //    壊しても門番は緑のままだった。免除された 2 列は、よりによって
  //    「一桁違えば金額が違う」列だった。動的拡幅は運行時の保険であって、
  //    静的な予算が足りている理由にはならない。
  return cols
    .filter((c) => c.widthPx !== null && c.maxContent !== '')
    .filter((c) => {
      const inner = (spread[c.id] ?? (c.widthPx as number)) - CELL_PADDING_PX - c.innerPaddingPx;
      return contentWidthPx(c.maxContent) * fontPx / 16 > inner;
    })
    .map((c) => c.id);
}
