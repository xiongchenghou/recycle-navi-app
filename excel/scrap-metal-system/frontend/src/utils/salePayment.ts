/**
 * 売鉄記録の入金で「2 本目を立てない」ための置き場と判断（A #1550 意見 ②・#1551 意見 ①）。
 * 画面（SalesInspectionSheet・SalesLedgerPayment）はここを読むだけにする。
 */

/** 買主の錠: ほかの入口が送っている・残を読み直している／読み直せていない */
export type PaymentLock = 'syncing' | 'stale';

/**
 * 買主の入金窓が「いま送れない」か。釦の disabled と submit の入口が同じ答えを使う
 * （2 か所に同じ条件を書き写すと、片方だけ外れても気づけない）。
 */
export function buyerPaymentBlocked(s: {
  /** この窓がいま送っている */
  sending: boolean;
  /** 宿主の買主ごとの錠（ほかの入口が送っている・返事の無かった入金を確かめている・残を読み直せていない） */
  sync: PaymentLock | null | undefined;
  /** 打った額（読めなければ null） */
  value: number | null;
  /** 選んだ伝票の残を超えた分 */
  over: number;
  dateError: boolean;
  /** 選んだ伝票の数 */
  slipCount: number;
  /** 少なく入ったのに「手数料で締める／未収で残す」をまだ選んでいない（裁定 261③・勝手に決めない） */
  shortUnchosen: boolean;
}): boolean {
  return s.sending || s.sync != null || s.value == null || s.value <= 0 || s.over > 0 || s.dateError || s.slipCount === 0 || s.shortUnchosen;
}

/**
 * 少なく入った差額の扱い（裁定 261③）。「振込手数料として締める」か「残りは未収で残す」を人が 2 釦で選ぶ。
 * 既定は無い・自動で選ばない（261 ❌「不足を勝手に締めない」）。多く入った時はここの話ではない（残を超える額は送れない）。
 */
export type ShortChoiceKind = 'fee' | 'keep';
/** 選んだ扱いと、選んだ時の差額（額を打ち直して差額が変わったら、その選択はもう効かない） */
export interface ShortChoice { kind: ShortChoiceKind; diff: number }

/** 少なく入った差額。0 < 入金 < 残 のときだけ正、ほかは 0 */
export function shortfallOf(value: number | null, open: number): number {
  if (value == null || value <= 0 || value >= open) return 0;
  return open - value;
}

/**
 * いま効いている扱い。差額が無い・選んでいない・選んだ時と差額が違う → null。
 * 「手数料で締める」は 1 組ずつ（feeAllowed＝選んでいる組が 1 つ）。2 組以上の間は効かない（261 ❌「一括で消し込まない」）
 */
export function shortChoiceIn(choice: ShortChoice | null, shortfall: number, feeAllowed: boolean): ShortChoiceKind | null {
  if (shortfall <= 0 || choice == null || choice.diff !== shortfall) return null;
  if (choice.kind === 'fee' && !feeAllowed) return null;
  return choice.kind;
}

/** 後端へ送る手数料（「手数料で締める」が効いている時の差額だけ。ほかは送らない＝今までの一部入金） */
export function shortFeeToSend(choice: ShortChoice | null, shortfall: number, feeAllowed: boolean): number | undefined {
  return shortChoiceIn(choice, shortfall, feeAllowed) === 'fee' ? shortfall : undefined;
}

const STORAGE_KEY = 'sale-ledger-pay-keys-v1';
/** 後端の請求の鍵と同じ形（SalesInspectionService.REQUEST_KEY） */
const KEY_SHAPE = /^[A-Za-z0-9_-]{8,64}$/;

/** sessionStorage が使えない環境（書けない・読めない）だけの置き場。従来どおり頁の記憶で動く */
let memory = new Map<number, string>();
let storageBroken = false;

function read(): Map<number, string> {
  if (storageBroken) return new Map(memory);
  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    storageBroken = true;
    return new Map(memory);
  }
  const out = new Map<number, string>();
  if (!raw) return out;
  try {
    const stored: unknown = JSON.parse(raw);
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [id, key] of Object.entries(stored)) {
        const customerId = Number(id);
        if (Number.isSafeInteger(customerId) && typeof key === 'string' && KEY_SHAPE.test(key)) out.set(customerId, key);
      }
    }
  } catch {
    // 壊れた中身は「鍵なし」と同じに扱う（画面を止めない）
  }
  return out;
}

function write(next: Map<number, string>) {
  memory = next;
  if (storageBroken) return;
  try {
    if (next.size === 0) window.sessionStorage.removeItem(STORAGE_KEY);
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(next)));
  } catch {
    storageBroken = true;
  }
}

/**
 * 買主ごとの入金の請求の鍵。鍵が在る＝「送った入金が立ったか、まだ後端に確かめていない」。
 *
 * 置き場は sessionStorage（同じタブの読み直しで残る・タブを閉じれば消える）。頁の記憶だけに置くと、
 * 送っている最中や返事が無いまま F5 を押した時に鍵ごと消え、誰も後端の席を閉じない
 * ＝遅れて立った 1 本目と、読み直した画面で打ち直した 2 本目の両方が立つ（A #1551 意見 ①）。
 * 残っていれば、載せ直した表がその買主を錠で塞いで確かめてから捨てる（SalesInspectionSheet の settlePending）。
 */
export const salePaymentKeys = {
  get(customerId: number): string | undefined { return read().get(customerId); },
  set(customerId: number, key: string): void { const next = read(); next.set(customerId, key); write(next); },
  delete(customerId: number): void { const next = read(); if (next.delete(customerId)) write(next); },
  keys(): number[] { return [...read().keys()]; },
};
