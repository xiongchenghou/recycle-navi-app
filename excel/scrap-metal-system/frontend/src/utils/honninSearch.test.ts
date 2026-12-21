import { describe, it, expect } from 'vitest';
import {
  actionBlock, autoOpen, buildCriteria, needsPersonFetch, personRows, withPrinted, detailCount, EMPTY_DETAIL, entryFromParams, fileParts, honninEntryPath,
  honninEntryFor, parseBirth, parseDocNo, parsePhone, parsePlate, parseSlipRange, queryKinds, rowTime, searchExcludedParts,
  selectFileName, selectableIds, selectionHint, toggleOne, warekiShort, SEARCH_FILE_MAX,
  type SearchPerson, type SearchResult, type SearchRow,
} from './honninSearch';

const TODAY = new Date(2026, 10, 21);

function row(slipId: number, slipNo: number, reason?: SearchRow['reason']): SearchRow {
  return { rowId: slipId, slipId, slipNo, hasImage: true, amount: 1000, reason };
}

describe('検索箱の読み方', () => {
  it('伝票番号・範囲・電話・生年月日・証明書の番号・氏名を見分ける（先頭が既定）', () => {
    expect(queryKinds('12345', TODAY)[0]).toBe('slipNo');
    expect(queryKinds('10000-15000', TODAY)[0]).toBe('range');
    expect(queryKinds('１００００〜１５０００', TODAY)[0]).toBe('range');
    expect(queryKinds('090-1234-5678', TODAY)[0]).toBe('phone');
    expect(queryKinds('0312345678', TODAY)[0]).toBe('phone');
    expect(queryKinds('S45.3.2', TODAY)[0]).toBe('birth');
    expect(queryKinds('昭和45年3月2日', TODAY)[0]).toBe('birth');
    expect(queryKinds('1970/3/2', TODAY)[0]).toBe('birth');
    expect(queryKinds('123456789012', TODAY)[0]).toBe('docNo');
    expect(queryKinds('見本 太郎', TODAY)).toEqual(['name']);
    expect(queryKinds('   ', TODAY)).toEqual([]);
  });

  it('読み違えたときに選び直せる種類も並べる', () => {
    expect(queryKinds('12345', TODAY)).toEqual(['slipNo', 'docNo']);
    expect(queryKinds('S45.3.2', TODAY)).toContain('name');
  });

  it('生年月日: 和暦の元年・改元・在り得ない日・未来', () => {
    expect(parseBirth('S45.3.2', TODAY)).toBe('1970-03-02');
    expect(parseBirth('h1.1.8', TODAY)).toBe('1989-01-08');
    expect(parseBirth('令和元年5月1日', TODAY)).toBe('2019-05-01');
    expect(parseBirth('19700302', TODAY)).toBe('1970-03-02');
    expect(parseBirth('1970-02-30', TODAY)).toBeNull();
    expect(parseBirth('S65.1.1', TODAY)).toBeNull();
    expect(parseBirth('2030/1/1', TODAY)).toBeNull();
  });

  it('電話は 0 始まり 10〜11 桁だけ・範囲は数字 2 つ・番号は英数字 4 字以上', () => {
    expect(parsePhone('（090）1234-5678')).toBe('09012345678');
    expect(parsePhone('1234567890')).toBeNull();
    expect(parsePhone('090-1234')).toBeNull();
    expect(parseSlipRange('10000 - 15000')).toEqual([10000, 15000]);
    expect(parseSlipRange('10000')).toBeNull();
    expect(parseDocNo('ＡＢ-１２３４')).toBe('AB1234');
    expect(parseDocNo('ABC')).toBeNull();
  });
});

