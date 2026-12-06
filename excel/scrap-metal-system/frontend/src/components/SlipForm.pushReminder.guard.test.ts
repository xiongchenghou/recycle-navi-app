import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import StripSource from './customer/CounterSessionStrip.tsx?raw';
import SnapshotSource from '../utils/counterDetailsSnapshot.ts?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 「明細を iPad へ送る」は品目明細の行（大王 2026-09-27 問答卡）。Q-20260926-21 の「いまの明細の印」は
 * 送る中身と同じ物から作って渡す（渡し忘れると、送った後に直しても「送信済み」のまま）。
 */
describe('開単頁: 明細を送る釦', () => {
  const code = codeOnly(SlipFormSource);

  it('送る中身と同じ物（明細・合計・備考・印紙代の一行）から作った印を渡し、送るのは pushCounterDetails', () => {
    expect(code).toContain('const counterDetails = counterDetailsSnapshot(tab, continuation, products)');
    expect(code).toContain('const currentDetailsRevision = counterDetails.detailsRev');
    expect(code).toContain('const details = counterDetailsSnapshot(tab, continuation, products)');
    expect(code).toContain('...details,');
    expect(codeOnly(SnapshotSource)).toContain('counterDetailsRevision(rawItems, total, tab?.remarks, stampLine, summary, slips, products, offSlip)');
    expect(code).toMatch(/<PushDetailsButton[\s\S]*?revision=\{currentDetailsRevision\}/);
    expect(code).toMatch(/<PushDetailsButton[\s\S]*?onPush=\{pushCounterDetails\}/);
  });

  it('受付条が読んだ受付を釦へ渡す（送信済み・客の待ちの材料）', () => {
    expect(code).toMatch(/const handleCounterSessionRead = useCallback\(\(s: CounterSession\)(?:: void)? => \{[\s\S]{0,250}if \(counterSessionDiscarded\(s\.id\)\) \{[\s\S]{0,180}holdsDevice: counterSessionHoldsDevice\(s\)[\s\S]{0,80}return;/);
    expect(code).toMatch(/counterLatestSessionRef\.current = s;[\s\S]{0,180}setCounterLiveSession\(s\);/);
    expect(code).toMatch(/onSessionRead=\{handleCounterSessionRead\}/);
  });

  it('受付条にはもう釦を置かない（二か所に同じ釦を持たない）', () => {
    expect(codeOnly(StripSource)).not.toMatch(/onPushDetails|pushDetailsRevision|counter-strip-push-details/);
  });

  it('門の窓の「明細を送る」（COUNTER_PUSH_DETAILS_EVENT）は引き続き開単頁が受けて送る', () => {
    expect(code).toMatch(/addEventListener\(COUNTER_PUSH_DETAILS_EVENT, onPush\)/);
    expect(code).toMatch(/void pushCounterDetails\(\)\s*\.then\(\(\) => toast\.success\(t\('counterGate\.pushed'\)\)\)/);
  });
});
