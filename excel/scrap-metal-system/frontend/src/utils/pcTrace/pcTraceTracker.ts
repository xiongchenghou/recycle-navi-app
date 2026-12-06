import { isSecretInput, isSecretName } from './pcTraceSecret';
import { pcTraceUuid } from './pcTraceUuid';
import type { PcTraceBatch, PcTraceEventOut, PcTraceValueSource } from './pcTraceTypes';

/**
 * 開単軌跡の追跡器（PC）。DOM にも axios にも触れない純粋な器。
 *
 * 🔴 鉄則: <b>ここの失敗を開単へ漏らさない</b>。全公開メソッドは try/catch で包み、壊れたら捨てる。
 * 🔴 打鍵のたびに配列やオブジェクトを作らない。打字中は閉じ込めた計数を 1 つ進めるだけ、
 *    FIELD の 1 件は blur で初めて作る。
 * 🔴 秘密の欄（password / pin / one-time-code）は<b>値も長さも打鍵数も</b>残さない。
 */

/** 値の上限（UTF-8 バイト）。後端 PcTraceService.MAX_VALUE_CHARS（字）より厳しい側 */
export const MAX_VALUE_BYTES = 2048;
/** meta の上限（UTF-8 バイト）。後端 MAX_META_BYTES と同じ */
export const MAX_META_BYTES = 4096;
/** 1 回の送信の上限件数（後端 MAX_BATCH） */
export const MAX_BATCH = 200;
/** 前端のキュー上限。超えたら古い方から捨てる */
export const MAX_QUEUE = 2000;
/** keepalive の fetch は本文 64KB が上限。余裕を見て 60KB で切る */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;
/** 同じ件を送り直すのは 1 回まで */
const MAX_RETRY = 1;

/** 軌跡の閉じ方。TAB_CLOSED = タブを閉じた（それまでは閉じた印が無く、analyze が最後の事象で打ち切っていた） */
export type PcTraceEndReason = 'PRINTED' | 'VOIDED' | 'CLOSED' | 'SWITCHED' | 'TAB_CLOSED';

/** 欄の付帯情報（値ではない）。row = 明細の何行目・layer = 開単頁の外へ描かれた浮き層（候補一覧・選択器）の中 */
export interface PcTraceFieldInfo { type?: string; autocomplete?: string; row?: number; layer?: boolean }

export type PcTraceRecordInput =
  Omit<PcTraceEventOut, 'eventUid' | 'traceId' | 'clientTs' | 'pcTabKey' | 'slipId' | 'counterSessionId' | 'isTest'>;

export interface PcTraceTracker {
  /** traceKey は「同じタブの何回目の開単か」まで含めた鍵（既定は pcTabKey）。同じタブでも次の 1 枚は別の軌跡 */
  startTrace(ctx: { pcTabKey: string; isTest: boolean; traceKey?: string }): string;
  setContext(patch: { slipId?: number; counterSessionId?: string; isTest?: boolean }): void;
  endTrace(reason: PcTraceEndReason): void;
  record(e: PcTraceRecordInput): void;
  /** 開いているタブの集合に無いタブの軌跡を閉じる（タブを閉じた）。閉じた数を返す */
  endTracesNotIn(openTabKeys: ReadonlySet<string>, reason: PcTraceEndReason): number;
  /** 🔴 非同期の結果（保存・印刷の完了）は、始めた時の軌跡へ書く。その間に別タブへ移っても current を汚さない */
  setContextFor(traceKey: string, patch: { slipId?: number; counterSessionId?: string; isTest?: boolean }): void;
  endTraceFor(traceKey: string, reason: PcTraceEndReason): void;
  recordFor(traceKey: string, e: PcTraceRecordInput): void;
  /** いま見えている軌跡の鍵（無ければ null）。API の要求を出した瞬間に控え、応答が来たら {@link recordStartedIn} で書く */
  currentKey(): string | null;
  /**
   * 🔴 要求を<b>出した時</b>の軌跡へ書く（応答が来た時に見ている軌跡ではない・無感監視 第 4 歩）。
   * その軌跡がもう閉じた／無い（鍵が null）なら、今の軌跡へ書く —— 落とさない
   */
  recordStartedIn(traceKey: string | null, e: PcTraceRecordInput): void;
  fieldFocus(field: string, value: string, el?: PcTraceFieldInfo): void;
  fieldKey(kind: 'key' | 'backspace' | 'paste' | 'compose'): void;
  fieldBlur(value: string, source?: PcTraceValueSource): void;
  flush(keepalive?: boolean): Promise<void>;
  setEnabled(on: boolean): void;
  pending(): number;
}

