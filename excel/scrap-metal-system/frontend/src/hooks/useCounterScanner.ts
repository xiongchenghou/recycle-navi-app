import { useCallback, useEffect, useRef, useState } from 'react';
import { captureCardWithinSweep } from '../utils/counterCaptureRetry';
import { decideOnDeviceChange, needsPermissionProbe, pickScannerCamera } from '../utils/counterIdDocumentCapture';
import { cameraFailureOfError, type CameraFailure } from '../utils/counterCameraFailure';
import { judgeStream, type ScanCameraState, type StreamVerdict } from '../utils/counterScanFace';
import { SCAN_OPENING_TIMEOUT_MS, decideNoPicture, videoHasPicture } from '../utils/counterScanPicture';
import { traceScreen } from '../utils/counterScreenTrace';
import { trackCounterUx } from './useCounterUx';

/**
 * 札へ倒れた原因を使用統計へ残す。slot-hidden と同じく移行なしで持つため TAP に載せる。
 * 🔴 VALIDATION_BLOCK にしない —— {@code CounterVoiceFamiliarService} がそれを「客が詰まった」と数え、
 * カメラの不調で熟客の声の扱いが変わってしまう。
 */
const trackCameraFailure = (failure: CameraFailure) => trackCounterUx('TAP', failure);

/**
 * 一度スキャナとして開けた deviceId（頁の内存だけ・再読込で消える）。
 *
 * <p>🔴 覚えるのは {@code pickScannerCamera} が選んだ id だけ。だから内蔵カメラの id がここへ入ることは無い。
 * 抜き差しで id が変わっていれば開くのに失敗するので、その時は忘れて一覧から選び直す。</p>
 * <p>⚠️ localStorage には置かない —— 別の iPad・別のスキャナへ持ち越す意味が無く、
 * 古い id が残っても得をしない（失敗して選び直すだけ）。</p>
 */
let rememberedScannerId: string | null = null;

/** 試験用: 覚えた deviceId を忘れる */
export function __resetRememberedScannerForTest(): void {
  rememberedScannerId = null;
}

/**
 * iPad に挿したスキャナ（CZUR）を開き、1 コマ取れる状態にする（便6）。
 *
 * <h2>🔴 ラベルが空になる順番の罠</h2>
 *
 * <p>権限を取る前の {@code enumerateDevices()} は<b>ラベルを空で返す</b>（どのブラウザも）。
 * ラベルが空だと {@code pickScannerCamera} は何も選べず、既定のカメラ ＝
 * <b>iPad の内蔵で客の顔が映る</b>。だから順番は必ず:</p>
 *
 * <ol>
 *   <li>まず素の {@code getUserMedia({video:true})} で<b>権限だけ</b>取る</li>
 *   <li>そこで初めて {@code enumerateDevices()} のラベルが埋まる</li>
 *   <li>スキャナを選び、その {@code deviceId} で<b>開き直す</b></li>
 * </ol>
 *
 * <p>⚠️ ①で開いた流れは②の前に<b>必ず止める</b>。止めずに開き直すと、
 * iPad はカメラを 2 本掴んだまま（内蔵のランプが点いたまま）になる。</p>
 *
 * <h2>🔴 iOS は「勝手に開く」を許さない（2026-09-17 実機で踏んだ）</h2>
 *
 * <p>iOS Safari の {@code getUserMedia} は<b>ユーザの手勢から呼ばれること</b>を要求する。
 * 画面が出た瞬間に {@code useEffect} から呼んでも、許可を聞く窓すら出ずに断られる ——
 * 実機では<b>破線の枠が空のまま</b>になり、客は何も分からないまま置き直し続けた。</p>
 *
 * <p>だから {@code open()} を外へ出してある。自動で一度試し、断られたら画面が
 * 「触れてください」と言い、<b>触った手で開き直す</b>。一度許可が下りればその出所に
 * 残るので、翌日からは自動で開く（受付の iPad は据え置きなので実質初回だけ）。</p>
 *
 * <h2>止めるのを忘れない</h2>
 * <p>この頁を離れたら必ず {@code stop()}。掴みっぱなしだと、次に開こうとした
 * ときに {@code NotReadableError} で<b>二度と映らない</b>（客の前で復旧できない）。</p>
 *
 * <h2>🔴 客が替わっても止めない（BOARD #8・2026-09-25）</h2>
 * <p>通常は<b>頁を離れた（unmount）・画面が隠れた（visibilitychange）</b>ときだけ止める。
 * 10-01の明示的な強制復旧は例外で、新受付generationへ切り替えて止め直す。
 * 客の間（{@code active=false}）は流を持ったまま、次の客で {@code getUserMedia} を呼ばずに使う ——
 * iPad の Chrome は呼ぶたびに許可の窓を出し得る（大王「太耽误业务」）。
 * それでも掴めなかった（{@code NotReadableError}）ときは手元を放して 1 回だけ開き直す。</p>
 *
 * <h2>🔴 流を持っていても絵が来ないことがある（白屏・本番録画 2026-11-04〜06）</h2>
 * <p>使い回した流が ended にならないまま絵を出さないと、READY のまま枠は白く、頁を開き直すまで直らなかった。
 * いまは絵の有無を見張り（{@code counterScanPicture}）、無ければ頁を読み直さずに流だけ開き直す。
 * 絵が在る限りは呼ばないので、上の BOARD #8 の約束はそのまま。尽きたら UNAVAILABLE（係員の札）へ倒す。</p>
 */
