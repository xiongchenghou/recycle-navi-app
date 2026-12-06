import { describe, it, expect } from 'vitest';
import type { FillFieldView } from '../api/idDocumentFill';
import {
  buildFillRequest, canSaveFill, editError, hasNothingToFill, initialFillState, isFillDirty, partitionFill,
  setEdit, takenFields, toggleBlankAll, toggleConsent, toggleTick,
} from './idDocumentFill';

const views: FillFieldView[] = [
  { field: 'name', current: '鈴木', fromDocument: '鈴木 一郎', state: 'DIFF' },
  { field: 'address', current: '埼玉県川口市本町 4-5', fromDocument: '埼玉県川口市本町4丁目5番6号', state: 'DIFF' },
  { field: 'birthDate', current: null, fromDocument: '1980-04-12', state: 'BLANK_FILL' },
  { field: 'idDocumentNo', current: null, fromDocument: '123456789000', state: 'BLANK_FILL' },
];

describe('証明書補全（E）の画面状態', () => {
  it('最初は何も採らない・同意も無い → 保存できない', () => {
    const s = initialFillState();
    expect(takenFields(views, s)).toEqual([]);
    expect(canSaveFill(views, s)).toBe(false);
    expect(isFillDirty(s)).toBe(false);
  });

  it('空欄は「まとめて補う」で全部採る・もう一度押すと撤回。違う項目は勾選したものだけ', () => {
    let s = toggleBlankAll(initialFillState());
    expect(takenFields(views, s)).toEqual(['birthDate', 'idDocumentNo']);
    s = toggleTick(s, 'name');
    expect(takenFields(views, s)).toEqual(['name', 'birthDate', 'idDocumentNo']);
    s = toggleBlankAll(s);
    expect(takenFields(views, s)).toEqual(['name']);
  });

  it('同意が無ければ保存できない（同意だけでも、採る項目が無ければ保存できない）', () => {
    let s = toggleTick(initialFillState(), 'address');
    expect(canSaveFill(views, s)).toBe(false);
    s = toggleConsent(s);
    expect(canSaveFill(views, s)).toBe(true);
    expect(canSaveFill(views, toggleConsent(initialFillState()))).toBe(false);
  });

  it('勾選を外すと、その項目で直した値も捨てる。直した値は採る項目にだけ載る', () => {
    let s = toggleTick(initialFillState(), 'name');
    s = setEdit(s, 'name', '鈴木 一朗');
    let req = buildFillRequest(views, toggleConsent(s));
    expect(req.name).toEqual({ take: true, value: '鈴木 一朗' });
    expect(req.address).toEqual({ take: false, value: null });
    expect(req.customerConsent).toBe(true);
    s = toggleTick(s, 'name');
    expect(s.edits).toEqual({});
    req = buildFillRequest(views, s);
    expect(req.name).toEqual({ take: false, value: null });
  });

  it('送るのは開いたときの値（楽観ロック用）と採る項目。直していなければ値は null＝後端が証明書から読む', () => {
    const s = toggleConsent(toggleBlankAll(toggleTick(initialFillState(), 'address')));
    const req = buildFillRequest(views, s);
    expect(req).toMatchObject({
      expectedName: '鈴木', expectedAddress: '埼玉県川口市本町 4-5', expectedBirthDate: null, expectedDocNo: null,
      address: { take: true, value: null }, birthDate: { take: true, value: null }, docNo: { take: true, value: null },
    });
  });

  it('直した値が空・形違いなら保存できない', () => {
    let s = toggleConsent(toggleTick(initialFillState(), 'name'));
    s = setEdit(s, 'name', '  ');
    expect(canSaveFill(views, s)).toBe(false);
    s = setEdit(s, 'name', '鈴木 一朗');
    expect(canSaveFill(views, s)).toBe(true);
    expect(editError('birthDate', '1980/04/12')).toBe('badDate');
    expect(editError('birthDate', '1980-04-12')).toBeNull();
    expect(editError('idDocumentNo', '12 34')).toBe('badDocNo');
    expect(editError('address', 'あ'.repeat(201))).toBe('tooLong');
  });

  it('補う中身が無い（全部同じ・証明書に読取り無し）ならパネルを出さない。マイナンバーは blocked に分ける', () => {
    expect(hasNothingToFill([
      { field: 'name', current: 'A', fromDocument: 'A', state: 'SAME' },
      { field: 'idDocumentNo', current: null, fromDocument: null, state: 'NO_DOCUMENT_VALUE' },
    ])).toBe(true);
    const p = partitionFill([{ field: 'idDocumentNo', current: null, fromDocument: null, state: 'BLOCKED_MY_NUMBER' }, ...views]);
    expect(p.blocked).toHaveLength(1);
    expect(p.blanks).toHaveLength(2);
    expect(p.diffs).toHaveLength(2);
    expect(hasNothingToFill(views)).toBe(false);
  });

  it('開いたときの 4 項目（証明書番号を含む）がそのまま楽観ロックの期待値になる。既に証明書番号が入っている客でも自分で 409 にならない', () => {
    const withNo: FillFieldView[] = [
      { field: 'name', current: '鈴木', fromDocument: '鈴木', state: 'SAME' },
      { field: 'address', current: '東京都A', fromDocument: '東京都B', state: 'DIFF' },
      { field: 'birthDate', current: '1980-04-12', fromDocument: '1980-04-12', state: 'SAME' },
      { field: 'idDocumentNo', current: '123456789012', fromDocument: '123456789012', state: 'SAME' },
    ];
    const s = toggleConsent(toggleTick(initialFillState(), 'address'));
    const req = buildFillRequest(withNo, s);
    expect(req.expectedName).toBe('鈴木');
    expect(req.expectedAddress).toBe('東京都A');
    expect(req.expectedBirthDate).toBe('1980-04-12');
    expect(req.expectedDocNo).toBe('123456789012');
  });
});
