/**
 * iPad に挿したスキャナ（CZUR）から 1 枚取る（便6）。
 *
 * <p>大王が 2026-09-15 に実機で確認: CZUR を iPad へ USB-C 直挿しすると
 * Safari のカメラ一覧に <b>「CZUR Fancy」</b>として現れ、選ぶと台の上が映る。
 * だから特別な SDK は要らない —— ただの UVC カメラとして扱う。</p>
 *
 * <p>⚠️ CZUR 公式 SDK は Windows / macOS のローカル実行時が要るので iPad では使えない。
 * 四隅の検出・傾き補正はブラウザ側（将来 OpenCV.js）か、後端の後処理でやる。
 * <b>この段では「素直に 1 枚撮る」までしかやらない</b>。</p>
 */

/** 外付けスキャナらしい名前。iPad の内蔵カメラと見分けるための手掛かり。 */
const SCANNER_LABEL_HINTS = ['czur', 'fancy', 'usb video', 'usb camera', 'uvc'];

/**
 * カメラ一覧から「台の上を映している方」を選ぶ。
 *
 * <p>🔴 <b>純関数にしてある</b> —— 実機が無いと試せない所に判断を置くと、
 * 現場で「なぜか内蔵カメラが選ばれる」を誰も再現できなくなる。</p>
 *
 * <p>選び方は 2 段: ①名前に外付けらしい語が在るもの ②それが無ければ
 * <b>背面でも前面でもないもの</b>（iPad の内蔵は facingMode を名乗る。名乗りが読めないときだけ名前で見る）。
 * どれにも当たらなければ `null` を返し、<b>画面が客ではなく操作員に選ばせる</b> ——
 * 黙って内蔵カメラを開くと、客の顔が映る。</p>
 */
import { findCardCorners, cropUpright, releaseCanvas, ID1_ASPECT } from './counterIdDocumentCrop';

/** 切り抜いた控えの横幅。後端の上限（長辺 1568）に合わせてある。 */
const CROP_OUT_WIDTH = 1568;

/**
 * 内蔵カメラが名乗る語（能力が読めないときの予備）。🔴 表示言語で変わる ——
 * 中文の iPad は「前置相机／后置相机」（2026-09-24 実機）で、日英だけの語表では外付けと誤認し、
 * CZUR が抜けたときに前面カメラを開いて客の顔を映した（Q-20260925-01）。
 * 向きを名乗るカメラは facingMode で言語に依らず外せる。名乗らないカメラ（Mac の Safari は内蔵も名乗らない）はこの語表で見る。
 */
const BUILT_IN_LABEL_HINTS = [
  'front', 'back', 'rear', 'facing', 'facetime', 'macbook', // 英語・Mac
  '前面', '背面', 'フロント', 'バック',                        // 日本語
  '前置', '后置', '後置',                                   // 中文（簡体・繁体）
  '전면', '후면',                                           // 韓国語
];

/**
 * そのカメラが自分の向き（facingMode）を名乗っているか ＝ 内蔵だと言い切れるか。
 *
 * <p>iPadOS / macOS 17+ の Safari は {@code InputDeviceInfo.getCapabilities()} を持つ。向きを名乗るのは
 * 端末に付いたカメラだけなので、<b>名乗ったら内蔵</b>と決める —— 表示言語に依らない。</p>
 *
 * <p>🔴 <b>名乗らないことは外付けの証拠にしない。</b>2026-09-25 に大王の MacBook へ CZUR Fancy を挿して
 * Safari 27.2 で実測したら、能力は読めるのに<b>どのカメラも</b>（内蔵も）facingMode を返さなかった。
 * 「向きが無い＝外付け」と読むと、CZUR を抜いた瞬間に内蔵を開く。名乗らなければ名前で判断する。</p>
 */
function declaresFacing(d: MediaDeviceInfo): boolean {
  const get = (d as MediaDeviceInfo & { getCapabilities?: () => MediaTrackCapabilities }).getCapabilities;
  if (typeof get !== 'function') return false;
  try {
    const facing = (get.call(d) as { facingMode?: unknown } | undefined)?.facingMode;
    return Array.isArray(facing) && facing.length > 0;
  } catch {
    return false;
  }
}

export function pickScannerCamera(
  devices: readonly MediaDeviceInfo[],
): MediaDeviceInfo | null {
  const cameras = devices.filter((d) => d.kind === 'videoinput');
  if (cameras.length === 0) return null;

  const byLabel = cameras.find((d) => {
    const label = (d.label || '').toLowerCase();
    return SCANNER_LABEL_HINTS.some((h) => label.includes(h));
  });
  if (byLabel) return byLabel;

  // 内蔵を外して、残った「名前の有る」ものを外付けと見る。向きを名乗れば言語に依らず内蔵、名乗らなければ名前で見る
  const external = cameras.find((d) => {
    const label = (d.label || '').toLowerCase();
    if (label === '') return false;   // 権限前。勝手に選ばない
    if (declaresFacing(d)) return false;
    return !BUILT_IN_LABEL_HINTS.some((h) => label.includes(h));
  });
  return external ?? null;
}

