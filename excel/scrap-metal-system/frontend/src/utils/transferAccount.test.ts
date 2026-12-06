import { describe, expect, it } from 'vitest';
import {
  EMPTY_TRANSFER_ACCOUNT, normalizeAccountNumber, transferAccountText, transferAccountFromLast, transferAccountProblems, transferAccountRequest,
} from './transferAccount';

describe('振込先の入力（BOARD #42・後端 TransferAccount.problems の写し）', () => {
  const ok = { bankName: '架空銀行', bankBranch: '厚木支店', accountType: '普通' as const, accountNumber: '1234567', accountHolder: 'ゾクキ' };

  it('5 欄とも必須・口座番号は数字 8 桁まで（全角数字は受ける）', () => {
    expect(transferAccountProblems(ok)).toEqual([]);
    expect(transferAccountProblems(EMPTY_TRANSFER_ACCOUNT)).toEqual(['bankName', 'bankBranch', 'accountNumber', 'accountHolder']);
    expect(transferAccountProblems({ ...ok, accountNumber: '１２３４５６７' })).toEqual([]);
    expect(transferAccountProblems({ ...ok, accountNumber: '123456789' })).toEqual(['accountNumber']);
    expect(transferAccountProblems({ ...ok, accountNumber: '12-34' })).toEqual(['accountNumber']);
    expect(transferAccountProblems({ ...ok, accountType: '' })).toEqual(['accountType']);
  });

  it('送る形: 前後の空白を取り、口座番号は半角・先頭の 0 も残す', () => {
    expect(transferAccountRequest({ ...ok, bankName: ' 架空銀行 ', accountNumber: '００１ ２３' })).toEqual({
      bankName: '架空銀行', bankBranch: '厚木支店', accountType: '普通', accountNumber: '00123', accountHolder: 'ゾクキ',
    });
    expect(normalizeAccountNumber('０９８７')).toBe('0987');
  });

  it('前回の振込先を初期値へ（知らない種別は普通）', () => {
    expect(transferAccountFromLast({ bankName: '架空銀行', accountType: '当座', accountNumber: '1' }))
      .toEqual({ bankName: '架空銀行', bankBranch: '', accountType: '当座', accountNumber: '1', accountHolder: '' });
    expect(transferAccountFromLast({ accountType: '外貨' }).accountType).toBe('普通');
  });

  it('支払履歴の 1 文: 後端と同じ並び・V127 以前は銀行名だけ', () => {
    expect(transferAccountText(ok)).toBe('架空銀行 厚木支店 普通 1234567 ゾクキ');
    expect(transferAccountText({ bankName: 'みずほ銀行' })).toBe('みずほ銀行');
    expect(transferAccountText({})).toBe('');
  });
});
