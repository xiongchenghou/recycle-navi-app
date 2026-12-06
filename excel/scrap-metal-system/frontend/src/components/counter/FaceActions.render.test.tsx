// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ScanFace, SignatureFace, DetailsFace, FaceActions, FaceBack, FacePrimary } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';

/* 既定の言語は zh-CN（この試験環境）。客の画面は日本語なので明示する */
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

const noop = () => {};
const H = 'var(--counter-primary-h, 72px)';

/**
 * 釦の席は<b>全部の頁で同じ</b>（大王の裁定 2026-09-20）。
 *
 * <p>「上下两个按钮本来就占两行，改成左右也不会改变明细原有的高度」——
 * 器は縦積み 2 段ぶん（進む ＋ 隙間 12 ＋ 戻る 56）を使うので、主役の箱は 1px も減らない。
 * 頁ごとに釦の数が違う（証件 1 つ・明細 2 つ・署名 3 つ）ので、<b>数ではなく席</b>を揃える。</p>
 */
describe('🔴 釦の席は全部の頁で同じ', () => {
  it('証明書の頁: 戻る先が無いので通し幅 1 つ。高さは他の頁と同じ', () => {
    render(<ScanFace phase="IDLE" camera="READY" testMode onRead={noop} />);
    const actions = screen.getByTestId('counter-actions');
    expect(actions.style.minHeight).toBe(H);
    expect(within(actions).getAllByRole('button')).toHaveLength(1);
    expect(within(actions).getByTestId('counter-scan-read')).toBeTruthy();
  });

  it('明細の頁: 左に戻る・右に進む', () => {
    render(<DetailsFace items={[{ productName: '銅', netWeight: '1 kg' }]} total="¥1"
                        onConfirm={noop} onBack={noop} />);
    const actions = screen.getByTestId('counter-actions');
    expect(actions.style.minHeight).toBe(H);
    const keys = within(actions).getAllByRole('button').map((b) => b.getAttribute('data-testid'));
    expect(keys).toEqual(['counter-details-back', 'counter-details-ok']);
  });

  /**
   * 🔴 署名の頁だけ釦が 3 つ。左の柱に 2 つ積み、右は他の頁と同じ大きさの送信。
   * ⚠️ 2 つは<b>見分けが付かなければならない</b>（2026-09-16 の裁定）—— 同じ顔で並べると
   * 消えるほう（書き直す＝客の署名を消す）を指が先に掴む。
   *
   * 🔴 <b>どちらに枠を付けるかは 2026-09-20 に入れ替わった</b>。左右へ組み替えた便で
   * 戻るの席（`FaceActions` の器）に枠が付き、両方が枠付きになって差が濃さ一段だけになった
   * （実ブラウザ実測 1180×820: どちらも 230 幅・左端 206 で揃っていた）。
   * 大王の裁定「把『重写』做成更弱的样子」で、<b>枠を持つのは戻る側・書き直すは枠なし</b>。
   * ここが両方 `border-2` に戻ったら、それは「また双子になった」という意味なので赤にする。
   */
  it('署名の頁: 操作を一行にして署名枠へ高さを戻す', () => {
    render(<SignatureFace consentText="…" busy={false} onSubmit={noop} onBack={noop} />);
    const actions = screen.getByTestId('counter-actions');
    expect(actions.style.minHeight).toBe(H);
    const keys = within(actions).getAllByRole('button').map((b) => b.getAttribute('data-testid'));
    // 精修 v1 ⑥（大王 11-03）: 一画戻す・書き直すは同意文の行（counter-sign-tools）へ上げ、操作の行は もどる → 同意して送信 だけ
    expect(keys).toEqual(['counter-sign-back', 'counter-sign-submit']);
    const tools = screen.getByTestId('counter-sign-tools');
    expect(within(tools).getAllByRole('button').map((b) => b.getAttribute('data-testid')).slice(0, 2))
      .toEqual(['counter-sign-undo', 'counter-sign-clear']);
    // 戻るは器の枠の中に在る。⚠️ 的の大きさは落とさない（52px＝同意文の行の高さ）
    const clear = screen.getByTestId('counter-sign-clear');
    const back = screen.getByTestId('counter-sign-back');
    expect(back.parentElement?.className).toContain('border-2');
    expect(clear.className).toContain('h-[52px]');
  });

  /**
   * 🔴 これは<b>本番へ出してから測って気づいた欠陥</b>（2026-09-20）。
   * 器は 132px を持つのに釦は `min-height` の 64 のままで、下に 68px の空白が在った。
   * 器が高さを持たない頁では `h-full` は auto に解決するので、他の頁は変わらない。
   */
  it('🔴 主役の釦は器いっぱいに伸びる（空白を下に残さない）', () => {
    render(<ScanFace phase="IDLE" camera="READY" testMode onRead={noop} />);
    expect(screen.getByTestId('counter-scan-read').className).toContain('h-full');
  });

  /**
   * 🔴 大王 11-21「左边两个按钮的高度和最右边的按钮是一样的高的…你给撑高了，这太难看了」。
   * 主釦の上には合図・理由の 1 行が載るので、左の席を器いっぱいに伸ばすと左だけ 116〜120px・主釦は 72px になっていた
   * （確認頁・明細頁の実測）。左の席は主釦と同じ高さで下に揃え、2 つ並べる釦は 1 行に収める。
   */
  it('🔴 左の席は主釦と同じ高さ・下揃え（器いっぱいに伸ばさない）', () => {
    render(<DetailsFace items={[{ productName: '銅', netWeight: '1 kg' }]} total="¥1" onConfirm={noop} onBack={noop} />);
    const holder = screen.getByTestId('counter-actions-back');
    expect(holder.style.height).toBe(H);
    expect(holder.className).toContain('self-end');
  });

  /* 大王 11-22「两个按钮离得太近了」: 12px（gap-3）では 72px の釦 2 つが 1 つの塊に見えた。左右の釦の間は 24px */
  it('🔴 左の席と主釦の間は 24px（gap-6）', () => {
    render(<DetailsFace items={[{ productName: '銅', netWeight: '1 kg' }]} total="¥1" onConfirm={noop} onBack={noop} />);
    const cls = screen.getByTestId('counter-actions').className.split(/\s+/);
    expect(cls.filter((c) => /^gap-/.test(c))).toEqual(['gap-6']);
  });

  it('🔴 2 つ並べる釦は 1 行に収める（折れて撑高しない）', () => {
    render(<FaceActions wideBack splitBack
      primary={<FacePrimary onClick={noop} testId="p">この内容で進む</FacePrimary>}
      back={<div className="flex h-full gap-4">
        <FaceBack onClick={noop} testId="a" arrow={false} framed>私ではありません</FaceBack>
        <FaceBack onClick={noop} testId="b" arrow={false} framed>証明書を読み直す</FaceBack>
      </div>} />);
    for (const id of ['a', 'b']) expect(screen.getByTestId(id).className).toContain('whitespace-nowrap');
    expect(screen.getByTestId('counter-actions-back').style.height).toBe(H);
  });
});
