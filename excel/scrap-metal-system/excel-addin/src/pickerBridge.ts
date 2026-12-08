/**
 * 商品選択 = Web の ProductSelector そのもの（大王 11-18「选品要和web一样…必须一样」）。
 * 大窓（dialog.html）の上に picker.html を iframe で重ね、中で frontend の組件を描く（src/picker/main.tsx）。
 * 写しは作らない —— Web が変われば Excel もそのまま変わる。ここは窓の間の便りの形だけ。
 */
import type { Product } from './suggest';

export const PICKER_PAGE = 'picker.html';
/** iframe の URL。book＝面板の端末ID（本機設定をブックごとに分ける・pickerStorage.ts） */
export const pickerUrl = (book: string | undefined) => (book ? `${PICKER_PAGE}?book=${encodeURIComponent(book)}` : PICKER_PAGE);
const NS = 'xl-picker';

/** B1: 印刷の確認の窓に渡す中身（作るのは printView.ts。見た目は Web の PrintResultDialog） */
export interface PrintView {
  slipType: 'PURCHASE' | 'SALE';
  /** 保存済なら SAVED（Web の cashHandOverFace が状態を見る）。断網で台帳だけなら null */
  slipStatus: 'SAVED' | null;
  slipNo: number | string | null;
  customerName: string;
  paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER';
  totalAmount: number;
  /** 販売 1 枚のときだけ税抜・消費税（束は出さない・Web の SlipForm と同じ） */
  saleBreakdown: { subtotal: number; tax: number } | null;
  kept: boolean;
  busy: boolean;
  /** 状態行（処理中・失敗・断網の一言）。空なら出さない */
  status: string;
}

/** B2: 標签の × で聞く箱（Web の TabCloseDialog）に渡す 1 枚。Web の SlipTabState のうち箱が読む所だけ（作るのは tabCloseView.ts） */
export interface TabCloseTab {
  id: string;
  plateNo: string;
  customerName: string;
  remarks: string;
  items: Array<{ productName: string; grossWeight: string; emptyWeight: string; dustRate: string; weightDeduction: string; unitPrice: string; amount: string; clientItemKey: string }>;
  /** 加载项にサーバー下書きは無い → 常に値を持たせて「下書き可」と言わせない */
  savedSlipId: string;
  slipStatus: 'SAVED' | null;
  isDirty: boolean;
  totalAmount: number;
}

/** 車牌詳細の窓に渡す中身 */
export interface PlateReq {
  customerId: number | null;
  customerLabel: string;
  plateNo: string;
  region: string;
  plateClass: string;
  kana: string;
  historyCar?: { customerId: number; plateNo: string };
}

export interface PickedProduct { id?: number | null; name: string }
export type PickerMsg =
  | { ns: typeof NS; t: 'ready' }
  | { ns: typeof NS; t: 'shown'; ms: number }
  | { ns: typeof NS; t: 'select'; product: PickedProduct }
  | { ns: typeof NS; t: 'close' }
  /** 中の要求が 401: 面板で入り直してもらう（iframe は /login へ移らない・pickerSession.ts） */
  | { ns: typeof NS; t: 'expired' }
  | { ns: typeof NS; t: 'session'; token: string; operatorId: number; operatorName: string; role: string; loginCode?: string }
  /** B1: 「印刷は成功しましたか？」= Web の PrintResultDialog。中身を変えたら（処理中・失敗）同じ便りで送り直す */
  | { ns: typeof NS; t: 'print'; view: PrintView }
  | { ns: typeof NS; t: 'printClose' }
  /** 押した釦（中身は大窓の今までの処理。close は Esc＝何も送らずに戻る） */
  | { ns: typeof NS; t: 'printAct'; act: 'success' | 'retry' | 'skip' | 'close' }
  /** B2: 標签の × =「このタブを閉じますか？」（Web の TabCloseDialog）。tabCloseHide は大窓の側から下げる */
  | { ns: typeof NS; t: 'tabClose'; tab: TabCloseTab }
  | { ns: typeof NS; t: 'tabCloseHide' }
  /** close＝保存せずに閉じる、cancel＝戻る（Esc・背景・キャンセル） */
  | { ns: typeof NS; t: 'tabCloseAct'; act: 'close' | 'cancel' }
  /** 車牌詳細＝Web の PlateQuickEntry。完了の書き込み（主档／この伝票だけ）は iframe の中で Web と同じ口径（picker/main.tsx） */
  | { ns: typeof NS; t: 'plate'; req: PlateReq }
  | { ns: typeof NS; t: 'plateHide' }
  /** 完了: 入れた 3 項と、どこへ書いたか（master＝主档も・slip＝この伝票だけ・none＝客なし） */
  | { ns: typeof NS; t: 'plateDone'; region: string; plateClass: string; kana: string; wrote: 'master' | 'slip' | 'none'; note: string }
  | { ns: typeof NS; t: 'plateClose' }
  | { ns: typeof NS; t: 'open'; row: number; sale: boolean; saleRefs?: Array<[string, number]>; operatorId?: number };

export const pickerMsg = <T extends PickerMsg['t']>(t: T, body: Omit<Extract<PickerMsg, { t: T }>, 'ns' | 't'> = {} as never) =>
  ({ ns: NS, t, ...body }) as Extract<PickerMsg, { t: T }>;

export function isPickerMsg(x: unknown): x is PickerMsg {
  return !!x && typeof x === 'object' && (x as { ns?: unknown }).ns === NS && typeof (x as { t?: unknown }).t === 'string';
}

/** Web の品目 → 面板の品目。id が先、無ければ品名。どれでも無ければ undefined（知らない品目を勝手に入れない） */
export function matchPicked(p: PickedProduct, list: Product[]): Product | undefined {
  return (p.id != null ? list.find((x) => x.id === p.id) : undefined) ?? list.find((x) => x.name === p.name);
}
