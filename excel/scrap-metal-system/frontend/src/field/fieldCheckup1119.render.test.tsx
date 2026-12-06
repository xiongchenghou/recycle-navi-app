// @vitest-environment jsdom
//
// 外場体検 11-19 の画面の小さい不具合（2.0・大王 11-19 卡答「6 条一起修」）
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FieldNumberPad } from './FieldSheets';
import { FIELD_COPY, FIELD_LANGS } from './fieldCopy';
import { PAIRING_KEYS } from './fieldPairing';
import { glovePadTabs } from './fieldGlove';

afterEach(cleanup);

const css = readFileSync(resolve(__dirname, 'field.css'), 'utf8');

describe('② 外場の数字鍵盤は電卓式（7 8 9 が上・大王 11-08 卡答）', () => {
  it('車番の鍵盤は 7 8 9／4 5 6／1 2 3／クリア 0 ⌫ の順（重量の鍵盤と同じ）', () => {
    render(<FieldNumberPad value="" onChange={() => {}} onOk={() => {}} onCancel={() => {}} copy={FIELD_COPY.ja} />);
    const keys = [...screen.getByTestId('field-numpad').querySelectorAll('.fm-vkeys button')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(keys).toEqual(['7', '8', '9', '4', '5', '6', '1', '2', '3', FIELD_COPY.ja.kpClear, '0', 'backspace']);
  });
  it('つなぐコードの鍵盤（3 列）も 7 8 9 が上', () => {
    expect(PAIRING_KEYS).toEqual(['7', '8', '9', '4', '5', '6', '1', '2', '3', 'back', '0']);
  });
});

describe('③ 総重量を空にする × は手袋で押せる大きさ（≥56）', () => {
  it('.fm-gx は 56×56', () => {
    const rule = css.match(/\.fm-table td \.fm-gx\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/width:56px/);
    expect(rule).toMatch(/height:56px/);
  });
});

describe('④ 「＋ゴミ」の字は切らない（英／中／越）', () => {
  it('v2 の「＋ゴミ」釦は折り返せる（nowrap＋overflow:hidden で右を切らない）', () => {
    const rule = css.match(/\.fm-app \.fm-veh \.fm-gomib\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/white-space:normal/);
    expect(rule).toMatch(/text-align:center/);
  });
});

describe('⑤ 「＋」で足している間も頭の「総重量」に合計を出す', () => {
  const none = () => false;
  it('925+60 → 985.0 kg（空にしない）', () => {
    const t = glovePadTabs({ gross: '925+60', tare: '', deduction: '' }, false, 0, none, null, FIELD_COPY.ja);
    expect(t.gross).toBe('985.0 kg');
  });
  it('末尾が「+」の打ちかけ（925+）でも足せた分を出す', () => {
    const t = glovePadTabs({ gross: '925+', tare: '', deduction: '' }, false, 0, none, null, FIELD_COPY.ja);
    expect(t.gross).toBe('925.0 kg');
  });
  it('「＋」なしは今まで通り', () => {
    expect(glovePadTabs({ gross: '9', tare: '', deduction: '' }, false, 0, none, null, FIELD_COPY.ja).gross).toBe('9.0 kg');
  });
});

describe('⑥ 引いた重さの小字はどの言語でも「引いた」と分かる言葉を付ける', () => {
  for (const lang of FIELD_LANGS) {
    it(`${lang}: −の前に言葉がある`, () => {
      const s = FIELD_COPY[lang].gloveDedHas;
      expect(s.indexOf('−')).toBeGreaterThan(0);
      expect(s.slice(0, s.indexOf('−')).trim().length).toBeGreaterThan(0);
    });
  }
});
