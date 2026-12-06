import { useEffect } from 'react';
import { fetchScreenConfig, sendScreenChunk } from '../api/counterScreen';
import { ScreenChunker, newPageId, type RecordedEvent } from '../utils/counterScreenRecorder';
import { flushQuietMs, TouchGate } from '../utils/counterScreenGate';
import { isScreenRecordingPaused, onScreenPauseChange } from '../utils/counterScreenPause';
import { SCREEN_TAG_SIGNING, SCREEN_TAG_SIGNING_END } from '../utils/counterScreenStatus';
import { onScreenTrace } from '../utils/counterScreenTrace';

/**
 * 束を送る間隔の目安。指が触れている間は送らないので、観る側の遅れはこれより延びることがある。
 * 1000 → 400（大王 2026-10-18 提速）。送るのは差分の小さな束だけで、重い全体スナップショットの頻度は変えない
 */
const FLUSH_MS = 400;
/** 2 分ごとに全体スナップショットを取り直す（途中から観る人の待ちと、録画の量の折り合い）。指が離れている時だけ */
const CHECKOUT_MS = 120_000;
/**
 * 画面が動かない間も 30 秒ごとに「生きている」印を送る。待機画面は DOM が変わらないので、
 * これが無いと観る側は 90 秒で「OCR 端末から画面が来ていない」と言ってしまう（2026-10-16 実測）。
 */
const HEARTBEAT_MS = 30_000;
/** 止まっている（管理者が止めた・容量の上限）間に後端へ聞き直す間隔 */
const CONFIG_RETRY_MS = 60_000;
/** pointerup を取りこぼしたまま「触れている」で固まらない保険 */
const STUCK_TOUCH_MS = 60_000;

type Win = Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };

/**
 * OCR 端末の画面を PC へ映す（大王 2026-10-16「客が立ち止まっているのに何が出ているか分からない」）。
 *
 * <p>🔴 <b>署名・OCR の操作を一切重くしない</b>（大王「签名绝对不能卡…任何时候都不能卡」）。そのために:</p>
 * <ul>
 *   <li>署名欄・手書き欄が出ている間は<b>rrweb ごと止める</b>（{@code useScreenRecordingPause}）。
 *       観る側へは「署名中」の印を 1 つ送るだけで、筆の事象には録画の受け手が 1 つも付かない。
 *       canvas はそれ以外の頁でも録らない（画像にする仕事が一番重い）</li>
 *   <li>全体スナップショット・圧縮・送信は<b>指が離れて少し経ってから</b>、しかも端末が暇なとき（idle）だけ</li>
 *   <li>後端が「止めよ」と言えば rrweb ごと止め、60 秒ごとに聞き直すだけになる。録画を止めた・容量の上限の間も
 *       生中継は続くので、後端は今は止めよと言わない（大王裁定 2026-10-16「只停录像」）</li>
 *   <li>ここで起きた失敗は全部握りつぶす。画面中継は観る側の便利であって端末の業務ではない</li>
 * </ul>
 * <p>録画は後端で 48 時間保存され、回放は管理員だけ（大王裁定）。</p>
 */
