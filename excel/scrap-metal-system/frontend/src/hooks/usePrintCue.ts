import { useEffect, useRef, useState } from 'react';
import { usePrintCueStore } from '../stores/usePrintCueStore';
import { playPrintReadyChime } from '../utils/arrivalChime';
import { printCue, printCueBadge, PRINT_CUE_REPLAY_MS, type PrintCue } from '../utils/printCue';

type PrintCueInput = Omit<Parameters<typeof printCue>[0], 'waitedFor'> & { tabId: string };

/**
 * 確認後の印刷の合図を 1 枚の SlipForm で回す（大王 2026-10-13 方案 B・RULINGS 92 ④）。判断は `utils/printCue.ts`。
 *
 * <ul>
 *   <li>🔴 鳴らすのは<b>「確認していない」を見た後に確認へ変わった瞬間</b>だけ。頁を開いた時点で既に確認済みなら鳴らさない
 *       （読み直すたびに鳴ると、本当の合図と区別できなくなる）</li>
 *   <li>同じ瞬間（受付＋版）は一度だけ鳴らす —— 再描画・別の SlipForm からの二重鳴りを店で止める</li>
 *   <li>30 秒押されなければ手をもう一度だけ押させる（鳴らさない）。自動印刷の PC は手を出さないので数えない</li>
 * </ul>
 */
export function usePrintCue(input: PrintCueInput): { cue: PrintCue; replay: number; soundLocked: boolean } {
  const { tabId, ...rest } = input;
  const [waitedFor, setWaitedFor] = useState<string | null>(null);
  const [replay, setReplay] = useState(0);
  const [soundLocked, setSoundLocked] = useState(false);
  const seenUnconfirmed = useRef(new Set<string>());
  const cue = printCue({ ...rest, waitedFor });
  const sessionId = rest.session?.id ?? null;
  const waitingKey = cue.kind === 'waiting' ? cue.key : null;
  const waitingAuto = cue.kind === 'waiting' && cue.auto;

  useEffect(() => {
    if (!sessionId) return;
    if (!waitingKey) {
      if (!rest.printed) seenUnconfirmed.current.add(sessionId);
      return;
    }
    setWaitedFor(sessionId);
    setReplay(0);
    if (seenUnconfirmed.current.has(sessionId) && usePrintCueStore.getState().claimChime(waitingKey)) {
      setSoundLocked(playPrintReadyChime() === 'locked');
    }
    // rest.printed は「未確認を見た」の記録にだけ使う。印刷で鍵が変わるときは waitingKey も変わる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, waitingKey]);

  useEffect(() => {
    if (!waitingKey || waitingAuto) return;
    const timer = window.setTimeout(() => setReplay((n) => n + 1), PRINT_CUE_REPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [waitingKey, waitingAuto]);

  const badge = printCueBadge(cue);
  useEffect(() => {
    usePrintCueStore.getState().setBadge(tabId, badge);
  }, [tabId, badge]);
  useEffect(() => () => usePrintCueStore.getState().setBadge(tabId, null), [tabId]);

  return { cue, replay, soundLocked: waitingKey != null && soundLocked };
}
