/**
 * 受付 iPad の「いまどの頁か」→「どの声を言うか」（大王 2026-10-16・頁ごとの裁定）。
 *
 * <p>判断はここの純関数だけが持つ（JSX に書かない・並行窓口の作法⑦）。声を鳴らすのは
 * `hooks/useCounterPageVoice.ts`。</p>
 *
 * <p>🔴 <b>同時に 2 か所が声を出さない</b>ように、頁を 2 つの持ち場に分けた:
 * 受付頁（{@link counterPageCue}）と確認頁の内側（{@link counterProfileCue}）。
 * 確認頁が出ている間、受付頁の側は null を返す。</p>
 */

import type { ScanCameraState, ScanPhase, StreamVerdict } from './counterScanFace';
import type { CounterPerkConfirmCue, CounterPerkOpenCue } from './counterPerk';
import type { CounterFace } from './counterTablet';
import type { CounterPageCue } from './counterPageVoice';
import type { CounterDrinkCue, CounterThanksCue } from './counterDrinkPerk';
import type { CounterProfileFieldKind } from './counterFlow';
import { SCAN_FAIL_STAFF_COUNT } from './counterTabletNotice';

export interface CounterPageCueInput {
  face: CounterFace;
  /** 販売伝票の便 */
  sale: boolean;
  /** 販売の署名へ進んだ */
  saleSigning: boolean;
  /** 販売明細が届いている（未着の間は画面が「お待ちください」なので S1 を言わない） */
  saleItemsReady?: boolean;
  /** 法人の速い便（認人の頁が無い） */
  quick: boolean;
  step: string;
  profilePage: 'scan' | 'confirm' | 'contact' | string;
  /** 'WAIT' = 係員が代わりに打っている */
  idFace: string;
  scanPhase: ScanPhase;
  camera: ScanCameraState;
  streamVerdict?: StreamVerdict;
  /** 客が「証明書がない」を押した */
  noIdSent: boolean;
  /** 取り忘れの合図（v4）が出る便。署名・明細は合図の声が先に鳴るので頁の声を重ねない */
  takeBackApplies: boolean;
  /** 買いの明細が届いている（未着の間は「お店の人が入力しています」）。省略＝届いている */
  detailsReady?: boolean;
  /** 客が「確定する」を押し終え、PC の印刷を待っている（飲み物の便は下の声・他はお礼 thanksCue。終われば p18） */
  awaitingPc?: boolean;
  /** 確定した明細が飲み物のご案内の便ならその声（utils/counterDrinkPerk.ts の counterDrinkNotice・大王 2026-10-25） */
  drinkCue?: CounterDrinkCue | null;
  /** 5 万以上の特典の声（開き・選んだ後。utils/counterPerkFlow.ts の perkFlowCue）。在れば飲み物の声より先 */
  perkCue?: CounterPerkOpenCue | CounterPerkConfirmCue | null;
  /** 飲み物の便でない客の「確定する」直後のお礼（utils/counterDrinkPerk.ts の counterThanksCue・大王 2026-10-26）。飲み物の声が先に立つ */
  thanksCue?: CounterThanksCue | null;
  /** 販売の客が署名まで終えて確定した（後端の印）。PC の印刷を待つ間にお礼を 1 回言う */
  saleConfirmed?: boolean;
  /** 法人の会社名の面（大王 2026-10-18・草稿 v2）。出ている間は他の頁より先に立つ（判断は utils/counterCompanyCheck.ts） */
  companyFace?: 'confirm' | 'again' | 'waiting' | null;
  /** この受付で読めなかった回数（画面の 1 行・PC の角標と同じ数）。3 回目から p05_third（大王 11-11 問答卡） */
  scanRetryCount?: number;
  /** カメラの案内を押して試し直したのに、まだ使えない（画面は「このままお待ちください」へ差し替わる）。p07_again（大王 11-11 問答卡） */
  cameraRetried?: boolean;
}

/**
 * 受付頁が持つ頁の声。確認頁（confirm / contact）は {@link counterProfileCue} が持つので null。
 * 声を出さない頁（待機・取消・オフライン・未登録・離席）も null。
 */
