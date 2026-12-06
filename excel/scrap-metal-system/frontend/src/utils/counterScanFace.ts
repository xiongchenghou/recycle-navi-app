/**
 * 読み取りの頁（段 1・2・3・5）が「いま何を出すか」の判断（便6）。
 *
 * <p>🔴 <b>JSX に書かない。</b>この画面には描画テストが無く、条件を JSX に埋めると
 * 誰も守れない（このリポジトリが繰り返し踏んでいる形）。判断はここ 1 か所に置き、
 * {@code ScanFace} は<b>並べるだけ</b>にする。</p>
 */

import { CARD_GUIDE_RATIO, MIN_PX_PER_MM, pxPerMm } from './counterIdDocumentCapture';
import { SCAN_FAIL_STAFF_COUNT } from './counterTabletNotice';

/** カメラの状態。`READY` 以外は客に置かせても意味が無い。 */
export type ScanCameraState = 'OPENING' | 'READY' | 'UNAVAILABLE' | 'DENIED';

/**
 * 読み取りの段。
 *
 * - `IDLE` …… 置くのを待っている（段 1・2）
 * - `READING` …… 上げて結果を待っている（段 3）
 * - `RETRY` …… 読めなかった。<b>もう一度置けば直る見込みがある</b>（段 5-a）
 * - `WAITING_STAFF` …… 機械が答えない・何度も読めない（段 5-b）。客はもう何もしなくてよい
 */
export type ScanPhase = 'IDLE' | 'READING' | 'RETRY' | 'WAITING_STAFF';

/**
 * 出しうる文言の鍵。<b>字面値の合併にしてある</b> —— `string` にすると
 * 鍵を打ち間違えても型検査が通り、画面に鍵がそのまま出る（三語とも）。
 */
export type ScanFrameKey =
  | 'counterTablet.scan.reading'
  | 'counterTablet.scan.readDone'
  | 'counterTablet.scan.retry'
  | 'counterTablet.scan.retryThird'
  | 'counterTablet.scan.waitingStaff'
  | 'counterTablet.scan.cameraDenied'
  | 'counterTablet.scan.cameraUnavailable'
  | 'counterTablet.scan.cameraOpening'
  | 'counterTablet.scan.testMode';

export interface ScanFrameMessage {
  key: ScanFrameKey;
  /**
   * `busy` 機械が動いている最中 / `ok` 読み終えた（緑・約 1.2 秒だけ） / `warn` 直せる理由の橙 / `test` 偽物の名乗り。
   *
   * <p>🔴 <b>`muted`（薄い灰）は廃した</b>（大王の指摘 2026-09-17:「読み取り中…这几个字太白」）。
   * 映像の上に <code>text-neutral-400</code> で置いていたので、廃鉄場の昼間はもちろん
   * Mac の画面でも<b>白地に白</b>に見えていた。待たせている最中の一行は、
   * この画面でいちばん読めなければいけない字。</p>
   */
  tone: 'busy' | 'ok' | 'warn' | 'test';
}

/**
 * カメラが使えない便（不許可・開けない・縦向きの流）は、枠の中の小さな橙の札ではなく
 * <b>枠いっぱいの案内カード</b>に替える（精修 v2 ⑥・大王 11-03「照这版做」）。
 * 枠の大きさ・位置は変えない（裁定 111）。「読み取る」は灰色のまま元の位置。係員を呼ぶ釦は足さない。
 */
export function scanShowsCameraErrorCard(message: ScanFrameMessage | null): boolean {
  return message?.key === 'counterTablet.scan.cameraDenied' || message?.key === 'counterTablet.scan.cameraUnavailable';
}

/**
 * 証件枠の中に出す 1 行。<b>出さないのが既定</b>（枠の形が「置く場所」だと言っている）。
 *
 * <p>順番に意味がある —— 段が進んでいるならカメラの話はしない
 * （読み取り中にカメラの状態を言われても、客にできることが無い）。</p>
 */
/**
 * 読めなかった回の 1 行。枠の札（{@link scanFrameMessage}）と開場動画の上の黄色い帯（`CounterStandVideo`）が
 * <b>同じ句</b>を出すための唯一の出どころ（11-12 実測: 動画の帯だけ旧句のまま 3 回目にも「もう一度置いて」と言っていた）。
 * 3 回目からは置き直させ続けない —— PC のタブが赤くなり係員が来る（第②便・裁定 268）。客は「証明書がない」でも進める。
 */
