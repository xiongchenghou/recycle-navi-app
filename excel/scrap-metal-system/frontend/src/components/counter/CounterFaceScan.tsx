import { useCallback, useEffect, useRef, useState } from 'react';
import {
  agentFaceLookupFrame, agentFaceLookupSignal, isFaceLookupGone,
  type CounterFaceLookupAction, type CounterFaceLookupFrame,
} from '../../api/counterAgent';
import { useCounterFaceLookup } from '../../hooks/useCounterFaceLookup';
import { useCompanySettingsStore } from '../../stores/useCompanySettingsStore';
import {
  FACE_SCAN_AUTO_OPEN_MS, FACE_SCAN_FRAME_EDGE, FACE_SCAN_FRAME_GAP_MS, faceScanBase64, faceScanBeginDetail, faceScanEncode, faceScanLayout,
  faceScanSecondsLeft, faceScanStep, faceScanStreak, faceScanVisible,
  type FaceScanAngle, type FaceScanScreen,
} from '../../utils/counterFaceScan';
import CounterFaceScanView from './CounterFaceScanView';

/**
 * 「顔で探す」iPad の顔読み取りの頁（大王 2026-11-23）。受付の頁の上に被せる全画面の浮き層。
 * 操作員が PC で「顔で探す」を押した間だけ出る。押したら iPad が自分でカメラを開き、すぐ読み取りの頁になる（大王 2026-11-25・318① を改める）。
 * お客様は自分の映像を見ながら「やめる」で断れる。iPad が自分でカメラを開けないときだけ、案内の頁と「はじめる」を出す。
 *
 * - どの頁を・いつまで出すかは utils/counterFaceScan.ts（ここは時計を回して従うだけ）
 * - 前面カメラの 1 枚を後端へ送り、合格（お一人・距離・正面・明るさ・お顔全体）の答えだけ受け取る。
 *   合格の 1 枚を撮るのも・照らし合わせるのも後端。iPad は名前も候補も受け取らない
 * - 🔴 画像・答えを console やログへ書かない（PII）。撮れた 1 枚は頁を閉じたら捨てる
 */

/** カメラが開かなかった理由（例外の名前だけ。本文は送らない） */
function errorName(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name ? name.slice(0, 40) : 'Error';
}

/** いまの iPad の向き（取景の輪をカメラの側へ寄せる判断は utils の faceScanLayout） */
function readFaceScanAngle(): FaceScanAngle {
  if (typeof window === 'undefined') return {};
  const legacy = (window as { orientation?: unknown }).orientation;
  const angle = window.screen?.orientation?.angle;
  return { orientation: typeof legacy === 'number' ? legacy : null, screenAngle: typeof angle === 'number' ? angle : null };
}

/** 向きが変わったら読み直す（受付の途中で iPad を回しても輪が付いていく） */
function useFaceScanAngle(): FaceScanAngle {
  const [angle, setAngle] = useState<FaceScanAngle>(readFaceScanAngle);
  useEffect(() => {
    const update = () => setAngle(prev => {
      const next = readFaceScanAngle();
      return next.orientation === prev.orientation && next.screenAngle === prev.screenAngle ? prev : next;
    });
    window.addEventListener('orientationchange', update);
    window.addEventListener('resize', update);
    window.screen?.orientation?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('orientationchange', update);
      window.removeEventListener('resize', update);
      window.screen?.orientation?.removeEventListener?.('change', update);
    };
  }, []);
  return angle;
}

/** いまの映像から 1 枚（長辺 1280・JPEG）。まだ映像が来ていなければ null */
function grabFrame(video: HTMLVideoElement | null, canvas: HTMLCanvasElement): string | null {
  const w = video?.videoWidth ?? 0;
  const h = video?.videoHeight ?? 0;
  if (!video || !w || !h) return null;
  const k = Math.min(1, FACE_SCAN_FRAME_EDGE / Math.max(w, h));
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return faceScanEncode(q => canvas.toDataURL('image/jpeg', q));
}