export function useCounterScanner(active: boolean, restartKey?: string) {
  const videoEl = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamGeneration = useRef(0);
  const endedCleanup = useRef<() => void>(() => {});
  const metadataCleanup = useRef<() => void>(() => {});
  const lastRestartKey = useRef<string | null>(null);
  const [camera, setCamera] = useState<ScanCameraState>('OPENING');
  /**
   * 流そのものの見立て（便6・2026-09-18）。
   *
   * <p>🔴 {@code camera === 'READY'} は「{@code getUserMedia} が成功した」しか意味しない。
   * <b>解像度も向きも一度も読んでいなかった</b>ので、1280 に落ちた便や縦向きの流でも
   * 画面は何も言わず、客は読めない写しを撮り続けることになる。</p>
   */
  const [streamVerdict, setStreamVerdict] = useState<StreamVerdict>('OK');

  /**
   * 🔴 <b>要素が現れた瞬間に流を当てる</b>（2026-09-17 実機で踏んだ）。
   *
   * <p>ただの {@code useRef} だと当てる側と描かれる側の順番が合わない。
   * {@code <video>} は {@code camera === 'READY'} のときだけ描かれる（`showsVideo`）のに、
   * 流を当てていたのは {@code setCamera('READY')} の<b>手前</b>だった ——
   * その時点で要素はまだ無いので代入は素通りし、要素が現れた後に当て直す者が居ない。</p>
   *
   * <p>結果: カメラは開けている（＝状態は READY なので画面は何の文言も出さない）のに、
   * <b>枠は空のまま</b>。客も係員も「壊れている」としか見えないが、
   * 権限も機械も正常なので、どこを触っても直らない。</p>
   *
   * <p>callback ref なら React が要素を付けた/外したその場で呼ぶので、
   * <b>順番に依存しない</b>。これが「呼び出し点ではなく形を直す」形。</p>
   */
  const videoRef = useCallback((el: HTMLVideoElement | null) => {
    metadataCleanup.current();
    metadataCleanup.current = () => {};
    videoEl.current = el;
    if (!el) return;
    if (streamRef.current) el.srcObject = streamRef.current;
    // 🔴 寸法は metadata が来て初めて判る。付いた瞬間にも一度見るのは、
    //    既に metadata が来ている要素へ付け替えられた便（催促が来ない）のため
    const judge = () => setStreamVerdict(judgeStream(el.videoWidth, el.videoHeight));
    el.addEventListener('loadedmetadata', judge);
    metadataCleanup.current = () => el.removeEventListener('loadedmetadata', judge);
    judge();
  }, []);

  /** いま客の前か（流が切れたときに開き直すかの判断にだけ使う） */
  const activeRef = useRef(active);
  activeRef.current = active;
  /** 画面を離れた（unmount）後は、遅れて届いた流を<b>必ず捨てる</b> */
  const disposedRef = useRef(false);
  /** 流が切れたとき（ended）に開き直す口。open は下で作るので ref 越しに呼ぶ */
  const reopenRef = useRef<() => void>(() => {});
  /** いま開いている流の deviceId（抜き差しで「まだ居るか」を見るため） */
  const openedIdRef = useRef<string | null>(null);
  /**
   * 走っている open。🔴 抜いた瞬間は ended と devicechange が<b>同時に</b>来る ——
   * 両方が開きに行くと流を 2 本掴む（片方が宙に浮いてランプが消えない）。
   */
  const inflightRef = useRef<Promise<void> | null>(null);
  /** この客で自動の開き直しを何回したか（{@code SCAN_MAX_AUTO_REOPEN} まで） */
  const autoReopens = useRef(0);
  /** 開き直した後、絵が戻ったら 1 度だけ印を残す（直ったかを録画で数えるため） */
  const waitingPictureBack = useRef(false);
  /** getUserMedia が時間切れになった。次に手で開くときは固まった古い要求を待たない */
  const openingTimedOut = useRef(false);

  /**
   * 流を<b>本当に</b>止める: 頁を離れた・画面が隠れた・開き直す直前・明示した強制復旧。
   * <b>客が替わっただけでは呼ばない</b>（BOARD #8・下の {@code open} の説明）。
   */
  const stop = useCallback(() => {
    const previous = streamRef.current;
    streamRef.current = null;
    endedCleanup.current();
    endedCleanup.current = () => {};
    previous?.getTracks().forEach((t) => t.stop());
    openedIdRef.current = null;
    if (videoEl.current) videoEl.current.srcObject = null;
    setStreamVerdict('OK');   // 閉じた流の見立てを次の便へ持ち越さない
  }, []);

  /** 手元の流がまだ生きているか（抜かれた・OS に取り上げられた流は ended になる） */
  const liveStream = (): MediaStream | null => {
    const s = streamRef.current;
    if (!s) return null;
    return s.getTracks().some((t) => t.readyState !== 'ended') ? s : null;
  };

  /** 開けた流を手元に置く。切れたら（ended）、客の前なら開き直す */
  const adopt = (stream: MediaStream) => {
    endedCleanup.current();
    streamRef.current = stream;
    if (videoEl.current) videoEl.current.srcObject = stream;   // 既に描かれていれば即座に
    const onEnded = () => {
      if (streamRef.current !== stream) return;
      streamRef.current = null;
      if (videoEl.current) videoEl.current.srcObject = null;
      if (activeRef.current && !disposedRef.current) reopenRef.current();
    };
    stream.getTracks().forEach((t) => t.addEventListener('ended', onEnded));
    endedCleanup.current = () => stream.getTracks().forEach(t => t.removeEventListener('ended',onEnded));
  };

  /** スキャナの 1 台を deviceId で開く（取れるだけ大きく。証件の小さな字には px/mm が要る・下限 12） */
  const openExact = (deviceId: string) => navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: { exact: deviceId },
      width: { ideal: 3840 },
      height: { ideal: 2160 },
    },
  });

  /**
   * カメラを開く。🔴 <b>手勢からも呼べる</b>ようにここへ出してある（iOS の制約）。
   *
   * <h3>🔴 客 1 人ごとに許可の窓を出さない（BOARD #8・2026-09-25 14:4x 大王の動画「太耽误业务」）</h3>
   * <p>iPad の Chrome（WKWebView）には「このサイトは常に許可」が無く、{@code getUserMedia} を
   * 呼ぶたびに許可の窓が出得る。旧実装は客が替わるたびに流を止め、開くたびに 2 回
   * （probe → exact）呼んでいた ＝ <b>客 1 人に 2 回</b>。いまは:</p>
   * <ol>
   *   <li><b>流が生きていれば呼ばない</b>（客の間も流は止めない。止めるのは頁を離れた・画面が隠れた時だけ）</li>
   *   <li>覚えている deviceId があれば、それで<b>1 回だけ</b>開く（開けなければ下の道へ）</li>
   *   <li>一覧に名前が既に在れば（許可済み）、probe せずにスキャナを選んで<b>1 回だけ</b>開く</li>
   *   <li>どれも駄目なときだけ旧来の probe → 一覧 → exact</li>
   * </ol>
   * <p>⚠️ どの道でも開くのは {@code pickScannerCamera} が選んだ 1 台（または過去にそれが選んだ id）だけ。
   * 内蔵カメラは開かない約束は変わらない。</p>
   *
   * @param cancelled 途中で客の前を離れたかを見るための覗き窓（自動起動のときだけ渡す）。
   *   離れても<b>流は捨てない</b>（次の客で使う）—— 捨てるのは頁を離れたときだけ。
   */
  const openOnce = useCallback(async (cancelled: () => boolean = () => false, retried = false, generation = streamGeneration.current): Promise<void> => {
    const isCurrent = () => !disposedRef.current && generation === streamGeneration.current;
    // 同じ世代の open に次の接客が相乗りしても、古い effect の取消で現在の状態を隠さない。
    // unmount・強制復旧で世代が替わった要求には、現在の客が居ても更新権を戻さない。
    const canPublishCamera = () => isCurrent() && (!cancelled() || activeRef.current);
    if (!isCurrent()) return;
    // 安全な文脈（HTTPS か localhost）でないと mediaDevices ごと無い。
    // 局域網の http://192.168.x.x はここに落ちる（裁定 33 で調査済み）
    if (!navigator.mediaDevices?.getUserMedia) {
      if (canPublishCamera()) { setCamera('UNAVAILABLE'); trackCameraFailure('camera-no-api'); }
      return;
    }
    // ① 流が生きていれば、そのまま使う（getUserMedia を呼ばない）
    const live = liveStream();
    if (live) {
      if (videoEl.current && videoEl.current.srcObject !== live) videoEl.current.srcObject = live;
      if (canPublishCamera()) setCamera('READY');
      return;
    }
    setCamera('OPENING');
    /** 開けた流を受け取る。画面を離れていたら捨てる */
    const land = (stream: MediaStream, deviceId: string) => {
      if (!isCurrent()) { stream.getTracks().forEach((t) => t.stop()); return; }
      rememberedScannerId = deviceId;
      openedIdRef.current = deviceId;
      openingTimedOut.current = false;
      adopt(stream);
      if (canPublishCamera()) setCamera('READY');
    };
    try {
      // ② 覚えている deviceId で直接
      if (rememberedScannerId) {
        const rememberedId = rememberedScannerId;
        try {
          land(await openExact(rememberedId), rememberedId);
          return;
        } catch (e) {
          if (!isCurrent()) return;
          const name = (e as { name?: string })?.name;
          if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotReadableError') throw e;
          rememberedScannerId = null;   // 抜き差しで id が変わった —— 下の道で選び直す
        }
      }
      // ③ 一覧に名前が既に在れば（許可済み）probe しない
      const listed = await navigator.mediaDevices.enumerateDevices();
      if (!isCurrent()) return;
      let scanner = pickScannerCamera(listed);
      // 🔴 probe は既定＝内蔵のカメラを開く。撃つのは<b>一覧が名無し</b>（まだ許可が無い）ときだけ ——
      //    名前が読めているのにスキャナが居ない（抜かれた）ときに撃つと、抜いた瞬間に内蔵が点く
      //    （Q-20260925-01・大王 09-26 の実機動画）
      if (!scanner && needsPermissionProbe(listed)) {
        // ④ 権限だけ取る → ラベルが埋まった一覧から選ぶ
        const probe = await navigator.mediaDevices.getUserMedia({ video: true });
        probe.getTracks().forEach((t) => t.stop());   // ⚠️ 開き直す前に必ず止める
        if (!isCurrent()) return;
        const permitted = await navigator.mediaDevices.enumerateDevices();
        if (!isCurrent()) return;
        scanner = pickScannerCamera(permitted);
      }
      if (!scanner) {
        // 🔴 内蔵しか無い便では<b>開かない</b>。黙って内蔵を開くと客の顔が映る
        if (canPublishCamera()) { setCamera('UNAVAILABLE'); trackCameraFailure('camera-no-scanner'); }
        return;
      }
      land(await openExact(scanner.deviceId), scanner.deviceId);
    } catch (e) {
      if (!isCurrent()) return;
      const name = (e as { name?: string })?.name;
      // 🔴 NotReadableError ＝ 機械は在るが誰か（前の流の残り・他のアプリ）が掴んでいる。
      //    手元の残りを放して 1 回だけ開き直す（客の前で復旧できないのが一番困る）
      if (name === 'NotReadableError' && !retried) {
        stop();
        await new Promise((r) => setTimeout(r, 300));
        if (!isCurrent()) return;
        return openOnce(cancelled, true, generation);
      }
      traceScreen('camera:open-failed', { name: name ?? 'unknown' });
      if (!canPublishCamera()) return;
      // 断られたのか、機械が無いのかを言い分ける —— 操作員の次の一手が違う
      setCamera(name === 'NotAllowedError' || name === 'SecurityError' ? 'DENIED' : 'UNAVAILABLE');
      trackCameraFailure(cameraFailureOfError(name));
    }
  }, [stop]);

  /** 開く口。走っている open があれば相乗りする（ended と devicechange の二重開きを防ぐ） */
  const open = useCallback((cancelled: () => boolean = () => false): Promise<void> => {
    if (disposedRef.current) return Promise.resolve();
    if (inflightRef.current) return inflightRef.current;
    const p = openOnce(cancelled).finally(() => {
      if (inflightRef.current === p) inflightRef.current = null;
    });
    inflightRef.current = p;
    return p;
  }, [openOnce]);
  reopenRef.current = () => { void open(); };

  /** 手元の流を放して新しく開く（強制復旧・絵が来ないとき）。古い世代の遅れた流は land が捨てる */
  const reopenFresh = useCallback(() => {
    const generation = ++streamGeneration.current;
    openingTimedOut.current = false;
    stop(); setCamera('OPENING');
    // getUserMedia has no cancellation API. Detach a stuck old promise instead of awaiting it.
    // Its generation cannot adopt a late stream; its finally cannot clear the new in-flight request.
    inflightRef.current = null;
    if (!disposedRef.current && generation === streamGeneration.current && activeRef.current) void open();
  }, [open, stop]);

  // Only an explicit server-marked fresh reception reopens a live stream. Ordinary customers keep it.
  useEffect(() => {
    if (!restartKey || lastRestartKey.current === restartKey) return;
    lastRestartKey.current = restartKey;
    autoReopens.current = 0;
    reopenFresh();
  }, [restartKey,reopenFresh]);

  /** 自動の開き直しを 1 回使う。尽きていれば流を放して係員の札へ。印には機械の語と数だけを入れる */
  const reopenOrGiveUp = useCallback((action: 'REOPEN' | 'GIVE_UP', reason: 'watch' | 'capture') => {
    const v = videoEl.current;
    const track = streamRef.current?.getVideoTracks?.()[0];
    traceScreen('camera:no-picture', {
      reason, action, attempt: autoReopens.current + 1,
      videoWidth: v?.videoWidth ?? -1, readyState: v?.readyState ?? -1,
      trackState: track?.readyState ?? 'none', trackMuted: track?.muted ?? false,
    });
    if (action === 'REOPEN') {
      autoReopens.current++;
      waitingPictureBack.current = true;
      reopenFresh();
      return;
    }
    waitingPictureBack.current = false;   // 諦めた後の絵は「戻った」ではない（次の客で attempts 0 の印を残さない）
    streamGeneration.current++;
    inflightRef.current = null;
    stop();
    setCamera('UNAVAILABLE');
    trackCameraFailure('camera-no-picture');
  }, [reopenFresh, stop]);

  /**
   * 撮れなかった（{@code capture()} が null）ときに頁が呼ぶ。猶予を待たずに開き直す ——
   * もう客が読み取りを押した後なので、見張りの次の刻みを待たせない。
   *
   * @returns カメラ側で手を打っている（開き直した・開いている最中）なら true。
   *   🔴 false ＝ もう打つ手が無い（流が無い・数えが尽きた）。頁は段 5-a へ倒す ——
   *   「証明書がない」の出口はその段でしか出ないので、ここで黙って留めると客の出口が消える。
   */
  const recover = useCallback((): boolean => {
    if (!streamRef.current) return inflightRef.current != null && !openingTimedOut.current;
    // 🔴 絵が在るのに撮れなかった（canvas が取れない等）は流のせいではない。開き直しても直らず、許可の窓を出し得る（BOARD #8）
    if (videoEl.current && videoHasPicture(videoEl.current)) return false;
    const action = decideNoPicture({ noPictureMs: Infinity, autoReopens: autoReopens.current }) === 'REOPEN' ? 'REOPEN' : 'GIVE_UP';
    reopenOrGiveUp(action, 'capture');
    return action === 'REOPEN';
  }, [reopenOrGiveUp]);

  // 🔴 READY の間、絵が来ているかを見張る。video が描かれていない間は判断しない（白い枠が無い）。
  //    ⚠️ 開き直す判断はここだけ。絵が在れば何もしないので客が替わっても getUserMedia を呼ばない（BOARD #8）
  useEffect(() => {
    if (!active || camera !== 'READY') return;
    let since: number | null = null;
    const id = setInterval(() => {
      const v = videoEl.current;
      if (!v || document.visibilityState !== 'visible') { since = null; return; }
      if (videoHasPicture(v)) {
        if (waitingPictureBack.current) {
          waitingPictureBack.current = false;
          traceScreen('camera:picture-back', { attempts: autoReopens.current });
        }
        since = null;
        return;
      }
      since ??= Date.now();
      const action = decideNoPicture({ noPictureMs: Date.now() - since, autoReopens: autoReopens.current });
      if (action === 'WAIT') return;
      since = null;   // 開いた流が同じ描画で READY へ戻ると effect は張り直されない。古い起点を持ち越さない
      reopenOrGiveUp(action, 'watch');
    }, 500);
    return () => clearInterval(id);
  }, [active, camera, reopenOrGiveUp]);

  // 🔴 getUserMedia が返ってこない便（OS の要求は取り消せない）。呼び直すと許可の窓が重なるので呼び直さず、
  //    札（触れれば開き直せる）へ倒すだけ。遅れて開けば land が READY へ戻す
  useEffect(() => {
    if (!active || camera !== 'OPENING') return;
    const id = setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      traceScreen('camera:opening-timeout');
      openingTimedOut.current = true;
      setCamera('UNAVAILABLE');
      trackCameraFailure('camera-open-timeout');
    }, SCAN_OPENING_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [active, camera]);

  // 画面に入ったら<b>まず自動で試す</b>。一度許可が下りている端末はこれで開く。
  // 断られたら画面が「触れてください」と言い、手勢から open() を呼び直す。
  // 🔴 客の前を離れても（active=false）<b>流は止めない</b> —— 次の客で getUserMedia を呼ばずに済ませる。
  useEffect(() => {
    if (!active) {
      if (!liveStream()) setCamera('OPENING');
      return;
    }
    let cancelled = false;
    autoReopens.current = 0;   // 客ごとに数え直す（前の客の失敗を持ち越さない）
    void open(() => cancelled);
    return () => { cancelled = true; };
  }, [active, open]);

  // 🔴 通常の停止: 画面が隠れた（戻ったら客の前なら開き直す）・頁を離れた。強制復旧は上の別経路。
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stop();
        setCamera('OPENING');
      } else if (activeRef.current) {
        void open();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [stop, open]);

  // 🔴 抜き差し（大王 09-26 の実機動画: 挿し直しても内蔵のまま・頁を読み直すしか無かった）。
  //    判断は decideOnDeviceChange。開き直す先は pickScannerCamera だけ —— 内蔵へは倒さない
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener || !md.enumerateDevices) return;
    const onChange = async () => {
      if (disposedRef.current) return;
      const generation = streamGeneration.current;
      let devices: MediaDeviceInfo[];
      try {
        devices = await md.enumerateDevices();
      } catch {
        return;
      }
      if (disposedRef.current || generation !== streamGeneration.current) return;
      const action = decideOnDeviceChange({
        devices, openDeviceId: openedIdRef.current, streamLive: liveStream() != null,
      });
      if (action === 'KEEP') return;
      // stop() が消す前に見る。開いていない端末でも機器が変わるたびに RELEASE が来るので、抜去と数えない
      const hadScanner = openedIdRef.current != null;
      stop();
      if (action === 'RELEASE') {
        rememberedScannerId = null;
        setCamera('UNAVAILABLE');
        if (hadScanner) trackCameraFailure('camera-unplugged');
        return;
      }
      if (activeRef.current) void open();
      else setCamera('OPENING');
    };
    const listener = () => { void onChange(); };
    md.addEventListener('devicechange', listener);
    return () => md.removeEventListener?.('devicechange', listener);
  }, [stop, open]);

  useEffect(() => {
    disposedRef.current = false;
    const generation = streamGeneration;
    return () => { disposedRef.current = true; generation.current++; metadataCleanup.current(); stop(); };
  }, [stop]);

  /** 札を撮る。光の間は探し続け、見つからなければ null か切り抜けなかったコマ（呼び出し側が段 5-a へ倒す）。 */
  const capture = useCallback(
    (keepGoing: () => boolean = () => true) => captureCardWithinSweep(() => videoEl.current, keepGoing),
    [],
  );

  // 縦向きの流も札へ倒れる（counterPageCue）。判定が変わったときだけ 1 回残す
  useEffect(() => {
    if (streamVerdict === 'PORTRAIT') trackCameraFailure('camera-portrait');
  }, [streamVerdict]);

  /** 枠に触れた手から開く。数えは最初から。時間切れの後は固まった古い要求を待たない */
  const openByHand = useCallback((cancelled?: () => boolean): Promise<void> => {
    autoReopens.current = 0;
    if (openingTimedOut.current) {
      openingTimedOut.current = false;
      streamGeneration.current++;
      inflightRef.current = null;
    }
    return open(cancelled);
  }, [open]);

  return { videoRef, camera, streamVerdict, capture, stop, open: openByHand, recover };
}
