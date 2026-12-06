import { describe, it, expect } from 'vitest';
import tabletSource from '../pages/CounterTabletPage.tsx?raw';

/**
 * 🔴 <b>「ご確認」の頁へ入る口を 1 つに保つ</b>（大王 2026-09-19 実機で踏んだ）。
 *
 * <h2>何が起きたか</h2>
 *
 * <p>法定の本人確認時刻（{@code identity_confirmed_at}）は後端の
 * {@code markStep('PROFILE')} でしか書かれない。それを前端の
 * {@code goNextProfile(from==='scan')} に掛けたが、<b>実際の流れはそこを通らなかった</b>。
 * 証明書を読み終えた画面は {@code setProfilePage('confirm')} で直接飛ぶ。
 * <b>入口は 4 つ在り、直したのは 1 つだけだった</b>（`fix-the-shape-not-the-callsite`）。</p>
 *
 * <p>本番実測（2026-09-19 18:20・車号 8888・新しい JS を回していることを確認済み）:
 * 証件を読んで確認頁まで来ても {@code identity_confirmed_at} は<b>空</b>、
 * 一方 {@code profile_confirmed_at} は入っていた。
 * ＝「{@code markStep} を呼べば偏移口径は働く／呼ばない入口が在ると静かに空く」の実例。</p>
 *
 * <p>🔴 <b>そのとき単体検査も跨層の守衛も緑だった。</b>どちらも「掛けた側」だけを見ていたから。
 * <b>呼び出し点を数える守衛では、呼ばれない入口を見つけられない。</b>
 * だからこの守衛は<b>形</b>を見る —— 頁を移す文が 1 か所より多く在ってはいけない。</p>
 */

/** コメントを外す。この仓库はコメントに禁止形そのものが書いてあるので、外さないと誤読する */
function codeOnly(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const code = codeOnly(tabletSource);

describe('🔴 「ご確認」へ入る口は 1 つだけ（本人確認の刻印を落とさないため）', () => {
  it('陽性対照: 頁を移す文そのものは在る（守衛が「無い」を数えているだけではない）', () => {
    expect(code).toContain("setProfilePage('confirm')");
    expect(code).toContain('const enterConfirmFace');
  });

  it('🔴 頁を移す文はコード中に<b>ちょうど 1 つ</b>', () => {
    const n = code.split("setProfilePage('confirm')").length - 1;
    expect(n, `setProfilePage('confirm') が ${n} 箇所。1 つを超えたら、`
      + '刻印しない入口が生まれている（本番でそれが起きた）').toBe(1);
  });

  it('🔴 その 1 つは enterConfirmFace の中に在り、同じ塊で刻印も撃つ', () => {
    const at = code.indexOf('const enterConfirmFace');
    expect(at).toBeGreaterThan(0);
    const body = code.slice(at, at + 260);
    expect(body).toContain("setProfilePage('confirm')");
    expect(body).toContain("advance('PROFILE')");
  });

  it('読めた便・読めなかった便・戻ってきた便が全部この口を通る', () => {
    // 実読み成功 / 差し込み / 読めない日 / 前へもどる の 4 経路
    const n = code.split('enterConfirmFace()').length - 1;
    expect(n, '呼び出しが 3 未満なら、どれかの経路が直接飛んでいる').toBeGreaterThanOrEqual(3);
    // 署名の頁の「戻る」は 1 層だけ戻る（utils/counterBack.ts・2026-09-26）。行き先が「ご確認」なら
    // backFromSignature が enterConfirmFace を通す —— 戻ってきた便も刻印の口を外さない
    // 司機直接署名（Q-21）は読み取り・申告の頁を通らないので戻る先が無い（null）
    expect(code).toContain('onBack={quick || display.driverDirectSign ? null : splitTurn || splitResign ? () => setSplitMineSeenFor(null) : backFromSignature}');
    const at = code.indexOf('const backFromSignature');
    expect(at).toBeGreaterThan(0);
    expect(code.slice(at, at + 400)).toContain('enterConfirmFace()');
  });
});
