/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { candEnter, candMove, plateOutcome, PLATE_CANDS_HINT } from './plateCands';

// 大王 11-19:「哪怕只有一个，你也得先让我确定点这一个」（Web の車号候補と同じ: 最初はだれも選ばれていない・↓→Enter かクリックだけ）
describe('車号の候補: 人が選ぶまで客は決まらない', () => {
  it('1 人でも 2 人以上でも候補を出す（自動で選ばない）', () => {
    expect(plateOutcome(1)).toBe('cands');
    expect(plateOutcome(3)).toBe('cands');
    expect(plateOutcome(0)).toBe('none');
  });
  it('開いた直後はだれも光っていない。Enter では何も選ばれない', () => {
    expect(candEnter(null)).toBeNull();
  });
  it('↓ で 1 行目、もう一度で「新しいお客様」行、↑ で戻る（n = 客 + 新客行）', () => {
    expect(candMove(null, 'down', 2)).toBe(0);
    expect(candMove(0, 'down', 2)).toBe(1);
    expect(candMove(1, 'down', 2)).toBe(0);
    expect(candMove(null, 'up', 2)).toBe(1);
    expect(candMove(0, 'up', 2)).toBe(1);
  });
  it('光っている行で Enter したときだけ、その行を返す', () => {
    expect(candEnter(0)).toBe(0);
    expect(candEnter(1)).toBe(1);
  });
  it('案内文は選び方を言う', () => {
    expect(PLATE_CANDS_HINT(1)).toContain('クリック');
  });
});

describe('dialog.ts の配線（車号 1 件で chooseCustomer を直接呼ばない）', () => {
  const src = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const body = src.slice(src.indexOf('async function lookupPlate'), src.indexOf('function chooseCustomer'));
  it('lookupPlate の中に chooseCustomer の呼び出しが無い', () => {
    expect(body.length).toBeGreaterThan(200);
    expect(body).not.toMatch(/chooseCustomer\(/);
  });
  it('候補の初期値は null（だれも光らない）', () => {
    expect(src).toMatch(/cands = \{ hits, local, idx: null(, mode)? \}/);
  });
});
