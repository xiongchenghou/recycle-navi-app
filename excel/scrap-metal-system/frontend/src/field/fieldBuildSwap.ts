/**
 * 外場（DT3）が<b>古い JS を回し続ける</b>のを終わらせる（2026-11-13・2.0 派・缺陷扱い）。
 *
 * <h2>🔴 なぜ要るか —— 本番で実測した</h2>
 * <p>2026-11-13 09:37、DT3 の /field は {@code index-DcOy6j29.js}（Vercel b264gi8ga・11-12 22:42:47 JST）を回していた。
 * その後の前端の配布 9 回（〜 {@code index-D9ypUb_n.js}）が一度も届いていなかった。外場には版の確認も自動の再読込も無く、
 * 置きっぱなしの端末は開いた瞬間の JS を回し続ける（受付 iPad が 09-19 に踏んだ穴と同じ・`utils/counterAssetBuild.ts`）。</p>
 *
 * <h2>🔴 いつ入れ替えてよいか —— 迷ったら入れ替えない</h2>
 * <ul>
 *   <li>鍵盤・層・一覧（菜単・言語）・確認框が<b>どれも開いていない</b>（{@link FIELD_BUSY_SELECTOR}）</li>
 *   <li>字を打つ欄に<b>焦点が無い</b></li>
 *   <li><b>品名待ちの重量行が端末に無い</b>（裁定 122 の localStorage・`fieldDraftRows.ts`）。読み込み直しても戻る作りだが、
 *       在る＝車が秤の上か降りたばかりで人が続きをやる最中なので触らない</li>
 *   <li>最後に人が触ってから {@link FIELD_BUILD_IDLE_MS}（3 分＝受付の「誰も触らずに 3 分」裁定 59 と同じ）</li>
 * </ul>
 * <p>横幅・確認框は出さない（裁定 111・誰も押した覚えのない框を出さない）。外場には beforeunload が無いので框は出ない。</p>
 *
 * <h2>受付 iPad の「営業中は入れ替えない」（10-27）を外場に持ち込まない理由</h2>
 * <p>あれは iOS が読み込み直した頁では人が触れるまで音を出せないため。DT3（Android 15・Fully Kiosk の WebView）は
 * 2026-11-13 実測で、読み込み直した後に誰も触っていない（{@code userActivation.hasBeenActive=false}）状態でも
 * {@code AudioContext.state === 'running'} —— 内場の「チン」は触らなくても鳴る。だから時間帯の門は付けない。</p>
 *
 * <h2>同じ新版で何度も読み込み直さない</h2>
 * <p>読み込み直しても古い入口が返る（配布の途中・CDN の残り）と、2 分ごとに読み込み直す輪になる。
 * 試した新版の名前を sessionStorage に残し、同じ名前ではもう試さない（もっと新しい版が出たらまた試す）。</p>
 */
import { useEffect } from 'react';
import { entryAssetOf, newerBuildAvailable, runningEntryAsset } from '../utils/counterAssetBuild';
import { isDraftRow, type FieldDraftRows } from './fieldDraftRows';
import type { FieldRow } from './fieldModel';

/** 最後に触ってから入れ替えるまで（受付の「誰も触らずに 3 分」裁定 59 と同じ長さ） */
export const FIELD_BUILD_IDLE_MS = 180_000;
/** 配られている入口を見に行く刻み（受付 iPad の BUILD_LOOK_MS と同じ） */
export const FIELD_BUILD_LOOK_MS = 120_000;
/** 試した新版（同じ名前では二度と試さない）。同じタブなら読み込み直しても残る */
export const FIELD_BUILD_TRIED_KEY = 'field.buildSwapTried';

/**
 * 開いていたら入れ替えない物。🔴 外場に層を足したら<b>ここにも足す</b>（守卫は fieldBuildSwap.test.tsx の「画面全体を覆う層」：field.css で inset:0 の層だけを数える —— 鍵盤や面板のように inset:0 でない層は自動では捕まらないので手で足す）。
 * - 鍵盤: .fm-kp（車番の小鍵盤）・.fm-wpad（重量鍵盤）・.fm-app.kpo（重量の格に焦点）
 * - 層・幕: .fm-mask・.fm-scrim・.fm-hpanel（履歴など）
 * - 一覧: .fm-drop・.fm-dropscrim（⋯ 菜単・言語の一覧）
 * - 確認框: [role="dialog"]・[aria-modal="true"]
 */
export const FIELD_BUSY_SELECTOR = [
  '.fm-kp', '.fm-wpad', '.fm-app.kpo',
  '.fm-mask', '.fm-scrim', '.fm-hpanel',
  '.fm-drop', '.fm-dropscrim',
  '[role="dialog"]', '[aria-modal="true"]',
].join(',');