/**
 * 権限を取るための「素の」{@code getUserMedia({video:true})}（probe）を撃ってよいか。
 *
 * <p>🔴 <b>probe は既定のカメラ＝ iPad の内蔵を開く</b>（一瞬でもランプが点き、客の顔が映り得る）。
 * 撃ってよいのは<b>一覧に名前が 1 つも無い</b>＝まだ許可が無くて選びようが無いときだけ。
 * 名前が読めているのにスキャナが見当たらない（抜かれた）ときに撃つと、
 * CZUR を抜いた瞬間に内蔵を開く —— 大王 09-26 の実機動画そのもの（Q-20260925-01）。</p>
 */
export function needsPermissionProbe(devices: readonly MediaDeviceInfo[]): boolean {
  const cameras = devices.filter((d) => d.kind === 'videoinput');
  return cameras.length > 0 && cameras.every((d) => !d.label);
}

/** カメラの抜き差し（devicechange）を受けたときにすること */
export type ScannerDeviceChange =
  /** 開いているスキャナはまだ居る。何もしない */
  | 'KEEP'
  /** スキャナが（また）居る。開き直す */
  | 'REOPEN'
  /** スキャナが居ない。流を放して「使えない」と言う —— 内蔵へは倒さない */
  | 'RELEASE';

/**
 * 抜き差しの判断（大王 09-26 の実機動画: CZUR を挿し直しても内蔵のまま・頁を読み直すしか無かった）。
 *
 * <p>🔴 開き直す先を決めるのは {@link pickScannerCamera} だけ。内蔵しか居なければ RELEASE ——
 * 「何か映っている」より「映っていないと正直に言う」ほうが安全（客の顔を映さない）。</p>
 */
export function decideOnDeviceChange(input: {
  devices: readonly MediaDeviceInfo[];
  /** いま開いている流の deviceId（無ければ null） */
  openDeviceId: string | null;
  /** その流がまだ生きているか */
  streamLive: boolean;
}): ScannerDeviceChange {
  const { devices, openDeviceId, streamLive } = input;
  if (streamLive && openDeviceId
    && devices.some((d) => d.kind === 'videoinput' && d.deviceId === openDeviceId)) {
    return 'KEEP';
  }
  return pickScannerCamera(devices) ? 'REOPEN' : 'RELEASE';
}

/** 証件の 1 辺に必要な解像度の下限（px/mm）。ID-1 は 85.6mm 幅。 */
export const MIN_PX_PER_MM = 12;

/**
 * 映像の枠に対して、カードが実際に占める割合（実測・2026-09-17）。
 *
 * <h2>🔴 この値は動かない（大王裁定 2026-09-18）</h2>
 * <p>2026-09-17 に入れた<b>自動標定は撤去した</b>。撮るたびに測り直して破線の大きさを
 * 変えていたが、大王が実機で「破线框时大时小、有的时候比证件本身还小」と報告 ——
 * 明るさの閾値で端を探す測り方は同じ台の上でも振れ、<b>許容が 25〜98%（4 倍）</b>と広く、
 * さらに初期化と更新で<b>座標系が食い違って</b>いた（片方は元画像の割合、片方は枠の中の割合）。
 * 67.3% / 75.6% / 84.8% の 3 つを、再読込と 3 枚目を境に行き来していた。</p>
 *
 * <p>破線の役目は「ここへ置いてください」と指すこと。<b>指すものが動いたら客は置き場を
 * 見失う</b>。証件が十分大きく写るかは、置く前に {@code judgeStream} が流そのものを見て言う。</p>
 *
 * <p>支臂の高さが決まっていれば、カードが視野のどこにどれだけ映るかは<b>毎回同じ</b>。
 * だから「ここへ置いてください」の破線を<b>カードの実寸ちょうど</b>に描ける ——
 * 客は線の中に収まるまでカードを動かせばよく、係員も一目で正しい位置か判る。</p>
 *
 * <h2>どう出した数か</h2>
 * <p>実機で撮って本当に上がった写し 3 枚（3840x2160）から:</p>
 * <ul>
 *   <li>カードは元画像の幅の <b>2585 / 3840 = 67.3%</b></li>
 *   <li>映像は ID-1 比（1.583）の枠へ {@code object-cover} で入るので、
 *       16:9（1.778）の元画像は<b>横が 1.583/1.778 = 89% しか見えない</b></li>
 *   <li>よって枠の中では <b>67.3% ÷ 89% = 75.6%</b></li>
 *   <li>高さ側の検算: 1632 / 2160 = 75.6% ——<b>一致</b>（同じ倍率なので当然そうなる）</li>
 * </ul>
 *
 * <p>🔴 <b>支臂の高さを変えたらこの数は変わる。</b>変えた日に撮り直して測り直すこと。
 * 測り方は「上がった写しの中のカードの幅 ÷ 画像の幅 ÷ 0.89」。</p>
 */
