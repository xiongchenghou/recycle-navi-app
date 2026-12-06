import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  boundariesOf, cloneLayout, moveBlock, moveItem,
  type CategoryOf, type FitsFn, type ManualLayout,
} from '../utils/productSelectorManualLayout';
import { shouldStartMouseDrag } from '../utils/productSelectorDragGuard';
import {
  insertIndexAt, isCategoryChangeTarget, isOutside, nearestBoundary, nearestColumn, resolveHeaderDrop, type BoundaryPoint, type ItemRect,
} from '../utils/productSelectorDragTarget';

/**
 * 商品選択の手で並べる拖拽（大王 2026-10-09 D 草稿 v5 採用）。
 *
 * <ul>
 *   <li>**品目**を掴む: 指に付いて動く写し（ghost）＋周りの札が滑って場所を空ける（FLIP）＋落とし先に点線の空き場所。
 *       満杯の列へ入れると末尾が次の列へ順送り。全部の列が満杯なら赤い空き場所＝離すと飛び戻る。</li>
 *   <li>**大分類の見出し**を掴む: その分類の全品目をまとめて動かす。落とし先は分類と分類の境目だけ（点線の印）。</li>
 *   <li>Esc／看板の外で離す／pointercancel ＝取り消して元の場所へ飛び戻る。</li>
 *   <li>マウスは {@link shouldStartMouseDrag}（押して 0.18 秒未満は 16px まで・それ以後は 8px を超えたら掴む。押しただけなら選択・⑦ drag-guard）。触屏は約 0.25 秒の長押し。</li>
 * </ul>
 *
 * <p>🔴 60fps: 指への追従は **React を通さず** ghost の transform を直接書く。React の描画は
 * 「落とし先が変わったとき」だけ。判断（どこへ落ちるか・入るか）は純関数（utils/productSelector*.ts）。</p>
 */

const TOUCH_HOLD_MS = 250;
const TOUCH_SLOP_PX = 10;
const SHIFT_MS = 240;
const SHIFT_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const SETTLE_MS = 190;
/** 見出しの上で止める時間。これ未満で離すと分類変更にならない（誤放の防止） */
const HOVER_ARM_MS = 300;

export interface ManualDragView {
  kind: 'item' | 'block';
  /** 描くべき配置（品目: 落とし先を反映したプレビュー／大分類: 元のまま） */
  layout: ManualLayout;
  /** 空き場所として点線で見せる品目 */
  dimmed: ReadonlySet<number>;
  /** 入らない（赤い空き場所・離すと飛び戻る） */
  rejected: boolean;
  /** 大分類の落とし先の印（画面座標）。品目のときは null */
  marker: { left: number; width: number; top: number } | null;
  /** 掴んだ時点の札の高さ（段）。拖拽中は固定して寸法が動かないようにする */
  tile: number;
  /** 品目を別の分類の見出しの上で止めている（0.3 秒で armed＝離すと分類変更）。見出しは armed でなければ「分類変更」に入らない */
  hover: { cat: string; runKey: string | null; armed: boolean } | null;
}

interface Params {
  enabled: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  /** 掴んだ時点の配置（手動なら保存された配置・自動なら見えている並びを起こしたもの） */
  getBase: () => ManualLayout | null;
  catOf: CategoryOf;
  /** 「入るか」の判定。測れていなければ null（拖拽を始めない） */
  getFits: () => FitsFn | null;
  getTile: () => number;
  onCommit: (layout: ManualLayout) => void;
  /** 掴んで離した（記録用・⑬）。moved=並びが変わった／cancel=元へ戻った／recat=分類変更の確認へ／tooShort=見出しの上で止まらず離した */
  onDragEnd?: (kind: 'item' | 'block', end: 'moved' | 'cancel' | 'recat' | 'tooShort') => void;
  /** 品目を別の分類の見出しの上で 0.3 秒止めて離した（分類変更の確認へ）。配置は動かさない */
  onRecategorize: (req: { id: number; toCat: string }) => void;
  /** 見出しの上で止めずに離した（誤放）。何も変えない */
  onHint: (kind: 'tooShort') => void;
  /** 幽霊の角に出す文言（「→ 銅類 へ分類変更」） */
  hoverTag: (cat: string) => string;
}

