import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { plateButtonText, plateFromHit, plateWrite } from './plateDetail';
import { newDraft, toCreateRequest } from './model';

const html = readFileSync(resolve(__dirname, '..', 'dialog.html'), 'utf8');
const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
const frame = readFileSync(resolve(__dirname, 'picker', 'main.tsx'), 'utf8');
const bridge = readFileSync(resolve(__dirname, 'pickerBridge.ts'), 'utf8');
const rule = (sel: string) => { const i = css.indexOf(`${sel}{`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('車牌詳細＝Web の PlateQuickEntry そのもの（大王 11-19「还必须得有车牌详细的这个选择功能」・草稿 LMK4hXtT ⑤）', () => {
  it('客を選んだら档案の車牌を入れる。この車号で切った履歴の車なら、その時の車牌＋「この伝票だけ」', () => {
    expect(plateFromHit({ id: 7, name: 'A', plateNo: '1234', plateRegion: '足立', plateClass: '400', plateKana: 'あ' }, '1234'))
      .toEqual({ plateRegion: '足立', plateClass: '400', plateKana: 'あ', historyCar: undefined });
    expect(plateFromHit({ id: 7, name: 'A', plateNo: '1234', plateRegion: '足立', slipPlateLastUsedAt: '2026-11-03', slipPlateNo: '5678', slipPlateRegion: '品川', slipPlateClass: '100', slipPlateKana: 'さ' }, '5678'))
      .toEqual({ plateRegion: '品川', plateClass: '100', plateKana: 'さ', historyCar: { customerId: 7, plateNo: '5678' } });
  });
  it('主档へ書くのは変えた欄だけ・空は書かない（Web diffFrom・A #622 P1）', () => {
    const base = { region: '足立', plateClass: '400', kana: 'あ' };
    expect(plateWrite(base, { region: '足立', plateClass: '500', kana: '' })).toEqual({ plateClass: '500' });
    expect(plateWrite(base, { region: '足立', plateClass: '400', kana: 'あ' })).toEqual({});
  });
  it('釦の字: 入っていれば 地域 分類 かな、無ければ「車牌詳細」', () => {
    expect(plateButtonText({ plateRegion: '足立', plateClass: '400', plateKana: 'あ' })).toBe('足立 400 あ');
    expect(plateButtonText({})).toBe('車牌詳細');
  });
  it('伝票に車牌の 3 項を載せる（後端 CreateSlipRequest が受ける）', () => {
    const d = { ...newDraft('c1'), customerName: 'A', plateNo: '1234', plateRegion: '足立', plateClass: '400', plateKana: 'あ' };
    const r = toCreateRequest(d, null, '2026-11-19');
    expect(r).toMatchObject({ plateRegion: '足立', plateClass: '400', plateKana: 'あ' });
    expect(toCreateRequest(newDraft('c2'), null, '2026-11-19')).not.toHaveProperty('plateRegion', '');
  });
  it('大窓: 車号の隣に 212×52 の釦・押すと iframe へ「plate」', () => {
    expect(html).toMatch(/id="b-plate"/);
    expect(rule('#b-plate')).toMatch(/width:212px/);
    expect(rule('#b-plate')).toMatch(/height:52px/);
    expect(dlg).toMatch(/pickerMsg\('plate'/);
    expect(bridge).toMatch(/t: 'plate'/);
    expect(bridge).toMatch(/t: 'plateDone'/);
  });
  it('iframe: Web の PlateQuickEntry と同じ書き方（plateDetailsGoToMaster・expected*・409 は 1 回だけやり直す）', () => {
    expect(frame).toMatch(/import PlateQuickEntry(, \{[^}]*\})? from '@\/components\/PlateQuickEntry'/);
    expect(frame).toMatch(/plateDetailsGoToMaster\(/);
    expect(frame).toMatch(/updatePlateDetails\([\s\S]{0,200}expectedPlateRegion/);
    expect(frame).toMatch(/status === 409/);
    expect(frame).toMatch(/askOverwrite=\{false\}/);
  });
});

describe('客を外すと、档案から自動で入れた車牌詳細だけ消える', () => {
  it('自動＝消す・手で選んだ＝残す', async () => {
    const { setCustomer } = await import('./slipEdit');
    const { newDraft } = await import('./model');
    const auto = { ...newDraft('t'), customerId: 1, customerName: 'テスト', plateRegion: '品川', plateClass: '500', plateKana: 'あ', plateAuto: true };
    const a = setCustomer(auto, undefined, '');
    expect([a.plateRegion, a.plateClass, a.plateKana, a.plateAuto]).toEqual(['', '', '', false]);
    const hand = { ...auto, plateAuto: false };
    const h = setCustomer(hand, undefined, '');
    expect([h.plateRegion, h.plateClass, h.plateKana]).toEqual(['品川', '500', 'あ']);
  });
});