export function counterPageCue(i: CounterPageCueInput): CounterPageCue | null {
  // 完了頁はいつも p18（飲み物のご案内は 10-25 から明細頁の「確定する」直後へ移った＝p17_drink_cash／p17_drink_slip）
  if (i.face === 'done') return 'p18';
  if (i.face !== 'serving') return null;
  // 販売は明細が届く前に「お待ちください」を言わない —— PC は渡した直後に明細を送るので、
  // 言い始めて 2 秒で s1 に切られていた（2026-10-17 実測）。画面の文字だけで待ってもらう
  if (i.sale) {
    if (i.saleSigning) return 's2';
    // 署名して確定した後は「確定する」を促す s1 を言い直さず、PC の印刷を待つ間のお礼だけ（大王 2026-10-26）
    if (i.saleConfirmed) return i.thanksCue ?? null;
    return i.saleItemsReady ? 's1' : null;
  }
  // 会社名の面: 声は録音が届くまで黙る（p15_company・OCR配音窓）
  // 会社名の面: ① だけ「会社名をご確認ください。」（大王 10-18 ③）。①′・係員待ちは黙る
  if (i.companyFace) return i.companyFace === 'confirm' ? 'p15_company' : null;
  if (i.step === 'SIGNATURE') return i.takeBackApplies ? null : 'p16';
  if (i.step === 'DETAILS') {
    // 「確定する」の直後（受付ごとに 1 回）: 特典（5 万以上）→ 飲み物の便は案内の声 → 他の便はお礼（大王 2026-10-26。重ねて言わない）
    if (i.awaitingPc) return i.perkCue ?? i.drinkCue ?? i.thanksCue ?? null;
    // 明細が来る前に「確定する」を言っても押せない。来るまでは待ってもらう（取り忘れの便も同じ）
    if (i.detailsReady === false) return 'p17_wait';
    return i.takeBackApplies ? null : 'p17';
  }
  if (i.quick || i.step !== 'PROFILE' || i.profilePage !== 'scan') return null;
  if (i.idFace === 'WAIT') return 'p08';
  if (i.noIdSent) return 'p06';
  // 読み取りの段は画面の 1 行（scanFrameMessage）と同じ順で決める。
  // 係員待ち（WAITING_STAFF）は裁定に無いので黙る。
  if (i.scanPhase === 'WAITING_STAFF') return null;
  if (i.camera === 'DENIED' || i.camera === 'UNAVAILABLE' || i.streamVerdict === 'PORTRAIT') return i.cameraRetried ? 'p07_again' : 'p07';
  if (i.scanPhase === 'READING') return 'p04';
  // 3 回目から画面は「係員がご案内します」（scanFrameMessage の retryThird）。声も同じ数で替える
  if (i.scanPhase === 'RETRY') return (i.scanRetryCount ?? 0) >= SCAN_FAIL_STAFF_COUNT ? 'p05_third' : 'p05';
  // 🔴 置くのを待つ頁。到着だけの挨拶は廃止したので、この頁の声（P03）が受付の最初の声になる（大王 2026-10-18）
  return 'p03';
}

/**
 * 分けた伝票の頁の声（裁定 194〔仮番〕⑩・D 草稿 Lj99Wc）。これらの頁は上の段の判断より先に立つ（段は SIGNATURE や DETAILS のまま）。
 * 渡す相手が変わる 3 句は熟客も言う（大王 11-05 問答卡。counterVoiceFamiliar の KEEP）。split_mine は確認の案内なので熟客は黙る。
 */
export function counterSplitCue(i: { next: boolean; handback: boolean; mine: boolean; resign?: 'same' | 'return' | null; stepPending?: boolean; nextEntered?: boolean }): CounterPageCue | null {
  // 受付は在るのに段がまだ（読み込み直しの最初の 1 描画）: 頁は「次の方」を仮に出すが、最後の人の明細かもしれないので声はまだ
  // 🔴 もう「次の方」の頁に居るなら別（次の人が届いた最初の描画）: ここで null にすると言いかけの声が止まり、同じ scope なので続きも鳴らない
  if (i.next) return i.stepPending && !i.nextEntered ? null : 'split_next';
  if (i.handback) return 'split_first';
  if (!i.mine) return null;
  return i.resign === 'same' ? 'split_same' : 'split_mine';
}

