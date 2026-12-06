import { describe, expect, it } from 'vitest';
import { jaJP } from '../i18n/locales/ja-JP';
import type { ScaleFieldMark } from '../types';
import { compareScaleWithSlip, scaleCompareFace, scaleSideValue, scaleWasAfterEdit, type CompareRow } from './scaleCompare';

const truck = (value: number): ScaleFieldMark => ({ kind: 'scale', source: 'truck', seq: value, value });
const copy = (value: number): ScaleFieldMark => ({ kind: 'copy', value });
const row = (gross: string, tare: string, marks: CompareRow['scaleMarks'] = undefined, was: CompareRow['scaleWas'] = undefined): CompareRow =>
  ({ grossWeight: gross, emptyWeight: tare, scaleMarks: marks, scaleWas: was });
const blank = row('', '');

const t = (key: keyof typeof jaJP, params?: Record<string, string | number>) =>
  Object.entries(params ?? {}).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), jaJP[key] as string);

describe('compareScaleWithSlip（第 4 条〔仮番〕保存前の対比行）', () => {
  it('量った行が無い（空行・正味の直接入力・調整行だけ）→ empty', () => {
    expect(compareScaleWithSlip([])).toEqual({ kind: 'empty' });
    expect(compareScaleWithSlip([blank, row('0', '0'), row('', '0')])).toEqual({ kind: 'empty' });
  });

  it('総重量・皮重とも秤から → 同じ', () => {
    expect(compareScaleWithSlip([row('5620', '2380', { gross: truck(5620), tare: truck(2380) }), blank]))
      .toEqual({ kind: 'same', scale: 3240, slip: 3240 });
  });

  it('多品目: 2 行目の総重量が「上の皮重と同じ」の複写でも連環で足せる', () => {
    const rows = [
      row('8000', '6500', { gross: truck(8000), tare: truck(6500) }),
      row('6500', '2400', { gross: copy(6500), tare: truck(2400) }),
    ];
    expect(compareScaleWithSlip(rows)).toEqual({ kind: 'same', scale: 5600, slip: 5600 });
  });

  it('手で直した格は直す前の読み値（scaleWas）で秤の側を数え、差を出す（伝票 − 秤）', () => {
    const rows = [row('5600', '2380', { tare: truck(2380) }, { gross: 5620 })];
    expect(compareScaleWithSlip(rows)).toEqual({ kind: 'diff', scale: 3240, slip: 3220, diff: -20 });
  });

  it('手で直して元の数に戻した → 同じ（過程は追わない）', () => {
    const rows = [row('5620', '2380', { tare: truck(2380) }, { gross: 5620 })];
    expect(compareScaleWithSlip(rows)).toEqual({ kind: 'same', scale: 3240, slip: 3240 });
  });

  it('総重量だけ取った（皮重待ち）→ 秤の側は「—」・半分の数で比べない', () => {
    const r = compareScaleWithSlip([row('5620', '', { gross: truck(5620) })]);
    expect(r).toEqual({ kind: 'noScale', slip: 5620 });
  });

  it('1 格でも手打ち（印も scaleWas も無い）→ 秤の側は「—」', () => {
    const rows = [row('5620', '2380', { gross: truck(5620), tare: truck(2380) }), row('1200', '0')];
    expect(compareScaleWithSlip(rows).kind).toBe('noScale');
  });

  it('印の値と格の値が違う（直後でまだ印が外れていない）は手打ちと同じ扱い', () => {
    expect(compareScaleWithSlip([row('5600', '2380', { gross: truck(5620), tare: truck(2380) })]).kind).toBe('noScale');
  });

  it('販売で皮重だけ先に入った行は伝票の側に数えない（負の途中値を出さない）', () => {
    expect(compareScaleWithSlip([row('', '2380', { tare: truck(2380) })])).toEqual({ kind: 'noScale', slip: null });
  });

  it('表記の違い（5620.0）や小数の端数で「違う」と言わない', () => {
    const rows = [row('100.1', '0.2', { gross: truck(100.1), tare: truck(0.2) }), row('0.2', '0.1', { gross: truck(0.2), tare: truck(0.1) })];
    expect(compareScaleWithSlip(rows).kind).toBe('same');
    expect(compareScaleWithSlip([row('5620.0', '2380', { gross: truck(5620), tare: truck(2380) })]).kind).toBe('same');
  });

  it('両側の足し方が違っても十進で等しければ「同じ」（0.1+1.1 と 0.2+1 を浮動小数で比べない）', () => {
    const rows = [
      row('0.1', '0', { tare: truck(0) }, { gross: 0.2 }),
      row('1.1', '0', { tare: truck(0) }, { gross: 1 }),
    ];
    expect(compareScaleWithSlip(rows)).toEqual({ kind: 'same', scale: 1.2, slip: 1.2 });
  });
});

