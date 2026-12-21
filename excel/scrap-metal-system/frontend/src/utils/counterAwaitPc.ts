import { resolveIdleState } from './counterTablet';

/**
 * 客が明細を確認した後、iPad は明細を出したまま PC を待つ（Q-17・大王 2026-09-26「明细页面直到 pc 点击了记入出纳账就返回待机」・草稿 E）。
 *
 * <p>後端（{@code /counter-agent/session} の {@code ended}）が答える:
 * {@code AWAITING_PC}＝まだ PC 待ち／{@code COMPLETED}＝戻ってよい（買いは出納帳へ記入・売りは印刷・兜底は無操作タイムアウト）／
 * {@code COMPLETED_NEXT}＝次のお客様がこの iPad に来た。合図の判断は後端の {@code CounterAwaitRelease}。</p>
 */
export type EndedAction = 'STAY' | 'THANKS' | 'YIELD' | 'END';

export function endedAction(ended: string | null | undefined, awaitingPc: boolean): EndedAction {
  if (!ended) return 'STAY';
  if (ended === 'AWAITING_PC') return 'STAY';
  if (ended === 'COMPLETED_NEXT') return 'YIELD';
  if (ended === 'COMPLETED' && awaitingPc) return 'THANKS';
  return 'END';
}

/**
 * 受付が終わったときに統計へ残す語。REPLACED＝店員が PC で客を直して渡し替えた（大王 2026-12-21）——
 * 数え方は取消と同じ事象のまま（誰が終えたかは後端が cancel_reason で分ける）、客の画面には「取り消されました」を出さない。
 */
export function endedUxEvent(ended: string): 'CANCEL' | 'TIMEOUT' | null {
  if (ended === 'CANCELLED' || ended === 'REPLACED') return 'CANCEL';
  return ended === 'EXPIRED' ? 'TIMEOUT' : null;
}

/**
 * 待っている間の問い合わせ間隔。PC の「出納帳へ記入」「印刷」は受付の版を動かさない（後端の待ち手を起こさない）ので、
 * 長ポーリングで待つと最長 25 秒遅れる。待っている間は版を名乗らずに 2 秒おきに聞く。null＝従来の決め方に任せる。
 */
export function awaitPollDelayMs(awaitingPc: boolean): number | null {
  return awaitingPc ? 2000 : null;
}

/** 客が離れた覆い（裁定 62-1）。PC を待っている間は覆わない —— 明細を見せ続けるのが目的なので */
export function idleStateWhileServing(idleMs: number, awaitingPc: boolean): ReturnType<typeof resolveIdleState> {
  return awaitingPc ? 'active' : resolveIdleState(idleMs);
}

/**
 * 🔴 客が確認した後に操作員が明細を直して送り直すと、後端は受付を開き直す（大王 2026-09-27
 * 「客人确认的金额必须和最终金额一致」）。そのとき iPad は「確認済み」をやめ、確認の釦を青へ戻す。
 *
 * <p>⚠️ <b>中身が確認したものと違うときだけ</b>開き直しと見なす —— 確認を送る前に出ていた問い合わせは、
 * まだ生きていた同じ受付を同じ明細のまま返してくる。それで青へ戻すと、確認済みの客にもう一度押させることになる。</p>
 */
export function reopenedForReconfirm(p: {
  awaitingPc: boolean;
  sessionId: string;
  freshId: string | null | undefined;
  freshDisplayJson: string | null | undefined;
  confirmedDisplayJson: string | null | undefined;
}): boolean {
  return p.awaitingPc && p.freshId === p.sessionId && detailsForReconfirm(p.freshDisplayJson) !== detailsForReconfirm(p.confirmedDisplayJson);
}

/**
 * 開き直しの比較に使う明細。支払方法（飲み物の文を選ぶだけ・{@code detailsRev} の外）は外す ——
 * 支払だけ変えて送り直されたとき、後端は確認を保つのに iPad だけ青へ戻すと両端が食い違う。
 * 履歴の車の印（裁定 223・客に見せない）も同じ理由で外す。読めない JSON は原文のまま比べる。
 */
function detailsForReconfirm(displayJson: string | null | undefined): string {
  const raw = displayJson ?? '';
  try {
    const obj: unknown = JSON.parse(raw);
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return raw;
    const { paymentMethod: _payment, historyCar: _mark, ...rest } = obj as Record<string, unknown>;
    void _payment; void _mark;
    return JSON.stringify(rest);
  } catch {
    return raw;
  }
}

/**
 * 無操作の計測の 1 秒（/evolve OCR 受付 v1 ③・裁定 181）。明細待ちのスロットが画面に在る間は<b>数えない</b>
 * —— 客は回して見ているので、席を離れたのではない（スロットの窓 [68fe15] と 11-02 に取り決め）。
 */
export function nextIdleMs(prev: number, slotOnScreen: boolean): number {
  return slotOnScreen ? 0 : prev + 1_000;
}

/**
 * 10 分の無操作で iPad を待機へ戻すか（裁定 181 ③）。戻すのは<b>この iPad の画面だけ</b> ——
 * 取消の端点は呼ばない（受付の記録・申告は後端に残り、後端の無操作タイムアウトがいつも通り閉じる）。
 * PC を待っている間（確認済み）は {@link idleStateWhileServing} が active を返すので戻らない（66）。
 */
export function shouldClearForIdle(p: { serving: boolean; idleState: ReturnType<typeof resolveIdleState>; sessionId: string | null }): boolean {
  return p.serving && p.idleState === 'discarded' && p.sessionId != null;
}

/**
 * 画面を片付けた受付を、輪詢がもう一度持って来たときに拾わないか。後端ではまだ生きているので
 * 同じ受付が返る —— 拾うと消したはずの個人資料がまた出る。PC が「やり直し」で<b>新しい受付</b>を送れば id が変わるので出る。
 */
export function ignoreClearedSession(clearedId: string | null, incomingId: string): boolean {
  return clearedId != null && clearedId === incomingId;
}

/**
 * 確認済みの明細を閉じる時刻（裁定 253〔仮番〕・大王 2026-11-10「印刷を出して 30 秒で歓迎頁へ」）。
 * 後端は「あと何ミリ秒」を答える（iPad と後端の時計のずれを持ち込まない）。問い合わせは 2 秒おきに来るので、
 * 毎回刻み直すと秒読みが行きつ戻りつする —— 1.5 秒以内のずれは前の時刻を保つ。null＝印刷をまだ出していない。
 */
export function nextAutoCloseDeadline(prev: number | null, inMs: number | null | undefined, now: number): number | null {
  if (inMs == null) return null;
  const next = now + Math.max(0, inMs);
  return prev != null && Math.abs(prev - next) <= 1_500 ? prev : next;
}

/** 客に見せる残り秒（0 は見せない —— 最後の 1 秒は「1」のまま閉じる）。null＝秒読みなし */
export function autoCloseSecondsLeft(deadline: number | null, now: number): number | null {
  return deadline == null ? null : Math.max(1, Math.ceil((deadline - now) / 1_000));
}

/**
 * 電波が切れても iPad が自分で閉じるか（前の客の明細を次の客に見せない）。後端の合図を先に待つので 3 秒の猶予を置く。
 */
export function autoCloseOverdue(deadline: number | null, now: number): boolean {
  return deadline != null && now >= deadline + 3_000;
}
