import { describe, expect, it } from 'vitest';
import { residentWaitCard } from './counterResidentWait';

describe('「iPad がまだ前のお客様のままです」の札（裁定 181 ②）', () => {
  it('後端が載せなければ出さない（5 分の判断は後端）', () => {
    expect(residentWaitCard(undefined, ['tab-1'])).toBeNull();
    expect(residentWaitCard(null, ['tab-1'])).toBeNull();
  });

  it('この PC のタブなら跳ぶ先つき', () => {
    expect(residentWaitCard({ sessionId: 's1', pcTabKey: 'tab-1', plateNo: '54', waitedMinutes: 7 }, ['tab-0', 'tab-1']))
      .toEqual({ sessionId: 's1', tabKey: 'tab-1', plateNo: '54', minutes: 7 });
  });

  it('別の PC・閉じたタブなら札は出すが跳ぶ先は無い', () => {
    expect(residentWaitCard({ sessionId: 's1', pcTabKey: 'tab-9', plateNo: '54', waitedMinutes: 5 }, ['tab-1'])?.tabKey).toBeNull();
    expect(residentWaitCard({ sessionId: 's1', pcTabKey: null, waitedMinutes: 5 }, ['tab-1'])?.tabKey).toBeNull();
  });

  it('車号が無い・分が欠けた旧い後端でも壊れない', () => {
    expect(residentWaitCard({ sessionId: 's1' }, [])).toEqual({ sessionId: 's1', tabKey: null, plateNo: null, minutes: 0 });
  });
});