export function scanRetryKey(retryCount: number | undefined): 'counterTablet.scan.retry' | 'counterTablet.scan.retryThird' {
  return (retryCount ?? 0) >= SCAN_FAIL_STAFF_COUNT ? 'counterTablet.scan.retryThird' : 'counterTablet.scan.retry';
}

export function scanFrameMessage(opts: {
  camera: ScanCameraState;
  phase: ScanPhase;
  testMode: boolean;
  /** 流そのものの見立て（既定 `OK`）。`PORTRAIT` はカメラが使えない便と同じ扱い */
  streamVerdict?: StreamVerdict;
  /** 読めた。確認頁へ移るまでの約 1.2 秒（{@link SCAN_READ_OK_HOLD_MS}）だけ真 */
  readOk?: boolean;
  /** この受付で読めなかった回数（OCR iPad 流程改版 第③便）。3 回目からは「係員がご案内します」＋「証明書がない」の案内 */
  retryCount?: number;
}): ScanFrameMessage | null {
  // 読めた便は何よりも先（大王 10-17 草稿 v2「読み取りました」）。読めた後でカメラの話をしても客にできることは無い
  if (opts.readOk) {
    return { key: 'counterTablet.scan.readDone', tone: 'ok' };
  }
  // 🔴 段 5-b は客に釦を出さない。状況を伝えるだけで、次の一手は操作員が持つ。
  //    ⚠️ ここがカメラの判定より<b>先</b>なのは意図的（既存の護り）。
  //    この段まで来ていれば客にできることは無く、しかも文言は
  //    `cameraUnavailable` と<b>一字一句同じ</b>（「係員がご案内します」）なので、
  //    どちらを出しても客の画面は変わらない。
  if (opts.phase === 'WAITING_STAFF') {
    return { key: 'counterTablet.scan.waitingStaff', tone: 'warn' };
  }
  // 🔴 カメラが動いていない便では、段 5-a の「もう一度置いてください」を<b>出さない</b>
  //    （2026-09-17 実機で踏んだ）。iOS は手勢の無い getUserMedia を断るのでカメラが開かず、
  //    読み取りを押しても何も撮れず段は RETRY へ落ちる。そこで『もう一度置いてください』が出ると、
  //    <b>置き方の問題ではないのに置き直させる</b>形になり、客は何度でも置き直し、
  //    機械が動いていないことに誰も気づけない。「黙って降格した設計は画面上で嘘になる」。
  //    ⚠️ WAITING_STAFF より後ろに置くこと（上の理由）。
  if (opts.camera === 'DENIED') {
    return { key: 'counterTablet.scan.cameraDenied', tone: 'warn' };
  }
  if (opts.camera === 'UNAVAILABLE') {
    return { key: 'counterTablet.scan.cameraUnavailable', tone: 'warn' };
  }
  // 🔴 縦向きの流（2026-09-18）。枠も破線も横向きの ID-1 なので<b>永久に噛み合わない</b> ——
  //    客が何度置き直しても直らない。カメラが無い便と同じ出口へ倒す。
  //    ⚠️ 新しい文言は足さない（裁定 23: 客の画面に出てよいのは「係員がご案内します」だけ）。
  //    ⚠️ READING より<b>前</b>に置く —— 撮っても無駄な便で「読み取り中…」と言わせない。
  //    `LOW_RESOLUTION` はここで倒さない: 下限 12px/mm は崖ではなく目安で、読めることもある。
  if (opts.streamVerdict === 'PORTRAIT') {
    return { key: 'counterTablet.scan.cameraUnavailable', tone: 'warn' };
  }
  if (opts.phase === 'READING') {
    return { key: 'counterTablet.scan.reading', tone: 'busy' };
  }
  if (opts.phase === 'RETRY') {
    // 3 回目からは置き直させ続けない —— PC のタブが赤くなり係員が来る（第②便）。客は「証明書がない」でも進める
    return { key: scanRetryKey(opts.retryCount), tone: 'warn' };
  }
  if (opts.camera === 'OPENING') {
    return { key: 'counterTablet.scan.cameraOpening', tone: 'busy' };
  }
  if (opts.testMode) {
    return { key: 'counterTablet.scan.testMode', tone: 'test' };
  }
  return null;
}

