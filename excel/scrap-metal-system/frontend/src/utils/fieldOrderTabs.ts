import type { Product, SlipFormItem } from '../types';
import { emptySlipFormItem } from '../types';
import { calculateLine } from './calculation';
import { buildProductPatchPure } from './productPatch';
import type { FieldSnapshot, WorkSummary } from './fieldSharedWorkSnapshot';

/**
 * 外場（FIELD）の来場を、PC の開単タブへ映す判断（純関数）。
 *
 * <p>載せるのは品目・重量と、<b>PC で同じ商品を手で選んだときと同じ単価・金額</b>（大王 2026-10-12）。
 * 単価の出どころは PC の選品そのもの（{@link buildProductPatchPure}）、金額は既存の calculateLine —— 新しい口径は持たない。
 * 外場へは単価を送らず表示もしない（この向きは PC だけ）。価格が引けない商品は PC と同じく空のまま。
 * 総重・皮重・雑質率・独立扣重の出所（十進文字列）をそのまま行へ置き、
 * 正味は既存の calculateLine が出す（double の recorded_value は使わない）。</p>
 */

export type FieldReadingValue = { productId: string; productName: string; gross: string; deduction: string; tare?: string; dustRate?: string };
/**
 * {@code held}: この PC が入力中の行（presence を立てている）への外場の値。手を入れていない格は外場の最新へ揃え（同時編集・Codex #1479 P1）、
 * 手を入れた格は守るが「食い違い」には数えない（外場の値は自分の書き込みの戻りか、送り直しで重ねる相手）
 */
export type FieldReadingPatch = FieldReadingValue & { readingId: string; prev?: FieldReadingValue; held?: true };

export const FIELD_ROW_KEY_PREFIX = 'field:';
/** 外場が書く欄（＝外場の画面にある列）。単価・金額は PC だけの欄なので入らない */
export const FIELD_CELLS = ['productName', 'grossWeight', 'emptyWeight', 'dustRate', 'weightDeduction'] as const;
export type FieldCell = typeof FIELD_CELLS[number];
export const fieldRowKey = (readingId: string) => `${FIELD_ROW_KEY_PREFIX}${readingId}`;

/**
 * 外場が重量だけ送った行（品名未入力・10-26 晚 裁定 141）。保存は下書きへ落とし、伝票にも印刷にもしない ——
 * 黙って行を落とすと、その重量の分だけ少ない伝票が出る。
 */
export function isFieldRowWithoutName(it: Pick<SlipFormItem, 'clientItemKey' | 'productName' | 'grossWeight'>): boolean {
  return (it.clientItemKey ?? '').startsWith(FIELD_ROW_KEY_PREFIX) && it.productName.trim() === '' && it.grossWeight.trim() !== '';
}

