import { describe, expect, it } from 'vitest';
import type { ScaleFieldMark, SlipFormItem } from '../types';
import { compareScaleWithSlip } from './scaleCompare';
import { jaJP } from '../i18n/locales/ja-JP';
import { RESTORED_SCALE_SEQ, savedScaleTag, savedScaleTagFace, scaleMarksFromSaved, scaleSourceForSave } from './scaleSource';

type Row = Pick<SlipFormItem, 'grossWeight' | 'emptyWeight' | 'scaleMarks' | 'scaleWas'>;
const truck = (value: number, takeId?: number): ScaleFieldMark =>
  ({ kind: 'scale', source: 'truck', seq: 5, value, ...(takeId ? { takeId } : {}) });
const row = (gross: string, tare: string, marks?: Row['scaleMarks'], was?: Row['scaleWas']): Row =>
  ({ grossWeight: gross, emptyWeight: tare, scaleMarks: marks, scaleWas: was });
const NONE = { grossScaleSource: null, grossScaleValue: null, grossScaleTakeId: null, tareScaleSource: null, tareScaleValue: null, tareScaleTakeId: null };

describe('scaleSourceForSave（第 3 条〔仮番〕保存）', () => {
  it('手打ちだけの行 → 全部 null を明示（更新で旧い出所を残さない）', () => {
    expect(scaleSourceForSave(row('5620', '2380'))).toEqual(NONE);
  });

  it('大秤の印 → TRUCK・値・takeId', () => {
    expect(scaleSourceForSave(row('5620', '2380', { gross: truck(5620, 41), tare: truck(2380) }))).toEqual({
      ...NONE, grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: 41, tareScaleSource: 'TRUCK', tareScaleValue: 2380,
    });
  });

  it('複写の印 → COPY・複写した数', () => {
    expect(scaleSourceForSave(row('6500', '', { gross: { kind: 'copy', value: 6500 } }))).toMatchObject({ grossScaleSource: 'COPY', grossScaleValue: 6500, grossScaleTakeId: null });
  });

  it('手で直した格 → 直す前の読み値（「秤 → 手」）／複写を直した → COPY・値なし', () => {
    expect(scaleSourceForSave(row('5600', '6450', undefined, { gross: 5620, tare: 'copy' }))).toEqual({
      ...NONE, grossScaleSource: 'TRUCK', grossScaleValue: 5620, tareScaleSource: 'COPY',
    });
  });

  it('印が嘘（値が違う・まだ外れていない）なら scaleWas を見る・無ければ何も残さない', () => {
    expect(scaleSourceForSave(row('5600', '', { gross: truck(5620) })).grossScaleSource).toBeNull();
    expect(scaleSourceForSave(row('5600', '', { gross: truck(5620) }, { gross: 5620 })).grossScaleValue).toBe(5620);
  });

  it('小秤の印は大秤の出所にしない', () => {
    expect(scaleSourceForSave(row('12.5', '', { gross: { kind: 'scale', source: 'small', seq: 1, value: 12.5 } })).grossScaleSource).toBeNull();
  });
});

describe('scaleMarksFromSaved（開き直し）', () => {
  it('旧い伝票（列が空）→ 何も足さない', () => {
    expect(scaleMarksFromSaved({}, { grossWeight: '5620', emptyWeight: '2380' })).toEqual({});
  });

  it('格が保存値と同じ → 同じ印・seq は今の読数と重ならない', () => {
    const r = scaleMarksFromSaved({ grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: 41 }, { grossWeight: '5620.0', emptyWeight: '' });
    expect(r).toEqual({ scaleMarks: { gross: { kind: 'scale', source: 'truck', seq: RESTORED_SCALE_SEQ, value: 5620, takeId: 41 } } });
  });

  it('格が保存値と違う → scaleWas（直す前の読み値）', () => {
    expect(scaleMarksFromSaved({ grossScaleSource: 'TRUCK', grossScaleValue: 5620 }, { grossWeight: '5600', emptyWeight: '' }))
      .toEqual({ scaleWas: { gross: 5620 } });
  });

  it('COPY: 同じ数 → 複写の印／違う・値なし → scaleWas copy', () => {
    expect(scaleMarksFromSaved({ tareScaleSource: 'COPY', tareScaleValue: 6500 }, { grossWeight: '', emptyWeight: '6500' }))
      .toEqual({ scaleMarks: { tare: { kind: 'copy', value: 6500 } } });
    expect(scaleMarksFromSaved({ tareScaleSource: 'COPY', tareScaleValue: null }, { grossWeight: '', emptyWeight: '6450' }))
      .toEqual({ scaleWas: { tare: 'copy' } });
  });

  it('格が空 → 何も足さない（空にした格を量ったことにしない）', () => {
    expect(scaleMarksFromSaved({ grossScaleSource: 'TRUCK', grossScaleValue: 5620 }, { grossWeight: '', emptyWeight: '' })).toEqual({});
    expect(scaleMarksFromSaved({ grossScaleSource: 'COPY', grossScaleValue: null }, { grossWeight: '', emptyWeight: '' })).toEqual({});
  });

  it('知らない出所・TRUCK の値なしは無視', () => {
    expect(scaleMarksFromSaved({ grossScaleSource: 'X' as never, grossScaleValue: 5620 }, { grossWeight: '5620', emptyWeight: '' })).toEqual({});
    expect(scaleMarksFromSaved({ grossScaleSource: 'TRUCK', grossScaleValue: null }, { grossWeight: '5620', emptyWeight: '' })).toEqual({});
  });
});