describe('車番・車牌（大王 2026-12-03 問答卡 A）', () => {
  it('1〜4 桁の数字は車番が既定・伝票番号へ選び直せる。5 桁以上は今までどおり伝票番号', () => {
    expect(queryKinds('4753', TODAY)[0]).toBe('plate');
    expect(queryKinds('4753', TODAY)).toContain('slipNo');
    expect(queryKinds('７', TODAY)[0]).toBe('plate');
    expect(queryKinds('12345', TODAY)).toEqual(['slipNo', 'docNo']);
  });

  it('車牌は区切りがあっても無くても・カタカナも読む。かなの無い「地名＋数字」は車牌と読まない', () => {
    expect(parsePlate('相模 502 さ 4753')).toEqual({ region: '相模', cls: '502', kana: 'さ', no: '4753' });
    expect(parsePlate('相模５０２サ47-53')).toEqual({ region: '相模', cls: '502', kana: 'さ', no: '4753' });
    expect(queryKinds('相模 502 さ 4753', TODAY)[0]).toBe('plate');
    expect(parsePlate('杉山4753')).toBeNull();
    expect(parsePlate('相模 4753')).toBeNull();
    expect(queryKinds('杉山 純一', TODAY)).toEqual(['name']);
    // かな 1 字だけは車牌と読まない（名前の頭かもしれない）。詳しい条件の「かな」欄では読む
    expect(queryKinds('さ', TODAY)).toEqual(['name']);
    expect(queryKinds('サ', TODAY)).toEqual(['name']);
    expect(parsePlate('さ', false)).toEqual({ kana: 'さ' });
    expect(parsePlate('相模 502 さ', false)).toEqual({ region: '相模', cls: '502', kana: 'さ' });
    expect(parsePlate('相模', false)).toBeNull();
    expect(parsePlate('4753', false)).toBeNull();
    expect(parsePlate('相模 4753', false)).toBeNull();
    // 仮名を含む地名（PR #1913 指摘）
    expect(parsePlate('なにわ 502 さ 4753')).toEqual({ region: 'なにわ', cls: '502', kana: 'さ', no: '4753' });
    expect(parsePlate('つくば502さ4753')).toEqual({ region: 'つくば', cls: '502', kana: 'さ', no: '4753' });
    expect(parsePlate('袖ケ浦 300 あ 12', true)).toEqual({ region: '袖ヶ浦', cls: '300', kana: 'あ', no: '12' });
    expect(parsePlate('なにわ 502 さ', false)).toEqual({ region: 'なにわ', cls: '502', kana: 'さ' });
  });

  it('車番・車牌の欄へ入る。詳しい条件の車番・車牌詳情とも合わせる', () => {
    expect(buildCriteria('4753', 'plate', EMPTY_DETAIL, TODAY)).toEqual({ criteria: { plateNo: '4753' } });
    expect(buildCriteria('4753', 'slipNo', EMPTY_DETAIL, TODAY)).toEqual({ criteria: { noFrom: 4753, noTo: 4753 } });
    expect(buildCriteria('相模 502 さ 4753', 'plate', EMPTY_DETAIL, TODAY)).toEqual(
      { criteria: { plateNo: '4753', plateRegion: '相模', plateClass: '502', plateKana: 'さ' } });
    expect(buildCriteria('', null, { ...EMPTY_DETAIL, plateNo: '4753', plate: '相模 502 さ' }, TODAY)).toEqual(
      { criteria: { plateNo: '4753', plateRegion: '相模', plateClass: '502', plateKana: 'さ' } });
    expect(buildCriteria('', null, { ...EMPTY_DETAIL, plateNo: '12345' }, TODAY)).toEqual({ problem: 'badPlate' });
    expect(buildCriteria('', null, { ...EMPTY_DETAIL, plate: '相模' }, TODAY)).toEqual({ problem: 'badPlate' });
    expect(detailCount({ ...EMPTY_DETAIL, plateNo: '4753', plate: '相模 502 さ' })).toBe(2);
  });
});

