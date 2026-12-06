// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { IdleVoiceCredit } from './IdleVoiceCredit';
import { resetCounterVoiceCreditsForTest, setCounterVoiceCredits } from '../../utils/counterVoiceSet';

afterEach(() => { cleanup(); resetCounterVoiceCreditsForTest(); });

describe('待機画面の VOICEVOX の署名（D v1）', () => {
  it('🔴 席はいつも在る: VOICEVOX が無ければ字だけ空（裁定 111）', () => {
    render(<IdleVoiceCredit />);
    const el = screen.getByTestId('counter-idle-voice-credit');
    expect(el.textContent).toBe('');
    expect(el.dataset.credit).toBe('no');
    // 浮いた固定の枠（流れに入らない＝出入りで何も押さない）
    expect(el.className).toContain('absolute');
    expect(el.className).toContain('h-5');
  });

  it('選んだ声に VOICEVOX があれば「VOICEVOX:キャラ名」・切り替えれば字だけ変わる', () => {
    render(<IdleVoiceCredit />);
    const el = screen.getByTestId('counter-idle-voice-credit');
    act(() => setCounterVoiceCredits(['VOICEVOX:四国めたん']));
    expect(el.textContent).toBe('VOICEVOX:四国めたん');
    expect(el.dataset.credit).toBe('yes');
    act(() => setCounterVoiceCredits([]));
    expect(screen.getByTestId('counter-idle-voice-credit')).toBe(el);
    expect(el.textContent).toBe('');
  });

  it('🔴 置くのは待機画面だけ（受付頁のどこにも 1 か所・face === idle の枝の中）', () => {
    const srcs = {
      ...import.meta.glob('/src/pages/CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }),
      ...import.meta.glob('/src/components/counter/**/*.tsx', { query: '?raw', import: 'default', eager: true }),
    } as Record<string, string>;
    const prod = Object.entries(srcs).filter(([f]) => !/\.test\.tsx$/.test(f) && !f.endsWith('/IdleVoiceCredit.tsx'));
    expect(prod.length).toBeGreaterThanOrEqual(10); // 母数
    const uses = prod.flatMap(([f, s]) => [...s.matchAll(/^.*<IdleVoiceCredit \/>.*$/gm)].map((m) => [f, m[0]] as const));
    expect(uses).toHaveLength(1);
    expect(uses[0][0]).toBe('/src/pages/CounterTabletPage.tsx');
    expect(uses[0][1]).toMatch(/face === 'idle' && !showSplitNext && !showSplitDrink && <IdleVoiceCredit \/>/);
  });
});