interface Press {
  kind: 'item' | 'block';
  id: number | null;
  cat: string | null;
  x: number; y: number;
  pointerId: number;
  pointerType: string;
  srcEl: HTMLElement;
  timer: number | null;
  /** 押した時刻（performance.now）。押してすぐの揺れを点選にする */
  at: number;
}

interface Session {
  kind: 'item' | 'block';
  id: number | null;
  cat: string | null;
  base: ManualLayout;
  moving: Set<number>;
  fits: FitsFn;
  tile: number;
  ghost: HTMLElement;
  /** 掴んだ点から写しの左上までの差 */
  off: { dx: number; dy: number };
  origRect: DOMRect;
  last: { col: number; idx: number } | null;
  preview: ManualLayout | null;
  rejected: boolean;
  /** 大分類: 掴んだ時点の各列の矩形と境目（拖拽中は動かない前提の静的な幾何） */
  staticCols: DOMRect[] | null;
  staticBounds: BoundaryPoint[][] | null;
  /** 品目: 掴んだ時点の各見出しの矩形。プレビューで札が動いても見出しは**元の場所**で受ける（動く的を追わせない） */
  staticHeads: Array<{ cat: string; runKey: string | null; rect: DOMRect }>;
  /** 品目: 掴んだ時点の各列の札（掴んだ品目を除く）の上下。落とし先の番号はこれで数える —— `moveItem` が受ける番号（元の配置から掴んだ品目を抜いた列の何番目）と同じ物差し */
  staticItems: ItemRect[][] | null;
  raf: number | null;
  /** rAF が来ない環境（背面・間引き）の保険のタイマー */
  fallback: number | null;
  /** 別の分類の見出しの上に居る間の状態 */
  hoverCat: string | null;
  hoverRun: string | null;
  /** 見出しの上に居る間の幽霊の縦位置（見出しの下） */
  hoverTop: number | null;
  hoverTimer: number | null;
  armed: boolean;
}

/** 幽霊の角の札（「→ 銅類 へ分類変更」）。null で外す */
function setGhostTag(s: { ghost: HTMLElement }, text: string | null) {
  const cur = s.ghost.querySelector<HTMLElement>('[data-ps-ghost-tag]');
  if (!text) { cur?.remove(); return; }
  const el = cur ?? document.createElement('span');
  el.dataset.psGhostTag = '1';
  Object.assign(el.style, {
    position: 'absolute', right: '8px', top: '-13px', height: '24px', padding: '0 9px', borderRadius: '12px',
    background: '#0071e3', color: '#fff', fontSize: '12px', fontWeight: '700', display: 'flex', alignItems: 'center',
    whiteSpace: 'nowrap', boxShadow: '0 2px 6px rgba(0,0,0,.2)',
  } as Partial<CSSStyleDeclaration>);
  el.textContent = text;
  if (!cur) s.ghost.appendChild(el);
}

