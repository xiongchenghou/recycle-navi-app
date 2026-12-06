/**
 * Google マップの口コミのお願い（裁定 280〔仮番〕・iPad 流程改版 ④b・草稿 H9zWrynvYZeQCMwisN5GC6）。
 *
 * <p>誰に出すか（最多 3 回・30 日おき・販売は出さない）は後端 `CounterReviewAskService` が決め、
 * iPad は「いまの画面で出してよいか」だけをここで決める。判断を JSX に書かない（並行窓口の作法 ⑦）。</p>
 *
 * <ul>
 *   <li>大きい画面: 明細を確定して係員を待つ間、明細の表の席を<b>その場で</b>差し替える（裁定 111・下の帯も合計も動かさない）。
 *       飲み物・特典の帯が出る受付・販売・機台が前に居る間・確定の後に PC が明細を送り直した便では出さない。</li>
 *   <li>小さい QR: 完了の画面の右下の角（席を取らない浮き層）。押せば大きくなる。大きい画面を見た客は、完了の画面に入った時に
 *       大きい QR を開いたまま REVIEW_BIG_HOLD_MS 残し、とじた後も角から開き直せる（大王 11-19）。</li>
 * </ul>
 *
 * <p>🔴 評価と飲み物・特典は一切つながない（Google の方針・ステマ規制）。ここは飲み物を「出すか」の判断に使わず、
 * 同じ帯を取り合わないために見るだけ。</p>
 */
import qrcode from 'qrcode-generator';
import type { CounterReviewAsk } from '../api/counterAgent';

/** 大きい画面を出してから数えるまで（一瞬だけ映った便を「見た」に数えない） */
export const REVIEW_SHOWN_AFTER_MS = 3000;
/** 完了の画面で大きい QR を開いたとき（客が角を押した・または大きい画面の続きで開いたまま入った）、開いた時から完了の画面を残す長さ（上限つき・次の客を長く待たせない） */
export const REVIEW_BIG_HOLD_MS = 20_000;

/**
 * 大きい QR を開いている間、完了の画面をあと何 ms 残すか。期限は<b>その完了の画面で最初に開いた時</b>から REVIEW_BIG_HOLD_MS で固定 ——
 * 開く・とじるを繰り返しても延びない（A の #1662 意見②）。とじた後はふだんの 8 秒（DONE_FACE_MS）。
 */
export function reviewBigHoldLeft(firstOpenAtMs: number, nowMs: number): number {
  return Math.max(0, firstOpenAtMs + REVIEW_BIG_HOLD_MS - nowMs);
}

export interface ReviewAskState {
  sessionId: string | null;
  ask: CounterReviewAsk | null;
  url: string | null;
}

export const NO_REVIEW_ASK: ReviewAskState = { sessionId: null, ask: null, url: null };

/** 受付ごとに持つ。前の客の答えを次の客に使わない（A の F9 と同じ形） */
export function reviewAskFor(state: ReviewAskState, sessionId: string | null | undefined): ReviewAskState {
  return sessionId != null && state.sessionId === sessionId ? state : NO_REVIEW_ASK;
}

export interface ReviewOnDetailsInput {
  ask: ReviewAskState;
  awaitingPc: boolean;
  sale: boolean;
  /** 飲み物の帯・特典の帯が出ている（同じ時間を取り合わない） */
  drinkOrPerk: boolean;
  /** 機台（全屏）が前に居る */
  slotStageVisible: boolean;
  /** 確定した時の明細の版と今の版が同じ（送り直された便は表へ戻す） */
  sameRevisionAsConfirmed: boolean;
  /** 価格のお知らせのカードが同じ席を使う受付（裁定 306〔仮番〕第③便・こちらが優先・口コミは次回へ回る） */
  priceNotifyCard: boolean;
}

/** 明細の表の席を口コミのお願いへ差し替えるか */
export function reviewOnDetails(i: ReviewOnDetailsInput): boolean {
  return i.awaitingPc && i.ask.ask === 'FULL' && i.ask.url != null && !i.sale && !i.drinkOrPerk
    && !i.slotStageVisible && i.sameRevisionAsConfirmed && !i.priceNotifyCard;
}

/**
 * 完了の画面の角に小さい QR を出すか。リンクがあり販売でなければ、SMALL・FULL どちらの客にも出す ——
 * 大きい画面を見た客も、消えた後に角を押せば大きい QR へ戻れる（大王 11-19 問答卡「只在完成页右下角」）。
 */
export function reviewOnDone(ask: ReviewAskState, sale: boolean): boolean {
  if (ask.url == null || sale) return false;
  return ask.ask === 'SMALL' || ask.ask === 'FULL';
}

/**
 * 完了の画面に入った時点で大きい QR を開いておくか。明細の席で大きい画面を 3 秒以上見た FULL の客だけ ——
 * 係員が印刷した瞬間に QR が消えると読み取る前に終わるので、そのまま REVIEW_BIG_HOLD_MS 残す（大王 11-19 問答卡「再留 20 秒」）。
 * 3 秒に満たなかった客・大きい画面を出せなかった客（飲み物の帯など）は角の小さい QR だけ（見ていないお願いを大きく出さない）。
 */
export function reviewDoneOpensBig(ask: ReviewAskState, fullShown: boolean, sale: boolean): boolean {
  return reviewOnDone(ask, sale) && ask.ask === 'FULL' && fullShown;
}

/**
 * 会社設定に入れてよいリンクか（後端 `CompanySettingsService.normalizeReviewUrl` と同じ形・片方だけ直さない）。
 * 空は「消す」なので通す。
 */
export const REVIEW_URL_PATTERN = /^https:\/\/(search\.google\.com|www\.google\.com|maps\.google\.com|g\.page|maps\.app\.goo\.gl)\/\S*$/;
export function reviewUrlAcceptable(url: string): boolean {
  const v = url.trim();
  return v === '' || (v.length <= 500 && REVIEW_URL_PATTERN.test(v));
}

/** QR を SVG の 1 本の path にする（端末で作る・リンクは外へ送らない）。誤り訂正は M */
export function reviewQrPath(url: string): { size: number; d: string } {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    }
  }
  return { size: n, d };
}