/** 十進文字列を行の入力欄の形へ（末尾の 0 は落とす。"12.50" → "12.5"）。不正は空 */
export function decimalForRow(raw: string | undefined | null): string {
  const s = (raw ?? '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return '';
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * 行（lineId）を外場で打った順に並べる比較。打った順は後端が kernel の lines の鍵の並びで渡す
 * （shared_work_lines.created_seq 順・同順は line_id）。行の id は端末の randomUUID なので、
 * id の字の順で並べると外場・PC・伝票の行が毎回ばらばらになる（2026-10-31）。
 * 配列（sourceStates・readingSources・leases）の並びは使わない：同じ cursor で配列の順が変わると
 * 端末の受信器が FIELD_SNAPSHOT_FAILED で拒むので、後端は配列を line_id 順のまま返す。
 * 鍵が UUID で整数の形にならないから、JS のオブジェクトでも鍵の並びは届いた順のまま。
 * lines に無い行は落とさず末尾へ、その中は lineId の順。
 */
export function enteredLineOrder(snapshot: FieldSnapshot): (a: string, b: string) => number {
  const rank = new Map(Object.keys(snapshot.kernel?.result?.state?.lines ?? {}).map((id, i) => [id, i]));
  const at = (id: string) => rank.get(id) ?? Number.MAX_SAFE_INTEGER;
  return (a, b) => at(a) - at(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** スナップショットから、いま確定している読取（出所の品目＋重量）を取り出す。並びは外場で打った順 */
export function readingValuesOf(
  snapshot: FieldSnapshot,
  productName: (productId: string) => string | null,
): Map<string, FieldReadingValue> {
  const out = new Map<string, FieldReadingValue>();
  // readingSources は契約で (lineId, readingId) の字の順（解読器が強制）—— 行の順だけ打った順へ並べ直す（同じ行の中は readingId の順のまま）
  const byLine = enteredLineOrder(snapshot);
  for (const src of [...snapshot.readingSources].sort((a, b) => byLine(a.lineId, b.lineId))) {
    const rec = src.recordedSource;
    if (src.sourceStatus !== 'AUTHORITATIVE' || !rec) continue;
    // 品名未入力（裁定 141）は productId が null —— 品名欄は空のまま行を作り、印刷・保存の門が止める
    const name = rec.productId === null ? null : productName(rec.productId);
    out.set(src.readingId, {
      productId: rec.productId ?? '',
      // 品名が引けなければ空のまま（ID を品名欄へ入れない）。行は作るので重量は見える
      productName: name ?? '',
      gross: decimalForRow(rec.grossDecimal),
      deduction: decimalForRow(rec.deductionDecimal),
      tare: decimalForRow(rec.tareDecimal ?? '0'),
      dustRate: decimalForRow(rec.dustRateDecimal ?? '0'),
    });
  }
  return out;
}

/** 重量・率の格が同じ値か（「150.0」と「150」は同じ・空と 0 は別＝空は「まだ入れていない」） */
export function sameDecimal(a: string | undefined, b: string | undefined): boolean {
  if (a === b) return true;
  const x = (a ?? '').trim();
  const y = (b ?? '').trim();
  if (x === '' || y === '') return x === y;
  const nx = Number(x);
  const ny = Number(y);
  return Number.isFinite(nx) && Number.isFinite(ny) && nx === ny;
}

export function sameValue(a: FieldReadingValue | undefined, b: FieldReadingValue | undefined): boolean {
  return !!a && !!b && a.productId === b.productId && a.productName === b.productName
    && a.gross === b.gross && a.deduction === b.deduction
    && (a.tare ?? '0') === (b.tare ?? '0') && (a.dustRate ?? '0') === (b.dustRate ?? '0');
}

const rowIsBlank = (it: SlipFormItem) =>
  it.productName.trim() === '' && it.grossWeight.trim() === '' && it.emptyWeight.trim() === ''
  && it.dustRate.trim() === '' && it.weightDeduction.trim() === '' && it.unitPrice.trim() === '' && it.amount.trim() === ''
  && !it.clientItemKey;

/**
 * 表示用の重量だけを導く。単価・金額・税は作らない。
 * 計算は<b>既存の calculateLine をそのまま</b>使う（ダスト引＝round((総重−皮重)×率/100, 2)・正味＝総重−皮重−ダスト引−扣重）。
 * 十進文字列は数値にして渡す（PC の他の入力経路と同じ口径・別の丸めを持ち込まない）。
 */
function num(text: string): number {
  const n = parseFloat(text);
  return Number.isFinite(n) ? n : 0;
}

function withFieldWeights(row: SlipFormItem, slipType: string = 'PURCHASE'): SlipFormItem {
  // 単価が入っていれば PC の自動計算（useSlipTabStore の updateTabItem）と同じ式で金額まで出す
  const price = num(row.unitPrice);
  const gross = num(row.grossWeight);
  const calc = calculateLine(gross, num(row.emptyWeight), num(row.dustRate), num(row.weightDeduction), price, slipType !== 'SALE');
  return {
    ...row,
    dustDeduction: calc.dustDeduction > 0 ? String(calc.dustDeduction) : '',
    netWeight: String(calc.netWeight),
    // PC の updateTabItem と同じ: 総重量があれば 単価≠0 のとき金額、単価 0/空なら金額を空に。総重量が無ければ金額も空
    amount: gross > 0 && price !== 0 ? String(calc.amount) : '',
  };
}

/** 価格を引く道具（商品主档と伝票の取引向き）。渡さなければ従来どおり単価・金額は作らない */
export type FieldPricing = { productOf: (productId: string) => Product | undefined; slipType: string | null | undefined };

/**
 * PC で同じ商品を選んだときの patch から、外場の行に当てる分（単価・税分類）。重量系は外場の値を守るので除く。
 * 商品が主档に無ければ null。商品はあるが価格が引けなければ単価は ''（税分類は商品のまま）—— PC の選品と同じ。
 */
function productFields(pricing: FieldPricing | undefined, productId: string): Partial<SlipFormItem> | null {
  const product = pricing?.productOf(productId);
  if (!pricing || !product) return null;
  const patch = buildProductPatchPure(product, undefined, pricing.slipType, null);
  const price = patch.unitPrice;
  return {
    unitPrice: typeof price === 'string' && price !== '' && Number.isFinite(Number(price)) ? price : '',
    taxMaterialClassification: patch.taxMaterialClassification,
    taxMaterialClassificationSource: patch.taxMaterialClassificationSource,
  };
}

/** 商品が主档に無い（価格も分類も引けない）ときに、前の商品の単価・分類を残さないための空 patch */
const NO_PRODUCT_FIELDS: Partial<SlipFormItem> = {
  unitPrice: '', taxMaterialClassification: undefined, taxMaterialClassificationSource: undefined,
};

/**
 * 読取を行へ合流する。
 * - 行は {@code clientItemKey = field:<readingId>} で引く（初回は最初の空行へ、無ければ末尾へ足す）
 * - 既に外場が置いた値から<b>操作員が手を入れた欄は上書きしない</b>（その数を conflicts で返す）
 * - 操作員が行を消した（鍵が無くなった）読取は、前回値があれば二度と戻さない
 */
export function mergeFieldReadings(
  items: SlipFormItem[],
  patches: FieldReadingPatch[],
  _dustRateOf: (productId: string) => string,
  pricing?: FieldPricing,
): { items: SlipFormItem[]; changed: boolean; conflicts: number; changedCells: Record<string, FieldCell[]> } {
  let next = items.slice();
  let changed = false;
  let conflicts = 0;
  // 外場の値で書き換えた欄（行の鍵ごと）。PC はその欄を 2 秒ほど黄色く光らせ「外場が変更」と出す（D 草稿 v5 ⑧）
  const changedCells: Record<string, FieldCell[]> = {};
  for (const p of patches) {
    const key = fieldRowKey(p.readingId);
    let idx = next.findIndex((it) => it.clientItemKey === key);
    if (idx < 0) {
      if (p.prev) continue; // 一度置いた行を操作員が消した
      idx = next.findIndex(rowIsBlank);
      if (idx < 0) {
        next = [...next, emptySlipFormItem()];
        idx = next.length - 1;
      }
      next[idx] = withFieldWeights({
        ...next[idx],
        clientItemKey: key,
        productId: p.productName ? Number(p.productId) : undefined,
        productName: p.productName,
        grossWeight: p.gross,
        emptyWeight: p.tare ?? '0',
        weightDeduction: p.deduction,
        // 歴史出所は率0。最新マスタから率を作ると、既に確定した外場の正味が変わる。
        dustRate: p.dustRate ?? '0',
        ...(p.productName ? productFields(pricing, p.productId) : null),
      }, pricing?.slipType ?? 'PURCHASE');
      changed = true;
      changedCells[key] = [...FIELD_CELLS];
      continue;
    }
    const row = next[idx];
    const was = p.prev;
    // 外場が前回置いた値のまま＝手を入れていない。前回値が無い（記録が消えた）行は、空の欄だけ埋める
    const untouched = (cur: string, prevVal: string | undefined) => (was ? cur === prevVal : cur === '');
    // 重量の格は数として比べる —— PC で「150.0」と打った格と外場の「150」は同じ値。字で比べると「手を入れた」と取り違え、
    // その格は外場がその後いくら直しても二度と取り込まれなかった（2.0 報・11-12）
    const untouchedNum = (cur: string, prevVal: string | undefined) => (was ? sameDecimal(cur, prevVal) : cur === '');
    const patch: Partial<SlipFormItem> = {};
    let conflict = false;
    if (row.productName !== p.productName) {
      if (untouched(row.productName, was?.productName)) {
        patch.productName = p.productName;
        patch.productId = p.productName ? Number(p.productId) : undefined;
        // 品名が変わったら単価も新しい商品へ —— ただし操作員が単価に手を入れていなければ。
        // 「手を入れていない」＝空、または前の商品を選んだときの単価のまま
        if (pricing && p.productName) {
          const previous = was ? productFields(pricing, was.productId) : null;
          if (row.unitPrice === '' || row.unitPrice === previous?.unitPrice) {
            // 新しい商品の価格が引けなければ、前の商品の単価・金額・税分類を残さず空にする（PC で価格の無い商品を選んだときと同じ）
            Object.assign(patch, productFields(pricing, p.productId) ?? NO_PRODUCT_FIELDS);
          } else conflict = true;
        }
      } else conflict = true;
    }
    if (!sameDecimal(row.grossWeight, p.gross)) {
      if (untouchedNum(row.grossWeight, was?.gross)) patch.grossWeight = p.gross; else conflict = true;
    }
    if (!sameDecimal(row.weightDeduction, p.deduction)) {
      if (untouchedNum(row.weightDeduction, was?.deduction)) patch.weightDeduction = p.deduction; else conflict = true;
    }
    for (const [field, source] of [['emptyWeight', 'tare'], ['dustRate', 'dustRate']] as const) {
      const incoming = p[source] ?? '0';
      if (sameDecimal(row[field], incoming)) continue;
      // 旧ブラウザの既読には皮重/率の前回値が無い。既存入力の由来を推測して消さない。
      const previous = was?.[source];
      if (previous === undefined ? row[field] === '' : sameDecimal(row[field], previous)) patch[field] = incoming;
      else conflict = true;
    }
    if (conflict && !p.held) conflicts++;
    if (Object.keys(patch).length > 0) {
      next[idx] = withFieldWeights({ ...row, ...patch }, pricing?.slipType ?? 'PURCHASE');
      changed = true;
      const cells = FIELD_CELLS.filter((c) => c in patch);
      if (cells.length > 0) changedCells[key] = cells;
    }
  }
  return { items: next, changed, conflicts, changedCells };
}

/** 作ってよい来場か: 今日の呼出で、まだ確定していない物だけ（古い来場をまとめて開かない） */
export function shouldOpenTabFor(work: WorkSummary, todayJst: string): boolean {
  return work.callDate === todayJst && work.lifecycle !== 'final';
}

/* ───────── workId ↔ タブの対応（この PC のブラウザにだけ持つ） ───────── */

/** 外場の車牌（空は ''）。補改車牌を開いているタブへ同期するとき、「前に同期した値」と比べて操作員が触ったかを見る */
export type FieldPlate = { number: string; region: string; class: string; kana: string };
export type SeenWork = { epoch: number; seq: number; readings: Record<string, FieldReadingValue>; at: number; plate?: FieldPlate };
export type SeenStore = Record<string, SeenWork>;
const STORE_KEY = 'field-order-tabs/1';
const MAX_ENTRIES = 300;

export function loadSeen(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): SeenStore {
  try {
    const raw = storage?.getItem(STORE_KEY) ?? null;
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as SeenStore) : {};
  } catch {
    return {};
  }
}

/**
 * この PC が取り込んだ外場の作業の位置（強制印刷の mark-printed に添える・V164）。
 * まだ何も取り込んでいない（-1）・壊れた値は null（外場は戻した後の直しを全部数える側へ倒れる）
 */
export function fieldSeenCursorOf(workId: string, seen: SeenStore = loadSeen()): { epoch: number; seq: number } | null {
  const w = seen[workId];
  if (!w || !Number.isSafeInteger(w.epoch) || !Number.isSafeInteger(w.seq) || w.epoch < 0 || w.seq < 0) return null;
  return { epoch: w.epoch, seq: w.seq };
}

/**
 * 戻したまま強制印刷するときに mark-printed へ添える位置。操作員が手を入れていて外場の値を当てなかった欄（conflicts）が
 * 残っていれば null —— 位置は進んでいても、その欄の外場の直しは伝票に入っていない（外場は全部数える側へ倒れる・Codex P1 #980）
 */
export function fieldForcedSeenOf(work: { workId: string; conflicts?: number }, seen: SeenStore = loadSeen()): { epoch: number; seq: number } | null {
  if ((work.conflicts ?? 0) > 0) return null;
  return fieldSeenCursorOf(work.workId, seen);
}

export function saveSeen(seen: SeenStore, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  const entries = Object.entries(seen).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_ENTRIES);
  try {
    storage?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* 保存できなくても、このセッションの間は動く（刷新後は開き直しになりうる） */
  }
}

export function fieldPlateOf(plate: { number: string; region?: string | null; class?: string | null; kana?: string | null }): FieldPlate {
  return { number: plate.number, region: plate.region ?? '', class: plate.class ?? '', kana: plate.kana ?? '' };
}
export const samePlate = (a: FieldPlate, b: FieldPlate) =>
  a.number === b.number && a.region === b.region && a.class === b.class && a.kana === b.kana;

/** 2 つの車牌で値の違う欄（どの欄に操作員が手を入れたか・外場の値がどの欄を替えるかを見る） */
export const platePartsDiffer = (a: FieldPlate, b: FieldPlate): (keyof FieldPlate)[] =>
  (['number', 'region', 'class', 'kana'] as const).filter((k) => a[k] !== b[k]);

/**
 * 外場の行が「同期が置いたまま」か（PC が手を入れていないか）—— 外場で消された札を黙って閉じてよいかの判断（D 草稿 v5 ③）。
 * 比べるのは最後に取り込んだ外場の値と、その商品で同期が置く単価（主档・引けなければ空）。
 * 取り込んだ値が分からない行は、PC が触ったとみなす（黙って閉じるより赤い帯で残すほうが安全）。
 */
export function fieldRowAsPlaced(item: SlipFormItem, placed: FieldReadingValue | undefined, pricing: FieldPricing): boolean {
  if (!placed) return false;
  const price = item.unitPrice.trim();
  const auto = (productFields(pricing, placed.productId)?.unitPrice as string | undefined) ?? '';
  return item.productName === placed.productName
    && item.grossWeight === placed.gross
    && item.weightDeduction === placed.deduction
    && item.emptyWeight === (placed.tare ?? '0')
    && item.dustRate === (placed.dustRate ?? '0')
    && (price === '' || price === auto);
}