describe('保存 → 開き直しの往復で対比行が同じ答えを出す', () => {
  it('多品目・複写・手直しの混ざった伝票', () => {
    const rows: Row[] = [
      row('8000', '6500', { gross: truck(8000, 1), tare: truck(6500, 2) }),
      row('6500', '2380', { gross: { kind: 'copy', value: 6500 } }, { tare: 2400 }),
    ];
    const back = rows.map((r) => {
      const saved = scaleSourceForSave(r);
      return { grossWeight: r.grossWeight, emptyWeight: r.emptyWeight, ...scaleMarksFromSaved(saved, r) };
    });
    expect(compareScaleWithSlip(back)).toEqual(compareScaleWithSlip(rows));
    expect(compareScaleWithSlip(back)).toEqual({ kind: 'diff', scale: 5600, slip: 5620, diff: 20 });
  });
});

describe('savedScaleTag（取引履歴の明細の小標）', () => {
  const item = (gross: number, tare: number, cols: Record<string, unknown>) => ({ grossWeight: gross, emptyWeight: tare, ...cols });
  it('出所なし（旧い伝票）→ null', () => {
    expect(savedScaleTag(item(5620, 2380, {}))).toBeNull();
  });
  it('両方秤のまま → 秤', () => {
    expect(savedScaleTag(item(5620, 2380, { grossScaleSource: 'TRUCK', grossScaleValue: 5620, tareScaleSource: 'TRUCK', tareScaleValue: 2380 }))?.kind).toBe('scale');
  });
  it('1 格でも直した → 秤→手・元の数と今の数', () => {
    const tag = savedScaleTag(item(5600, 2380, { grossScaleSource: 'TRUCK', grossScaleValue: 5620, tareScaleSource: 'TRUCK', tareScaleValue: 2380 }));
    expect(tag?.kind).toBe('edited');
    expect(tag?.fields[0]).toEqual({ field: 'gross', kind: 'edited', scale: 5620, hand: 5600 });
  });
  it('複写だけ → 複・複写を直した → 秤→手（元の数なし）', () => {
    expect(savedScaleTag(item(6500, 0, { grossScaleSource: 'COPY', grossScaleValue: 6500 }))?.kind).toBe('copy');
    expect(savedScaleTag(item(6450, 0, { grossScaleSource: 'COPY', grossScaleValue: null }))?.fields[0]).toEqual({ field: 'gross', kind: 'edited', scale: null, hand: 6450 });
  });
  it('格が 0（正味の直接入力など）は数えない', () => {
    expect(savedScaleTag(item(0, 0, { grossScaleSource: 'TRUCK', grossScaleValue: 5620 }))).toBeNull();
  });
});

describe('savedScaleTagFace（小標の字と title）', () => {
  const t = (key: keyof typeof jaJP, params?: Record<string, string | number>) =>
    Object.entries(params ?? {}).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), jaJP[key] as string);
  it('秤→手は格ごとに元の数と今の数を書く', () => {
    const tag = savedScaleTag({ grossWeight: 8850, emptyWeight: 2380, grossScaleSource: 'TRUCK', grossScaleValue: 8860, tareScaleSource: 'TRUCK', tareScaleValue: 2380 })!;
    expect(savedScaleTagFace(tag, t)).toEqual({ label: '秤→手', tone: 'muted', title: '総重量: 秤 8,860 → 手 8,850\n皮重: 大秤読入' });
  });
  it('秤のままは青・複写は灰', () => {
    expect(savedScaleTagFace(savedScaleTag({ grossWeight: 5620, emptyWeight: 0, grossScaleSource: 'TRUCK', grossScaleValue: 5620 })!, t))
      .toEqual({ label: '秤', tone: 'scale', title: '総重量: 大秤読入' });
    expect(savedScaleTagFace(savedScaleTag({ grossWeight: 6450, emptyWeight: 0, grossScaleSource: 'COPY', grossScaleValue: null })!, t).title)
      .toBe('総重量: 上の行から複写 → 手 6,450');
  });
});