/**
 * 「読み取る」を押せるか。
 *
 * <p>⚠️ 押せない状態でも<b>釦は消さない</b>（`disabled` にする）。消すと客は
 * 「壊れた」と思って手が止まる —— 段 1 の Javadoc が同じ理由で
 * 「釦は最初から出しておく」と決めている。</p>
 *
 * <p>🔴 <b>カメラが無い便でも「証明書をお持ちでない方」は生きている</b>
 * （`guard-must-offer-an-exit`）。ここで塞ぐのは撮る釦だけ。</p>
 */
export function canPressShutter(
  camera: ScanCameraState,
  phase: ScanPhase,
  streamVerdict: StreamVerdict = 'OK',
): boolean {
  if (camera !== 'READY') return false;
  // 縦向きの流では撮っても噛み合わない。押させない（出口の釦は塞がない）
  if (streamVerdict === 'PORTRAIT') return false;
  return phase === 'IDLE' || phase === 'RETRY';
}

/**
 * 「証明書がない」を出すか（押しても PC へ知らせるだけ・道は操作員）。
 * 🔴 UNAVAILABLE は読み取りが押せず置き直しの頁にも入らないので、ここで出さないと客の出口が無い。
 * OPENING は待てば開く・DENIED は枠に触れて直せるので出さない。
 */
export function scanShowsNoIdExit(phase: ScanPhase, camera: ScanCameraState): boolean {
  return phase === 'RETRY' || phase === 'WAITING_STAFF' || camera === 'UNAVAILABLE';
}

/**
 * 映像を枠の中に出すか。
 *
 * <p>読み取り中は<b>止めない</b> —— 客が置いた物がそのまま映っていたほうが、
 * 「いま自分の証件を見ている」が伝わる。出さないのはカメラが使えない便だけ。</p>
 */
export function showsVideo(camera: ScanCameraState): boolean {
  return camera === 'READY';
}

/* ══════════════════ 証件枠の大きさ（⑦・大王の指摘 2026-09-17） ══════════════════ */

/**
 * ID-1（運転免許証・マイナンバーカード）の縦横比。85.6mm × 54mm。
 *
 * <p>🔴 <b>この数は動かさない。</b>実物のカードの寸法そのもので、
 * 中の破線（{@code CARD_GUIDE_RATIO}）もこの比の上に載っている。
 * 比を変えると枠が「カードを置く所」に見えなくなる。</p>
 */
export const ID1_ASPECT = 85.6 / 54;

/**
 * 枠の高さの下限。これを割ると枠の中の一行（読み取り中…・係員がご案内します）が
 * 収まらず、<b>いま何が起きているかを言う場所が消える</b>。
 *
 * <p>⚠️ 下限に達してもなお足りない画面では、主役の箱が<b>スクロールする</b>
 * （{@code FaceLayout} が `overflow-y-auto`）。釦は `shrink-0` なので押せなくならない。</p>
 */
export const SCAN_FRAME_MIN_H = 168;

/**
 * 枠の高さの上限。柱は最大 768px 幅（`max-w-3xl`）なので、
 * 比から出る幅は 420×1.585 ≒ <b>666px</b> —— 柱の中に収まる。
 *
 * <p>⚠️ 上限が要るのは 27 インチの画面で枠だけが巨大になるのを止めるため。
 * 客が置くのは 85.6mm のカードで、枠がカードの 4 倍になっても置きやすくはならない。</p>
 */
export const SCAN_FRAME_MAX_H = 420;

/**
 * 証件枠の実寸を、<b>いま空いている場所から</b>決める（大王の指摘 2026-09-17:
 * 「屏幕大、像素大的和小的、你得合理动态显示扫描区域大小」）。
 *
 * <h2>🔴 なぜ固定値ではいけなかったか</h2>
 *
 * <p>それまで枠は <code>400×252</code> / <code>lg:342×216</code> /
 * <code>compact: lg:475×300</code> の<b>3 つの固定値</b>だった。固定値は
 * 「測った日の画面」でしか正しくないので、実機では両方向に外れた:</p>
 *
 * <ul>
 *   <li>Mac（1512×900）…… 枠 475×300 のまま。<b>枠の下に 200px 以上の空白</b>が残り、
 *       大王いわく「不协调的小」</li>
 *   <li>iPad 横置き（主役の予算 ≒ 208px）…… 枠 300px が予算を<b>92px 超える</b>。
 *       箱がスクロールするので下が切れ、「扫描区和下面按钮处重合了、显示不全」に見える</li>
 * </ul>
 *
 * <p>だから<b>主役の箱の実寸を渡して、その中にいちばん大きく収まる ID-1 を返す</b>。
 * 判断はここ 1 か所（この画面には描画テストが無いので JSX に書くと誰も守れない）。</p>
 *
 * <p>⚠️ 返すのは<b>整数の px</b>。小数のままだと端末によって枠と映像の境が 1px ずれる。</p>
 *
 * @param box 主役の箱の内寸（{@code getBoundingClientRect}）。まだ測れていなければ null を渡す
 */