export function useCounterScreenRecorder(credential: string | null): void {
  useEffect(() => {
    if (!credential) return;
    const w = window as Win;
    const gate = new TouchGate();
    let cancelled = false;
    let recordFn: typeof import('rrweb').record | undefined;
    let stop: (() => void) | undefined;
    let tick: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let chunker: ScreenChunker | undefined;
    let snapshotDue = false;
    let lastSnapshotAt = 0;
    let lastHeartbeatAt = 0;
    let lastDownAt = 0;
    let idleQueued = false;
    let paused = isScreenRecordingPaused();

    const onDown = (e: PointerEvent) => { gate.pointerDown(e.pointerId); lastDownAt = Date.now(); };
    const onUp = (e: PointerEvent) => gate.pointerUp(e.pointerId, Date.now());
    const listen = { capture: true, passive: true } as const;

    /** rrweb を通さず印だけ積む（rrweb の Custom = 5。観る側の Replayer はそのまま読める） */
    const mark = (tag: string, payload: Record<string, string | number | boolean> = {}) => {
      chunker?.push({ type: 5, timestamp: Date.now(), data: { tag, payload } } as RecordedEvent);
    };
    // 平板の他の部品が残す追跡の印（読めなかった理由など）も同じ録画へ積む。新しい後端の端点は開けない
    const offTrace = onScreenTrace((tag, payload) => mark(tag, payload));

    const stopRrweb = () => {
      try { stop?.(); } catch { /* noop */ }
      stop = undefined;
    };

    /**
     * 🔴 隠れている頁は何も送らない（2026-10-17 署名後に投屏が骨格のまま止まった件）。同じ端末の資格で受付頁が
     * 2 枚開いていると、観る側は最後に全体スナップショットを送った頁へ乗り換える。隠れたタブが 2 分ごとの
     * 取り直しを送るたびに観る側を奪い、客が触っている頁の変化は映らなくなる（徽章は「直播中」のまま）。
     * 隠れたら送り残しを出して rrweb を止め、表に戻ったら tick が起こし直す（＝取り直しで観る側を取り戻す）。
     */
    const hidden = () => document.visibilityState === 'hidden';
    const onHide = () => {
      gate.reset(Date.now());
      if (hidden()) {
        stopRrweb();
        void chunker?.flush();
      }
    };

    const halt = () => {
      if (tick) clearInterval(tick);
      tick = undefined;
      stopRrweb();
      chunker = undefined;
    };

    const scheduleRetry = () => {
      if (cancelled) return;
      retry = setTimeout(() => { void begin(); }, CONFIG_RETRY_MS);
    };

    const quietMs = () => flushQuietMs(paused);

    /** 端末が暇なときに 1 回だけ走らせる（Safari は requestIdleCallback が無いので次の macrotask） */
    const whenIdle = (fn: () => void) => {
      if (idleQueued) return;
      idleQueued = true;
      // 隠れたかは走る瞬間に見直す。隠れたタブの暇は timeout で最大 2 秒遅れ、その間に隠れていれば
      // 隠れた頁で rrweb を起こして取り直し、観る側を奪ってしまう（Codex P2・A P3 2026-10-17）
      const run = () => { idleQueued = false; if (!cancelled && !hidden() && gate.isQuiet(Date.now(), quietMs())) fn(); };
      if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 2000 });
      else setTimeout(run, 0);
    };

    /** rrweb を起こす。record() を呼んだ瞬間に全体スナップショットを取るので、指が離れていて暇な時だけ */
    const startRrweb = (c: ScreenChunker) => {
      if (!recordFn || stop || paused) return;
      stop = recordFn({
        emit: (event) => c.push(event as RecordedEvent),
        // 全体スナップショットは自分で、指が離れている時だけ取る（rrweb の checkoutEveryNms は時を選ばない）
        recordCanvas: false,
        sampling: { mousemove: 100, scroll: 150, input: 'last' },
      }) ?? undefined;
      lastSnapshotAt = Date.now();
      snapshotDue = false;
    };

    // 署名・手書きの頁に入ったら即座に rrweb を止める。出たら、指が離れて暇になってから起こし直す
    const offPause = onScreenPauseChange((p) => {
      if (p === paused) return;
      paused = p;
      if (p) {
        stopRrweb();
        mark(SCREEN_TAG_SIGNING);
        // 印 1 つだけの小さな束。客が筆を下ろす前（頁が出た瞬間）に送り切る
        void chunker?.flush();
      } else {
        mark(SCREEN_TAG_SIGNING_END);
      }
    });

    const begin = async () => {
      try {
        // 止まっているなら rrweb を読み込みもしない（端末の負荷はゼロ）
        const directive = await fetchScreenConfig();
        if (cancelled) return;
        if (!directive.record) { scheduleRetry(); return; }
        recordFn = (await import('rrweb')).record;
        if (cancelled) return;
        const c = new ScreenChunker(newPageId(), sendScreenChunk, () => { snapshotDue = true; }, 5000, () => {
          halt();
          scheduleRetry();
        });
        chunker = c;
        lastHeartbeatAt = Date.now();
        if (paused) mark(SCREEN_TAG_SIGNING);
        tick = setInterval(() => {
          const now = Date.now();
          if (gate.touching && now - lastDownAt > STUCK_TOUCH_MS) gate.reset(now);
          if (hidden()) return; // 客の見ている画面ではない。取り直しも生存印も送らない
          if (!gate.isQuiet(now, quietMs())) return; // 指が触れている・離れた直後は何もしない
          whenIdle(() => {
            const t = Date.now();
            // 全体スナップショット（rrweb を起こす・取り直す）は重いので、従来どおり長く静かになってから
            const settled = gate.isQuiet(t);
            if (!paused && !stop) { if (settled) startRrweb(c); }
            else if (!paused && settled && (snapshotDue || t - lastSnapshotAt >= CHECKOUT_MS)) {
              snapshotDue = false;
              lastSnapshotAt = t;
              try { recordFn?.takeFullSnapshot(true); } catch { /* noop */ }
            }
            // 署名中も「生きている」は送る（観る側の秒が進み、「来ていない」と言わせない）
            if (t - lastHeartbeatAt >= HEARTBEAT_MS) {
              lastHeartbeatAt = t;
              mark('heartbeat');
            }
            void c.flush();
          });
        }, FLUSH_MS);
      } catch {
        // 読めない・聞けない。端末の業務は止めず、しばらくして聞き直す
        halt();
        scheduleRetry();
      }
    };

    window.addEventListener('pointerdown', onDown, listen);
    window.addEventListener('pointerup', onUp, listen);
    window.addEventListener('pointercancel', onUp, listen);
    document.addEventListener('visibilitychange', onHide);
    void begin();

    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
      offPause();
      offTrace();
      window.removeEventListener('pointerdown', onDown, listen);
      window.removeEventListener('pointerup', onUp, listen);
      window.removeEventListener('pointercancel', onUp, listen);
      document.removeEventListener('visibilitychange', onHide);
      const c = chunker;
      halt();
      void c?.flush();
    };
  }, [credential]);
}
