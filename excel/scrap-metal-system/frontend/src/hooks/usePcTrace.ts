import { useEffect, useRef, type RefObject } from 'react';
import type { InternalAxiosRequestConfig } from 'axios';
import client from '../api/client';
import { onLongTask } from '../utils/printBreadcrumbs';
import { isRequestId, readHeader, REQUEST_ID_HEADER, serverMsOf } from '../api/requestId';
import { getPcTraceSettings, sendPcTrace } from '../api/pcTrace';
import {
  apiPathTemplate, createRageDetector, clickOffset, describeTarget, entryLayoutOf, entrySkinOf, fieldNameOf, fieldRowOf, isPcTracePath, measureLayout, shouldRecordApi, traceKeyName,
  type PcTraceMilestone,
} from '../utils/pcTrace/pcTraceDom';
import { pcTraceUuid } from '../utils/pcTrace/pcTraceUuid';
import { isSecretInput } from '../utils/pcTrace/pcTraceSecret';
import { createPcTraceTracker, MAX_BATCH, type PcTraceFieldInfo, type PcTraceRecordInput, type PcTraceTracker } from '../utils/pcTrace/pcTraceTracker';

export type { PcTraceMilestone } from '../utils/pcTrace/pcTraceDom';

/**
 * 開単軌跡（PC）の配線。追跡器は 1 ブラウザに 1 つ（モジュール単例）、DOM の事象は document で代理して拾い、
 * <b>開単頁の根の中</b>と<b>アプリの外へ描かれた浮き層</b>（createPortal で body 直下へ出る候補一覧・選択器・取り入れ札など）だけを残す。
 * 根に掛けていた頃は浮き層の中の押下・入力が 1 件も取れなかった（11-20 無感監視の点検）。
 *
 * 🔴 鉄則: ここの失敗を開単へ漏らさない（全部 try/catch・1 つの例外も画面へ出さない）。
 * 🔴 打鍵のたびに作るのは<b>何もない</b>: 打字中は追跡器の計数を 1 つ進めるだけ。
 * 🔴 欄の値は fieldFocus / fieldKey / fieldBlur 以外から追跡器へ渡さない（isSecretInput はそこで効く）。
 */
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const FLUSH_INTERVAL_MS = 10_000;
const IDLE_MS = 30_000;
const SCROLL_THROTTLE_MS = 500;
const STACK_MAX = 1024;
const BROWSER_ID_KEY = 'pcTrace.browserId';

export interface PcTraceHandle {
  milestone(name: PcTraceMilestone, meta?: Record<string, unknown>): void;
  setContext: PcTraceTracker['setContext'];
  /** OCR が埋めた欄。値は渡さない（出どころの印だけ残す・A3） */
  markOcrFilled(field: string): void;
  /**
   * 選んで入った（PICKED＝候補から客・品名）／機械が入れた（AUTO＝大秤の取り入れ）欄。値は渡さない（出どころの印だけ）。
   * meta は行番号など<b>数と符号だけ</b>。
   */
  markFilled(field: string, source: 'PICKED' | 'AUTO', meta?: Record<string, number | string | boolean>): void;
  /**
   * 保存・印刷が検査で止められた（利用者が押した結果）。reasonKey は<b>固定の符号</b>（止めた文言の i18n キー等）だけ。
   * 翻訳後の文言・客の値・組み立てた文字列は渡さない（SlipForm.pcTraceBlock.guard.test が番をする）。
   */
  block(action: 'SAVE' | 'PRINT', reasonKey: string): void;
  endTrace: PcTraceTracker['endTrace'];
}

let tracker: PcTraceTracker | null = null;
let handle: PcTraceHandle | null = null;
let hiding = false;
let flushing = false;
let apiTimingInstalled = false;
/** 会社設定で記録が切られている間は、溜まっていた分も送らずに捨てる */
let disabled = false;
/** 開単頁が出ている間だけ true。外れている間は axios の計時も何も記録しない */
let mounted = false;
/** いま焦点のある欄（focusin で入れ、focusout で消す）。DOM から外れた後でも閉じられるよう自前で持つ */
let focusedEl: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null = null;
/** 取り付け中だけ入る: いまの画面の LAYOUT を 1 件残す（新しい 1 枚の軌跡の頭で呼ぶ） */
let snapLayout: (() => void) | null = null;

