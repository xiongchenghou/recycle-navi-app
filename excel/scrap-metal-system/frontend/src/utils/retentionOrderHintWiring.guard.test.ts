import { describe, expect, it } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import tabBarSrc from '../components/TabBar.tsx?raw';
import hintSrc from '../components/counter/RetentionOrderHint.tsx?raw';

/**
 * 開単の「価格敏感」提示の繋ぎ目（裁定 306〔仮番〕第②便・PR #1820 A 審の意見③）。
 * SlipForm は描画テストが無い 1 万行の部品なので、繋ぎ目は字面で固定する。どれか 1 か所が落ちても例外は出ず、
 * 「販売・記入済み・手機にも出る」「別のタブの快捷键で開く」「行が下を押し下げる」が黙って起きる。
 */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\s*\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}
const squash = (s: string) => s.replace(/\s+/g, ' ');

describe('SlipForm → RetentionOrderHint の繋ぎ', () => {
  const slip = squash(codeOnly(slipFormSrc));
  const at = slip.indexOf('<RetentionOrderHint ');
  const tag = slip.slice(at, slip.indexOf('/>', at) + 2);

  it('1 か所だけ置き、出してよいかは hintAllowed（仕入・未記入・PC・客あり）に任せる', () => {
    expect(slip.split('<RetentionOrderHint ').length - 1).toBe(1);
    expect(tag).toContain('allowed={hintAllowed({ slipType: tab.slipType, locked: isLocked, mobile: isMobile, customerId: tab.customerId })}');
    expect(tag).toContain('customerId={tab.customerId}');
  });

  it('伝票の品目と「表に出ているタブか」を渡す（快捷键はそのタブだけ）', () => {
    expect(tag).toContain('lines={tab.items}');
    expect(tag).toContain('active={isActive}');
  });

  it('置き場は客人確認の区の 1 行目（CustomerKindSegment part="hint" の中）＝行の高さは区が持つ（裁定 111）', () => {
    const seg = slip.lastIndexOf('<CustomerKindSegment part="hint"', at);
    expect(seg).toBeGreaterThan(-1);
    expect(slip.indexOf('</CustomerKindSegment>', seg)).toBeGreaterThan(at);
  });

  it('快捷键は TabBar が retentionHint を投げ、部品が同じ名前で受ける', () => {
    expect(squash(codeOnly(tabBarSrc))).toMatch(/retentionHint: \(\) => \{ window\.dispatchEvent\(new CustomEvent\(ORDER_SHORTCUT_EVENT, \{ detail: 'retentionHint' \}\)\)/);
    expect(codeOnly(hintSrc)).toContain(".detail === 'retentionHint'");
  });
});

describe('RetentionOrderHint の Escape は層の帳簿を見る', () => {
  const src = squash(codeOnly(hintSrc));
  it('表が開いている間だけ帳簿へ載せ、最前面のときだけ Escape を受ける', () => {
    expect(src).toContain('useLayer(LAYER, open)');
    expect(src).toContain('!isTopLayer(LAYER)');
    expect(src).toContain('focusInOtherOverlay(document.activeElement, boxRef.current)');
  });
});