export default function CounterFaceScan() {
  const [known, apply] = useCounterFaceLookup();
  const companyName = useCompanySettingsStore((s) => s.settings?.companyName) ?? '';
  const angle = useFaceScanAngle();
  const layout = faceScanLayout(known.cameraSide, angle);

  const [shown, setShown] = useState<FaceScanScreen | null>(null);
  const [tick, setTick] = useState(0);
  const [frame, setFrame] = useState<CounterFaceLookupFrame | null>(null);
  const [streak, setStreak] = useState(0);
  const [shotUrl, setShotUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoFailedId, setAutoFailedId] = useState<string | null>(null);

  const shownRef = useRef<FaceScanScreen | null>(null);
  const shownAt = useRef(0);
  const busyRef = useRef(false);
  const knownRef = useRef(known);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const opening = useRef<Promise<MediaStream> | null>(null);
  const alive = useRef(true);
  const autoTried = useRef<string | null>(null);
  /** お客様が断った探索（断りが後端へ届かなくても、自動では始めない） */
  const refused = useRef<string | null>(null);
  useEffect(() => { knownRef.current = known; }, [known]);

  const releaseCamera = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach(track => track.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  /** 前面カメラを開く（もう開いていれば同じ物を返す。二度聞くと Safari が許可を聞き直すことがある） */
  const openCamera = useCallback(async (): Promise<MediaStream> => {
    const cur = streamRef.current;
    if (cur && cur.getVideoTracks().some(track => track.readyState === 'live')) return cur;
    if (opening.current) return opening.current;
    const attempt: { run: Promise<MediaStream> | null } = { run: null };
    const run = (async (): Promise<MediaStream> => {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('camera api missing'), { name: 'NotSupportedError' });
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
      });
      // 待つのをやめた後・頁が無くなった後に開いた分は、誰も使わないので閉じる
      if (opening.current !== attempt.run || !alive.current) {
        stream.getTracks().forEach(track => track.stop());
        throw Object.assign(new Error('camera opened too late'), { name: 'AbortError' });
      }
      streamRef.current = stream;
      return stream;
    })();
    attempt.run = run;
    opening.current = run;
    const done = () => { if (opening.current === run) opening.current = null; };
    run.then(done, done);
    return run;
  }, []);

  /** 頁を替える唯一の口。閉じるとき・新しい探索の最初の頁では、前の人の 1 枚と答えを捨てる */
  const goTo = useCallback((next: FaceScanScreen | null) => {
    shownRef.current = next;
    shownAt.current = Date.now();
    if (next == null || next === 'intro') { setFrame(null); setStreak(0); setShotUrl(null); }
    setShown(next);
  }, []);

  // 後端の段と、いまの頁を出している時間から、次の頁を決める
  useEffect(() => {
    const outcome = { result: known.result, greeted: known.greeting != null, answer: known.answer };
    const step = faceScanStep(shown, shown ? Date.now() - shownAt.current : 0, known.stage, outcome);
    const moves = step.screen !== shown;
    if (!moves && step.waitMs == null) return;
    const timer = setTimeout(() => {
      if (moves) goTo(step.screen);
      else setTick(n => n + 1);
    }, moves ? 0 : (step.waitMs ?? 0) + 20);
    return () => clearTimeout(timer);
  }, [shown, known.stage, known.result, known.greeting, known.answer, tick, goTo]);

  // 読み取りの頁でなく、釦の応答待ちでもなければ、カメラは必ず閉じる
  useEffect(() => {
    if (shown !== 'scan' && !busy) releaseCamera();
  }, [shown, busy, releaseCamera]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; releaseCamera(); };
  }, [releaseCamera]);

  /** お客様が押したことを後端へ。探索がもう無ければ（409）頁を閉じる側へ倒す */
  const send = useCallback(async (id: string, action: CounterFaceLookupAction, detail?: string) => {
    try {
      const res = await agentFaceLookupSignal(id, action, detail);
      apply(res);
      return res;
    } catch (err) {
      if (isFaceLookupGone(err)) apply(null);
      return null;
    }
  }, [apply]);

  const guarded = useCallback(async (run: (id: string) => Promise<void>) => {
    const id = knownRef.current.id;
    if (!id || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await run(id); } finally { busyRef.current = false; setBusy(false); }
  }, []);

  /** カメラが開いた後: 後端へ「始めた」→ 読み取りの頁。始まったら true */
  const startScan = useCallback(async (id: string): Promise<boolean> => {
    setFrame(null); setStreak(0); setShotUrl(null);
    const now = readFaceScanAngle();
    const res = await send(id, 'BEGIN', faceScanBeginDetail(faceScanLayout(knownRef.current.cameraSide, now), now));
    const started = res?.stage === 'ALIGNING';
    if (started) goTo('scan');
    else releaseCamera();
    return started;
  }, [send, goTo, releaseCamera]);

  /**
   * PC が押したら、お客様が触らなくても始める（大王 2026-11-25）。開けない・2 秒で開かないときは「はじめる」の頁へ退く。
   * 🔴 ここでは CAMERA_FAILED を送らない（送ると探索が終わり、「はじめる」を押す道が無くなる）
   */
  const autoBegin = useCallback(async (id: string) => {
    let opened = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const camera = openCamera();
    const mineOpening = opening.current;
    try {
      opened = await Promise.race([
        camera.then(() => true),
        new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), FACE_SCAN_AUTO_OPEN_MS); }),
      ]);
    } catch { /* 開けなかった */ }
    clearTimeout(timer);
    if (!alive.current) return;
    const cur = knownRef.current;
    const mine = cur.id === id && cur.stage === 'WAITING' && shownRef.current === 'intro';
    const may = mine && !busyRef.current && refused.current !== id;
    if (!opened) {
      // 返らない許可待ちに「はじめる」まで巻き込まれないよう、待つのをやめる（後から開いた分は openCamera が閉じる）
      if (opening.current === mineOpening && cur.id === id) opening.current = null;
      if (cur.id === id) setAutoFailedId(id);
    } else if (may) {
      await guarded(async () => { if (!await startScan(id)) setAutoFailedId(id); });
    } else {
      if (mine) setAutoFailedId(id);
      if (shownRef.current !== 'scan' && !busyRef.current && (mine || cur.stage !== 'WAITING')) releaseCamera();
    }
  }, [openCamera, guarded, startScan, releaseCamera]);

  useEffect(() => {
    if (shown !== 'intro' || !known.id || autoTried.current === known.id) return;
    autoTried.current = known.id;
    void autoBegin(known.id);
  }, [shown, known.id, autoBegin]);

  /** 「はじめる」「もう一度」: 先にカメラを開く。開けたら後端へ「始めた」、開けなければ「カメラが使えない」 */
  const begin = useCallback(() => guarded(async (id) => {
    try {
      await openCamera();
    } catch (err) {
      await send(id, 'CAMERA_FAILED', errorName(err));
      return;
    }
    await startScan(id);
  }), [guarded, openCamera, send, startScan]);

  const decline = useCallback(() => guarded(async (id) => { refused.current = id; await send(id, 'DECLINE'); }), [guarded, send]);
  const quit = useCallback(() => guarded(async (id) => { await send(id, 'GIVE_UP'); }), [guarded, send]);
  /** 「はい、私です」「いいえ、違います」（PC は「はい」でその方を選ぶ・「いいえ」で候補のまま） */
  const confirm = useCallback(() => guarded(async (id) => { await send(id, 'CONFIRM'); }), [guarded, send]);
  const deny = useCallback(() => guarded(async (id) => { await send(id, 'DENY'); }), [guarded, send]);
  /** 「係員を待つ」: この iPad の頁を閉じるだけ（PC には「撮れませんでした」がもう出ている） */
  const wait = useCallback(() => goTo(null), [goTo]);

  // 読み取りの頁の間だけ: 映像を出し、1 枚ずつ送って答えをもらう
  const lookupId = known.id;
  useEffect(() => {
    if (shown !== 'scan' || !lookupId) return;
    const ac = new AbortController();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sleep = (ms: number) => new Promise<void>(resolve => { timer = setTimeout(resolve, ms); });
    const startedAt = Date.now();

    void (async () => {
      let stream: MediaStream;
      try {
        stream = await openCamera();
      } catch (err) {
        if (!stopped) await send(lookupId, 'CAMERA_FAILED', errorName(err));
        return;
      }
      if (stopped) {
        // 開いている間に頁が替わった: 読み取りの頁に居ないなら閉じる（居るなら次の回が同じ物を使う）
        if (shownRef.current !== 'scan') releaseCamera();
        return;
      }
      const video = videoRef.current;
      if (video) {
        if (video.srcObject !== stream) video.srcObject = stream;
        try { await video.play(); } catch { /* autoplay が止められても、次の 1 枚で映像が来ていなければ送らないだけ */ }
      }
      const canvas = document.createElement('canvas');
      while (!stopped) {
        if (faceScanSecondsLeft(knownRef.current.alignSeconds, Date.now() - startedAt) <= 0) {
          await send(lookupId, 'GIVE_UP');
          return;
        }
        const dataUrl = grabFrame(videoRef.current, canvas);
        const base64 = faceScanBase64(dataUrl);
        if (!base64) { await sleep(200); continue; }
        try {
          const res = await agentFaceLookupFrame(lookupId, base64, ac.signal);
          if (stopped) return;
          const verdict = res.verdict;
          if (verdict != null) {
            setFrame(res);
            setStreak(prev => faceScanStreak(prev, verdict));
          }
          if (res.stage && res.stage !== 'ALIGNING') {
            if (res.stage === 'MATCHING') setShotUrl(dataUrl);
            apply({ id: lookupId, stage: res.stage, alignSeconds: knownRef.current.alignSeconds, cameraSide: knownRef.current.cameraSide });
            return;
          }
        } catch (err) {
          if (stopped) return;
          if (isFaceLookupGone(err)) { apply(null); return; }
          await sleep(1_000);
          continue;
        }
        await sleep(FACE_SCAN_FRAME_GAP_MS);
      }
    })();

    return () => {
      stopped = true;
      ac.abort();
      if (timer) clearTimeout(timer);
    };
  }, [shown, lookupId, openCamera, releaseCamera, send, apply]);

  // カメラを自分で開けている間の「やめる」は断り（まだ 1 枚も撮っていない）
  const visible = faceScanVisible(shown, known.id, autoFailedId);
  if (!visible) return null;
  return (
    <CounterFaceScanView
      screen={visible}
      layout={layout}
      companyName={companyName}
      frame={frame}
      streak={streak}
      shotUrl={shotUrl}
      videoRef={videoRef}
      busy={busy}
      onStart={begin}
      onDecline={decline}
      onQuit={shown === 'intro' ? decline : quit}
      onRetry={begin}
      onWait={wait}
      greeting={known.greeting}
      onConfirm={confirm}
      onDeny={deny}
    />
  );
}
