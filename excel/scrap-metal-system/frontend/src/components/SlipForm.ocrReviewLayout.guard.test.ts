import { describe, expect, it } from 'vitest';
import slipFormSource from './SlipForm.tsx?raw';
import orderEntryCss from '../styles/order-entry.css?raw';

/**
 * 証件 OCR の結果面は<b>弾窓</b>（大王 2026-09-27 12:5x 問答卡・草稿 L）。09-05 の「帯の下でその場に展開」を置き換えた。
 *
 * <p>守ること: ① 開くのは操作員が押したときだけ（小札の「確認」・ファイル登録の直後）② 面は 1 つ（顧客管理と同じ
 * `OcrApplyPanel`）③ 送信中は閉じさせない ④ 顧客情報の自動転記はここでしない（正常な便の自動認定は後端）。</p>
 */
describe('伝票入力の OCR 結果面は弾窓', () => {
  const mountAt = slipFormSource.indexOf('idDocOcrAt != null && tab.customerId != null && (');
  const mount = slipFormSource.slice(mountAt, slipFormSource.indexOf('</Modal>', mountAt));

  it('弾窓（Modal）の中に 1 つだけ置く。身元入力の行には置かない', () => {
    expect(mountAt).toBeGreaterThan(-1);
    expect(mount).toContain('<Modal');
    expect(mount).toContain('onClose={closeIdDocReview}');
    expect(slipFormSource.match(/<OcrApplyPanel\b/g)).toHaveLength(1);
    expect(slipFormSource).not.toContain('entry-form__ocr-review');
    expect(orderEntryCss).not.toContain('entry-form__ocr-review');
  });

  it('同じ確認面・選択処理を使い、顧客情報の自動転記をしない', () => {
    expect(mount).toContain('side={idDocOcrSide}');
    expect(mount).toContain('onApplied={handleIdDocApplied}');
    expect(mount).toContain('onBusyChange={setIdDocReviewBusy}');
    expect(mount).toContain('setIdDocOcrAt(null)');
    expect(mount).not.toContain('transcribe');
  });

  it('🔴 開くのは操作員が押したときだけ: idDocOcrAt を立てるのは小札の「確認」とファイル登録の 2 か所', () => {
    const opens = slipFormSource.match(/setIdDocOcrAt\(Date\.now\(\)\)/g) ?? [];
    expect(opens).toHaveLength(2);
    expect(slipFormSource).toMatch(/action\.key === 'review'\) \{\n\s+setIdDocOcrSide\([^)]*\) \?\? 'FRONT'\);\n\s+setIdDocOcrAt\(Date\.now\(\)\);/);
  });

  it('送信中は閉じさせない', () => {
    const close = slipFormSource.slice(slipFormSource.indexOf('const closeIdDocReview = useCallback('));
    expect(close.slice(0, close.indexOf('}, ['))).toMatch(/if \(idDocReviewBusy\) \{[\s\S]*return;/);
  });
});