export interface CounterProfileCueInput {
  /** 「表示のお名前は私ではない」の確認を開いた */
  notMeAsk: boolean;
  /** 「証明書を読み直す」の確認を開いた */
  rescanAsk: boolean;
  /** いま開いている 1 項目の修正頁 */
  editing: string | null;
  /** 電話の鍵盤 */
  phonePadOpen: boolean;
  /** 法人の担当者として受けている */
  corporate: boolean;
  name: string;
  /** 必須が全部埋まっていて進める */
  canGo: boolean;
  /** 直す欄（画面の上から順・`counterProfileGate().fix`）。声は<b>いちばん上の 1 つ</b>だけを名指す */
  fix?: readonly CounterProfileFieldKind[];
  /** 氏名が証明書と違う（`counterProfileGate().nameMismatch` が null でない） */
  nameMismatch?: boolean;
  /** この受付で一度でも赤い枠があった。全部直った瞬間に「この内容で進む」を促す（p10_done） */
  hadMissing?: boolean;
  /** 今回証明書を読んだ */
  fromIdDoc: boolean;
  /**
   * 🔴 今回<b>この台で</b>証明書を置いた（`counterTakeBack.counterScannedIdThisVisit` = 取り忘れの合図と同じ判定）。
   * 確認頁の P09 と P10_CHECK は 10-27 から同じ一文・同じ録音（「証明書をお取りください」は言わない）。句を分けたままなので、統計では置いた客と置いていない客を見分けられる。
   * 取る案内は署名頁の取り忘れの合図だけで、旧い写しを使い回した客・PC が直接署名へ回した客には出さない（大王 2026-10-16「扫描都不用的人不能出取证件提醒」）。
   */
  scannedHere: boolean;
  /**
   * 「この内容で進む」が押せる（PC 側の登録が確認を許している = `registrationCanConfirm`）。
   * 🔴 法人で PC がまだ会社を決めていない間は、資料が揃っていても釦は押せない ——
   * そこで「押してください」と言うと客は押せない釦を押し続ける。押せるようになるまで黙り、
   * 押せるようになった瞬間に P09 / P10_CHECK / P10_DONE が初めて鳴る（null は受付の 1 回を消費しない）。
   */
  confirmReady: boolean;
  /** 今回は証明書が要らない客（`counterNoIdNeeded`）。'reused' なら P10_NOID「今回は証明書のご提示は不要です」（大王 2026-11-27・熟客も言う） */
  noIdNeeded?: 'reused' | 'declaration' | null;
}

export function counterProfileCue(i: CounterProfileCueInput): CounterPageCue | null {
  if (i.notMeAsk) return 'p14';
  if (i.rescanAsk) return 'p13';
  if (i.editing === 'name') return 'p11_name';
  if (i.editing === 'address') return 'p11_address';
  if (i.editing === 'age') return 'p11_age';
  if (i.phonePadOpen) return 'p11_phone';
  if (i.corporate && !i.name.trim()) return 'p15';
  if (!i.canGo) return missingCue(i.fix?.[0], Boolean(i.nameMismatch) && i.name.trim() !== '');
  if (!i.confirmReady) return null;
  if (i.hadMissing) return 'p10_done';
  // 前回の写しを使う老客には「今回は証明書のご提示は不要です」。申告の道は「不要」と言わない（P10_CHECK のまま）
  if (i.noIdNeeded === 'reused') return 'p10_noid';
  // 今ここで証明書を置いた客は P09、置いていない客（前回の写し・申告の道）は P10_CHECK。どちらも同じ一文・同じ録音（10-27）。
  // 置いていない客も以前はここで黙り、その客の最初の声が無かった（大王 2026-10-18）
  return i.fromIdDoc && i.scannedHere ? 'p09' : 'p10_check';
}

/** 赤い枠のいちばん上の欄 → 「どこを押して何を入れるか」の声（大王 2026-10-17）。ナンバーは任意なので言わない */
function missingCue(first: CounterProfileFieldKind | undefined, nameMismatch: boolean): CounterPageCue | null {
  switch (first) {
    case 'name': return nameMismatch ? 'p10_name_mismatch' : 'p10_name';
    case 'phone': return 'p10_phone';
    case 'address': return 'p10_address';
    case 'age': return 'p10_age';
    default: return null;
  }
}
