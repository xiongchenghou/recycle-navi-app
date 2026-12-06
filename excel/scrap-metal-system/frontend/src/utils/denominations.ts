/**
 * 金種と帯封の単位。
 *
 * 現場は銀行から下ろした帯封のまま金庫へ入れる。
 *   紙幣: 100 枚 1 束（1万円札 1 束 = ¥1,000,000）
 *   硬貨: 50 枚 1 本（棒金。500円 1 本 = ¥25,000）
 *
 * <b>入力は「枚数」で受ける。</b>かつては「束数」と「バラ枚数」の 2 欄に分けていたが、
 * 89 枚を入れるのに「0 束 89 枚」、235 枚なら「2 束 35 枚」と暗算させることになり、
 * 現場の頭の中（そのまま枚数）と食い違っていた。束は入力から外し、
 * 打った枚数の隣に「2束35枚」と換算を出す方向へ変えた — 読めるが、計算させない。
 *
 * 保存するのも枚数（cash_deposits の yen_* 列）。束は表示のための派生でしかない。
 */
export type DenominationKey =
  | 'yen10000' | 'yen5000' | 'yen1000'
  | 'yen500' | 'yen100' | 'yen50' | 'yen10' | 'yen5' | 'yen1';

export interface Denomination {
  key: DenominationKey;
  /** 額面 */
  value: number;
  /** 表示名 */
  label: string;
  /** 紙幣か硬貨か */
  kind: 'bill' | 'coin';
  /** 1 束（紙幣）/ 1 本（硬貨）の枚数 */
  bundleSize: number;
  /** 束の呼び方 */
  bundleUnit: '束' | '本';
}

/** 大きい額面から順。画面の並びもこの順 */
export const DENOMINATIONS: Denomination[] = [
  { key: 'yen10000', value: 10000, label: '1万円札', kind: 'bill', bundleSize: 100, bundleUnit: '束' },
  { key: 'yen5000', value: 5000, label: '5千円札', kind: 'bill', bundleSize: 100, bundleUnit: '束' },
  // yen2000（2千円札）は実運用でほぼ流通せず、後端が RetiredCashDenominationException で
  // 拒否する契約（九金種のみ）。ここから外さないと精算の保存が毎回422で落ちる。
  { key: 'yen1000', value: 1000, label: '千円札', kind: 'bill', bundleSize: 100, bundleUnit: '束' },
  { key: 'yen500', value: 500, label: '500円玉', kind: 'coin', bundleSize: 50, bundleUnit: '本' },
  { key: 'yen100', value: 100, label: '100円玉', kind: 'coin', bundleSize: 50, bundleUnit: '本' },
  { key: 'yen50', value: 50, label: '50円玉', kind: 'coin', bundleSize: 50, bundleUnit: '本' },
  { key: 'yen10', value: 10, label: '10円玉', kind: 'coin', bundleSize: 50, bundleUnit: '本' },
  { key: 'yen5', value: 5, label: '5円玉', kind: 'coin', bundleSize: 50, bundleUnit: '本' },
  { key: 'yen1', value: 1, label: '1円玉', kind: 'coin', bundleSize: 50, bundleUnit: '本' },
];

/** 金種ごとの枚数入力（文字列のまま持つ。空欄は 0 として扱う） */
export type SheetInput = Record<DenominationKey, string>;

export function emptySheetInput(): SheetInput {
  return Object.fromEntries(DENOMINATIONS.map((d) => [d.key, ''])) as SheetInput;
}

