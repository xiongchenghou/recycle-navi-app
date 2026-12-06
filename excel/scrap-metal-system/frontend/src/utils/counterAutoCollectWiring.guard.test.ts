import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/**
 * 🔴 客が確認し終えたら自動で受け取る／署名が結ばれないまま刷らない（大王 2026-09-27 11:2x・Q-20260927-03）。
 *
 * <p>判断は純関数（`counterAutoCollect.ts`）で固定済み。ここは「その判断が伝票入力の画面に<b>つながっている</b>」だけを見る
 * —— `counterSignatureStranded` は 09-20 に書かれたまま印刷の前に一度もつながらず、帯に警告を出すだけだった。</p>
 */
describe('自動受け取りと「署名が結ばれないまま刷らない」の配線', () => {
  function callbackBody(name: string): string {
    const start = slipFormSrc.indexOf(`const ${name} = useCallback(`);
    expect(start, `${name} が見つからない`).toBeGreaterThan(-1);
    return slipFormSrc.slice(start, slipFormSrc.indexOf('\n  }, [', start));
  }

  it('受付を読むたびに自動受け取りを判断し、受け取れたら手動の「受け取る」と同じ後始末へ渡す', () => {
    const read = callbackBody('handleCounterSessionRead');
    expect(read).toContain('counterLatestSessionRef.current = s');
    expect(read).toMatch(/counterAutoCollect\(s, current\) === 'COLLECT'/);
    expect(read).toContain('counterCollectionRef.current(s.id)');
    expect(read).toContain('await counterCollectedHandlerRef.current?.(collected)');
    expect(slipFormSrc).toContain('counterCollectedHandlerRef.current = handleCounterCollected;');
  });

  it('🔴 同じ受付は10秒以内に撃ち直さず、通信中は共有flightで重複しない', () => {
    const read = callbackBody('handleCounterSessionRead');
    const guard = read.indexOf('(counterAutoCollectRetryRef.current.get(s.id) ?? 0) <= Date.now()');
    const mark = read.indexOf('counterAutoCollectRetryRef.current.set(s.id, Date.now() + 10000)');
    const call = read.indexOf('counterCollectionRef.current(s.id)');
    expect(guard).toBeGreaterThan(-1); expect(mark).toBeGreaterThan(guard); expect(call).toBeGreaterThan(mark);
    expect(read).toContain('counterAutoCollect(s, current)');
    expect(read).toContain('counterStrip.autoCollectFailed');
    expect(slipFormSrc).toContain('createCounterCollectionFlight(getCounterSession, collectCounterSession)');
  });

  it('🔴 印刷は最新受付の收下を待ち、署名が孤立していれば紙・実行へ進まない', () => {
    const print = callbackBody('handlePrint');
    expect(print).toContain('await getCounterSession(sessionId, PRINT_RECEPTION_TIMEOUT_MS)');
    expect(print).toContain('await counterCollectionRef.current(sessionId)');
    expect(print).toContain('await handleCounterCollected(collected)');
    const gate = print.indexOf('if (refuseStrandedSignature()) return;');
    expect(gate).toBeGreaterThan(print.indexOf('await handleCounterCollected(collected)'));
    expect(gate).toBeLessThan(print.indexOf('printSlipGroup('));
    // 実行の本体は 1 回だけ走る外枠（handleExecuteActions・102886）の中の runExecuteActionsRef
    const runStart = slipFormSrc.indexOf('runExecuteActionsRef.current = async () => {');
    expect(runStart).toBeGreaterThan(-1);
    expect(callbackBody('handleExecuteActions')).toContain('await runExecuteActions()');
    const execute = slipFormSrc.slice(runStart, slipFormSrc.indexOf('\n  };', runStart));
    expect(execute).toContain('if (!proceeded) return;');
    expect(execute).toContain('if (refuseStrandedSignature()) return;');
    expect(execute.indexOf('if (refuseStrandedSignature()) return;')).toBeLessThan(execute.indexOf('await continueExecuteActions()'));
    expect(callbackBody('refuseStrandedSignature')).toContain('counterPrintWouldStrandSignature(counterLatestSessionRef.current, tabId)');
  });

  it('受け取った直後・帯を閉じた後に、古い読みで止めない', () => {
    expect(callbackBody('handleCounterCollected')).toContain('counterLatestSessionRef.current = s;');
    expect(slipFormSrc).toContain('onDismiss={() => { counterLatestSessionRef.current = null; setCounterLiveSession(null); setCounterSession(null); }}');
  });
});
