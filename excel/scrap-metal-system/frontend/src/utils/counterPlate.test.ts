import { describe, it, expect } from 'vitest';
import {
  COUNTER_PLATE_SLOTS,
  counterPlateDenyFace,
  counterPlateKey,
  counterPlateRowFace,
  fitProfileRows,
  DETAILS_PAD_MAX,
  DETAILS_PAD_MIN,
  PROFILE_EDIT_H_MIN,
  PROFILE_EDIT_H_ROOMY,
} from './counterFlow';
import {
  parseCounterDeclaredPlate,
  planPlateMasterWrite,
  plateWriteFailureKind,
} from './counterPlateReturn';

/**
 * お車のナンバー（4 行目・裁定 71-1・2026-09-18）の判断。
 *
 * <p>🔴 この画面には描画テストが（ほとんど）無いので、判断は純関数に出して
 * <b>ここで落ちるようにしておく</b>のが唯一の守り方。</p>
 */

describe('4 行目が見せるもの', () => {
  it('四項そろえば 4 つとも値、欠けた枠は空文字（例示の値を入れない）', () => {
    const f = counterPlateRowFace({ region: '相模', plateClass: '300', kana: 'さ', plateNo: '8888' });
    expect(f.segments.map((s) => s.value)).toEqual(['相模', '300', 'さ', '8888']);
    expect(f.segments.every((s) => s.filled)).toBe(true);
    expect(f.complete).toBe(true);
    expect(f.actionKey).toBe('edit');
  });

  it('🔴 空枠に例示の値を入れない（実在のナンバーに見える）', () => {
    const f = counterPlateRowFace({ plateNo: '1234' });
    const empties = f.segments.filter((s) => !s.filled);
    expect(empties.length).toBe(3);
    expect(empties.every((s) => s.value === '')).toBe(true);
  });

  it('尾号だけは客が触れない（PC から来る）', () => {
    const f = counterPlateRowFace({ plateNo: '1234' });
    expect(f.segments.find((s) => s.slot === 'plateNo')!.editable).toBe(false);
    expect(f.segments.filter((s) => s.editable).length).toBe(COUNTER_PLATE_SLOTS.length);
  });

  it('埋まっている数は「客が埋められる 3 枠」だけを数える（尾号を混ぜない）', () => {
    expect(counterPlateRowFace({ plateNo: '1234' }).filledCount).toBe(0);
    expect(counterPlateRowFace({ region: '横浜', plateNo: '1234' }).filledCount).toBe(1);
    expect(counterPlateRowFace({ region: '横浜', plateClass: '300', kana: 'あ' }).filledCount).toBe(3);
  });

  it('前後の空白は値ではない', () => {
    const f = counterPlateRowFace({ region: '  ', plateClass: ' 300 ', kana: null });
    expect(f.segments[0]!.filled).toBe(false);
    expect(f.segments[1]!.value).toBe('300');
    expect(f.filledCount).toBe(1);
  });

  it('🔴 必須の赤札は出さない（裁定 39-3・他の 3 行とは違う）', () => {
    expect(counterPlateRowFace({}).showRequired).toBe(false);
    expect(counterPlateRowFace({ region: '相模', plateClass: '300', kana: 'さ' }).showRequired).toBe(false);
  });

  it('🔴 入口の釦を青で塗らない（画面の青は進む釦ひとつ）', () => {
    // 空でも埋まっていても false。空のとき true にすると、
    // 氏名住所電話が揃って進む釦が青い状態で<b>青が 2 つ</b>になる
    expect(counterPlateRowFace({}).emphasizeAction).toBe(false);
    expect(counterPlateRowFace({ region: '相模' }).emphasizeAction).toBe(false);
  });

  it('一項でも欠けていれば「入力する」', () => {
    expect(counterPlateRowFace({ region: '相模', plateClass: '300' }).actionKey).toBe('enter');
  });
});

/*
 * ⚠️ 第 3・第 4 引数（帯の高さ・値の実高）は<b>この describe では 0 と空</b>でよい ——
 * ここが見ているのは「行数に対して余白と釦がどう詰まるか」で、帯も折り返しも関係しない。
 * 値が折り返す側（住所 2 行で釦より高くなる）は `counterFlow.test.ts` の
 * 「釦より高い値（2 行に折れた住所 90px）を勘定に入れる」が押さえている（便6 段6）。
 */
describe('一屏契約: 4 行になっても本文 20px・釦 56px を割らない', () => {
  it('🔴 1024×768 の実測 322px に 4 行が入る —— 釦は 64px のまま（56 の下限に触れない）', () => {
    const fit = fitProfileRows(322, 4, 0, []);
    expect(fit.fits).toBe(true);
    expect(fit.shortfallPx).toBe(0);
    expect(fit.editH).toBe(PROFILE_EDIT_H_ROOMY);       // 64。詰まるのは余白のほうが先
    expect(fit.padY).toBeLessThan(DETAILS_PAD_MAX);      // 12 から詰まっている
    expect(fit.padY).toBeGreaterThanOrEqual(DETAILS_PAD_MIN);
    // 実際に収まる高さか（行高 = 釦 + 余白×2 + 罫 1）
    expect(4 * (fit.editH + fit.padY * 2 + 1)).toBeLessThanOrEqual(322);
  });

  it('🔴 釦は何があっても 56px を割らない（裁定 5-4）', () => {
    for (const h of [322, 280, 244, 200, 120, 60]) {
      const fit = fitProfileRows(h, 4, 0, []);
      expect(fit.editH).toBeGreaterThanOrEqual(PROFILE_EDIT_H_MIN);
    }
  });

  it('🔴 入り切らない便は黙って縮めず、足りない px を言う', () => {
    const tight = fitProfileRows(200, 4, 0, []);
    expect(tight.fits).toBe(false);
    expect(tight.shortfallPx).toBeGreaterThan(0);
    expect(tight.editH).toBe(PROFILE_EDIT_H_MIN);        // 下限で止まっている
  });

  it('4 行の限界は 244px（これを下回ると溢れる）', () => {
    expect(fitProfileRows(244, 4, 0, []).fits).toBe(true);
    expect(fitProfileRows(243, 4, 0, []).fits).toBe(false);
  });

  it('3 行のときの挙動は変わっていない（既存の便を壊していない）', () => {
    const three = fitProfileRows(322, 3, 0, []);
    expect(three.fits).toBe(true);
    expect(three.padY).toBe(DETAILS_PAD_MAX);
    expect(three.editH).toBe(PROFILE_EDIT_H_ROOMY);
  });
});