describe('後端へ送る条件', () => {
  it('検索箱の読み方どおりの欄へ入る', () => {
    expect(buildCriteria('10000-15000', 'range', EMPTY_DETAIL, TODAY)).toEqual({ criteria: { noFrom: 10000, noTo: 15000 } });
    expect(buildCriteria('12345', 'slipNo', EMPTY_DETAIL, TODAY)).toEqual({ criteria: { noFrom: 12345, noTo: 12345 } });
    expect(buildCriteria('12345', 'docNo', EMPTY_DETAIL, TODAY)).toEqual({ criteria: { docNo: '12345' } });
    expect(buildCriteria('S45.3.2', 'birth', EMPTY_DETAIL, TODAY)).toEqual({ criteria: { birth: '1970-03-02' } });
    expect(buildCriteria(' 見本 太郎 ', 'name', EMPTY_DETAIL, TODAY)).toEqual({ criteria: { name: '見本 太郎' } });
  });

  it('詳しい条件と合わせる。同じ欄は詳しい条件が勝つ', () => {
    const d = { ...EMPTY_DETAIL, name: '見本', from: '2026-10-01', to: '2026-10-31', printed: 'NEVER' as const };
    expect(buildCriteria('別人', 'name', d, TODAY)).toEqual({
      criteria: { from: '2026-10-01', to: '2026-10-31', name: '見本', printed: 'NEVER' },
    });
    expect(buildCriteria('090-1111-2222', 'phone', { ...EMPTY_DETAIL, phone: '03-1234-5678' }, TODAY))
      .toEqual({ criteria: { phone: '0312345678' } });
    expect(buildCriteria('10-20', 'range', { ...EMPTY_DETAIL, noFrom: '5' }, TODAY))
      .toEqual({ criteria: { noFrom: 5 } });
  });

  it('空・絞るだけ・読めない値は送らない', () => {
    expect(buildCriteria('', null, EMPTY_DETAIL, TODAY)).toEqual({ problem: 'empty' });
    expect(buildCriteria('', null, { ...EMPTY_DETAIL, printed: 'NEVER', noImage: true }, TODAY)).toEqual({ problem: 'filterOnly' });
    expect(buildCriteria('15000-10000', 'range', EMPTY_DETAIL, TODAY)).toEqual({ problem: 'badRange' });
    expect(buildCriteria('', null, { ...EMPTY_DETAIL, phone: '123' }, TODAY)).toEqual({ problem: 'badPhone' });
    expect(buildCriteria('', null, { ...EMPTY_DETAIL, birth: 'S99.1.1' }, TODAY)).toEqual({ problem: 'badBirth' });
    expect(buildCriteria('', null, { ...EMPTY_DETAIL, from: '2026-10-31', to: '2026-10-01' }, TODAY)).toEqual({ problem: 'dateOrder' });
  });

  it('会社の種類だけ（後端の比較用の鍵が空になる名前）は送らない。名前が付いていれば送る', () => {
    for (const only of ['株式会社', '㈱', '（株）', '(有)', '有限会社 株式会社', '・', '株式会社　・']) {
      expect(buildCriteria(only, 'name', EMPTY_DETAIL, TODAY), only).toEqual({ problem: 'badName' });
      expect(buildCriteria('', null, { ...EMPTY_DETAIL, name: only }, TODAY), only).toEqual({ problem: 'badName' });
    }
    for (const ok of ['株式会社 見本', '見本(株)', '株式 会社', '合同会社', '見']) {
      expect(buildCriteria(ok, 'name', EMPTY_DETAIL, TODAY), ok).toEqual({ criteria: { name: ok } });
    }
    // 詳しい条件の氏名が勝つので、箱の「株式会社」は使われない
    expect(buildCriteria('株式会社', 'name', { ...EMPTY_DETAIL, name: '見本' }, TODAY)).toEqual({ criteria: { name: '見本' } });
  });

  it('詳しい条件の件数', () => {
    expect(detailCount(EMPTY_DETAIL)).toBe(0);
    expect(detailCount({ ...EMPTY_DETAIL, from: '2026-10-01', noImage: true })).toBe(2);
  });
});