function newId(): string {
  return pcTraceUuid();
}

function browserId(): string {
  try {
    const cur = localStorage.getItem(BROWSER_ID_KEY);
    if (cur) return cur;
    const id = newId();
    localStorage.setItem(BROWSER_ID_KEY, id);
    return id;
  } catch {
    return newId(); // 読み書きできないブラウザは毎回新しい id
  }
}

function getTracker(): PcTraceTracker {
  if (!tracker) {
    tracker = createPcTraceTracker({
      version: VERSION,
      browserId: browserId(),
      send: async (b, keepalive) => { if (disabled) return; await sendPcTrace(b, keepalive || hiding); },
    });
  }
  return tracker;
}

/** テストだけが呼ぶ */
export function resetPcTraceForTest(): void {
  tracker = null;
  handle = null;
  hiding = false;
  flushing = false;
  disabled = false;
  mounted = false;
  focusedEl = null;
  snapLayout = null;
}

/** 軌跡の鍵 = タブ + その回の開単（resetTabToNew で createdAt が変わる＝同じタブの次の 1 枚） */
export function pcTraceKey(tabId: string, round: number | undefined): string {
  return `${tabId}#${round ?? 0}`;
}

/**
 * SlipForm から props なしで呼ぶ。開単頁が出ていなければ null。
 * 🔴 traceKey を渡すと、その時いま見えているタブではなく<b>その鍵の軌跡</b>へ書く
 * —— 保存の途中で別タブへ移っても、結果（伝票 id・SAVED）が移った先の軌跡に載らない。
 */
export function getPcTrace(traceKey?: string): PcTraceHandle | null {
  if (!handle) return null;
  if (traceKey === undefined) return handle;
  const t = tracker;
  if (!t) return null;
  return {
    milestone(name, meta) { try { t.recordFor(traceKey, { type: 'MILESTONE', target: name, meta }); maybeFlush(); } catch { /* 捨てる */ } },
    setContext(patch) { try { t.setContextFor(traceKey, patch); } catch { /* 捨てる */ } },
    markOcrFilled(field) { try { t.recordFor(traceKey, { type: 'FIELD', field, valueSource: 'OCR' }); maybeFlush(); } catch { /* 捨てる */ } },
    markFilled(field, source, meta) { try { t.recordFor(traceKey, { type: 'FIELD', field, valueSource: source, meta }); maybeFlush(); } catch { /* 捨てる */ } },
    block(action, reasonKey) { try { t.recordFor(traceKey, { type: 'VALIDATION_BLOCK', target: action, field: reasonKey }); maybeFlush(); } catch { /* 捨てる */ } },
    endTrace(reason) { try { t.endTraceFor(traceKey, reason); } catch { /* 捨てる */ } },
  };
}

/** 記録して、溜まり過ぎたら即送る（10 秒を待たない） */
function rec(e: PcTraceRecordInput): void {
  try {
    const t = tracker;
    if (!t) return;
    t.record(e);
    maybeFlush();
  } catch { /* 記録は営業を止めない */ }
}

function maybeFlush(): void {
  try {
    const t = tracker;
    if (!t || flushing || t.pending() < MAX_BATCH) return;
    doFlush();
  } catch { /* 捨てる */ }
}

function doFlush(): void {
  const t = tracker;
  if (!t || flushing) return;
  flushing = true;
  t.flush(false).catch(() => undefined).finally(() => { flushing = false; });
}

