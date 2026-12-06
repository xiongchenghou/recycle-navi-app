/**
 * OCR 平板の使用統計の追跡器（大王 2026-10-18「就好像 google 广告分析一下」）。
 *
 * <p>「どの頁に何秒いたか・どの釦を押したか・どの欄を直したか・どこで止められたか・どこで超時／取消になったか」を
 * 溜めて束で送る。後端は {@code POST /counter-agent/ux-events}（V159）。</p>
 *
 * <ul>
 *   <li>🔴 <b>営業を止めない</b>: 送信の失敗・例外はすべて握りつぶす。1 回だけ戻して次の便で送り直し、
 *       それも駄目なら捨てる。客の操作を 1 ミリ秒も待たせない（送るのは裏の便だけ）。</li>
 *   <li>🔴 <b>客の資料を送らない</b>: 頁名・控件名は `counterUxVocabulary.ts` の列挙に在る語だけ（後端も同じ一覧で受ける）。
 *       外れたら事象ごと捨てる。欄を直したことは送っても、何に直したかは持ってすらいない。</li>
 *   <li>頁は 2 つの持ち場が報告する（受付頁＝外側・確認頁の内側＝内側。声の持ち場と同じ分け方）。
 *       持ち主でない側の null は今の頁を消さない —— 内側の片付けが外側の新しい頁を消さないため。</li>
 * </ul>
 */
import { isUxApiControl, isUxPage, isUxVoiceControl, uxControlName } from './counterUxVocabulary';

export type UxEventType =
  | 'PAGE_ENTER' | 'PAGE_LEAVE' | 'TAP' | 'BACK' | 'CALL_STAFF' | 'FIELD_EDIT' | 'VALIDATION_BLOCK' | 'TIMEOUT' | 'CANCEL'
  | 'VOICE' | 'API';

export interface UxEventOut {
  eventUid: string;
  sessionId?: string | null;
  type: UxEventType;
  page: string;
  control?: string;
  dwellMs?: number;
  /** API だけ: 待った全体（dwellMs）のうち後端が処理した ms。応答頭が読めなかった便は持たない */
  serverMs?: number;
  /** API だけ: 応答の状態（通信が切れて応答が無い便は 0） */
  httpStatus?: number;
  clientTs: number;
}

export interface UxBatch {
  appVersion: string;
  events: UxEventOut[];
}

export interface CounterUxTrackerDeps {
  version: string;
  send: (batch: UxBatch) => Promise<void>;
  now?: () => number;
  uid?: () => string;
}

/** 後端が 1 回に受ける上限 */
export const UX_BATCH_MAX = 200;
/** 端末に溜めておく上限（越えたら古いものから捨てる） */
export const UX_QUEUE_MAX = 500;
/** 後端の停留の上限（1 時間） */
export const UX_DWELL_MAX_MS = 3_600_000;
/** 接口 1 回の待ちの上限（後端 `MAX_API_MS`・列の CHECK と同じ）。越えた便は壊れた計時として捨てる */
export const UX_API_MAX_MS = 600_000;

export interface CounterUxTracker {
  /** 持ち場 `owner` がいま見せている頁。null＝この持ち場は今は頁を持たない */
  setPage(owner: string, page: string | null, sessionId: string | null | undefined): void;
  /** 今の頁に付く事象（釦・欄・止められた・超時・取消）。`ms` は長さを持つ事象だけ（後端は slot-hidden の長さだけ受ける） */
  event(type: Exclude<UxEventType, 'PAGE_ENTER' | 'PAGE_LEAVE' | 'VOICE' | 'API'>, control?: string, ms?: number): void;
  /** 今の頁で鳴らした声 1 回の行く末（控件名は「句.言語.結果」・`ms` は結果ごとの長さ） */
  voice(control: string, ms?: number): void;
  /**
   * 今の頁で叩いた接口 1 回（無感監視 第 4 歩・裁定 302）。`control`＝`api:confirm` の形（語彙の白名単だけ）、
   * `ms`＝待った全体、`serverMs`＝そのうち後端、`status`＝応答の状態（応答が無ければ 0）。
   * 頁が無いとき（待機画面の長い待ちなど）は捨てる。🔴 URL の問い合わせ・本文・番号は受け取りすらしない。
   */
  api(control: string, ms: number, serverMs?: number, status?: number): void;
  /** 溜まった分を送る。投げない */
  flush(): Promise<void>;
  /** 画面が隠れる直前に今の頁を閉じる（停留を取りこぼさない） */
  closePage(): void;
  /** 画面が戻ったら、閉じた頁へ入り直す（隠れていた時間を停留に数えない） */
  resume(): void;
  pending(): number;
}