export interface PcTraceTrackerDeps {
  version: string;
  browserId: string;
  send: (batch: PcTraceBatch, keepalive: boolean) => Promise<void>;
  now?: () => number;
  uid?: () => string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

function byteLength(s: string): number {
  return encoder.encode(s).length;
}

/** UTF-8 のバイト数で切る（文字の途中で切れた端は落とす） */
export function truncateUtf8(s: string, maxBytes: number): string {
  const bytes = encoder.encode(s);
  if (bytes.length <= maxBytes) return s;
  let end = maxBytes;
  // 継続バイト（10xxxxxx）の上で止まったら先頭バイトまで戻る
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return decoder.decode(bytes.slice(0, end));
}

function capMeta(meta: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  try {
    return byteLength(JSON.stringify(meta)) > MAX_META_BYTES ? { truncated: true } : meta;
  } catch {
    return { truncated: true };
  }
}

function defaultUid(): string {
  return pcTraceUuid();
}

interface TraceState {
  traceId: string;
  pcTabKey: string;
  isTest: boolean;
  slipId?: number;
  counterSessionId?: string;
  ended: boolean;
  endReason?: PcTraceEndReason;
}

interface QueueItem {
  ev: PcTraceEventOut;
  tries: number;
}

export function createPcTraceTracker(deps: PcTraceTrackerDeps): PcTraceTracker {
  const now = deps.now ?? (() => Date.now());
  const uid = deps.uid ?? defaultUid;

  const traces = new Map<string, TraceState>();
  let current: TraceState | null = null;
  let queue: QueueItem[] = [];
  let enabled = true;
  let inflight: Promise<void> = Promise.resolve();

  // 欄の計数（打字中はこれだけを進める）
  let fieldName: string | null = null;
  let fieldSecret = false;
  let fieldBefore = '';
  let fieldStart = 0;
  let fieldRow: number | undefined;
  let fieldLayer = false;
  let nKeys = 0;
  let nBackspaces = 0;
  let nPastes = 0;
  let nComposes = 0;

  function push(trace: TraceState, e: PcTraceRecordInput): void {
    const ev: PcTraceEventOut = {
      ...e,
      eventUid: uid(),
      traceId: trace.traceId,
      pcTabKey: trace.pcTabKey,
      slipId: trace.slipId,
      counterSessionId: trace.counterSessionId,
      isTest: trace.isTest,
      clientTs: now(),
    };
    if (ev.valueBefore !== undefined) ev.valueBefore = truncateUtf8(ev.valueBefore, MAX_VALUE_BYTES);
    if (ev.valueAfter !== undefined) ev.valueAfter = truncateUtf8(ev.valueAfter, MAX_VALUE_BYTES);
    ev.meta = capMeta(ev.meta);
    queue.push({ ev, tries: 0 });
    while (queue.length > MAX_QUEUE) queue.shift();
  }

  function setCtx(trace: TraceState | null, patch: { slipId?: number; counterSessionId?: string; isTest?: boolean }): void {
    try {
      if (!trace) return;
      if (patch.slipId !== undefined) trace.slipId = patch.slipId;
      if (patch.counterSessionId !== undefined) trace.counterSessionId = patch.counterSessionId;
      if (patch.isTest !== undefined) trace.isTest = patch.isTest;
    } catch { /* 捨てる */ }
  }

  function end(trace: TraceState | null, reason: PcTraceEndReason): void {
    try {
      if (!trace || trace.ended) return;
      if (enabled) push(trace, { type: 'TRACE_END', meta: { reason } });
      trace.ended = true;
      trace.endReason = reason;
    } catch { /* 捨てる */ }
  }

  function recordTo(trace: TraceState | null, e: PcTraceRecordInput): void {
    try {
      if (!enabled || !trace || trace.ended) return;
      // 秘密の名前の欄は、呼び出し側が誤って渡しても落とす
      if (isSecretName(e.field) || isSecretName(e.target)) return;
      push(trace, e);
    } catch { /* 捨てる */ }
  }

  function resetField(): void {
    fieldName = null;
    fieldSecret = false;
    fieldBefore = '';
    fieldRow = undefined;
    fieldLayer = false;
    nKeys = nBackspaces = nPastes = nComposes = 0;
  }

  function takeBatch(keepalive: boolean): QueueItem[] {
    if (!keepalive) return queue.slice(0, MAX_BATCH);
    const budget = KEEPALIVE_MAX_BYTES - 512; // 外枠（version・browserId）の余白
    const out: QueueItem[] = [];
    let used = 0;
    for (const item of queue) {
      if (out.length >= MAX_BATCH) break;
      const size = byteLength(JSON.stringify(item.ev)) + 1;
      if (out.length > 0 && used + size > budget) break;
      out.push(item);
      used += size;
    }
    return out;
  }

  async function run(keepalive: boolean): Promise<void> {
    while (queue.length > 0) {
      const items = takeBatch(keepalive);
      queue = queue.slice(items.length);
      try {
        await deps.send({ appVersion: deps.version, browserId: deps.browserId, events: items.map((i) => i.ev) }, keepalive);
      } catch {
        // 1 回だけ戻す。2 回目は捨てる（営業を止めない）
        const back = items.filter((i) => i.tries < MAX_RETRY).map((i) => ({ ev: i.ev, tries: i.tries + 1 }));
        queue = [...back, ...queue].slice(-MAX_QUEUE);
        return;
      }
    }
  }

  return {
    startTrace(ctx) {
      try {
        const key = ctx.traceKey ?? ctx.pcTabKey;
        const existing = traces.get(key);
        if (existing && !existing.ended) {
          const switched = current !== null && current !== existing;
          const from = current?.pcTabKey;
          current = existing;
          if (switched && enabled) push(existing, { type: 'TAB_SWITCH', meta: { from } });
          return existing.traceId;
        }
        const from = current && !current.ended ? current.pcTabKey : undefined;
        const trace: TraceState = { traceId: uid(), pcTabKey: ctx.pcTabKey, isTest: ctx.isTest, ended: false };
        // 同じ鍵（同じタブの同じ 1 枚）の軌跡が印刷・作廃で閉じた後に戻ってきた＝再印刷・作廃・見直し。
        // 伝票は同じなので伝票 id・受付を引き継ぎ、前の軌跡を名乗る（それまでは伝票の無い軌跡になり、元の単へ戻せなかった）
        const resumed = existing?.ended ? existing : undefined;
        if (resumed) {
          trace.slipId = resumed.slipId;
          trace.counterSessionId = resumed.counterSessionId;
          trace.isTest = resumed.isTest || ctx.isTest;
        }
        traces.set(key, trace);
        current = trace;
        if (enabled) {
          push(trace, resumed ? { type: 'TRACE_START', meta: { resumedFrom: resumed.traceId, after: resumed.endReason ?? null } } : { type: 'TRACE_START' });
          if (from !== undefined && from !== ctx.pcTabKey) push(trace, { type: 'TAB_SWITCH', meta: { from } });
        }
        return trace.traceId;
      } catch {
        return '';
      }
    },

    setContext(patch) { setCtx(current, patch); },
    endTrace(reason) { end(current, reason); },
    record(e) { recordTo(current, e); },
    endTracesNotIn(openTabKeys, reason) {
      let n = 0;
      try {
        for (const [key, trace] of traces) {
          if (openTabKeys.has(trace.pcTabKey)) continue;
          if (!trace.ended) { end(trace, reason); n++; }
          traces.delete(key); // 閉じたタブの軌跡は二度と使わない（Map を太らせない）
          if (current === trace) current = null;
        }
      } catch { /* 捨てる */ }
      return n;
    },
    setContextFor(traceKey, patch) { setCtx(traces.get(traceKey) ?? null, patch); },
    endTraceFor(traceKey, reason) { end(traces.get(traceKey) ?? null, reason); },
    recordFor(traceKey, e) { recordTo(traces.get(traceKey) ?? null, e); },
    currentKey() {
      try {
        if (!current) return null;
        for (const [key, trace] of traces) if (trace === current) return key;
      } catch { /* 下へ */ }
      return null;
    },
    recordStartedIn(traceKey, e) {
      try {
        const started = traceKey === null ? undefined : traces.get(traceKey);
        recordTo(started && !started.ended ? started : current, e);
      } catch { /* 捨てる */ }
    },

    fieldFocus(field, value, el) {
      try {
        resetField();
        fieldName = field;
        fieldSecret = isSecretInput(field, el);
        if (fieldSecret) return; // 値も長さも持たない
        fieldBefore = value;
        fieldStart = now();
        fieldRow = el?.row;
        fieldLayer = el?.layer === true;
      } catch { /* 捨てる */ }
    },

    fieldKey(kind) {
      // 🔴 ここは打鍵ごとに呼ばれる。計数を進めるだけ
      if (fieldName === null || fieldSecret) return;
      if (kind === 'key') nKeys++;
      else if (kind === 'backspace') nBackspaces++;
      else if (kind === 'paste') nPastes++;
      else nComposes++;
    },

    fieldBlur(value, source) {
      try {
        const name = fieldName;
        if (name === null || fieldSecret) { resetField(); return; }
        const touched = nKeys + nBackspaces + nPastes + nComposes > 0;
        const changed = value !== fieldBefore;
        if (!enabled || !current || current.ended || (!changed && !touched)) { resetField(); return; }
        const ocr = source === 'OCR';
        const meta: Record<string, unknown> = { keys: nKeys, backspaces: nBackspaces };
        if (nPastes > 0) meta.pastes = nPastes;
        if (nComposes > 0) meta.composes = nComposes;
        if (fieldRow !== undefined) meta.row = fieldRow;
        if (fieldLayer) meta.layer = true;
        const valueSource: PcTraceValueSource | undefined =
          source ?? (nPastes > 0 ? 'PASTED' : nKeys > 0 ? 'TYPED' : undefined);
        push(current, {
          type: 'FIELD',
          field: name,
          valueSource,
          // OCR が埋めた値は残さない（出どころの印だけ）
          valueBefore: ocr ? undefined : fieldBefore,
          valueAfter: ocr ? undefined : value,
          dwellMs: Math.max(0, now() - fieldStart),
          meta,
        });
        resetField();
      } catch { resetField(); }
    },

    flush(keepalive = false) {
      // 直前の送信が終わってから走らせる（順序と二重送信を避ける）。keepalive の最後の一束も取りこぼさない
      inflight = inflight.then(() => run(keepalive)).catch(() => undefined);
      return inflight;
    },

    setEnabled(on) {
      enabled = on;
    },

    pending() {
      return queue.length;
    },
  };
}
