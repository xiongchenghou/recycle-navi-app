import { describe, expect, it } from 'vitest';
import css from './counter-sign-mini.css?raw';
import padCss from './counter-sign-pad.css?raw';
import {
  SIGN_BOX_DEMO_DELAY_MS, SIGN_BOX_DEMO_FADE_MS, SIGN_BOX_DEMO_TOTAL_MS, SIGN_BOX_DEMO_WRITE_MS,
  SIGN_MINI_FADE_IN_MS, SIGN_MINI_FADE_OUT_MS, SIGN_MINI_H, SIGN_MINI_TOTAL_MS, SIGN_MINI_W,
} from '../utils/counterSignMiniDemo';

/*
 * 小窓の現れ方・消え方と印の点滅は CSS に秒数と % を手で書いてある。
 * 定数（親が小窓を外す時間・点滅を止める時間）だけ変えて CSS を置き去りにすると、小窓が消える前に外れて「ぱっ」と消える。
 */
describe('counter-sign-mini.css / counter-sign-pad.css の秒数・% は定数と揃う', () => {
  const pct = (ms: number) => `${Number((ms / SIGN_MINI_TOTAL_MS * 100).toFixed(2))}%`;

  it('小窓は 330×116・animation は一回の長さ', () => {
    expect(css).toContain(`width: ${SIGN_MINI_W}px;`);
    expect(css).toContain(`height: ${SIGN_MINI_H}px;`);
    expect(css).toContain('position: fixed;');
    expect(css).toMatch(new RegExp(`animation: csmShow ${SIGN_MINI_TOTAL_MS / 1000}s `));
  });

  it('現れ終わり・消え始めの %', () => {
    const kf = css.match(/@keyframes csmShow \{([^\n]*)\}/)?.[1] ?? '';
    expect(kf).toContain(`${pct(SIGN_MINI_FADE_IN_MS)}, ${pct(SIGN_MINI_TOTAL_MS - SIGN_MINI_FADE_OUT_MS)} { opacity: 1; }`);
  });

  it('枠の中の指のお手本: 消える長さ・書き始め・書く長さ・触れて消える長さが定数と同じ', () => {
    expect(padCss).toContain(`animation: counterSignBoxDemoFade ${SIGN_BOX_DEMO_TOTAL_MS / 1000}s linear 1 both;`);
    expect(padCss).toContain(`animation: counterSignBoxDemoWrite ${SIGN_BOX_DEMO_WRITE_MS / 1000}s ease-in-out ${SIGN_BOX_DEMO_DELAY_MS / 1000}s 1 both;`);
    expect(padCss).toMatch(new RegExp(`\\[data-fading\\] \\{[^}]*transition: opacity ${SIGN_BOX_DEMO_FADE_MS}ms`));
  });
});
