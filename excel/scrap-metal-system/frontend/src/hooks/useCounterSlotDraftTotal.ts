import { useEffect, useRef, useState } from 'react';
import { putSlotDraftTotal } from '../api/counterSlot';
import { slotDraftTotalToSend } from '../utils/counterSlot';

/** 打ち続けている間は送らず、止まって 1 秒で送る（後端 #1235 の約束「debounce 1s」） */
export const SLOT_DRAFT_DEBOUNCE_MS = 1_000;
/** 送れなかったときの送り直し（開単は止めない） */
export const SLOT_DRAFT_RETRY_MS = 5_000;

/**
 * 明細待ちスロットの段を決める「録っている途中の合計」を送る（大王 2026-11-02「全面推进」）。
 *
 * <p>段は<b>客が拉杆を触った瞬間</b>の合計で決まる（後端 {@code CounterSlotService.draw}）。だから PC は
 * 合計が変わるたびに送る。🔴 合計はタブが既に計算した {@code totalAmount}（税込）を<b>読むだけ</b> ——
 * 金額・税の計算（4 か所の同期点）には触れない。</p>
 *
 * <p>抽いた後はサーバが {@code accepted:false} を返すので、その受付ではもう送らない。
 * 通信の失敗は黙って送り直す・別のタブは次の変化を待つ —— 開単を止めない。</p>
 */
export function useCounterSlotDraftTotal({ sessionId, pcTabKey, totalYen, active }: {
  sessionId: string | null;
  pcTabKey: string | null;
  totalYen: number | null | undefined;
  /** 買取で、受付が iPad に居るときだけ */
  active: boolean;
}): void {
  const sent = useRef<{ sessionId: string | null; total: number | null; closed: boolean }>({ sessionId: null, total: null, closed: false });
  /* 返事を待っている間に合計が「送った値」へ戻ると effect は送らずに終わる。返事が来たら今の合計と
     突き合わせ直すため、返事のたびに 1 つ進めて effect を回し直す（後端に古い合計を残さない） */
  const [settled, setSettled] = useState(0);
  /* 送り直しの予約は effect の外（返事の後）で作るので effect の片付けでは消えない。外れたときに消す
     （残すと外れた部品へ setState が走り、テストでは jsdom を畳んだ後に「window is not defined」で落ちる） */
  const retryTimer = useRef<number | null>(null);
  useEffect(() => () => { if (retryTimer.current != null) window.clearTimeout(retryTimer.current); }, []);

  useEffect(() => {
    if (!active || sessionId == null || pcTabKey == null) return;
    if (sent.current.sessionId !== sessionId) sent.current = { sessionId, total: null, closed: false };
    if (sent.current.closed) return;
    const next = slotDraftTotalToSend(totalYen, sent.current.total);
    if (next == null) return;
    const timer = window.setTimeout(() => {
      putSlotDraftTotal(sessionId, pcTabKey, next).then((accepted) => {
        if (sent.current.sessionId !== sessionId) return;
        sent.current.total = next;
        if (!accepted) sent.current.closed = true;
        setSettled((n) => n + 1);
      }).catch((err: { response?: { status?: number } }) => {
        /* 確定後に引く客のため、通信の失敗は合計が変わらなくても送り直す。4xx（別のタブ等）は送り直しても同じなので次の変化を待つ */
        const status = err?.response?.status;
        if (status == null || status >= 500) {
          if (retryTimer.current != null) window.clearTimeout(retryTimer.current);
          retryTimer.current = window.setTimeout(() => { retryTimer.current = null; setSettled((n) => n + 1); }, SLOT_DRAFT_RETRY_MS);
        }
      });
    }, SLOT_DRAFT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, sessionId, pcTabKey, totalYen, settled]);
}