/** 入力欄の数値化。空欄・負数・ゴミは 0 */
export function parseSheets(v: string | undefined): number {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** その金種の金額 */
export function amountOfSheets(d: Denomination, raw: string | undefined): number {
  return parseSheets(raw) * d.value;
}

/** 合計金額 */
export function totalAmount(input: SheetInput): number {
  return DENOMINATIONS.reduce((sum, d) => sum + amountOfSheets(d, input[d.key]), 0);
}

/** 入っている枚数の総数（「全部で 235枚」の表示用） */
export function totalSheets(input: SheetInput): number {
  return DENOMINATIONS.reduce((sum, d) => sum + parseSheets(input[d.key]), 0);
}

/**
 * ± ボタンの全ロジック。
 *
 * <b>0 未満を絶対に作らない。</b>後端は合計 `amount > 0` しか見ていないため、
 * 1 金種だけマイナスでも合計が正なら黙って通ってしまう（帳簿が静かに狂う）。
 * 結果が 0 なら空文字へ戻す — placeholder の薄い 0 に戻り、既存の見た目と揃う。
 */
export function stepSheets(raw: string | undefined, delta: number): string {
  const next = parseSheets(raw) + delta;
  return next > 0 ? String(next) : '';
}

/**
 * 枚数を帯封の言葉に直す（235 →「2束35枚」、100 → 「1束」、99 → 「99枚」）。
 * 入力欄の隣に薄く出して、手元の束との突き合わせを無料にするための表示。
 * 0 枚は空文字（何も出さない）。
 */
export function describeSheets(d: Denomination, sheets: number): string {
  if (!sheets || sheets <= 0) return '';
  const bundles = Math.floor(sheets / d.bundleSize);
  const loose = sheets % d.bundleSize;
  return [
    bundles > 0 ? `${bundles}${d.bundleUnit}` : '',
    loose > 0 ? `${loose}枚` : '',
  ].filter(Boolean).join('');
}

/**
 * 後端へ送る枚数（1 枚も入っていない金種は送らない）。
 * 何も入っていなければ null — 金額直接入力の運用に落とす。
 * <b>払い出す形は束入力だった頃と同一</b>（後端・DB の契約は変わっていない）。
 */
export function toCountPayload(input: SheetInput): Partial<Record<DenominationKey, number>> | null {
  const out: Partial<Record<DenominationKey, number>> = {};
  let any = false;
  for (const d of DENOMINATIONS) {
    const sheets = parseSheets(input[d.key]);
    if (sheets > 0) {
      out[d.key] = sheets;
      any = true;
    }
  }
  return any ? out : null;
}

/** 保存済みの枚数（全金種・0 込み）を入力欄の形に戻す — 精算タブとの境界で使う */
export function toSheetInput(counts: Partial<Record<DenominationKey, number | null>>): SheetInput {
  return Object.fromEntries(
    DENOMINATIONS.map((d) => {
      const n = counts[d.key];
      return [d.key, n && n > 0 ? String(n) : ''];
    })
  ) as SheetInput;
}

/**
 * 入力欄を全金種そろった枚数レコードへ（0 も含む）。
 * 精算の保存は全 10 キーを送る仕様なので、入金の疎な payload とは別物。
 */
export function toCountRecord(input: SheetInput): Record<DenominationKey, number> {
  return Object.fromEntries(
    DENOMINATIONS.map((d) => [d.key, parseSheets(input[d.key])])
  ) as Record<DenominationKey, number>;
}

/** 入金 1 件の内訳の 1 行（現金日結の入金一覧で、面額・枚数・金額を 1 行ずつ見せる） */
export interface DepositBreakdownLine {
  key: DenominationKey;
  label: string;
  sheets: number;
  /** 帯封の言葉（「1束50枚」「15枚」） */
  bundleText: string;
  amount: number;
}

/**
 * 入金 1 件の内訳を大きい額面から行にする（Q-20260926-16・大王「每一笔存入都要看清面额、枚数、金额」）。
 * 0 枚・未入力の金種は出さない。内訳の記録が無い旧データは空配列（画面は「金種の記録なし」と言う）。
 */
export function depositBreakdownLines(
  counts: Partial<Record<DenominationKey, number | null>>
): DepositBreakdownLine[] {
  const out: DepositBreakdownLine[] = [];
  for (const d of DENOMINATIONS) {
    const sheets = counts[d.key];
    if (!sheets || sheets <= 0) continue;
    out.push({ key: d.key, label: d.label, sheets, bundleText: describeSheets(d, sheets), amount: sheets * d.value });
  }
  return out;
}

/** 保存済みの入金の内訳を「1万円札 2束、500円玉 1本+3枚」のような一行にする */
export function describeCounts(counts: Partial<Record<DenominationKey, number | null>>): string {
  const parts: string[] = [];
  for (const d of DENOMINATIONS) {
    const sheets = counts[d.key];
    if (!sheets) continue;
    const bundles = Math.floor(sheets / d.bundleSize);
    const loose = sheets % d.bundleSize;
    const piece = [
      bundles > 0 ? `${bundles}${d.bundleUnit}` : '',
      loose > 0 ? `${loose}枚` : '',
    ].filter(Boolean).join('+');
    parts.push(`${d.label} ${piece}`);
  }
  return parts.join('、');
}

/**
 * 入金種別。経費一覧の借方に載るのは経費補充だけ（V23）。
 * short は狭い画面のセグメント表示と一覧の種別列で使う（かつて画面側に直書きされていた）。
 */
export const DEPOSIT_TYPES = [
  { value: 'OPENING', label: '開始入金（朝）', short: '開始', hint: '仕入用。経費一覧には載りません' },
  { value: 'ADDITIONAL', label: '補充', short: '補充', hint: '仕入用。経費一覧には載りません' },
  { value: 'EXPENSE_FUND', label: '経費補充', short: '経費補充', hint: '経費用。税理士の経費一覧の借方に載ります' },
] as const;

/**
 * 入金の訂正で後端へ送る中身（Q-20260926-16・Codex 査読 #341）。
 *
 * - 金種の記録がある入金: 金種で直す（合計は枚数から）
 * - 金種の記録が無い旧い入金: 枚数を 1 枚でも入れたら金種で直す。入れなければ
 *   <b>元の金額のまま備考だけ</b>直す —— 空の金種を「合計 0」として拒むと、旧い入金は
 *   備考すら直せなくなる（訂正の出口が消える）
 *
 * 送る物が作れない（金種の記録がある入金を 0 枚にした）ときは null。
 */
export function depositEditPayload(
  original: { amount: number } & Partial<Record<DenominationKey, number | null>>,
  sheets: SheetInput,
  notes: string,
): { amount: number; notes: string; denominations?: Partial<Record<DenominationKey, number>> | null } | null {
  const legacy = depositBreakdownLines(original).length === 0;
  if (legacy && totalSheets(sheets) === 0) {
    return { amount: original.amount, notes };
  }
  const amount = totalAmount(sheets);
  if (amount <= 0) return null;
  return { amount, notes, denominations: toCountPayload(sheets) };
}

/** 金種の記録が無い旧い入金か（訂正画面の案内を切り替える） */
export function isLegacyDepositWithoutBreakdown(
  d: { amount?: number | null } & Partial<Record<DenominationKey, number | null>>,
): boolean {
  return depositBreakdownLines(d).length === 0;
}