export function scanFrameSize(
  box: { width: number; height: number } | null | undefined
): { width: number; height: number } | null {
  if (!box) return null;
  const { width, height } = box;
  if (![width, height].every((n) => Number.isFinite(n)) || width <= 0 || height <= 0) return null;

  // 高さで決まるか、幅で決まるか —— 小さいほうに合わせる（はみ出さないため）
  const byHeight = height;
  const byWidth = width / ID1_ASPECT;
  let h = Math.min(byHeight, byWidth, SCAN_FRAME_MAX_H);
  // 🔴 下限は上限より優先する。読めない枠を出すくらいなら、箱をスクロールさせる
  h = Math.max(h, SCAN_FRAME_MIN_H);

  return { width: Math.round(h * ID1_ASPECT), height: Math.round(h) };
}

/* ══════════════════ 流そのものを見る（便6・2026-09-18） ══════════════════ */

/**
 * この流で、カードは<b>元画像</b>の幅の何割を占めるか。
 *
 * <p>破線は枠の幅の {@link CARD_GUIDE_RATIO} で固定してあり、映像は {@code object-cover} で
 * ID-1 比の枠へ入る。元画像が枠より横長なら左右が切られるので、画面で 75.6% に見える
 * カードは元画像ではそれより<b>小さく</b>写っている。px/mm はその小さいほうで数えないと嘘になる。</p>
 */
export function cardWidthFractionInSource(frameWidth: number, frameHeight: number): number {
  if (!(frameWidth > 0) || !(frameHeight > 0)) return 0;
  const visible = Math.min(1, ID1_ASPECT / (frameWidth / frameHeight));
  return CARD_GUIDE_RATIO * visible;
}

/** 流の見立て。{@code OK} 以外は<b>画面が名乗る</b>（黙って劣化させない）。 */
export type StreamVerdict = 'OK' | 'PORTRAIT' | 'LOW_RESOLUTION';

/**
 * 客がカードを置く<b>前に</b>、流そのものを見て判る事を判る。
 *
 * <p>🔴 {@code camera === 'READY'} は {@code getUserMedia} が成功したという意味しか持たず、
 * <b>{@code videoWidth} は一度も読まれていなかった</b>。1280 に落ちた便や縦向きの流でも
 * 画面は何も言わず、客は読めない写しを撮り続けることになる。</p>
 *
 * <ul>
 *   <li>{@code PORTRAIT} —— 縦向きの流。破線も枠も横向きの ID-1 なので<b>永久に噛み合わない</b>。
 *       CZUR は支臂に固定で常に横（本番の写し 9 枚は全部 3840×2160 で実測）だが、
 *       機材が変われば起こりうる。</li>
 *   <li>{@code LOW_RESOLUTION} —— 下限 {@link MIN_PX_PER_MM} を割る。協商の結果 1280 に
 *       落ちた便など。小さな字（生年月日）が読めない。</li>
 * </ul>
 *
 * <p>⚠️ 判定材料が無い間（{@code loadedmetadata} の前は 0）は {@code OK} を返す ——
 * <b>出ていないものを警告しない</b>。この関数は止める側ではなく<b>教える側</b>。</p>
 */
export function judgeStream(frameWidth: number, frameHeight: number): StreamVerdict {
  if (!Number.isFinite(frameWidth) || !Number.isFinite(frameHeight)) return 'OK';
  if (!(frameWidth > 0) || !(frameHeight > 0)) return 'OK';
  if (frameWidth < frameHeight) return 'PORTRAIT';
  return pxPerMm(frameWidth, cardWidthFractionInSource(frameWidth, frameHeight)) < MIN_PX_PER_MM
    ? 'LOW_RESOLUTION'
    : 'OK';
}

