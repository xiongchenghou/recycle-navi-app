import { describe, it, expect } from 'vitest';
import {
  PLATE_SLOT_GHOST,
  readPlateRegion,
  platePatch,
  isPlateSlotFilled,
  shouldShowPlateGhost,
  plateRegionUpdate,
  plateAsSearched,
} from './plateFace';

describe('isPlateSlotFilled — 何を「入っている」と見なすか', () => {
  it('値があれば true', () => {
    expect(isPlateSlotFilled('300')).toBe(true);
    expect(isPlateSlotFilled('相模')).toBe(true);
  });

  it('undefined / null / 空文字は false', () => {
    expect(isPlateSlotFilled(undefined)).toBe(false);
    expect(isPlateSlotFilled(null)).toBe(false);
    expect(isPlateSlotFilled('')).toBe(false);
  });

  // VBA 経路のデータは全角空白が混ざる。空白だけの値を「入っている」と数えると
  // 空のナンバーが埋まって見え、直す口が消える
  it('半角・全角の空白だけなら false', () => {
    expect(isPlateSlotFilled('   ')).toBe(false);
    expect(isPlateSlotFilled('　')).toBe(false);
    expect(isPlateSlotFilled(' 　 ')).toBe(false);
  });

  it('前後に空白があっても中身があれば true', () => {
    expect(isPlateSlotFilled(' 300 ')).toBe(true);
  });
});

describe('shouldShowPlateGhost — 点線を出す条件', () => {
  it('編集できて空 → 出す', () => {
    expect(shouldShowPlateGhost(true, '')).toBe(true);
    expect(shouldShowPlateGhost(true, undefined)).toBe(true);
  });

  it('編集できて値がある → 出さない（枠が消えてナンバーの面だけ残る）', () => {
    expect(shouldShowPlateGhost(true, '300')).toBe(false);
  });

  // 出納帳の詳細は読むだけ。押せないのに「入りますよ」と誘ってはいけない
  it('読み取り専用なら空でも出さない', () => {
    expect(shouldShowPlateGhost(false, '')).toBe(false);
    expect(shouldShowPlateGhost(false, undefined)).toBe(false);
  });
});

describe('PLATE_SLOT_GHOST — 空欄が名乗る内容', () => {
  it('4 つの枠すべてに例示がある', () => {
    expect(Object.keys(PLATE_SLOT_GHOST).sort()).toEqual(
      ['plateClass', 'plateKana', 'plateNo', 'region'].sort()
    );
  });

  // 大王の指摘そのもの: 「100 200 300 の機能が無い」= 何が入る枠か名乗っていなかった。
  // ここを「—」に戻したら元の不具合に戻る
  it('分類番号の例示は具体的な番号（「—」のような無情報ではない）', () => {
    expect(PLATE_SLOT_GHOST.plateClass).toBe('100');
  });

  it('どの例示も「—」ではない', () => {
    for (const [slot, hint] of Object.entries(PLATE_SLOT_GHOST)) {
      expect(hint, `${slot} の例示`).not.toBe('—');
      expect(hint.length, `${slot} の例示`).toBeGreaterThan(0);
    }
  });
});

describe('plateRegionUpdate — 地名は 2 列へ同じ値を書く', () => {
  // 読みは plateRegion 優先・書きは region だけ、が「保存しました」と言いながら
  // 表示が古いままになる原因だった（本番ミラーで 77 人が該当）
  it('region と plateRegion の両方を返す', () => {
    expect(plateRegionUpdate('横浜')).toEqual({ region: '横浜', plateRegion: '横浜' });
  });

  it('2 列は必ず同じ値（片方だけ更新すると割れる）', () => {
    const p = plateRegionUpdate('相模');
    expect(p.region).toBe(p.plateRegion);
  });

  it('クリア（空文字）も両方へ伝わる — 片方に古い地名が残らない', () => {
    expect(plateRegionUpdate('')).toEqual({ region: '', plateRegion: '' });
  });

  it('前後の空白は落とす', () => {
    expect(plateRegionUpdate('  湘南 ')).toEqual({ region: '湘南', plateRegion: '湘南' });
  });
});

