import { useEffect, useState } from 'react';
import type { FieldWorkRef, SlipStatus } from '../types';
import { fieldReturnStuckOf, isFieldReturned, type FieldReturnStuck } from '../utils/fieldLaunch';
import { fieldUnreachableMs } from '../utils/fieldReach';

const TICK_MS = 1000;

/**
 * 戻してあるのに取り消しが届かないか（帯・タブ札・印刷釦の位置の赤い釦が同じ答えを使う）。
 * 「15 秒続けてつながらない」は時間で変わるので、戻してある間だけ 1 秒おきに測り直す（戻していないタブは何もしない）
 */
export function useFieldReturnStuck(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null): FieldReturnStuck | null {
  const returned = isFieldReturned(tab);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!returned) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [returned]);
  return fieldReturnStuckOf(tab, fieldUnreachableMs(now));
}
