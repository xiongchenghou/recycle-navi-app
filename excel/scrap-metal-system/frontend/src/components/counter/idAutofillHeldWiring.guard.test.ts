import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// SlipForm は渲染テストが無いので、裁定 111 と「空の結果で消さない」を文字で守る（裁定 190〔仮番〕）
const source = readFileSync(resolve(__dirname, '../SlipForm.tsx'), 'utf-8');

describe('開単頁の護欄カードの配線', () => {
  it('🔴 attach の結果は nextAutofillHeld を通す（結果をそのまま置くと同じ受付の未決カードが消える）', () => {
    expect(source).toMatch(/setAutofillHeld\(\(prev\) => nextAutofillHeld\(prev, \{/);
    expect(source).not.toMatch(/setAutofillHeld\(res\./);
  });
  it('🔴 カードは浮き層の中に出す（流れへ差し込むと明細が押し下がる・裁定 111）', () => {
    const float = source.indexOf('data-testid="counter-pc-float-cards"');
    const card = source.indexOf('<IdAutofillHeldCard');
    const after = source.indexOf('法人の「本次司机」', float);
    expect(float).toBeGreaterThan(0);
    expect(card).toBeGreaterThan(float);
    expect(card).toBeLessThan(after);
    expect(source.match(/<IdAutofillHeldCard/g)).toHaveLength(1);
  });
});