describe('選ぶ', () => {
  const rows = [row(1, 300), row(2, 100, 'VOID'), row(3, 200), row(4, 50, 'TEST')];

  it('出せない行は勾が入らない・全部選ぶも出せる行だけ', () => {
    expect(selectableIds(rows)).toEqual([1, 3]);
    expect([...toggleOne(new Set(), rows[1])]).toEqual([]);
    expect([...toggleOne(new Set(), rows[0])]).toEqual([1]);
    expect([...toggleOne(new Set([1]), rows[0])]).toEqual([]);
  });

  it('伝票番号順に 60 件ずつ分ける', () => {
    const many = Array.from({ length: 125 }, (_, i) => row(i + 1, 1000 - i));
    const parts = fileParts(many, new Set(many.map(r => r.slipId as number)));
    expect(parts.map(p => p.length)).toEqual([SEARCH_FILE_MAX, SEARCH_FILE_MAX, 5]);
    expect(parts[0][0]).toBe(125); // 番号のいちばん小さい伝票（No.876）から
    expect(fileParts(rows, new Set([1, 2, 3]))).toEqual([[3, 1]]);
  });

  it('押せない理由', () => {
    expect(actionBlock({ selected: 0, running: false, print: false })).toBe('none');
    expect(actionBlock({ selected: 3, running: true, print: false })).toBe('running');
    expect(actionBlock({ selected: 61, running: false, print: true })).toBe('printTooMany');
    expect(actionBlock({ selected: 61, running: false, print: false })).toBeNull();
    expect(actionBlock({ selected: 60, running: false, print: true })).toBeNull();
  });
});

describe('表示と入口', () => {
  it('和暦の頭文字は改元日で切り替わる', () => {
    expect(warekiShort('1970-03-02')).toBe('S45.3.2');
    expect(warekiShort('1989-01-07')).toBe('S64.1.7');
    expect(warekiShort('1989-01-08')).toBe('H1.1.8');
    expect(warekiShort('2019-05-01')).toBe('R1.5.1');
    expect(warekiShort(undefined)).toBe('');
  });

  it('日時・除外の内訳・ファイル名', () => {
    expect(rowTime({ transactedAt: '2026-11-02T17:40:12' })).toBe('2026/11/02 17:40');
    expect(rowTime({ transactedOn: '2026-11-02' })).toBe('2026/11/02');
    expect(searchExcludedParts({ test: 1, deleted: 0, voided: 2, sale: 0, unprinted: 3 }))
      .toEqual([{ kind: 'voided', count: 2 }, { kind: 'unprinted', count: 3 }, { kind: 'test', count: 1 }]);
    expect(selectFileName([300, 100, 200], 1, 1, 'PDF')).toBe('本人確認書_No.100-300_3件.pdf');
    expect(selectFileName([1, 2], 2, 3, 'ZIP')).toBe('本人確認書_No.1-2_2件_2of3.zip');
  });

  it('入口の URL を読み書きする（読めない値は無視）', () => {
    expect(entryFromParams(new URLSearchParams('honninSlip=100123'))).toEqual({ slipNo: 100123 });
    expect(entryFromParams(new URLSearchParams('honninCustomer=42'))).toEqual({ customerId: 42 });
    expect(entryFromParams(new URLSearchParams('honninSlip=abc'))).toBeNull();
    expect(entryFromParams(new URLSearchParams(''))).toBeNull();
    expect(honninEntryPath({ slipNo: 100123 })).toBe('/legal-ledger?honninSlip=100123');
    expect(honninEntryPath({ customerId: 42 })).toBe('/legal-ledger?honninCustomer=42');
  });

  it('入口の釦は管理者だけ・番号／id が無ければ出さない', () => {
    expect(honninEntryFor('ADMIN', { slipNo: 100123 })).toEqual({ slipNo: 100123 });
    expect(honninEntryFor('ADMIN', { customerId: 42 })).toEqual({ customerId: 42 });
    expect(honninEntryFor('OPERATOR', { slipNo: 100123 })).toBeNull();
    expect(honninEntryFor(null, { customerId: 42 })).toBeNull();
    expect(honninEntryFor('ADMIN', { slipNo: null })).toBeNull();
    expect(honninEntryFor('ADMIN', { customerId: 0 })).toBeNull();
  });
});

