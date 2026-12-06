/**
 * 外場の端末が画面を作り直しても（再読み込み・閉じて開き直す・iPad の Safari が裏で落とした後）覚えておくこと（#960 Codex P1）。
 *
 * - tracked: 一覧で見ていた来場。一覧から消えたかどうかは「前に見ていた」と比べて分かる —— 覚えていないと、
 *   内場が戻したまま強制印刷した来場が消えても気づけず、「伝票に入っていない N か所」を外場へ言えない
 * - notices: まだ「わかった」を押していない強制印刷の知らせ。押すまで出し続ける
 *
 * 置き場は localStorage（この端末だけ）。来場は当日だけなので 1 日を過ぎた分は読むときに捨てる。
 * 置けない・読めないときは今までどおり（画面の間だけ覚える）—— 外場の操作は止めない。
 */
export type FieldCursor = { epoch: number; seq: number };
/**
 * unsent: 戻された後に直した数（全部）。edits: 直した所ごとの作業の位置（null＝位置が取れなかった）と、その戻し（returnId）。
 * 内場が強制印刷したとき、PC が取り込んでいた位置より後の分だけを「伝票に入っていない」と数える（V164・T 実測 10-19 A）。
 * edits は後から足した —— 無い（旧い覚え書き）なら unsent をそのまま使う
 */
export type FieldTracked = { workId: string; vehicleNo: string; unsent: number; at: number; returnId?: string; edits?: Record<string, FieldCursor | null> };
/** slipNo は後から足した（小札「№N 印刷済み」）—— 無い（旧い覚え書き）なら車番で出す */
export type FieldForcedNotice = { workId: string; vehicleNo: string; printedAt: number | null; unsent: number; at: number; slipNo?: number | null };
export type FieldPortMemoryState = { tracked: FieldTracked[]; notices: FieldForcedNotice[] };

export type FieldPortMemory = {
  load(now: number): FieldPortMemoryState;
  save(state: FieldPortMemoryState): void;
};

const KEY = 'field-port-memory/1';
const MAX_AGE_MS = 24 * 3600_000;

const isTracked = (t: unknown): t is FieldTracked => {
  const v = t as FieldTracked | null;
  return !!v && typeof v.workId === 'string' && typeof v.vehicleNo === 'string' && typeof v.unsent === 'number' && typeof v.at === 'number';
};
const isCursor = (c: unknown): c is FieldCursor => {
  const v = c as FieldCursor | null;
  return !!v && Number.isSafeInteger(v.epoch) && Number.isSafeInteger(v.seq);
};
/** edits・returnId は形が合わなければその 2 つだけ捨てる（来場の覚え書きは残す＝unsent で数える） */
const withValidEdits = (t: FieldTracked): FieldTracked => {
  const { edits, returnId, ...rest } = t;
  const ok = typeof returnId === 'string' && !!edits && typeof edits === 'object' && !Array.isArray(edits)
    && Object.values(edits).every((c) => c === null || isCursor(c));
  return ok ? { ...rest, returnId, edits } : rest;
};
const isNotice = (n: unknown): n is FieldForcedNotice => isTracked(n) && ((n as FieldForcedNotice).printedAt === null || typeof (n as FieldForcedNotice).printedAt === 'number');

/** 番号は形が合わなければ番号だけ捨てる（知らせは残す＝車番で出す） */
const withValidSlipNo = (n: FieldForcedNotice): FieldForcedNotice => {
  if (n.slipNo === undefined || n.slipNo === null || typeof n.slipNo === 'number') return n;
  const { slipNo: _bad, ...rest } = n;
  return rest;
};

/** 読んだ値から、形の合う・1 日以内の分だけ残す */
export function freshFieldPortMemory(raw: unknown, now: number): FieldPortMemoryState {
  const v = (raw ?? {}) as { tracked?: unknown; notices?: unknown };
  const young = (x: { at: number }) => now - x.at < MAX_AGE_MS;
  return {
    tracked: Array.isArray(v.tracked) ? v.tracked.filter(isTracked).filter(young).map(withValidEdits) : [],
    notices: Array.isArray(v.notices) ? v.notices.filter(isNotice).filter(young).map(withValidSlipNo) : [],
  };
}

/** この端末の localStorage に置く（本番） */
export function localFieldPortMemory(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): FieldPortMemory {
  return {
    load(now) {
      try {
        const raw = storage.getItem(KEY);
        return freshFieldPortMemory(raw ? JSON.parse(raw) : null, now);
      } catch {
        return { tracked: [], notices: [] };
      }
    },
    save(state) {
      try {
        if (state.tracked.length === 0 && state.notices.length === 0) storage.removeItem(KEY);
        else storage.setItem(KEY, JSON.stringify(state));
      } catch { /* 置けなければ画面の間だけ覚える */ }
    },
  };
}

/** 手元の変数に置く（テスト・見本。2 つのランタイムで共有すると「画面の作り直し」を再現できる） */
export function memoryFieldPortMemory(initial?: FieldPortMemoryState): FieldPortMemory & { state: FieldPortMemoryState } {
  const box = { state: initial ?? { tracked: [], notices: [] } };
  return {
    get state() { return box.state; },
    load: (now) => freshFieldPortMemory(JSON.parse(JSON.stringify(box.state)), now),
    save: (state) => { box.state = JSON.parse(JSON.stringify(state)); },
  };
}