describe('複写の連環と単位（Codex #1507 の指摘）', () => {
  it('上の皮重を手で直してから複写しても、秤の側は上の秤の数（6500）を辿る → 同じ', () => {
    const rows = [
      row('8000', '6400', { gross: truck(8000) }, { tare: 6500 }),
      row('6400', '2400', { gross: copy(6400), tare: truck(2400) }),
    ];
    expect(compareScaleWithSlip(rows)).toEqual({ kind: 'same', scale: 5600, slip: 5600 });
  });

  it('複写した格を後で手で直した（scaleWas が copy）→ 秤の側は上を辿る・差を出す', () => {
    const rows = [
      row('8000', '6500', { gross: truck(8000), tare: truck(6500) }),
      row('6450', '2400', { tare: truck(2400) }, { gross: 'copy' }),
    ];
    expect(compareScaleWithSlip(rows)).toEqual({ kind: 'diff', scale: 5600, slip: 5550, diff: -50 });
  });

  it('複写の元が手打ち → 秤の側は「—」', () => {
    const rows = [
      row('8000', '6500', { gross: truck(8000) }),
      row('6500', '2400', { gross: copy(6500), tare: truck(2400) }),
    ];
    expect(compareScaleWithSlip(rows).kind).toBe('noScale');
  });

  it('1 行目に複写の印（上が無い）→ 「—」', () => {
    expect(compareScaleWithSlip([row('6500', '2400', { gross: copy(6500), tare: truck(2400) })]).kind).toBe('noScale');
  });

  it('kg でない行（タイヤ 2 本）は数えない・秤の側も「—」にしない', () => {
    const tyres = { ...row('2', '0'), unit: '本' };
    const rows = [row('5620', '2380', { gross: truck(5620), tare: truck(2380) }), tyres];
    expect(compareScaleWithSlip(rows, (r) => (r as { unit?: string }).unit !== '本')).toEqual({ kind: 'same', scale: 3240, slip: 3240 });
    expect(compareScaleWithSlip([tyres], (r) => (r as { unit?: string }).unit !== '本')).toEqual({ kind: 'empty' });
  });
});

describe('scaleWasAfterEdit（裁定 215 ⑥ で印を外すとき直す前の読み値を残す）', () => {
  it('印が本当の間は何も残さない・同じ参照を返す', () => {
    const r = row('5620', '', { gross: truck(5620) });
    expect(scaleWasAfterEdit(r)).toBeUndefined();
    const kept = { gross: 1 };
    const r2 = row('5620', '', { gross: truck(5620) }, kept);
    expect(scaleWasAfterEdit({ ...r2, scaleWas: undefined })).toBeUndefined();
  });

  it('値を打ち替えた → 直す前の読み値を残す', () => {
    expect(scaleWasAfterEdit(row('5600', '', { gross: truck(5620) }))).toEqual({ gross: 5620 });
  });

  it('複写を打ち替えた → 数ではなく「元は複写」を残す', () => {
    expect(scaleWasAfterEdit(row('6450', '', { gross: copy(6500) }))).toEqual({ gross: 'copy' });
  });

  it('空にした → 残さない（量っていない格になる）・前に残した分も消す', () => {
    expect(scaleWasAfterEdit(row('', '', { gross: truck(5620) }))).toBeUndefined();
    expect(scaleWasAfterEdit(row('', '2380', undefined, { gross: 5620 }))).toBeUndefined();
  });

  it('もう一度秤から取り直した（印が本当）→ 古い scaleWas を消す', () => {
    expect(scaleWasAfterEdit(row('5630', '', { gross: truck(5630) }, { gross: 5620 }))).toBeUndefined();
  });

  it('変わらなければ同じ参照（effect が回り続けない）', () => {
    const was = { gross: 5620 };
    expect(scaleWasAfterEdit(row('5600', '', undefined, was))).toBe(was);
    const both = { gross: 5620, tare: 2380 };
    expect(scaleWasAfterEdit(row('5600', '2300', undefined, both))).toBe(both);
  });
});

describe('scaleCompareFace', () => {
  it('開関が切 → 行を出さない', () => {
    expect(scaleCompareFace({ kind: 'empty' }, { shown: false }, t)).toBeNull();
  });

  it('データが無くても開関が入なら 1 行・両方「—」', () => {
    expect(scaleCompareFace({ kind: 'empty' }, { shown: true }, t))
      .toEqual({ text: '総重量 − 皮重　秤 — ／ 伝票 —', tone: 'muted' });
  });

  it('同じは灰・違うは差を書く（赤にしない）', () => {
    expect(scaleCompareFace({ kind: 'same', scale: 3240, slip: 3240 }, { shown: true }, t))
      .toEqual({ text: '総重量 − 皮重　秤 3,240 kg ／ 伝票 3,240 kg', tone: 'muted' });
    expect(scaleCompareFace({ kind: 'diff', scale: 3240, slip: 3220, diff: -20 }, { shown: true }, t))
      .toEqual({ text: '総重量 − 皮重　秤 3,240 kg ／ 伝票 3,220 kg　差 −20 kg', tone: 'diff' });
    expect(scaleCompareFace({ kind: 'diff', scale: 3240, slip: 3250.5, diff: 10.5 }, { shown: true }, t)?.text)
      .toContain('差 +10.5 kg');
  });

  it('秤の側が揃わない → 秤は「—」・伝票は出す', () => {
    expect(scaleCompareFace({ kind: 'noScale', slip: 5620 }, { shown: true }, t)?.text).toBe('総重量 − 皮重　秤 — ／ 伝票 5,620 kg');
  });

  it('拆単の片割れは「この伝票のみ」を足す', () => {
    expect(scaleCompareFace({ kind: 'same', scale: 100, slip: 100 }, { shown: true, onlyThis: true }, t)?.text)
      .toBe('総重量 − 皮重　秤 100 kg ／ 伝票 100 kg　（この伝票のみ）');
  });
});

describe('変異で見つけた抜け（2026-11-18）', () => {
  it('格が空なら、直す前の読み値（scaleWas）が残っていても秤の側は無い', () => {
    expect(scaleSideValue([row('', '2380', undefined, { gross: 5620 })], 0, 'gross')).toBeNull();
  });
  it('データが無い（empty）ときは拆単でも「この伝票のみ」を足さない', () => {
    expect(scaleCompareFace({ kind: 'empty' }, { shown: true, onlyThis: true }, t)?.text).toBe('総重量 − 皮重　秤 — ／ 伝票 —');
  });
});