function defaultUid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* 下へ */ }
  // randomUUID の無い古い端末: UUID v4 の形だけ作る（衝突しても再送扱いで 1 件落ちるだけ）
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function createCounterUxTracker(deps: CounterUxTrackerDeps): CounterUxTracker {
  const now = deps.now ?? (() => Date.now());
  const uid = deps.uid ?? defaultUid;
  let queue: UxEventOut[] = [];
  /** 1 回失敗して戻した分（次も駄目なら捨てる） */
  const retried = new Set<string>();
  let current: { owner: string; page: string; sessionId: string | null; enteredAt: number; edited?: Set<string> } | null = null;
  let flushing = false;
  let closed: { owner: string; page: string; sessionId: string | null } | null = null;

  const push = (e: UxEventOut) => {
    queue.push(e);
    if (queue.length > UX_QUEUE_MAX) queue = queue.slice(queue.length - UX_QUEUE_MAX);
  };

  const leave = () => {
    if (!current) return;
    const t = now();
    push({
      eventUid: uid(), sessionId: current.sessionId, type: 'PAGE_LEAVE', page: current.page,
      dwellMs: Math.min(UX_DWELL_MAX_MS, Math.max(0, t - current.enteredAt)), clientTs: t,
    });
    current = null;
  };

  return {
    setPage(owner, page, sessionId) {
      try {
        closed = null;
        const sid = sessionId || null;
        if (page == null) {
          if (current?.owner === owner) leave();
          return;
        }
        if (!isUxPage(page)) return;
        if (current && current.page === page && current.sessionId === sid) {
          current.owner = owner;
          return;
        }
        leave();
        const t = now();
        current = { owner, page, sessionId: sid, enteredAt: t };
        push({ eventUid: uid(), sessionId: sid, type: 'PAGE_ENTER', page, clientTs: t });
      } catch { /* 統計は営業を止めない */ }
    },
    event(type, control, ms) {
      try {
        if (!current) return;
        if (control != null) {
          // 🔴 語彙（列挙の白名単）に在る名前だけ。形が機械の語でも、載っていなければ送らない（#930 審査）
          const named = uxControlName(control);
          if (named == null) return;
          control = named;
        }
        // 欄を直したのは 1 頁につき 1 欄 1 回（鍵盤は 1 字ごとに呼ぶので、字数を数えない）
        if (type === 'FIELD_EDIT' && control != null) {
          current.edited ??= new Set();
          if (current.edited.has(control)) return;
          current.edited.add(control);
        }
        push({
          eventUid: uid(), sessionId: current.sessionId, type, page: current.page,
          ...(control != null ? { control } : {}),
          ...(typeof ms === 'number' && Number.isFinite(ms) ? { dwellMs: Math.min(UX_DWELL_MAX_MS, Math.max(0, Math.round(ms))) } : {}),
          clientTs: now(),
        });
      } catch { /* 統計は営業を止めない */ }
    },
    voice(control, ms) {
      try {
        if (!current || !isUxVoiceControl(control)) return;
        const dwell = typeof ms === 'number' && Number.isFinite(ms)
          ? Math.min(UX_DWELL_MAX_MS, Math.max(0, Math.round(ms))) : undefined;
        push({
          eventUid: uid(), sessionId: current.sessionId, type: 'VOICE', page: current.page, control,
          ...(dwell != null ? { dwellMs: dwell } : {}), clientTs: now(),
        });
      } catch { /* 統計は営業を止めない */ }
    },
    api(control, ms, serverMs, status) {
      try {
        if (!current || !isUxApiControl(control)) return;
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > UX_API_MAX_MS) return;
        const dwell = Math.round(ms);
        const srv = typeof serverMs === 'number' && Number.isInteger(serverMs) && serverMs >= 0 && serverMs <= UX_API_MAX_MS
          ? serverMs : undefined;
        const st = typeof status === 'number' && Number.isInteger(status) && status >= 0 && status <= 599 ? status : undefined;
        push({
          eventUid: uid(), sessionId: current.sessionId, type: 'API', page: current.page, control, dwellMs: dwell,
          ...(srv != null ? { serverMs: srv } : {}),
          ...(st != null ? { httpStatus: st } : {}),
          clientTs: now(),
        });
      } catch { /* 統計は営業を止めない */ }
    },
    closePage() {
      try {
        if (current) closed = { owner: current.owner, page: current.page, sessionId: current.sessionId };
        leave();
      } catch { /* 統計は営業を止めない */ }
    },
    resume() {
      try {
        const c = closed;
        closed = null;
        if (!c || current) return;
        const t = now();
        current = { ...c, enteredAt: t };
        push({ eventUid: uid(), sessionId: c.sessionId, type: 'PAGE_ENTER', page: c.page, clientTs: t });
      } catch { /* 統計は営業を止めない */ }
    },
    pending: () => queue.length,
    async flush() {
      if (flushing) return;
      flushing = true;
      try {
        while (queue.length > 0) {
          const batch = queue.slice(0, UX_BATCH_MAX);
          queue = queue.slice(batch.length);
          try {
            await deps.send({ appVersion: deps.version, events: batch });
            for (const e of batch) retried.delete(e.eventUid);
          } catch {
            // 1 回だけ前へ戻す。2 回目の失敗は捨てる（電波が無い日に溜め続けない）
            const back = batch.filter(e => !retried.has(e.eventUid));
            for (const e of batch) {
              if (retried.has(e.eventUid)) retried.delete(e.eventUid);
              else retried.add(e.eventUid);
            }
            queue = [...back, ...queue].slice(-UX_QUEUE_MAX);
            return;
          }
        }
      } catch { /* 統計は営業を止めない */ } finally {
        flushing = false;
      }
    },
  };
}
