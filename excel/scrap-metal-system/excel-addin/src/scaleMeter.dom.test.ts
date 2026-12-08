/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { band, NOISE_KG, RESERVE_TIMEOUT_MS, type ScaleOne } from './scale';
import { meterFace, renderMeter, type MeterInput } from './scaleMeter';

const html = readFileSync(resolve(__dirname, '..', 'dialog.html'), 'utf8');
const section = html.slice(html.indexOf('<section id="scale"'), html.indexOf('</section>', html.indexOf('<section id="scale"')) + 10);
const one = (o: Partial<ScaleOne> = {}): ScaleOne => ({ enabled: true, connected: true, value: 12486, stable: true, seq: 7, taken: false, step: 10, ...o });
const input = (o: Partial<MeterInput> = {}): MeterInput => ({
  band: band(one(), false), netDown: false, one: one(), now: 0, reservation: null, taking: false, plate: '品川 100 あ 12-34',
  targets: { gross: 1, tare: 1 }, primary: 'gross', stepRow: { row: 1, gross: 0, tare: 0 }, locked: false,
  noiseKg: NOISE_KG, reserveTimeoutMs: RESERVE_TIMEOUT_MS, ...o,
});
const mount = () => { document.body.innerHTML = section; return document.getElementById('scale')!; };

describe('dialog.html の大秤の方块と renderMeter', () => {
  it('部品が探す data-m が全部ある（キーのボタンは id も残す＝押す処理はそのまま）', () => {
    const el = mount();
    for (const k of ['title', 'plate', 'pill', 'num', 'unit', 'sub', 'bar', 'bar-fill', 'bar-mark', 'bar-l', 'bar-r', 'say', 'say-t', 'say-n', 'steps', 's0', 'v0', 's1', 'v1', 's2', 'v2', 'key-gross', 'key-tare'])
      expect(el.querySelector(`[data-m="${k}"]`), k).not.toBeNull();
    expect(el.querySelector('#k-gross')?.getAttribute('data-m')).toBe('key-gross');
    expect(el.querySelector('#k-tare')?.getAttribute('data-m')).toBe('key-tare');
  });
  it('安定: 太い青枠・F8 が実心・数字と kg', () => {
    const el = mount();
    renderMeter(el, meterFace(input()));
    expect(el.classList.contains('can')).toBe(true);
    expect(el.dataset.tone).toBe('ready');
    expect(el.querySelector('#k-gross')!.classList.contains('go')).toBe(true);
    expect((el.querySelector('#k-gross') as HTMLButtonElement).disabled).toBe(false);
    expect(el.querySelector('[data-m="num"]')!.textContent).toBe('12,480');
    expect((el.querySelector('[data-m="unit"]') as HTMLElement).hidden).toBe(false);
    expect((el.querySelector('[data-m="steps"]') as HTMLElement).hidden).toBe(false);
  });
  it('断網: 枠を外し・数字は — で kg を隠し・キーは押せない', () => {
    const el = mount();
    renderMeter(el, meterFace(input()));
    renderMeter(el, meterFace(input({ band: { kind: 'offline' }, netDown: true, one: null })));
    expect(el.classList.contains('can')).toBe(false);
    expect(el.dataset.kind).toBe('netDown');
    expect((el.querySelector('[data-m="unit"]') as HTMLElement).hidden).toBe(true);
    expect([...el.querySelectorAll('button')].every((b) => b.disabled && !b.classList.contains('go'))).toBe(true);
    expect((el.querySelector('[data-m="say"]') as HTMLElement).hidden).toBe(false);
  });
});

describe('仪表の CSS: 状態で大きさを変えない（111）', () => {
  const css = readFileSync(resolve(__dirname, 'scaleMeter.css'), 'utf8');
  it('太い青枠は inset の影（border で太らせない）', () => {
    expect(css).toMatch(/\.meter\.can\{box-shadow:inset 0 0 0 4px var\(--m-ready\)\}/);
    expect(css).not.toMatch(/\.meter\.can\{[^}]*border/);
  });
  // 「数字は白」は大王 11-19「照 Web」で替わった: 数字そのものが状態の色（入れた＝白 #f3f6fa は残る）
  it('面はいつも濃色（主題で変えない）・数字は状態の色（入れた＝白）', () => {
    expect(css).not.toMatch(/prefers-color-scheme/);
    expect(css).toMatch(/\.meter \.sc-v b\{[^}]*color:var\(--tone\)/);
    expect(css).toMatch(/--m-t-taken:#f3f6fa/);
  });
});

describe('大王 11-19 A 版（読めないときは帯）＋同日 炭灰（浅色は作废）', () => {
  const css = readFileSync(resolve(__dirname, 'scaleMeter.css'), 'utf8');
  const dlgCss = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
  const html = readFileSync(resolve(__dirname, '..', 'dialog.html'), 'utf8');
  it('裁定を冒頭に書いてある（浅色は作废・帯は Excel だけ）', () => {
    expect(css.slice(0, 1200)).toMatch(/大王 11-19/);
    expect(css.slice(0, 1200)).toMatch(/作废/);
  });
  it('浅色は作废（大王 11-19「固定换 A 炭灰」「Excel 跟开单页一样」）: .lite を付けない・面は Web と同じ炭灰', () => {
    expect(html).toMatch(/id="scale" class="scale meter"/);
    expect(html).not.toMatch(/class="scale meter lite"/);
    expect(css).not.toMatch(/\.meter\.lite/);
    const tok = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');
    // Web frontend/src/styles/tokens.css（#1751）の値を写したもの。import はしない
    for (const [k, v] of Object.entries({ 'bg-top': '#383d47', 'bg-bottom': '#262b34', line: '#4d525a', 'line-strong': '#62676e',
      window: '#13161b', 'window-line': '#0f1215', track: '#40464f', text: '#d5d6d8', dim: '#999ca1' })) {
      expect(tok).toMatch(new RegExp(`--scale-meter-${k}:\\s*${v};`));
    }
    expect(css).toMatch(/\.meter\{[^}]*background:linear-gradient\(180deg,var\(--scale-meter-bg-top\),var\(--scale-meter-bg-bottom\)\)/);
    expect(css).not.toMatch(/#121820|#1b2430|#2c3846/);
  });
  it('ネット切断と秤未接続はどちらも帯（40px）で、F8/F9 と数字は出さない', () => {
    for (const k of ['netDown', 'scaleDown']) {
      expect(dlgCss).toMatch(new RegExp(`\\.scale\\[data-kind="${k}"\\][^{]*\\{[^}]*height:40px`));
      expect(dlgCss).toMatch(new RegExp(`\\.scale\\[data-kind="${k}"\\] \\.sc-keys`));
    }
  });
  it('最近が出ているときは合計を伸ばさない（保存の y は下に固定）', () => {
    expect(dlgCss).toMatch(/\.recent:not\(\[hidden\]\) ~ \.totals\{[^}]*flex-grow:0/);
    expect(html.indexOf('id="recent"')).toBeGreaterThan(html.indexOf('id="scale"'));
    expect(html.indexOf('id="recent"')).toBeLessThan(html.indexOf('class="totals"'));
  });
});