/** axios に<b>読むだけ</b>の拦截器を 1 度だけ足す。要求も応答も変えず、エラーも握らない */
function installApiTiming(): void {
  if (apiTimingInstalled) return;
  apiTimingInstalled = true;
  /** 出した時刻と、出した時に見ていた軌跡の鍵（応答はその軌跡へ書く・第 4 歩） */
  const starts = new WeakMap<object, { t0: number; key: string | null }>();
  const note = (config: InternalAxiosRequestConfig | undefined, status: number | undefined, code: unknown, resHeaders: unknown): void => {
    try {
      const t = tracker;
      if (!mounted || !config || !t) return;
      const path = apiPathTemplate(String(config.url ?? ''));
      if (!path || isPcTracePath(path)) return;
      const s = starts.get(config);
      const method = String(config.method ?? 'get').toUpperCase();
      const ms = s === undefined ? undefined : Math.round(performance.now() - s.t0);
      if (!shouldRecordApi(method, status ?? 0, ms)) return; // 成功した速い GET は行数の大半を占めるので残さない
      // 断られた理由の符号だけ残す（文面や客の情報は残さない）。理由が残らず No.102801 の 409 を辿れなかった
      const errorCode = typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : undefined;
      // 要求の番号と、そのうちサーバーで使った ms（api/requestId.ts）。古い後端・頭の無い応答では付かない
      const rid = readHeader(config.headers, REQUEST_ID_HEADER);
      const srvMs = serverMsOf(resHeaders);
      t.recordStartedIn(s?.key ?? null, {
        type: 'API',
        meta: {
          method, path, status: status ?? 0, ms,
          ...(errorCode ? { code: errorCode } : {}),
          ...(isRequestId(rid) ? { rid } : {}),
          ...(srvMs !== undefined ? { srvMs } : {}),
        },
      });
      maybeFlush();
    } catch { /* 捨てる */ }
  };
  client.interceptors.request.use((config) => {
    try { starts.set(config, { t0: performance.now(), key: mounted && tracker ? tracker.currentKey() : null }); } catch { /* 捨てる */ }
    return config;
  });
  client.interceptors.response.use(
    (res) => { note(res.config, res.status, undefined, res.headers); return res; },
    // 応答が無い（status 0）ときは axios の符号（ERR_NETWORK・ECONNABORTED 等）を残す —— 「切れた」と「待ち切れ」を分ける（/evolve 段 0）
    (err) => { note(err?.config, err?.response?.status, err?.response ? err.response.data?.code : err?.code, err?.response?.headers); return Promise.reject(err); },
  );
}

function isFieldEl(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'hidden', 'image', 'range', 'color'].includes(el.type);
}

function elInfo(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, layer = false): PcTraceFieldInfo {
  const info: PcTraceFieldInfo = { type: (el as HTMLInputElement).type, autocomplete: el.getAttribute('autocomplete') ?? undefined };
  const row = fieldRowOf(el);
  if (row !== undefined) info.row = row;
  if (layer) info.layer = true;
  return info;
}

/**
 * 開単頁の根 el から見て、事象の的が記録の範囲か。'root' = 根の中・'layer' = アプリの外の浮き層（body 直下の portal）・null = 範囲外
 * （菜单・頁頭などアプリの中で根の外の物は今までどおり残さない）。
 */
function scopeOf(el: HTMLElement, appRoot: Element, t: EventTarget | null): 'root' | 'layer' | null {
  if (!(t instanceof Node)) return null;
  if (el.contains(t)) return 'root';
  if (appRoot.contains(t) || !document.body.contains(t)) return null;
  return 'layer';
}

/** 根を含む body 直下の要素（＝アプリの根 #root）。根が body 直下なら根そのもの */
function appRootOf(el: HTMLElement): Element {
  let cur: HTMLElement = el;
  while (cur.parentElement && cur.parentElement !== document.body) cur = cur.parentElement;
  return cur;
}

function isSecretEl(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement && isSecretInput(fieldNameOf(t), elInfo(t));
}

/** 開いている欄があれば閉じる（タブ切替・隠れる時に、次の軌跡へ値が漏れないように） */
function closeOpenField(): void {
  try {
    const f = focusedEl;
    focusedEl = null;
    if (tracker && f) tracker.fieldBlur(f.value);
  } catch { /* 捨てる */ }
}