export const CARD_GUIDE_RATIO = 0.756;

/**
 * 撮れた絵が読める大きさか。<b>撮る前に止めるためではなく、撮った後に警告するため</b>。
 *
 * <p>⚠️ 下限に満たなくても<b>進めることは止めない</b>（§0.0: どの一歩も人が迂回できる）。
 * 読めなければ読み取りが失敗し、段 5 の 4 つの道が開く。</p>
 *
 * @param cardWidthRatio 画面の幅に対して証件が占める割合（0〜1）
 */
export function pxPerMm(frameWidth: number, cardWidthRatio: number): number {
  if (frameWidth <= 0 || cardWidthRatio <= 0) return 0;
  return (frameWidth * cardWidthRatio) / 85.6;
}

export interface CapturedFrame {
  imageBase64: string;
  mime: 'image/jpeg';
  width: number;
  height: number;
  /**
   * 券面を絵から見つけて切り抜けたか。<b>false のときは画面が黙ってはいけない</b> ——
   * 切り抜けなかった写しは台の黒ごと上がるので、台帳の控えとして見劣りする。
   */
  cropped: boolean;
}

/**
 * 動画の現在のコマを JPEG にする。
 *
 * <p>長辺を {@code maxEdge} まで縮める —— 後端の上限は 3MB で、4K のコマを
 * そのまま送ると超えることがある。<b>客の目の前で `IMAGE_TOO_LARGE` を出す意味が無い。</b></p>
 */
export function grabFrame(
  video: HTMLVideoElement,
  // 🔴 2026-09-17 実機で測って 2,000 → 3,840 へ（大王裁定）。
  //
  //    2,000 のとき、実際に上がった写しは 2000x1125 で、カードは 1090px ＝
  //    <b>12.7 px/mm</b>。下限 12 に対して余りが 1 割しか無かった。しかもこれは
  //    大王が意図して綺麗に置いた 1 枚で、客が少し小さく置けば<b>その場で下限を割る</b>。
  //    カメラは 3840 を返しているのに、上げる直前でこちらが捨てていた。
  //
  //    ⚠️ 裁定 18-4 の上限は「長辺 2,000px・3MB 以内」だったが、実測のファイルは
  //    534KB で 3MB の 2 割も使っていない。余っていたのは<b>容量ではなく解像度</b>。
  //    3,840 なら約 24 px/mm（下限の 2 倍）で、見積もり 2MB は 3MB 以内に収まる。
  maxEdge = 3_840,
  quality = 0.85,
): CapturedFrame | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;

  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const cw = Math.round(w * scale);
  const ch = Math.round(h * scale);

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  // 🔴 4K の 1 枚（約 33MB）。返す前に必ず手放す —— iOS は canvas の総量が尽きると
  //    getContext が null になり、正しく置かれた札でも「もう一度置いて」が出続ける（releaseCanvas）
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, cw, ch);

    /* 🔴 券面を<b>絵から</b>見つけて切り抜き、長辺を横へ揃える（2026-09-18）。
       天地だけは決まらないので、そこは後端がモデルに選ばせる。

       切り抜いてから上げる利点は 2 つ:
       ① 倒置のまま読ませるとモデルが別人を捏造する —— 切り抜きは正立の前提
       ② <b>券面の画素が増える</b>。後端は長辺 1568 まで縮めるので、コマ全体を上げると
          券面はその 7 割強＝約 1,185px しか残らない。切り抜いて上げれば券面自身が
          1,568px になる。同じ 1 回の読み取りで字が 1.3 倍大きくなる */
    const corners = findCardCorners(canvas, cw, ch);
    if (corners) {
      const cut = cropUpright(canvas, cw, ch, corners, false, CROP_OUT_WIDTH, quality);
      if (cut) {
        const comma = cut.indexOf(',');
        if (comma >= 0) {
          return {
            imageBase64: cut.slice(comma + 1),
            mime: 'image/jpeg',
            width: CROP_OUT_WIDTH,
            height: Math.round(CROP_OUT_WIDTH / ID1_ASPECT),
            cropped: true,
          };
        }
      }
    }

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    // ⚠️ データ URI の接頭辞は落とす。後端は生の base64 を待っている
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    // 切り抜けなかった便。コマ全体を上げる —— 読めないより台ごとのほうが良い。
    // ただし cropped:false を必ず持たせる（画面が黙って劣化しないように）
    return {
      imageBase64: dataUrl.slice(comma + 1), mime: 'image/jpeg', width: cw, height: ch,
      cropped: false,
    };
  } finally {
    releaseCanvas(canvas);
  }
}
