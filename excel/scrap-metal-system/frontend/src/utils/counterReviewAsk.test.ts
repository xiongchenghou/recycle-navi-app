import { describe, expect, it } from 'vitest';
import { NO_REVIEW_ASK, REVIEW_BIG_HOLD_MS, reviewAskFor, reviewBigHoldLeft, reviewDoneOpensBig, reviewUrlAcceptable, reviewOnDetails, reviewOnDone, reviewQrPath, type ReviewAskState } from './counterReviewAsk';

const URL = 'https://search.google.com/local/writereview?placeid=TEST_PLACE';
const full: ReviewAskState = { sessionId: 's1', ask: 'FULL', url: URL };
const small: ReviewAskState = { sessionId: 's1', ask: 'SMALL', url: URL };
const base = { ask: full, awaitingPc: true, sale: false, drinkOrPerk: false, slotStageVisible: false, sameRevisionAsConfirmed: true, priceNotifyCard: false };

describe('裁定 280: 口コミのお願いを今の画面で出すか', () => {
  it('🔴 受付が替わったら前の客の答えを使わない', () => {
    expect(reviewAskFor(full, 's1')).toBe(full);
    expect(reviewAskFor(full, 's2')).toBe(NO_REVIEW_ASK);
    expect(reviewAskFor(full, null)).toBe(NO_REVIEW_ASK);
    // 受付番号の無い答えを、受付番号の無い次の画面へ持ち越さない（null 同士を「同じ受付」と見ない）
    expect(reviewAskFor({ sessionId: null, ask: 'FULL', url: URL }, null)).toBe(NO_REVIEW_ASK);
    expect(reviewAskFor({ sessionId: null, ask: 'FULL', url: URL }, undefined)).toBe(NO_REVIEW_ASK);
  });

  it('確定して待つ間・FULL・リンクありだけ明細の席に出す', () => {
    expect(reviewOnDetails(base)).toBe(true);
    expect(reviewOnDetails({ ...base, awaitingPc: false })).toBe(false);
    expect(reviewOnDetails({ ...base, ask: small })).toBe(false);
    expect(reviewOnDetails({ ...base, ask: { ...full, url: null } })).toBe(false);
  });

  it('🔴 販売・飲み物/特典の帯・機台・送り直された明細では出さない', () => {
    expect(reviewOnDetails({ ...base, sale: true })).toBe(false);
    expect(reviewOnDetails({ ...base, drinkOrPerk: true })).toBe(false);
    expect(reviewOnDetails({ ...base, slotStageVisible: true })).toBe(false);
    expect(reviewOnDetails({ ...base, sameRevisionAsConfirmed: false })).toBe(false);
  });

  it('🔴 価格のお知らせのカードが同じ席を使う受付では出さない（306 第③便が優先・口コミは次回）', () => {
    expect(reviewOnDetails({ ...base, priceNotifyCard: true })).toBe(false);
  });

  it('完了の角: リンクがあり販売でなければ SMALL・FULL どちらの客にも出す（大きい画面を見た客も押し直せる・大王 11-19）', () => {
    expect(reviewOnDone(small, false)).toBe(true);
    expect(reviewOnDone(full, false)).toBe(true);
    expect(reviewOnDone(small, true)).toBe(false);
    expect(reviewOnDone(full, true)).toBe(false);
    expect(reviewOnDone({ ...small, url: null }, false)).toBe(false);
    expect(reviewOnDone({ sessionId: 's1', ask: 'NONE', url: null }, false)).toBe(false);
    expect(reviewOnDone(NO_REVIEW_ASK, false)).toBe(false);
    // NONE の客はリンクが入っていても出さない（後端が「出さない」と言った客）
    expect(reviewOnDone({ sessionId: 's1', ask: 'NONE', url: URL }, false)).toBe(false);
  });

  it('🔴 完了の画面で大きい QR を開いておくのは、明細の席で大きい画面を見た FULL の客だけ（印刷で消えない・大王 11-19）', () => {
    expect(reviewDoneOpensBig(full, true, false)).toBe(true);
    // 3 秒に満たなかった・出せなかった（飲み物の帯など）客は角だけ
    expect(reviewDoneOpensBig(full, false, false)).toBe(false);
    expect(reviewDoneOpensBig(small, true, false)).toBe(false);
    expect(reviewDoneOpensBig(full, true, true)).toBe(false);
    expect(reviewDoneOpensBig({ ...full, url: null }, true, false)).toBe(false);
    expect(reviewDoneOpensBig({ sessionId: 's1', ask: 'NONE', url: URL }, true, false)).toBe(false);
  });

  it('QR は端末で作る（モジュール数は版の規則どおり・黒の升がある）', () => {
    const { size, d } = reviewQrPath(URL);
    expect((size - 17) % 4).toBe(0);
    expect(size).toBeGreaterThanOrEqual(25);
    expect(d.match(/M\d+ \d+h1v1h-1z/g)!.length).toBeGreaterThan(100);
    expect(reviewQrPath(URL + 'x').d).not.toBe(d);
    // 誤り訂正は M（L へ落とすと汚れ・反射で読めなくなる）。この長さは L なら 33・M なら 37 升
    expect(reviewQrPath('https://search.google.com/local/writereview?placeid=ChIJ' + 'a'.repeat(8)).size).toBe(37);
  });

  it('会社設定のリンク: 後端と同じ形だけ通す（空は消す）', () => {
    expect(reviewUrlAcceptable('')).toBe(true);
    expect(reviewUrlAcceptable('  ' + URL + ' ')).toBe(true);
    expect(reviewUrlAcceptable('https://g.page/r/abc/review')).toBe(true);
    // 後端 CompanySettingsService.normalizeReviewUrl と同じ 5 つの host を全部通す（片方だけ減らさない）
    for (const host of ['search.google.com', 'www.google.com', 'maps.google.com', 'g.page', 'maps.app.goo.gl']) {
      expect(reviewUrlAcceptable(`https://${host}/x`), host).toBe(true);
    }
    for (const bad of ['http://search.google.com/x', 'https://evil.example.com/x', 'javascript:alert(1)',
      'https://search.google.com.evil.com/x', 'https://search.google.com/a b', 'https://search.google.com/' + 'x'.repeat(500)]) {
      expect(reviewUrlAcceptable(bad), bad).toBe(false);
    }
  });

  it('🔴 大きい QR の期限は最初に開いた時から固定（開閉を繰り返しても延びない・A #1662 ②）', () => {
    expect(reviewBigHoldLeft(1000, 1000)).toBe(REVIEW_BIG_HOLD_MS);
    expect(reviewBigHoldLeft(1000, 1000 + 15_000)).toBe(REVIEW_BIG_HOLD_MS - 15_000);
    expect(reviewBigHoldLeft(1000, 1000 + REVIEW_BIG_HOLD_MS + 5_000)).toBe(0);
  });
});