describe('客が直した値を PC が受け取る（便 ④）', () => {
  const sub = (declared: Record<string, unknown>) => JSON.stringify({ identityConfirmed: true, declared });

  it('3 鍵を取り出す', () => {
    expect(parseCounterDeclaredPlate(sub({ plateRegion: '相模', plateClass: '300', plateKana: 'さ' })))
      .toEqual({ region: '相模', plateClass: '300', kana: 'さ' });
  });

  it('触っていない枠は鍵ごと来ない', () => {
    expect(parseCounterDeclaredPlate(sub({ plateKana: 'あ' }))).toEqual({ kana: 'あ' });
  });

  it('🔴 壊れた JSON で落ちない（客が署名まで終えたのに操作員の画面が白くなる形を作らない）', () => {
    expect(parseCounterDeclaredPlate('{壊れている')).toBeNull();
    expect(parseCounterDeclaredPlate('null')).toBeNull();
    expect(parseCounterDeclaredPlate('[1,2]')).toBeNull();
    expect(parseCounterDeclaredPlate('')).toBeNull();
    expect(parseCounterDeclaredPlate(undefined)).toBeNull();
    expect(parseCounterDeclaredPlate(sub({}))).toBeNull();
    expect(parseCounterDeclaredPlate(JSON.stringify({ declared: 'ただの文字列' }))).toBeNull();
  });

  it('⚠️ 知らない鍵は拾わない（主档へ書きに行くのはこの 3 つだけ）', () => {
    const got = parseCounterDeclaredPlate(sub({ plateRegion: '相模', address: '神奈川県…', phone: '090' }));
    expect(got).toEqual({ region: '相模' });
    expect(JSON.stringify(got)).not.toContain('神奈川');
  });

  it('同じ値なら書きに行かない（無駄な楽観ロックの往復と監査行を作らない）', () => {
    const declared = { region: '相模', plateClass: '300', kana: 'さ' };
    expect(planPlateMasterWrite(declared, { region: '相模', plateClass: '300', kana: 'さ' })).toBeNull();
  });

  it('変わった枠だけを書きに行く', () => {
    const plan = planPlateMasterWrite(
      { region: '相模', plateClass: '500' },
      { region: '相模', plateClass: '300', kana: 'さ' }
    );
    expect(plan).not.toBeNull();
    expect(plan!.changed).toEqual({ plateClass: '500' });
    expect(plan!.next).toEqual({ plateRegion: undefined, plateClass: '500', plateKana: undefined });
  });

  it('楽観ロックには「こちらが見ていた値」を載せる', () => {
    const plan = planPlateMasterWrite({ kana: 'あ' }, { region: '横浜', plateClass: '300', kana: '' });
    expect(plan!.expected).toEqual({
      expectedPlateRegion: '横浜', expectedPlateClass: '300', expectedPlateKana: '',
    });
  });

  it('🔴 客の往復で主档の値が消えることは無い（空文字を送らない）', () => {
    // 客は「消す」道を持たない（面板に消す釦は無く、選び直すことしか出来ない）
    const plan = planPlateMasterWrite({ region: '相模' }, { region: '横浜', plateClass: '300', kana: 'さ' });
    expect(Object.values(plan!.next).filter((v) => v === '')).toEqual([]);
  });

  it('何も返って来なければ何もしない', () => {
    expect(planPlateMasterWrite(null, { region: '横浜' })).toBeNull();
  });

  it('🔴 409 は「他人と同じ四項になった」= 操作員の待办へ（印刷は止めない）', () => {
    expect(plateWriteFailureKind(409)).toBe('conflict');
    expect(plateWriteFailureKind(500)).toBe('other');
    expect(plateWriteFailureKind(undefined)).toBe('other');
  });
});

describe('「これは私の車ではありません」の出し分け（大王 2026-10-18: 車号・ナンバーは係員だけ）', () => {
  const pc = { region: '相模', plateClass: '300', kana: 'さ', plateNo: '8276' };
  it('4 枠とも空なら何も出さない（否定する物が無い）', () => {
    expect(counterPlateDenyFace({}, null)).toBe('none');
    expect(counterPlateDenyFace({ region: ' ', plateNo: '' }, null)).toBe('none');
  });
  it('どれか 1 枠でもあれば釦、押したナンバーのままなら「係員をお呼びください」', () => {
    expect(counterPlateDenyFace({ plateNo: '1234' }, null)).toBe('offer');
    expect(counterPlateDenyFace(pc, counterPlateKey(pc))).toBe('callStaff');
  });
  it('🔴 係員がナンバーを直したら案内は外れ、釦に戻る（effect で消さない）', () => {
    expect(counterPlateDenyFace({ ...pc, plateNo: '1234' }, counterPlateKey(pc))).toBe('offer');
  });
});