/**
 * 「テスト用：模擬スキャン」釦の出し方（大王 2026-10-16 再指示・総司令経由）。
 *
 * <p>🔴 <b>出すのはテスト用の受付コードで開いた受付（{@code testMode === true}）だけ</b>。営業の受付では
 * 釦そのものを描かない —— {@code undefined}・{@code null}（古い応答で欠けた）も営業として扱う。
 * 最後の砦はサーバー（{@code CounterTestScanService} が受付の {@code test_mode} を読み、営業は 409）。</p>
 *
 * <p>カメラの状態は見ない —— スキャナを繋いでいない机で流れを通すための釦なので、
 * {@code UNAVAILABLE} でも押せなければ意味が無い。押せるのは置くのを待つ頁と置き直しの頁だけ（読み取り中は二重に送らない）。</p>
 */
export function testScanButton(testMode: boolean | null | undefined, phase: ScanPhase): 'hidden' | 'enabled' | 'disabled' {
  if (testMode !== true) return 'hidden';
  return phase === 'IDLE' || phase === 'RETRY' ? 'enabled' : 'disabled';
}

/* ══════════════════ 読み取り中の演出（大王 2026-10-17「就这个，交去做」・D 草稿 v2）══════════════════ */

/**
 * 読めてから確認頁へ移るまでの間（白い閃光 → 四隅が緑で内へ → ✓ を描く）。
 * 草稿 v2 の「約 1.2 秒後に確認頁へ」。⚠️ 読めなかった便には使わない（✓ は出さない）。
 */
export const SCAN_READ_OK_HOLD_MS = 1200;

/**
 * 読み取り中の光が<b>最低これだけは走る</b>（大王 10-17 平板で見て「太快看不清光」→ 問答卡「最少扫一个来回」・D 草稿 v2.1）。
 *
 * <p>光の往復（CSS {@code counterScanBeam}）と<b>同じ 3400ms</b> —— 上から下へ行って上へ戻ったところで ✓ に替わる。
 * 片方だけ変えると、光が途中で切れて見える。</p>
 *
 * <p>結果が早く返った便は<b>答えを持ったまま</b>残りを待ってから ✓（読めた）／置き直し・係員待ち（読めなかった）へ。
 * 遅く返った便は待たない（光はそれまで走り続けている）。真の受付も模擬スキャンも同じ。</p>
 */
export const SCAN_MIN_SWEEP_MS = 3400;

/** 読み取りを始めてから {@code now} までに、光があと何 ms 走ればよいか（0 以上） */
export function scanSweepRemainingMs(startedAt: number, now: number, minMs: number = SCAN_MIN_SWEEP_MS): number {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.min(minMs, minMs - (now - startedAt)));
}

/**
 * 枠の上に重ねる演出の段。
 *
 * - `NONE` …… 置くのを待つ・置き直し・係員待ち・カメラが無い便。何も重ねない
 * - `SCANNING` …… 枠の外を暗く、四隅の青が息をし、光が上下に往復する（結果が返るまで）
 * - `READ_OK` …… 読めた。白く光って四隅が緑に、✓
 *
 * <p>🔴 <b>枠の 1 行（{@link scanFrameMessage}）から決める</b> —— 同じ順番の判断を 2 か所に持たない。
 * だから縦向きの流・カメラが無い便では「読み取り中…」と同じく光も走らない
 * （撮っても無駄な便で動いて見せない）。</p>
 *
 * <p>⚠️ 進度（百分率・棒）は出さない —— 読み取りの口は進度を返さない。光は「働いている」だけを言う。</p>
 */
export type ScanFx = 'NONE' | 'SCANNING' | 'READ_OK';

export function scanFx(message: ScanFrameMessage | null): ScanFx {
  if (message?.tone === 'ok') return 'READ_OK';
  if (message?.key === 'counterTablet.scan.reading') return 'SCANNING';
  return 'NONE';
}

/** 見出し。読み取り中は「そのままお待ちください」、読めたら「読み取りました」（草稿 v2） */
export function scanTitleKey(fx: ScanFx):
  'counterTablet.scan.title' | 'counterTablet.scan.titleReading' | 'counterTablet.scan.readDone' {
  if (fx === 'SCANNING') return 'counterTablet.scan.titleReading';
  if (fx === 'READ_OK') return 'counterTablet.scan.readDone';
  return 'counterTablet.scan.title';
}