const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function useManualLayoutDrag(params: Params): { view: ManualDragView | null } {
  const [view, setView] = useState<ManualDragView | null>(null);
  const p = useRef(params);
  p.current = params;
  const press = useRef<Press | null>(null);
  const session = useRef<Session | null>(null);
  const suppressClick = useRef(false);
  const flipSnap = useRef<Map<string, DOMRect>>(new Map());
  // 離した後に遅らせて走らせる物（確定・クリック抑止の解除・写しの片付け）。部品が外れたら必ず止める
  // —— 残すと外れた後（テストでは jsdom を畳んだ後）に走って「window is not defined」になる（#1624 の後始末・#1627 と同じ形）。
  // 値は外れるときに今すぐ済ませる片付け（写しを消す等）・無ければ捨てる（外れた部品の state・ref は触らない）
  const timers = useRef<Map<number, (() => void) | null>>(new Map());
  const later = useCallback((fn: () => void, ms: number, onUnmount: (() => void) | null = null) => {
    const id = window.setTimeout(() => { timers.current.delete(id); fn(); }, ms);
    timers.current.set(id, onUnmount);
  }, []);
  useEffect(() => () => {
    const pending = Array.from(timers.current);
    timers.current.clear();
    for (const [id, flush] of pending) {
      window.clearTimeout(id);
      try { flush?.(); } catch { /* 片付けは外れるのを止めない */ }
    }
  }, []);

  const colEls = useCallback((): HTMLElement[] => {
    const root = p.current.containerRef.current;
    return root ? Array.from(root.querySelectorAll<HTMLElement>('.ps-columns > div')) : [];
  }, []);

  const cleanupGhost = useCallback((s: Session, animateTo?: DOMRect | null, ms = SETTLE_MS) => {
    const g = s.ghost;
    const done = () => g.remove();
    if (animateTo && !reduceMotion() && typeof g.animate === 'function') {
      const a = g.animate(
        [{ transform: g.style.transform }, { transform: `translate3d(${animateTo.left}px, ${animateTo.top}px, 0) scale(1)` }],
        { duration: ms, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' }
      );
      a.onfinish = done;
      a.oncancel = done;
      later(done, ms + 60, done);
    } else done();
  }, [later]);

  const finish = useCallback((commit: boolean, flyTo?: DOMRect | null, why?: 'tooShort') => {
    const s = session.current;
    session.current = null;
    document.body.style.cursor = '';
    if (!s) return;
    try { p.current.onDragEnd?.(s.kind, why ?? (commit && s.preview && !s.rejected ? 'moved' : 'cancel')); } catch { /* 記録は拖拽を止めない */ }
    if (s.raf !== null) cancelAnimationFrame(s.raf);
    if (s.fallback !== null) window.clearTimeout(s.fallback);
    if (s.hoverTimer !== null) window.clearTimeout(s.hoverTimer);
    if (commit && s.preview && !s.rejected) {
      const next = s.preview;
      cleanupGhost(s, flyTo ?? null);
      // 落ちる動きの終わりに確定（写しが空き場所へ滑り込んでから実物に替わる）
      later(() => p.current.onCommit(next), reduceMotion() ? 0 : Math.min(SETTLE_MS, 120));
      later(() => setView(null), reduceMotion() ? 0 : Math.min(SETTLE_MS, 120));
    } else {
      cleanupGhost(s, s.origRect);
      setView(null);
    }
    suppressClick.current = true;
    later(() => { suppressClick.current = false; }, 60);
  }, [cleanupGhost, later]);

  const computeTarget = useCallback((x: number, y: number) => {
    const s = session.current;
    if (!s) return;
    const cols = colEls();
    if (cols.length === 0) return;
    const rects = cols.map((c) => c.getBoundingClientRect());
    const container = p.current.containerRef.current;
    const box = container ? container.getBoundingClientRect() : null;
    if (box && isOutside(x, y, box)) {
      // 看板の外 → 落とし先なし（離せば飛び戻る）
      if (s.preview !== null || s.rejected || s.last) {
        s.last = null; s.preview = null; s.rejected = true;
        setView({ kind: s.kind, layout: s.base, dimmed: s.moving, rejected: true, marker: null, tile: s.tile, hover: null });
      }
      return;
    }
    // ── 品目を別の分類の「見出し」の上へ: 0.3 秒止めて離すと分類変更（誤放を防ぐ溜め） ──
    if (s.kind === 'item') {
      const own = p.current.catOf(s.id as number);
      // 🔴 掴んだ時点の見出しの矩形で判定する（`elementFromPoint` で今の画面を見ない）。
      //    札の上を通るたびにプレビューが札を差し込み、目指す見出しが 82px 跳ねて 2 位置を往復した
      //    （2026-10-10 実測: 1920×945・分類が列をまたいで分かれた配置）。見出しに入ったら配置は元へ戻る。
      const hd = s.staticHeads.find((h) => x >= h.rect.left && x <= h.rect.right && y >= h.rect.top && y <= h.rect.bottom);
      const hoverCat = hd && isCategoryChangeTarget({ dragCat: own, headerCat: hd.cat, isGroup: false }) ? hd.cat : null;
      const hoverRun = hoverCat ? hd?.runKey ?? null : null;
      if (hoverCat !== s.hoverCat || hoverRun !== s.hoverRun) {
        if (s.hoverTimer !== null) { window.clearTimeout(s.hoverTimer); s.hoverTimer = null; }
        s.hoverCat = hoverCat;
        s.hoverRun = hoverRun;
        s.armed = false;
        setGhostTag(s, null);
        // 見出しの上に居る間、幽霊は小さくして見出しの**下**へ（見出しを隠さない）。離れたら元の大きさ
        s.hoverTop = hoverCat && hd ? hd.rect.bottom + 16 : null;
        s.ghost.style.height = hoverCat ? '38px' : `${s.origRect.height}px`;
        s.last = null; // 見出しから出たら落とし先を取り直す
        if (hoverCat) {
          setView({ kind: 'item', layout: s.base, dimmed: s.moving, rejected: false, marker: null, tile: s.tile, hover: { cat: hoverCat, runKey: hoverRun, armed: false } });
          s.hoverTimer = window.setTimeout(() => {
            if (session.current !== s || s.hoverCat !== hoverCat || s.hoverRun !== hoverRun) return;
            s.armed = true;
            setGhostTag(s, p.current.hoverTag(hoverCat));
            setView({ kind: 'item', layout: s.base, dimmed: s.moving, rejected: false, marker: null, tile: s.tile, hover: { cat: hoverCat, runKey: hoverRun, armed: true } });
          }, HOVER_ARM_MS);
        } else {
          setView({ kind: 'item', layout: s.preview ?? s.base, dimmed: s.moving, rejected: s.rejected, marker: null, tile: s.tile, hover: null });
        }
      }
      if (hoverCat) return; // 見出しの上では配置のプレビューを動かさない
    }

    const col = nearestColumn(x, rects);

    if (s.kind === 'item') {
      const id = s.id as number;
      // 🔴 掴んだ時点の札の位置で数える（いま描かれている札を測らない）。
      //    プレビューは自分が動かした札で、別の分類の途中へ差し込むと見出し（続き）が増えて下の札がずれ、
      //    FLIP で滑っている最中の札は transform 込みの位置を返す。それを測ると落とし先が変わる → 札が戻る → また変わる…と
      //    指を止めていても 2 つの位置を往復し、離した瞬間の側で確定して「思う所に入らない・消えたように見える」
      //    （2026-10-20 老哈の報告。実ブラウザで再現: B5 を狙って B3 の後ろへ入った）。見出し（staticHeads）・大分類（staticBounds）と同じ作法。
      const items = s.staticItems?.[col] ?? [];
      const idx = insertIndexAt(y, items, id);
      if (s.last && s.last.col === col && s.last.idx === idx) return;
      s.last = { col, idx };
      const next = moveItem(s.base, id, col, idx, s.fits);
      s.preview = next;
      s.rejected = !next;
      setView({ kind: 'item', layout: next ?? s.base, dimmed: s.moving, rejected: !next, marker: null, tile: s.tile, hover: null });
      return;
    }

    // 大分類: 静的な幾何（掴んだ時点）で最も近い境目を探す
    const bounds = s.staticBounds?.[col] ?? [];
    const idx = nearestBoundary(y, bounds);
    if (s.last && s.last.col === col && s.last.idx === idx) return;
    s.last = { col, idx };
    const next = moveBlock(s.base, s.cat as string, col, idx, p.current.catOf, s.fits);
    s.preview = next;
    s.rejected = !next;
    const by = bounds.find((b) => b.idx === nearestBoundary(y, bounds))?.y ?? rects[col].top;
    setView({
      kind: 'block', layout: s.base, dimmed: new Set(), rejected: !next,
      marker: { left: (s.staticCols ?? rects)[col].left, width: (s.staticCols ?? rects)[col].width, top: by }, tile: s.tile, hover: null,
    });
  }, [colEls]);

  const startSession = useCallback((pr: Press, x: number, y: number): boolean => {
    const base = p.current.getBase();
    const fits = p.current.getFits();
    if (!base || !fits) return false;
    const cat = pr.cat;
    const moving = new Set<number>();
    if (pr.kind === 'item' && pr.id !== null) moving.add(pr.id);
    if (pr.kind === 'block' && cat) for (const id of base.cols.flat()) if (p.current.catOf(id) === cat) moving.add(id);
    if (moving.size === 0) return false;

    const rect = pr.srcEl.getBoundingClientRect();
    const ghost = pr.srcEl.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('data-fid');
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, {
      position: 'fixed', left: '0px', top: '0px', width: `${rect.width}px`, height: `${rect.height}px`,
      margin: '0', zIndex: '80', pointerEvents: 'none', willChange: 'transform',
      transform: `translate3d(${rect.left}px, ${rect.top}px, 0) scale(1.04)`, transformOrigin: '50% 50%',
      boxShadow: '0 14px 30px rgba(0,0,0,.28)', opacity: '0.96',
    } as Partial<CSSStyleDeclaration>);
    // 🔴 `ps-drag-lift` を付けない: そのアニメは `transform` を持ち、fill-mode:both で**インラインの translate3d を上書き**する
    //    （＝写しが画面左上に張り付いて指に付いてこない・2026-10-10 実測）。浮きは上の scale と boxShadow で足りている。
    document.body.appendChild(ghost);

    let staticCols: DOMRect[] | null = null;
    let staticBounds: BoundaryPoint[][] | null = null;
    if (pr.kind === 'block' && cat) {
      const cols = colEls();
      staticCols = cols.map((c) => c.getBoundingClientRect());
      // 掴んだ分類を除いた並びの境目を、いま描かれている札の矩形から求める（拖拽中は配置が動かないので静的でよい）
      const without: ManualLayout = { cols: base.cols.map((c) => c.filter((id) => !moving.has(id))) };
      staticBounds = without.cols.map((col, ci) => {
        const rectOf = (id: number) => cols[ci]?.querySelector<HTMLElement>(`[data-product-id="${id}"]`)?.getBoundingClientRect();
        const pts: BoundaryPoint[] = [];
        const bs = boundariesOf(col, p.current.catOf);
        for (const b of bs) {
          const next = col[b] !== undefined ? rectOf(col[b]) : undefined;
          const prev = col[b - 1] !== undefined ? rectOf(col[b - 1]) : undefined;
          // 見出し分の隙間を含めた「境目の線」: 次の run の見出しの上 ≈ 次の札の上 − 見出し高さ
          const y0 = next ? next.top - 28 : prev ? prev.bottom + 4 : (staticCols![ci]?.top ?? 0) + 4;
          pts.push({ idx: b, y: y0 });
        }
        return pts;
      });
    }

    // run の鍵は自動配置と同じ `${分類}#${何個目}`（掴んだ時点の描画には data-run-key がまだ無いことがある）
    const seenRuns = new Map<string, number>();
    const staticHeads = pr.kind === 'item'
      ? Array.from(p.current.containerRef.current?.querySelectorAll<HTMLElement>('[data-run-header]') ?? []).map((h) => {
        const c = h.dataset.runHeader as string;
        const n = seenRuns.get(c) ?? 0;
        seenRuns.set(c, n + 1);
        return { cat: c, runKey: h.dataset.runKey ?? `${c}#${n}`, rect: h.getBoundingClientRect() };
      })
      : [];

    // 品目: 元の配置の札の位置（掴んだ品目を除く）。拖拽を始める前の描画＝元の配置なので、いま測れば静的な物差しになる
    let staticItems: ItemRect[][] | null = null;
    if (pr.kind === 'item') {
      const cols = colEls();
      staticItems = base.cols.map((col, ci) => col.filter((id) => !moving.has(id)).flatMap((id) => {
        const r = cols[ci]?.querySelector<HTMLElement>(`[data-product-id="${id}"]`)?.getBoundingClientRect();
        return r ? [{ id, top: r.top, bottom: r.bottom }] : [];
      }));
    }

    session.current = {
      kind: pr.kind, id: pr.id, cat: cat, base: cloneLayout(base), moving, fits, tile: p.current.getTile(),
      ghost, off: { dx: x - rect.left, dy: y - rect.top }, origRect: rect, last: null, preview: null, rejected: false,
      staticCols, staticBounds, staticHeads, staticItems, raf: null, fallback: null, hoverCat: null, hoverRun: null, hoverTop: null, hoverTimer: null, armed: false,
    };
    document.body.style.cursor = 'grabbing';
    setView({ kind: pr.kind, layout: base, dimmed: pr.kind === 'item' ? moving : new Set(), rejected: false, marker: null, tile: session.current.tile, hover: null });
    return true;
  }, [colEls]);

  // ── イベント ──
  useEffect(() => {
    const root = params.containerRef.current;
    if (!root || !params.enabled) return;

    const clearPress = () => {
      if (press.current?.timer) window.clearTimeout(press.current.timer);
      press.current = null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || session.current) return;
      const t = e.target as HTMLElement | null;
      if (!t || t.closest('input, textarea, select, [data-ps-nodrag]')) return;
      const header = t.closest<HTMLElement>('[data-run-header]');
      const tile = t.closest<HTMLElement>('.ps-tile[data-product-id]');
      let pr: Press | null = null;
      if (header) {
        pr = { kind: 'block', id: null, cat: header.dataset.runHeader ?? null, x: e.clientX, y: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType, srcEl: header, timer: null, at: performance.now() };
      } else if (tile) {
        pr = { kind: 'item', id: Number(tile.dataset.productId), cat: null, x: e.clientX, y: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType, srcEl: tile, timer: null, at: performance.now() };
      }
      if (!pr) return;
      // 文字の選択・画像の掴み（ブラウザの既定の拖拽）が始まると pointercancel で自前の拖拽が止まる。
      // 先に止める（click は引き続き出るので、押しただけ＝選ぶ はそのまま）
      if (e.pointerType === 'mouse') e.preventDefault();
      press.current = pr;
      if (e.pointerType !== 'mouse') {
        const captured = pr;
        pr.timer = window.setTimeout(() => {
          if (press.current === captured) {
            if (startSession(captured, captured.x, captured.y)) press.current = null;
          }
        }, TOUCH_HOLD_MS);
      }
    };

    const onMove = (e: PointerEvent) => {
      const pr = press.current;
      if (pr && !session.current) {
        const d = Math.hypot(e.clientX - pr.x, e.clientY - pr.y);
        if (pr.pointerType === 'mouse') {
          if (shouldStartMouseDrag(d, performance.now() - pr.at)) {
            if (startSession(pr, pr.x, pr.y)) { clearPress(); } else clearPress();
          }
        } else if (d > TOUCH_SLOP_PX) clearPress(); // 長押しの前に動いた＝掴まない
      }
      const s = session.current;
      if (!s) return;
      e.preventDefault?.();
      s.ghost.style.transform = s.hoverTop !== null
        ? `translate3d(${e.clientX - 40}px, ${s.hoverTop}px, 0) scale(1)`
        : `translate3d(${e.clientX - s.off.dx}px, ${e.clientY - s.off.dy}px, 0) scale(1.04)`;
      if (s.raf === null) {
        const x = e.clientX, y = e.clientY;
        // 落とし先の計算は 1 フレームに 1 回。rAF が間引かれる環境でも止まらないよう、短いタイマーを保険に置く
        const run = () => {
          if (s.raf === null) return;
          cancelAnimationFrame(s.raf);
          if (s.fallback !== null) window.clearTimeout(s.fallback);
          s.raf = null; s.fallback = null;
          if (session.current === s) computeTarget(x, y);
        };
        s.raf = requestAnimationFrame(run);
        s.fallback = window.setTimeout(run, 48);
      }
    };

    const onUp = (e: PointerEvent) => {
      clearPress();
      const s = session.current;
      if (!s) return;
      // 離す直前の位置で落とし先を確定させる（rAF が間に合っていないことがある）
      if (s.raf !== null) { cancelAnimationFrame(s.raf); s.raf = null; }
      if (s.fallback !== null) { window.clearTimeout(s.fallback); s.fallback = null; }
      computeTarget(e.clientX, e.clientY);
      const drop = resolveHeaderDrop({ dragCat: p.current.catOf(s.id as number), headerCat: s.hoverCat, armed: s.armed, isGroup: s.kind === 'block' });
      if (drop !== 'none' && s.hoverCat) {
        const id = s.id as number;
        const toCat = s.hoverCat;
        if (drop === 'pending') {
          // 分類変更の確認へ。幽霊はその場で消し、配置は動かさない（確認で〔移す〕を押すまで主档は変わらない）
          session.current = null;
          if (s.hoverTimer !== null) window.clearTimeout(s.hoverTimer);
          s.ghost.remove();
          document.body.style.cursor = '';
          setView(null);
          suppressClick.current = true;
          later(() => { suppressClick.current = false; }, 60);
          try { p.current.onDragEnd?.(s.kind, 'recat'); } catch { /* 記録は拖拽を止めない */ }
          p.current.onRecategorize({ id, toCat });
          return;
        }
        p.current.onHint('tooShort');
        finish(false, null, 'tooShort');
        return;
      }
      const ok = !!s.preview && !s.rejected;
      let fly: DOMRect | null = null;
      if (ok && s.kind === 'item') {
        const ph = p.current.containerRef.current?.querySelector<HTMLElement>('[data-ps-placeholder="1"]');
        fly = ph ? ph.getBoundingClientRect() : null;
      }
      finish(ok, fly);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !session.current) return;
      e.preventDefault();
      e.stopPropagation();
      // 弾窓を閉じる Esc（同じ window の別の listener）へ渡さない — まず拖拽だけを取り消す
      e.stopImmediatePropagation();
      finish(false);
    };

    const onClickCapture = (e: MouseEvent) => {
      if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); }
    };
    const onCancel = () => { clearPress(); if (session.current) finish(false); };

    root.addEventListener('pointerdown', onDown);
    root.addEventListener('click', onClickCapture, true);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    return () => {
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      clearPress();
      const s = session.current;
      if (s) {
        // 拖拽の途中で外れたら、その拖拽の rAF・保険・見出しの待ちも止める（外れた後に落とし先を測らない）
        if (s.raf !== null) cancelAnimationFrame(s.raf);
        if (s.fallback !== null) window.clearTimeout(s.fallback);
        if (s.hoverTimer !== null) window.clearTimeout(s.hoverTimer);
        s.ghost.remove(); session.current = null; document.body.style.cursor = '';
      }
    };
  }, [params.enabled, params.containerRef, startSession, computeTarget, finish, later]);

  // ── 周りの札が滑って場所を空ける（FLIP）──
  const sig = view ? `${view.kind}|${view.layout.cols.map((c) => c.join(',')).join('/')}` : 'idle';
  useLayoutEffect(() => {
    const root = p.current.containerRef.current;
    if (!root) return;
    const els = Array.from(root.querySelectorAll<HTMLElement>('[data-product-id]'));
    const prev = flipSnap.current;
    const next = new Map<string, DOMRect>();
    for (const el of els) {
      const key = el.dataset.productId as string;
      const r = el.getBoundingClientRect();
      next.set(key, r);
      const was = prev.get(key);
      if (!was || reduceMotion() || typeof el.animate !== 'function') continue;
      const dx = was.left - r.left;
      const dy = was.top - r.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: SHIFT_MS, easing: SHIFT_EASING });
    }
    flipSnap.current = next;
  }, [sig]);

  return { view };
}
