import { useEffect } from 'react';
import { setCounterAgentTimingSink } from '../api/counterAgent';
import { sendUxEvents } from '../api/counterUx';
import { createCounterUxTracker, type CounterUxTracker, type UxEventType } from '../utils/counterUxTracker';
import { counterUxControl } from '../utils/counterUxPage';
import { uxApiControl } from '../utils/counterUxVocabulary';
import { setCounterVoiceSink } from '../utils/counterVoiceTelemetry';

/**
 * OCR 平板の使用統計（大王 2026-10-18）の配線。追跡器は 1 端末に 1 つ（頁の持ち場が 2 つあるので共有する）。
 * 🔴 どの呼び出しも投げない・待たせない —— 統計が営業を止めることは無い。
 */
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
let tracker: CounterUxTracker | null = null;
let hiding = false;

function getTracker(): CounterUxTracker {
  if (!tracker) {
    tracker = createCounterUxTracker({ version: VERSION, send: (b) => sendUxEvents(b, hiding) });
  }
  return tracker;
}

/** テストだけが呼ぶ */
export function resetCounterUxForTest(): void {
  tracker = null;
  hiding = false;
}

/** 今の頁に事象を付ける（釦・戻る・店員を呼ぶ・欄を直した・止められた・超時・取消）。控件名は小文字の機械の語だけ */
export function trackCounterUx(type: Exclude<UxEventType, 'PAGE_ENTER' | 'PAGE_LEAVE' | 'VOICE' | 'API'>, control?: string, ms?: number): void {
  try { getTracker().event(type, control, ms); } catch { /* 統計は営業を止めない */ }
}

/** 持ち場 `owner` がいま見せている頁を知らせる。null＝この持ち場は今は頁を持たない */
export function useCounterUxPage(owner: 'outer' | 'inner', page: string | null, sessionId: string | null | undefined): void {
  useEffect(() => {
    try { getTracker().setPage(owner, page, sessionId); } catch { /* 統計は営業を止めない */ }
  }, [owner, page, sessionId]);
  useEffect(() => () => {
    try { getTracker().setPage(owner, null, null); } catch { /* 統計は営業を止めない */ }
  }, [owner]);
}

/** 押した要素から一番近い testid つきの釦 */
function buttonAt(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>('button[data-testid], [role="button"][data-testid]') ?? null;
}

function isDisabled(el: HTMLElement): boolean {
  return (el instanceof HTMLButtonElement && el.disabled) || el.getAttribute('aria-disabled') === 'true';
}

/**
 * 平板の頁に 1 回だけ置く。10 秒ごとに送り、画面が隠れる直前に今の頁を閉じて最後の便を送る。
 * 釦は受付頁の根で拾う（`counter-` で始まる testid）—— 画面の部品へ 1 行も足さない。
 * 灰色の釦は click が来ないので、指が触れた瞬間（pointerdown / touchstart）にその点の釦を見る。
 */
export function useCounterUxFlusher(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    // 声の行く末も同じ便で送る（大王 2026-10-22）。今の頁に付く
    setCounterVoiceSink((control, ms) => { try { getTracker().voice(control, ms); } catch { /* 統計は営業を止めない */ } });
    // 接口の待ち（無感監視 第 4 歩・裁定 302）。名前は白名単の語だけ —— 長ポーリング・統計の便そのもの・録画は載せない
    setCounterAgentTimingSink((t) => {
      try {
        const control = uxApiControl(t.url, t.baseURL);
        if (control) getTracker().api(control, t.ms, t.serverMs, t.status);
      } catch { /* 統計は営業を止めない */ }
    });
    const flush = () => { void getTracker().flush().catch(() => {}); };
    const timer = window.setInterval(flush, 10_000);
    const onVisibility = () => {
      try {
        if (document.visibilityState === 'hidden') {
          getTracker().closePage();
          hiding = true;
          void getTracker().flush().catch(() => {}).finally(() => { hiding = false; });
        } else {
          getTracker().resume();
        }
      } catch { /* 統計は営業を止めない */ }
    };
    const onClick = (e: Event) => {
      try {
        const btn = buttonAt(e.target instanceof Element ? e.target : null);
        if (!btn || isDisabled(btn)) return;
        const hit = counterUxControl(btn.getAttribute('data-testid'), false);
        if (hit) getTracker().event(hit.type, hit.control);
      } catch { /* 統計は営業を止めない */ }
    };
    let lastBlock = { control: '', at: 0 };
    const onTouch = (e: Event) => {
      try {
        const p = 'touches' in e ? (e as TouchEvent).touches[0] : (e as PointerEvent);
        if (!p) return;
        const btn = buttonAt(document.elementFromPoint(p.clientX, p.clientY));
        if (!btn || !isDisabled(btn)) return;
        const hit = counterUxControl(btn.getAttribute('data-testid'), true);
        if (!hit) return;
        // pointerdown と touchstart の両方が来る端末で 2 回に数えない
        const t = Date.now();
        if (lastBlock.control === hit.control && t - lastBlock.at < 600) return;
        lastBlock = { control: hit.control, at: t };
        getTracker().event(hit.type, hit.control);
      } catch { /* 統計は営業を止めない */ }
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('click', onClick, true);
    document.addEventListener('pointerdown', onTouch, { capture: true, passive: true });
    document.addEventListener('touchstart', onTouch, { capture: true, passive: true });
    return () => {
      setCounterVoiceSink(null);
      setCounterAgentTimingSink(null);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('pointerdown', onTouch, true);
      document.removeEventListener('touchstart', onTouch, true);
    };
  }, [enabled]);
}