describe('readPlateRegion — 種を作る側と読む側を一本にする', () => {
  it('plate_region を優先する（表示している 5 画面と同じ順）', () => {
    expect(readPlateRegion({ region: '横浜', plateRegion: '相模' })).toBe('相模');
  });

  it('plate_region が空なら region', () => {
    expect(readPlateRegion({ region: '横浜', plateRegion: '' })).toBe('横浜');
    expect(readPlateRegion({ region: '横浜' })).toBe('横浜');
  });

  it('どちらも無ければ空', () => {
    expect(readPlateRegion({})).toBe('');
    expect(readPlateRegion(null)).toBe('');
    expect(readPlateRegion(undefined)).toBe('');
  });
});

// ここが本体。2026-08-15 の査読で見つかった欠陥そのものを固定する。
// 「読み口と違う列から種を作り、保存で 2 列とも書く」と地名が消える。
describe('種 → 保存 の往復で地名が消えないこと', () => {
  it.each([
    ['伝票入力から登録された顧客（region 空・plate_region に地名）', { region: '', plateRegion: '相模' }, '相模'],
    ['顧客管理から登録された顧客（region に地名・plate_region 空）', { region: '湘南', plateRegion: '' }, '湘南'],
    ['両方に同じ地名', { region: '横浜', plateRegion: '横浜' }, '横浜'],
  ])('%s — 地名に触れずに保存しても残る', (_name, customer, expected) => {
    // 画面が種を作り、ユーザーは地名を触らず、そのまま保存する経路
    const written = plateRegionUpdate(readPlateRegion(customer));
    expect(written.region).toBe(expected);
    expect(written.plateRegion).toBe(expected);
  });

  it('もともと地名が無い顧客は空のまま（勝手に埋めない）', () => {
    expect(plateRegionUpdate(readPlateRegion({ region: '', plateRegion: '' }))).toEqual({
      region: '',
      plateRegion: '',
    });
  });
});

// 実測 2026-08-15: かなの「✕ クリア」も分類番号の全消しも、画面は消えて
// 「保存しました」が出るのに DB は変わらず、開き直すと値が戻ってきた。
// 原因は空文字を undefined に落として JSON.stringify に鍵ごと捨てさせていたこと。
describe('platePatch — 「消す」が本当に後端まで届くこと', () => {
  it.each(['plateClass', 'plateKana', 'plateNo'] as const)(
    '%s を空にする patch は、鍵を持ったまま空文字を載せる',
    (field) => {
      const patch = platePatch(field, '');
      expect(Object.keys(patch)).toEqual([field]);
      expect(patch[field]).toBe('');
      // JSON 化しても鍵が消えないこと（undefined だとここで落ちる）
      expect(JSON.parse(JSON.stringify(patch))).toEqual({ [field]: '' });
    }
  );

  it.each(['plateClass', 'plateKana', 'plateNo'] as const)('%s の値は素通し', (field) => {
    expect(platePatch(field, '300')).toEqual({ [field]: '300' });
  });

  it('地名だけは 2 列。クリアも 2 列とも空になる', () => {
    expect(platePatch('region', '横浜')).toEqual({ region: '横浜', plateRegion: '横浜' });
    expect(JSON.parse(JSON.stringify(platePatch('region', '')))).toEqual({
      region: '',
      plateRegion: '',
    });
  });
});

describe('plateAsSearched — 車号で探したら、探した車号だけを見せる（大王 2026-11-04）', () => {
  const archive = { plateNo: '4298', region: '横浜', plateRegion: '横浜', plateClass: '300', plateKana: 'さ' };

  it('伝票で当たった客: 探した車号とその車の詳細', () => {
    const shown = plateAsSearched({ ...archive, slipPlateNo: '2026', slipPlateRegion: '湘南', slipPlateClass: '100', slipPlateKana: 'あ' });
    expect(shown).toMatchObject({ plateNo: '2026', plateRegion: '湘南', plateClass: '100', plateKana: 'あ' });
  });

  it('合併前の档案の車号で当たった客: 探した車号だけ。別の車の詳細を流用しない', () => {
    const shown = plateAsSearched({ ...archive, slipPlateNo: '31' });
    expect(shown.plateNo).toBe('31');
    expect(readPlateRegion(shown)).toBe('');
    expect(shown.plateClass).toBe('');
    expect(shown.plateKana).toBe('');
  });

  it('档案と同じ車号・車号で探していない客は档案のまま', () => {
    const same = { ...archive, slipPlateNo: '4298', slipPlateRegion: '湘南' };
    expect(plateAsSearched(same)).toBe(same);
    expect(plateAsSearched(archive)).toBe(archive);
  });
});
