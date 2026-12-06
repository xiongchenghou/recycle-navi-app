import type { CounterAutofillHeld } from '../api/counter';

/**
 * 証件の自動更新を護欄で止めたカードの状態と判定（大王 2026-11-04・裁定 190〔仮番〕・
 * D 草稿 https://claude.ai/artifact/D7WEytMs3HNqniUWw8dpyU ）。JSX に判定を書かないためここへ寄せる。
 */
export interface AutofillHeldState {
  sessionId: string;
  slipId: number;
  /** 受け取ったときの counterResetAt。受付をタブから放したら出さない */
  resetAt: number | null | undefined;
  held: CounterAutofillHeld;
  folded: boolean;
}

/**
 * attach-slip の結果を反映する。
 * 🔴 <b>結果に held が無くても、同じ受付の未決のカードを消さない</b>: 手で選んだ老客（B 路）は 2 回目の attach で
 * 「渡す前から写しがある」扱いになり後端が何も返さない。ここで消すと、押す前の保存・印刷でカードが黙って消える。
 * 操作員が「今の登録のまま」を押した受付は後端が返さないので、再び出ることもない。
 * 消すのは、後端がその場で揃えた（カードが古い）ときと、別の受付の結果が来たときだけ。
 */
export function nextAutofillHeld(prev: AutofillHeldState | null, next: {
  sessionId: string;
  slipId: number;
  resetAt: number | null | undefined;
  held: CounterAutofillHeld | null | undefined;
  transcribed: boolean;
}): AutofillHeldState | null {
  if (next.held) {
    const same = prev != null && prev.sessionId === next.sessionId
      && prev.held.customerId === next.held.customerId && prev.held.reason === next.held.reason;
    return { sessionId: next.sessionId, slipId: next.slipId, resetAt: next.resetAt, held: next.held, folded: same && prev.folded };
  }
  if (prev == null || prev.sessionId !== next.sessionId || next.transcribed) return null;
  return prev;
}

/**
 * いまのタブに出してよいカード。客が替わった・受付を放した・別の伝票へ移ったら出さない（押されなければ登録は変わらない）。
 * 🔴 続き伝票は束のどの枚でも同じ受付（結び付けは 1 枚目→続きの順なので、最後に返った Held の伝票は 1 枚目ではない）。
 * 後端の押す口も束の中ならどの枚でも通る。
 */
export function autofillHeldFor(state: AutofillHeldState | null, tab: {
  customerId?: number | null;
  counterResetAt?: number | null;
  savedSlipId?: number | null;
  continuationSlips?: ReadonlyArray<{ slipId: number }>;
}): AutofillHeldState | null {
  if (state == null || state.held.customerId !== tab.customerId) return null;
  if ((state.resetAt ?? null) !== (tab.counterResetAt ?? null)) return null;
  if (tab.savedSlipId != null && tab.savedSlipId !== state.slipId
    && !tab.continuationSlips?.some((slip) => slip.slipId === state.slipId)) return null;
  return state;
}

const compact = (s: string | null | undefined) => (s ?? '').replace(/\s/g, '');   // \s は全角空白も含む

/**
 * 「違う」を付ける欄。氏名は後端が違うと判定したときだけ（前方一致の「検証門」と「検証門 一郎」は違うと言わない）。
 * 生年月日・住所は両方に値があって違うときだけ（片方が空なら違うとは言わない）。
 */
export function autofillDiffs(held: CounterAutofillHeld): { name: boolean; birth: boolean; address: boolean } {
  const { current, document } = held;
  return {
    name: held.reason === 'NAME_MISMATCH',
    birth: !!current.birthDate && !!document.birthDate && current.birthDate !== document.birthDate,
    address: !!compact(current.address) && !!compact(document.address) && compact(current.address) !== compact(document.address),
  };
}

/** 見出しの件数。証件の画像を持つ登録だけ数える（今の客が持っていなければ第 1 枚に出すが数えない・大王 11-04 第 1 条） */
export function autofillHeldImageCount(held: CounterAutofillHeld): number {
  return held.candidates.filter((c) => c.hasIdImage).length + held.moreCandidates;
}

/** 小図を問い合わせる客（カード 1 枚につき 1 回・画像を持たない今の客は聞かない） */
export function autofillThumbIds(held: CounterAutofillHeld): number[] {
  return held.reason === 'SAME_PLATE_SURNAME' ? held.candidates.filter((c) => c.hasIdImage).map((c) => c.customerId) : [];
}

/** yyyy-MM-dd → yyyy/MM/dd。無ければ — */
export function autofillBirthLabel(iso: string | null | undefined): string {
  return iso ? iso.replace(/-/g, '/') : '—';
}

/** yyyy-MM-dd → MM/dd。無ければ — */
export function autofillVisitLabel(iso: string | null | undefined): string {
  return iso && iso.length >= 10 ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}` : '—';
}

/** 読み取った時刻（LocalDateTime の文字列）を見出し用に分ける。今日かどうかは東京の日付で見る。読めなければ null */
export function autofillReadAt(iso: string | null | undefined, now: Date = new Date()):
  { today: boolean; date: string; time: string } | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)) return null;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(now);
  return { today: iso.slice(0, 10) === today, date: `${iso.slice(5, 7)}/${iso.slice(8, 10)}`, time: iso.slice(11, 16) };
}