export function usePcTrace(
  root: RefObject<HTMLElement | null>,
  /** openTabKeys: いま開いているタブ（並び）。ここから消えたタブの軌跡は TAB_CLOSED で閉じる。渡さなければ閉じない */
  ctx: { pcTabKey: string; isTest: boolean; round?: number; openTabKeys?: readonly string[] },
): PcTraceHandle {
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  // 取り付けは 1 度だけ。事象は根で代理し、各欄へは何も足さない
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let cleanups: Array<() => void> = [];
    try {
      const t = getTracker();
      installApiTiming();
      t.setEnabled(true);
      disabled = false;
      mounted = true;
      t.startTrace({ ...ctxRef.current, traceKey: pcTraceKey(ctxRef.current.pcTabKey, ctxRef.current.round) });
      handle = {
        milestone(name, meta) { rec({ type: 'MILESTONE', target: name, meta }); },
        setContext(patch) { try { t.setContext(patch); } catch { /* 捨てる */ } },
        markOcrFilled(field) { rec({ type: 'FIELD', field, valueSource: 'OCR' }); },
        markFilled(field, source, meta) { rec({ type: 'FIELD', field, valueSource: source, meta }); },
        block(action, reasonKey) { rec({ type: 'VALIDATION_BLOCK', target: action, field: reasonKey }); },
        endTrace(reason) { try { t.endTrace(reason); } catch { /* 捨てる */ } },
      };

      // 会社設定のスイッチ。読めなければ開のまま（後端も同じ設定で受け取りを断る）
      getPcTraceSettings().then((s) => { if (!s.enabled) { disabled = true; t.setEnabled(false); } }).catch(() => undefined);

      let lastActivity = Date.now();
      let idleSent = false;
      const touch = () => { lastActivity = Date.now(); idleSent = false; };
      const rage = createRageDetector();
      let lastScroll = 0;

      const appRoot = appRootOf(el);
      /** document で代理し、範囲（根の中／浮き層）の物だけ fn へ渡す。scope は fn の第 2 引数 */
      const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K], scope: 'root' | 'layer') => void) => {
        const wrapped = (e: Event) => {
          try {
            const scope = scopeOf(el, appRoot, e.target);
            if (scope) fn(e as DocumentEventMap[K], scope);
          } catch { /* 捨てる */ }
        };
        document.addEventListener(type, wrapped, { capture: true, passive: true });
        cleanups.push(() => document.removeEventListener(type, wrapped, { capture: true }));
      };

      on('focusin', (e, scope) => {
        touch();
        if (isFieldEl(e.target)) { focusedEl = e.target; t.fieldFocus(fieldNameOf(e.target), e.target.value, elInfo(e.target, scope === 'layer')); }
      });
      on('focusout', (e) => {
        if (isFieldEl(e.target)) { if (focusedEl === e.target) focusedEl = null; t.fieldBlur(e.target.value); maybeFlush(); }
      });
      on('input', (e) => {
        touch();
        const it = (e as InputEvent).inputType ?? '';
        if (it === 'insertCompositionText') return; // 変換は compositionstart で 1 回だけ数える
        t.fieldKey(it.startsWith('delete') ? 'backspace' : it === 'insertFromPaste' ? 'paste' : 'key');
      });
      on('compositionstart', () => { t.fieldKey('compose'); });
      on('keydown', (e) => {
        touch();
        const name = traceKeyName(e.key);
        if (!name || isSecretEl(e.target)) return;
        const d = e.target instanceof Element ? describeTarget(e.target) : null;
        rec({ type: 'KEY', target: d?.target, meta: { key: name } });
      });
      on('click', (e, scope) => {
        touch();
        if (!(e.target instanceof Element) || isSecretEl(e.target)) return;
        const d = describeTarget(e.target);
        const meta: Record<string, unknown> = { x: Math.round(e.clientX), y: Math.round(e.clientY), interactive: d.interactive };
        const off = clickOffset(e.target, e.clientX, e.clientY);
        if (off) { meta.rx = off.rx; meta.ry = off.ry; }
        if (rage(d.target, Date.now())) meta.rage = true;
        const row = fieldRowOf(e.target);
        if (row !== undefined) meta.row = row;
        if (scope === 'layer') meta.layer = true;
        rec({ type: 'CLICK', target: d.target, meta });
      });
      on('scroll', (e) => {
        touch();
        const n = Date.now();
        if (n - lastScroll < SCROLL_THROTTLE_MS) return;
        lastScroll = n;
        const tgt = e.target instanceof Element ? e.target.getAttribute('data-testid') ?? e.target.tagName.toLowerCase() : 'document';
        rec({ type: 'SCROLL', target: tgt });
      });

      const guard = (fn: () => void) => () => { try { fn(); } catch { /* 捨てる */ } };
      const onVisibility = guard(() => {
        if (document.visibilityState === 'hidden') {
          closeOpenField();
          hiding = true;
          rec({ type: 'PAGE_HIDE' });
          t.flush(true).catch(() => undefined).finally(() => { hiding = false; });
        } else {
          rec({ type: 'PAGE_SHOW' });
          // 隠れる時に欄を閉じたので、焦点が残っているならここで開き直す（戻った後の入力を取りこぼさない）
          const a = document.activeElement;
          const scope = isFieldEl(a) ? scopeOf(el, appRoot, a) : null;
          if (isFieldEl(a) && scope) { focusedEl = a; t.fieldFocus(fieldNameOf(a), a.value, elInfo(a, scope === 'layer')); }
        }
      });
      document.addEventListener('visibilitychange', onVisibility);
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
      const onPageHide = guard(() => { hiding = true; t.flush(true).catch(() => undefined).finally(() => { hiding = false; }); });
      window.addEventListener('pagehide', onPageHide);
      cleanups.push(() => window.removeEventListener('pagehide', onPageHide));

      const onError = (e: ErrorEvent) => {
        try { rec({ type: 'ERROR', meta: { message: String(e.message ?? '').slice(0, 500), stack: String(e.error?.stack ?? '').slice(0, STACK_MAX) } }); } catch { /* 捨てる */ }
      };
      const onRejection = (e: PromiseRejectionEvent) => {
        try {
          const r = e.reason as { message?: string; stack?: string } | undefined;
          rec({ type: 'ERROR', meta: { message: String(r?.message ?? r ?? '').slice(0, 500), stack: String(r?.stack ?? '').slice(0, STACK_MAX), rejection: true } });
        } catch { /* 捨てる */ }
      };
      window.addEventListener('error', onError);
      window.addEventListener('unhandledrejection', onRejection);
      cleanups.push(() => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection); });
      // 1 秒を超えて画面が固まった（printBreadcrumbs が本機に残す分を、その時見ていた軌跡へも送る・第 4 歩）
      cleanups.push(onLongTask((ms) => { try { if (Number.isFinite(ms) && ms > 0) rec({ type: 'MILESTONE', target: 'LONG_TASK', meta: { ms: Math.round(ms) } }); } catch { /* 捨てる */ } }));

      // 層（[role=dialog]）の出入り。変異は束ねて 1 回だけ見る（打鍵の邪魔をしない）
      const dialogs = new Map<Element, { name: string; openedAt: number }>();
      let lastEntryLayout: string | null = null;
      let lastEntrySkin: string | null = null;
      const recordLayout = () => { const s = measureLayout(el); lastEntryLayout = s.entryLayout; lastEntrySkin = s.entrySkin; rec({ type: 'LAYOUT', meta: { ...s } }); };
      snapLayout = () => { try { recordLayout(); } catch { /* 捨てる */ } };
      /** 出た知らせ（sonner の 1 件）。同じ要素は 1 回だけ数える */
      const toastsSeen = new WeakSet<Element>();
      let scanTimer: ReturnType<typeof setTimeout> | null = null;
      const scan = () => {
        scanTimer = null;
        try {
          const now = new Set(document.querySelectorAll('[role="dialog"]'));
          for (const d of now) {
            if (dialogs.has(d)) continue;
            const name = d.getAttribute('aria-label') ?? d.getAttribute('data-testid') ?? 'dialog';
            dialogs.set(d, { name, openedAt: Date.now() });
            rec({ type: 'DIALOG_OPEN', target: name });
            recordLayout();
          }
          for (const [d, info] of dialogs) {
            if (now.has(d)) continue;
            dialogs.delete(d);
            rec({ type: 'DIALOG_CLOSE', target: info.name, dwellMs: Date.now() - info.openedAt });
          }
          // 知らせ。213 か所の toast のうち id を持つのは一部なので、出た事実と種類（error 等）だけを DOM から拾う。文言は読まない
          for (const toastEl of document.querySelectorAll('[data-sonner-toast]')) {
            if (toastsSeen.has(toastEl)) continue;
            toastsSeen.add(toastEl);
            const kind = toastEl.getAttribute('data-type');
            rec({ type: 'MILESTONE', target: 'TOAST', meta: { kind: kind && /^[a-z]{1,16}$/.test(kind) ? kind : 'default' } });
          }
          // 配置（元⇄新）・見た目（5 種）が替わったら、その時点の画面を 1 回だけ残す（☰ の切り替え・快捷键・幅の変化・菜单の固定）
          if ((lastEntryLayout !== null && entryLayoutOf(el) !== lastEntryLayout) || (lastEntrySkin !== null && entrySkinOf(el) !== lastEntrySkin)) recordLayout();
        } catch { /* 捨てる */ }
      };
      const mo = new MutationObserver(() => { if (scanTimer === null) scanTimer = setTimeout(scan, 100); });
      mo.observe(document.body, { childList: true, subtree: true });
      // 見た目は根の form の属性だけが替わる（子は増減しない）ので、その 1 属性だけ別に見る
      const moSkin = new MutationObserver(() => { if (scanTimer === null) scanTimer = setTimeout(scan, 100); });
      moSkin.observe(el, { attributes: true, attributeFilter: ['data-entry-skin'], subtree: true });
      cleanups.push(() => { mo.disconnect(); moSkin.disconnect(); if (scanTimer !== null) clearTimeout(scanTimer); });
      scan();
      recordLayout();

      const timer = setInterval(() => {
        try {
          doFlush();
          if (!idleSent && Date.now() - lastActivity >= IDLE_MS) { idleSent = true; rec({ type: 'IDLE', dwellMs: Date.now() - lastActivity }); }
        } catch { /* 捨てる */ }
      }, FLUSH_INTERVAL_MS);
      cleanups.push(() => clearInterval(timer));
      cleanups.push(() => {
        handle = null;
        snapLayout = null;
        mounted = false;
        closeOpenField();
        t.endTrace('CLOSED');
        t.setEnabled(false);
        t.flush(true).catch(() => undefined);
      });
    } catch (e) {
      console.debug('pcTrace 取り付け失敗（無視）', e);
    }
    return () => {
      for (const c of cleanups) { try { c(); } catch { /* 捨てる */ } }
      cleanups = [];
    };
  }, [root]);

  // タブ切替 = 新しい軌跡（追跡器が TAB_SWITCH も付ける）。開いている欄は旧い軌跡で閉じてから移る。
  // 同じタブで「次の客」へ進んだ（round が変わった）ときも新しい軌跡 —— 印刷で閉じた軌跡のままだと次の 1 枚が丸ごと記録されない
  const prev = useRef<{ tab: string; key: string } | null>(null);
  /** 頭の LAYOUT を撮った軌跡（タブを行き来しても同じ軌跡では撮り直さない） */
  const snapped = useRef(new Set<string>());
  useEffect(() => {
    const key = pcTraceKey(ctx.pcTabKey, ctx.round);
    const before = prev.current;
    prev.current = { tab: ctx.pcTabKey, key };
    if (before === null || before.key === key) return;
    try {
      closeOpenField();
      if (before.tab === ctx.pcTabKey) tracker?.endTraceFor(before.key, 'CLOSED');
      const t = tracker;
      if (!t) return;
      const fresh = t.startTrace({ pcTabKey: ctx.pcTabKey, isTest: ctx.isTest, traceKey: key });
      // 1 枚ごとに画面の寸法・配置・見た目を頭に 1 件（それまでは頁を開いた時と層の出入りでしか撮らず、多くの単に LAYOUT が無かった）
      if (fresh && !snapped.current.has(fresh)) { snapped.current.add(fresh); snapLayout?.(); }
    } catch { /* 捨てる */ }
  }, [ctx.pcTabKey, ctx.round]); // eslint-disable-line react-hooks/exhaustive-deps

  // 閉じたタブの軌跡を閉じる（それまでは終わりの印が無く、閉じたのか放置なのか分けられなかった）
  const openKey = ctx.openTabKeys?.join('\u0001');
  useEffect(() => {
    if (openKey === undefined) return;
    try { tracker?.endTracesNotIn(new Set(ctx.openTabKeys), 'TAB_CLOSED'); } catch { /* 捨てる */ }
  }, [openKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try { tracker?.setContext({ isTest: ctx.isTest }); } catch { /* 捨てる */ }
  }, [ctx.isTest]);

  return STABLE_HANDLE;
}

/** 毎描画で同じ物を返す。中身は取り付け済みの handle へ流す（未取り付けなら何もしない） */
const STABLE_HANDLE: PcTraceHandle = {
  milestone(name, meta) { handle?.milestone(name, meta); },
  setContext(patch) { handle?.setContext(patch); },
  markOcrFilled(field) { handle?.markOcrFilled(field); },
  markFilled(field, source, meta) { handle?.markFilled(field, source, meta); },
  block(action, reasonKey) { handle?.block(action, reasonKey); },
  endTrace(reason) { handle?.endTrace(reason); },
};