describe('取り入れ方（C2b・車が降りた後／揺れ中）を開き直し・履歴でも出す', () => {
  const t = (key: keyof typeof jaJP, params?: Record<string, string | number>) =>
    Object.entries(params ?? {}).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), jaJP[key] as string);

  it('開き直し: 直前・揺れは印に mode を持つ。安定・未知・空は持たない（今までの印と同じ）', () => {
    const r = scaleMarksFromSaved({ grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: 41, grossScaleTakeMode: 'JUST_LEFT',
      tareScaleSource: 'TRUCK', tareScaleValue: 2380, tareScaleTakeMode: 'UNSTABLE' }, { grossWeight: '5620', emptyWeight: '2380' });
    expect(r.scaleMarks?.gross).toEqual({ kind: 'scale', source: 'truck', seq: RESTORED_SCALE_SEQ, value: 5620, takeId: 41, mode: 'JUST_LEFT' });
    expect(r.scaleMarks?.tare).toEqual({ kind: 'scale', source: 'truck', seq: RESTORED_SCALE_SEQ, value: 2380, mode: 'UNSTABLE' });
    for (const m of ['STABLE', 'WHATEVER', null, undefined] as const) {
      const s = scaleMarksFromSaved({ grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeMode: m as never }, { grossWeight: '5620', emptyWeight: '' });
      expect(s.scaleMarks?.gross).toEqual({ kind: 'scale', source: 'truck', seq: RESTORED_SCALE_SEQ, value: 5620 });
    }
  });

  it('開き直し: 手で直した格は mode があっても scaleWas だけ（札は「秤→手」で出所を言う）', () => {
    expect(scaleMarksFromSaved({ grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeMode: 'UNSTABLE' }, { grossWeight: '5600', emptyWeight: '' }))
      .toEqual({ scaleWas: { gross: 5620 } });
  });

  it('履歴の小標: 秤の格が全部同じ取り入れ方なら札に出す・title は格ごと', () => {
    const jl = savedScaleTag({ grossWeight: 5620, emptyWeight: 0, grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeMode: 'JUST_LEFT' })!;
    expect(savedScaleTagFace(jl, t)).toEqual({ label: '秤・直前', tone: 'scale', title: '総重量: 直前の安定値（車が降りた後に入力）' });
    const sw = savedScaleTag({ grossWeight: 5620, emptyWeight: 2380, grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeMode: 'UNSTABLE',
      tareScaleSource: 'TRUCK', tareScaleValue: 2380, tareScaleTakeMode: 'UNSTABLE' })!;
    expect(savedScaleTagFace(sw, t).label).toBe('秤・ゆれ中');
  });

  it('履歴の小標: 混ざれば「秤」で title が言い分ける。手で直せば「秤→手」のまま', () => {
    const mixed = savedScaleTag({ grossWeight: 5620, emptyWeight: 2380, grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeMode: 'JUST_LEFT',
      tareScaleSource: 'TRUCK', tareScaleValue: 2380 })!;
    expect(savedScaleTagFace(mixed, t)).toEqual({ label: '秤', tone: 'scale', title: '総重量: 直前の安定値（車が降りた後に入力）\n皮重: 大秤読入' });
    const edited = savedScaleTag({ grossWeight: 5600, emptyWeight: 0, grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeMode: 'UNSTABLE' })!;
    expect(savedScaleTagFace(edited, t).label).toBe('秤→手');
  });

  it('複写の格は mode を持たない（秤の出所だけが取り入れ方を持つ）', () => {
    const tag = savedScaleTag({ grossWeight: 6450, emptyWeight: 0, grossScaleSource: 'COPY', grossScaleValue: 6450, grossScaleTakeMode: 'UNSTABLE' })!;
    expect(tag.fields[0].mode).toBeUndefined();
    expect(savedScaleTagFace(tag, t).label).toBe('複');
  });
});

describe('変異で見つけた抜け（2026-11-18）', () => {
  it('複写の印でも 0 kg は出所にしない', () => {
    expect(scaleSourceForSave(row('0', '', { gross: { kind: 'copy', value: 0 } })).grossScaleSource).toBeNull();
  });
  it('takeId が 0・負なら takeId は残さない（値と出所は残す）', () => {
    for (const takeId of [0, -1]) {
      expect(scaleSourceForSave(row('5620', '', { gross: { kind: 'scale', source: 'truck', seq: 5, value: 5620, takeId } })))
        .toMatchObject({ grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: null });
    }
  });
  it('TRUCK なのに値が無い明細は小標を出さない（「秤 → 手」と言わない）', () => {
    expect(savedScaleTag({ grossWeight: 5620, emptyWeight: 2380, grossScaleSource: 'TRUCK', grossScaleValue: null })).toBeNull();
  });
});
