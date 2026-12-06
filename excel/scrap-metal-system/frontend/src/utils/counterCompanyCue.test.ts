import { describe, expect, it } from 'vitest';
import type { CounterCompanyCheckCue } from '../api/counter';
import { companyCueCards, companyCueKey, companyNameRefreshes, correctedCompanyFor, newDisputedKeys } from './counterCompanyCue';

const disputed: CounterCompanyCheckCue = { sessionId: 's1', pcTabKey: 'tab-1', plateNo: '1234', state: 'DISPUTED', companyId: 7,
  name: '株式会社青本', at: '2026-10-19T10:00:00' };
const edited: CounterCompanyCheckCue = { sessionId: 's2', pcTabKey: 'tab-2', plateNo: '5678', state: 'CONFIRMED', companyId: 8,
  name: '株式会社青木', oldName: '株式会社青本', editedByCustomer: true, acked: false, at: '2026-10-19T10:05:00' };

describe('companyCueCards', () => {
  it('違います→琥珀・客が直した→青（閉じた・名前なしは出さない）', () => {
    expect(companyCueCards([disputed, edited], new Set())).toEqual({ disputed: [disputed], edited: [edited] });
    expect(companyCueCards([{ ...edited, acked: true }], new Set()).edited).toEqual([]);
    expect(companyCueCards([{ ...edited, name: ' ' }], new Set()).edited).toEqual([]);
    expect(companyCueCards([{ ...edited, editedByCustomer: false }], new Set()).edited).toEqual([]);
    expect(companyCueCards(undefined, new Set())).toEqual({ disputed: [], edited: [] });
  });
  it('同じ受付が違います中なら青は出さない・手元で隠した鍵は出さない', () => {
    expect(companyCueCards([{ ...edited, state: 'DISPUTED' }], new Set()).edited).toEqual([]);
    expect(companyCueCards([disputed, edited], new Set([companyCueKey(disputed)])).disputed).toEqual([]);
  });
  it('直し直して時刻が変わればまた出す', () => {
    const hidden = new Set([companyCueKey(edited)]);
    expect(companyCueCards([{ ...edited, at: '2026-10-19T10:09:00' }], hidden).edited).toHaveLength(1);
  });
});

describe('newDisputedKeys', () => {
  it('新しい違いますだけ（青は鳴らさない）', () => {
    expect(newDisputedKeys([disputed, edited], new Set())).toEqual([companyCueKey(disputed)]);
    expect(newDisputedKeys([disputed], new Set([companyCueKey(disputed)]))).toEqual([]);
  });
});

describe('correctedCompanyFor / companyNameRefreshes', () => {
  it('このタブ・客が直した・保存前だけ小字', () => {
    expect(correctedCompanyFor([edited], { id: 'tab-2' })).toEqual({ name: '株式会社青木', oldName: '株式会社青本' });
    expect(correctedCompanyFor([edited], { id: 'tab-2', savedSlipId: 9 })).toBeNull();
    expect(correctedCompanyFor([edited], { id: 'tab-1' })).toBeNull();
    expect(correctedCompanyFor([{ ...edited, oldName: '株式会社青木' }], { id: 'tab-2' })).toBeNull();
    expect(correctedCompanyFor([{ ...edited, editedByCustomer: false }], { id: 'tab-2' })).toBeNull();
    expect(correctedCompanyFor([edited], null)).toBeNull();
  });
  it('タブの会社名が旧名のままなら新名へ・係員が打ち直した名前は触らない・保存後は触らない', () => {
    expect(companyNameRefreshes([edited], [{ id: 'tab-2', customerName: '株式会社青本 ' }])).toEqual([{ tabId: 'tab-2', name: '株式会社青木' }]);
    expect(companyNameRefreshes([edited], [{ id: 'tab-2', customerName: '株式会社青木' }])).toEqual([]);
    expect(companyNameRefreshes([edited], [{ id: 'tab-2', customerName: '有限会社別名' }])).toEqual([]);
    expect(companyNameRefreshes([edited], [{ id: 'tab-2', customerName: '株式会社青本', savedSlipId: 3 }])).toEqual([]);
  });
});