describe('釦の下の 1 行', () => {
  it('分けるとき・多すぎるとき・動いているときは黙る', () => {
    expect(selectionHint({ selected: 61, parts: 2, running: false })).toEqual({ kind: 'split', parts: 2 });
    expect(selectionHint({ selected: 30, parts: 1, running: false })).toBeNull();
    expect(selectionHint({ selected: 60 * 200 + 1, parts: 201, running: false })).toEqual({ kind: 'tooManyParts' });
    expect(selectionHint({ selected: 61, parts: 2, running: true })).toBeNull();
    expect(selectionHint({ selected: 0, parts: 0, running: false })).toBeNull();
  });
});

describe('Codex 指摘（#1803）', () => {
  it('伝票を完全に消した行（slipId が null）は勾が入らず、表の key は台帳の行 id で重ならない', () => {
    const gone: SearchRow = { rowId: 99, slipId: null, slipNo: 10020, hasImage: true, amount: 1000, reason: 'DELETED' };
    const ok = row(1, 100);
    expect(selectableIds([gone, ok])).toEqual([1]);
    expect(toggleOne(new Set(), gone).size).toBe(0);
    expect(fileParts([gone, ok], new Set([1]))).toEqual([[1]]);
  });

});

describe('人を選んだときに出す伝票（別人を混ぜない）', () => {
  const r = (id: number, more: Partial<SearchRow> = {}): SearchRow => ({
    rowId: id, slipId: id, slipNo: 900000 + id, transactedAt: `2026-11-0${id}T10:00:00`, name: '架空', hasImage: true, amount: 100, personKey: 'P1', ...more });
  const p = (more: Partial<SearchPerson> = {}): SearchPerson =>
    ({ key: 'P1', name: '架空', count: 2, matched: 2, slipIds: [1, 2], otherPlates: 0, corporate: false, ...more });
  const result = (more: Partial<SearchResult> = {}): SearchResult => ({
    rows: [r(1), r(2)], total: 2, eligible: 2, truncated: false, people: [p()], peopleOmitted: false, fields: [],
    excluded: { voided: 0, sale: 0, unprinted: 0, test: 0, deleted: 0 }, ...more }) as SearchResult;

  it('同じ名前の別人の伝票は入れず、出せない分は同じ人の札の物だけを添える。新しい順', () => {
    const base = [r(1), r(2), r(3, { personKey: 'P9' }), r(4, { reason: 'VOID' }), r(5, { reason: 'VOID', personKey: 'P9' })];
    expect(personRows(base, p()).map(x => x.rowId)).toEqual([4, 2, 1]);
  });

  it('探した条件に当たらなかった伝票が在れば取り寄せ、取り寄せた分からも本人の id だけを出す', () => {
    expect(needsPersonFetch([r(1), r(2)], p())).toBe(false);
    expect(needsPersonFetch([r(1)], p())).toBe(true);
    expect(personRows([r(1)], p(), [r(1), r(2), r(3)]).map(x => x.rowId)).toEqual([2, 1]);
  });

  it('伝票番号 1 つ → その人を開くが、勾は探した 1 枚だけ', () => {
    expect(autoOpen({ noFrom: 900001, noTo: 900001 }, result({ rows: [r(1)] }))?.selected).toEqual([1]);
  });

  it('人の条件だけ → その人の全部。期間などで絞った・2 人以上・途中で切れた → 開かない', () => {
    expect(autoOpen({ name: '架空' }, result())?.selected).toEqual([1, 2]);
    expect(autoOpen({ name: '架空', from: '2026-11-01' }, result())).toBeNull();
    expect(autoOpen({ noFrom: 900001, noTo: 900009 }, result())).toBeNull();
    expect(autoOpen({ name: '架空' }, result({ people: [p(), p({ key: 'P9', slipIds: [3] })] }))).toBeNull();
    expect(autoOpen({ name: '架空' }, result({ truncated: true }))).toBeNull();
  });

  it('落とした記録だけを新しくし、人の札は元のまま', () => {
    const [x] = withPrinted([r(1)], [r(1, { lastPrintedAt: '2026-12-01T01:00:00', lastPrintedBy: '架空 操作員', personKey: 'P9' })]);
    expect(x.lastPrintedAt).toBe('2026-12-01T01:00:00');
    expect(x.personKey).toBe('P1');
  });
});