export type FieldBuildSwapInput = {
  /** いま動いている入口（判らなければ null） */
  running: string | null;
  /** いま配られている入口（取れなければ null） */
  latest: string | null;
  now: number;
  /** 最後に人が触った時刻 */
  lastInputAt: number;
  /** 鍵盤・層・一覧・確認框のどれかが開いている */
  overlayOpen: boolean;
  /** 字を打つ欄に焦点がある */
  editing: boolean;
  /** 品名待ちの重量行（裁定 122）の数。null＝数えられない（端末に覚えられない）→ 入れ替えない */
  draftRows: number | null;
  /** この新版はもう試した（読み込み直しても古いまま） */
  triedLatest: string | null;
};

/** いま読み込み直してよいか。🔴 迷ったら false */
export function shouldSwapFieldBuild(i: FieldBuildSwapInput): boolean {
  if (!newerBuildAvailable(i.running, i.latest)) return false;
  if (i.triedLatest === i.latest) return false;      // 試したのにまだ古い＝輪にしない
  if (i.overlayOpen || i.editing) return false;      // 打ちかけ・選びかけ
  if (i.draftRows === null || i.draftRows > 0) return false; // 品名待ちの重量が在る（か数えられない）＝続きの最中
  return i.now - i.lastInputAt >= FIELD_BUILD_IDLE_MS;
}

/** 画面がいま「触っている最中」か（層・鍵盤・焦点） */
export function fieldScreenBusy(doc: Pick<Document, 'querySelector' | 'activeElement'>): { overlayOpen: boolean; editing: boolean } {
  const a = doc.activeElement as HTMLElement | null;
  const editing = !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable === true);
  return { overlayOpen: doc.querySelector(FIELD_BUSY_SELECTOR) !== null, editing };
}

/**
 * 🔴 品名待ちの重量行は<b>画面が端末へ渡した中身で数える</b>（#1635 Codex P2）。
 * <p>localStorage を読み直して数えると、容量切れで書けなかった時に 0 と出る ——
 * 画面（FieldPage の localRows）には行が在るのに読み込み直して重量が消える。
 * 画面は行が変わるたびに {@code save()} を呼ぶので、その引数を覚えておけば書けたかどうかに関係なく正しい。</p>
 */
export function countingDraftRows(inner: FieldDraftRows): FieldDraftRows & { pending(): number } {
  const count = (rows: Record<string, FieldRow[]>) => Object.values(rows).reduce((n, rs) => n + rs.filter(isDraftRow).length, 0);
  let pending = 0;
  return {
    load(now) { const rows = inner.load(now); pending = count(rows); return rows; },
    save(rows, now) { pending = count(rows); inner.save(rows, now); },
    pending: () => pending,
  };
}

export type FieldBuildSwapDeps = {
  /** 品名待ちの重量行の数。null＝数えられない（端末に覚える所が無い）→ 入れ替えない */
  draftRows: () => number | null;
  fetchLatest?: () => Promise<string | null>;
  reload?: () => void;
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  lookMs?: number;
};

const INPUT_EVENTS = ['pointerdown', 'touchstart', 'keydown', 'wheel'] as const;

/** 外場の本番入口（FieldLiveRoute）だけで使う。開発サーバーでは入口が判らないので何もしない */
export function useFieldBuildSwap(deps: FieldBuildSwapDeps): void {
  const { draftRows } = deps;
  const fetchLatest = deps.fetchLatest ?? (async () => {
    const res = await fetch(`/?t=${Date.now()}`, { cache: 'no-store' });
    return entryAssetOf(await res.text());
  });
  const reload = deps.reload ?? (() => window.location.reload());
  const now = deps.now ?? Date.now;
  const storage = deps.storage === undefined ? (() => { try { return window.sessionStorage; } catch { return null; } })() : deps.storage;
  const lookMs = deps.lookMs ?? FIELD_BUILD_LOOK_MS;

  useEffect(() => {
    const running = runningEntryAsset(document);
    if (!running) return;   // 開発サーバ等。判らないなら何もしない
    let stop = false;
    let lastInputAt = now();
    const touched = () => { lastInputAt = now(); };
    for (const ev of INPUT_EVENTS) window.addEventListener(ev, touched, { capture: true, passive: true });
    const look = async () => {
      if (stop) return;
      try {
        const latest = await fetchLatest();
        if (stop) return;
        let tried: string | null = null;
        try { tried = storage?.getItem(FIELD_BUILD_TRIED_KEY) ?? null; } catch { /* 読めない端末 */ }
        const busy = fieldScreenBusy(document);
        if (!shouldSwapFieldBuild({ running, latest, now: now(), lastInputAt, ...busy, draftRows: draftRows(), triedLatest: tried })) return;
        // 試した名前を先に残す。残せない端末では読み込み直さない（輪になる）
        try { if (!storage) return; storage.setItem(FIELD_BUILD_TRIED_KEY, latest!); } catch { return; }
        reload();
      } catch {
        // 取れなかっただけ。次の刻みで見る（騒がない）
      }
    };
    const id = setInterval(() => { void look(); }, lookMs);
    return () => {
      stop = true;
      clearInterval(id);
      for (const ev of INPUT_EVENTS) window.removeEventListener(ev, touched, { capture: true });
    };
    // 入口の判定は 1 回だけ（deps は呼び出しごとに作られても同じ物を指す）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
