import { useCallback, useEffect, useRef, useState } from 'react';
import { plateLookApi, type PlateLook } from '../api/plateLook';
import { lookRunning } from '../utils/plateLook';
import { keepPlateLook, keptPlateLook, onPlateLookForgotten } from '../utils/plateLookKept';

/**
 * 「看车牌」の 1 回（大王 2026-11-25・草稿 8mPJ6PHR4LGMuya7x5AJ21「照草稿写」）。
 * 押す → 後端が大秤の 2 台を続けて写して読む → 読み終えるまで 0.7 秒ごとに聞き直す。
 * 🔴 伝票へは何も書かない（書くのは小窓の「填入」を人が押したとき・utils/plateLook.ts）。
 */
export const PLATE_LOOK_POLL_MS = 700;

let availability: Promise<boolean> | null = null;
/** 答えが出ていれば同期で使う（2 枚目以降のタブは最初から釦がある＝後から現れて動かない） */
let known = false;
/** 使えるか（後端の開関と読み手の鍵）。アプリで 1 回だけ聞く。失敗したら次に聞き直す */
export function plateLookAvailable(): Promise<boolean> {
  if (!availability) {
    availability = plateLookApi.available()
      .then((ok) => { known = ok; return ok; })
      .catch(() => { availability = null; return false; });
  }
  return availability;
}
/** テスト用 */
export function resetPlateLookAvailability(): void { availability = null; known = false; }

// 伝票（タブ）ごとに残す答えは utils/plateLookKept.ts（タブを使い直すときに捨てる口もそこ）
export { resetKeptPlateLooks } from '../utils/plateLookKept';

export interface PlateLookImage { channel: number; url: string | null }

export interface PlateLookHandle {
  /** 後端で使えるか。分かるまでは false（釦を出さない） */
  available: boolean;
  open: boolean;
  look: PlateLook | null;
  /** 返事を待っている（押した直後・止めている間） */
  busy: boolean;
  images: Record<number, string>;
  /** 押す（大秤に載った時の先読みがあればそれが出る）。fresh＝再看一次（必ず撮り直す） */
  start: (fresh?: boolean) => void;
  /** 読んでいる間の「停止」 */
  stop: () => void;
  /** ✕・Esc・填入の後。読んでいる途中なら止める */
  close: () => void;
  /** 伝票が後ろへ回った: 小窓だけ隠す（答えも読みも捨てない） */
  hide: () => void;
  /** 伝票が前へ戻った: 隠していた答えがあれば小窓をもう一度出す */
  restore: () => void;
}

export function usePlateLook(excludeSlipId: number | null | undefined, keepKey?: string): PlateLookHandle {
  const [available, setAvailable] = useState(known);
  const [open, setOpen] = useState(false);
  const [look, setLookState] = useState<PlateLook | null>(() => (keepKey ? keptPlateLook(keepKey) : null));
  const keyRef = useRef(keepKey);
  keyRef.current = keepKey;
  const setLook = useCallback((l: PlateLook | null) => {
    setLookState(l);
    const k = keyRef.current;
    if (!k) return;
    // 読めなかった・繋がらない答えも残す（何が起きたかを戻ったときに見せる）。押した直後の空（null）だけは残さない
    keepPlateLook(k, l);
  }, []);
  /** 後端がもうこの回を覚えていない（約 5 分で忘れる）。聞き直しを止め、最後の答えを見せたままにする */
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [images, setImages] = useState<Record<number, string>>({});
  // 押し直したら前の回の返事を捨てる
  const round = useRef(0);
  const lookRef = useRef<PlateLook | null>(null);
  lookRef.current = look;
  const shown = useRef<Record<number, { version: number; url: string }>>({});

  useEffect(() => {
    let live = true;
    // 使えないときは描き直さない（開単頁全体が 1 回余計に描き直される・使えない店では何も変わらない）
    void plateLookAvailable().then((ok) => { if (live && ok) setAvailable(true); });
    return () => { live = false; };
  }, []);

  const dropImages = useCallback(() => {
    Object.values(shown.current).forEach((s) => URL.revokeObjectURL(s.url));
    shown.current = {};
    setImages({});
  }, []);

  const start = useCallback((fresh = false) => {
    const mine = ++round.current;
    setOpen(true);
    setLook(null);
    setGone(false);
    setBusy(true);
    dropImages();
    plateLookApi.start(excludeSlipId ?? null, fresh)
      .then((l) => {
        if (round.current === mine) { setLook(l); return; }
        // 返事が来る前に閉じた・押し直した・画面を離れた: その回の読みは止める（撮影と読み取りの費用を止める・次に押したとき古い回を使い回さない）
        if (l.id && lookRunning(l)) void plateLookApi.stop(l.id).catch(() => { /* 30 秒で後端が締める */ });
      })
      .catch(() => { if (round.current === mine) setLook({ id: '', state: 'OFFLINE', cameras: [] }); })
      .finally(() => { if (round.current === mine) setBusy(false); });
  }, [excludeSlipId, dropImages, setLook]);

  const stop = useCallback(() => {
    const cur = lookRef.current;
    if (!cur?.id || !lookRunning(cur)) return;
    const mine = round.current;
    setBusy(true);
    plateLookApi.stop(cur.id)
      .then((l) => { if (round.current === mine) setLook(l); })
      .catch(() => { /* 次の聞き直しで決まる */ })
      .finally(() => { if (round.current === mine) setBusy(false); });
  }, [setLook]);

  // 隠したときに小窓が開いていたか。最初の返事がまだ来ていない（答えの id が無い）うちに隠しても、戻れば開き直す（Codex #1933）
  const openRef = useRef(open);
  openRef.current = open;
  const wasOpen = useRef(false);

  const close = useCallback(() => {
    const cur = lookRef.current;
    if (cur?.id && lookRunning(cur)) void plateLookApi.stop(cur.id).catch(() => { /* 30 秒で後端が締める */ });
    round.current++;
    wasOpen.current = false;
    setOpen(false);
    setLook(null);
    setBusy(false);
    dropImages();
  }, [dropImages, setLook]);

  // タブが次の客に使い直された（クリア・タブリセット・保存後の新規・閉じる）: 前の車の答えも小窓も捨てる（#1933 A 審 R1）
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!keepKey) return undefined;
    return onPlateLookForgotten(keepKey, () => closeRef.current());
  }, [keepKey]);

  const hide = useCallback(() => {
    // 読みも聞き直しも止めない（後端は 30 秒で必ず締める・答えはこのタブに残り大秤の記録へも結ばれる）。写しは戻ったときに取り直す
    wasOpen.current = wasOpen.current || openRef.current;
    setOpen(false);
    dropImages();
  }, [dropImages]);

  const restore = useCallback(() => {
    // 開単頁を描き直した後も、初期値が同じタブの残りから取ってあるので lookRef で足りる
    const last = lookRef.current;
    if (!last?.id && !wasOpen.current) return;
    wasOpen.current = false;
    if (last) setLookState(last);
    setOpen(true);
  }, []);

  // 読み終えるまで聞き直す
  const lookId = look?.id ?? '';
  // 小窓を隠していても聞き直す: 後端は約 5 分で回を忘れるので、終わりの答えを取ってこのタブに残しておく（Codex #1933）
  const running = lookRunning(look) && lookId !== '' && !gone;
  useEffect(() => {
    if (!running) return;
    const mine = round.current;
    let stopped = false;
    const timer = window.setInterval(() => {
      plateLookApi.get(lookId)
        .then((l) => { if (!stopped && round.current === mine) setLook(l); })
        .catch((e: unknown) => {
          // 後端が忘れた回（404）は聞き直しても戻らない。他の失敗は次の回で聞き直す
          if (!stopped && round.current === mine && (e as { response?: { status?: number } })?.response?.status === 404) setGone(true);
        });
    }, PLATE_LOOK_POLL_MS);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [running, lookId, setLook]);

  // 写しの版が上がったら取り直す（JWT が要るので blob で）
  const versions = (look?.cameras ?? []).map((c) => `${c.channel}:${c.image}`).join(',');
  useEffect(() => {
    if (!open || !lookId) return;
    const ctrl = new AbortController();
    const mine = round.current;
    for (const cam of lookRef.current?.cameras ?? []) {
      if (cam.image <= 0 || shown.current[cam.channel]?.version === cam.image) continue;
      const version = cam.image;
      plateLookApi.image(lookId, cam.channel, ctrl.signal)
        .then((blob) => {
          if (round.current !== mine) return;
          const url = URL.createObjectURL(blob);
          const old = shown.current[cam.channel];
          if (old) URL.revokeObjectURL(old.url);
          shown.current[cam.channel] = { version, url };
          setImages((prev) => ({ ...prev, [cam.channel]: url }));
        })
        .catch(() => { /* 次の版で取り直す */ });
    }
    return () => ctrl.abort();
  }, [open, lookId, versions]);

  useEffect(() => () => {
    round.current++;
    Object.values(shown.current).forEach((s) => URL.revokeObjectURL(s.url));
  }, []);

  return { available, open, look, busy, images, start, stop, close, hide, restore };
}
