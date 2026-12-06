/**
 * 取引履歴から刷る直前の「署名を結ぶ」結果を、画面の一行（toast）へ訳す（裁定 252〔仮番〕・大王 2026-11-10「A」）。
 *
 * 🔴 印刷は止めない —— ここが返すのは「何を言うか」だけで、刷る／刷らないの判断は持たない。
 * 🔴 一行は toast で出す（画面の物を 1px も動かさない・裁定 111）。
 * 後端の理由は `HistoryPrintSignatureLinkService`（LINKED / SALE / REFUSED）と
 * `HistoryPrintSignatureLink`（NO_SLIP / VOIDED / FORCED_PRINT / ALREADY_LINKED / NO_CANDIDATE / EXCLUDED / AMBIGUOUS）。
 */
export interface HistoryPrintSignatureResult {
  linked?: boolean;
  reason?: string | null;
  /** 署名済みで未結び付けの受付の件数（AMBIGUOUS の「N 回」） */
  count?: number | null;
  /** 結んだ伝票（束なら複数） */
  slipIds?: number[] | null;
  /** 結べた後の後始末が落ちた伝票（無ければ空。古い後端は欄ごと無い） */
  postAttachFailed?: number[] | null;
}

export type HistoryPrintSignatureNotice =
  | { kind: 'success'; key: 'history.printSignature.linked' }
  | { kind: 'info'; key: 'history.printSignature.none' }
  | { kind: 'warning'; key: 'history.printSignature.ambiguous'; params: { count: number } }
  | { kind: 'warning'; key: 'history.printSignature.manual' };

/**
 * 何も言わないときは null。
 * 黙る: 売り・作廃・強制印刷・既に結ばれている・伝票なし（＝この口の対象外で、操作員にできることが無い）。
 * 呼び出しそのものが失敗した（result が無い）ときも黙る —— 古い後端・通信断で毎回警告を出さない。
 */
export function historyPrintSignatureNotice(
  result: HistoryPrintSignatureResult | null | undefined,
): HistoryPrintSignatureNotice | null {
  if (!result) return null;
  if (result.linked === true) return { kind: 'success', key: 'history.printSignature.linked' };
  switch (result.reason) {
    case 'NO_CANDIDATE':
      return { kind: 'info', key: 'history.printSignature.none' };
    case 'AMBIGUOUS':
      return { kind: 'warning', key: 'history.printSignature.ambiguous', params: { count: Math.max(2, Number(result.count) || 2) } };
    case 'EXCLUDED':
    case 'REFUSED':
      return { kind: 'warning', key: 'history.printSignature.manual' };
    default:
      return null;
  }
}

/**
 * 取引履歴から刷った後、刷った伝票（束なら全枚）ごとに「印刷を出した」を後端へ知らせる（裁定 253〔仮番〕・Codex P2 2026-11-11）。
 * 開単頁と同じく、OCR に出ている確認済みの明細が 30 秒で閉じる —— 前の客の明細を次の客に見せない。
 * 🔴 待たない・投げない: 失敗しても印刷と記録は止めない（同じ番号は 1 回だけ）。
 */
export function notifyHistoryPrintSent(slipIds: readonly number[], mark: (slipId: number) => Promise<unknown>): void {
  for (const id of new Set(slipIds)) {
    if (!Number.isInteger(id) || id <= 0) continue;
    try {
      void mark(id).catch(() => { /* 印刷の成否には関係しない */ });
    } catch { /* 同期に投げても印刷は止めない */ }
  }
}

/**
 * 結べた後の後始末（写しを客へ渡す・主档・台帳の書き直し）が落ちた伝票（監査 08-swallow P1）。
 * 🔴 署名は結べているので印刷は止めない —— 画面は浮いた一行（toast・裁定 111）で言い、「再試行」を付ける。
 * 結べていない・古い後端（欄が無い）・呼び出し失敗は空（言うことが無い）。
 */
export function historyPrintPostAttachFailures(result: HistoryPrintSignatureResult | null | undefined): number[] {
  if (!result || result.linked !== true || !Array.isArray(result.postAttachFailed)) return [];
  return [...new Set(result.postAttachFailed.filter((id) => Number.isInteger(id) && id > 0))];
}

export interface PostAttachRetryResult { ok?: boolean; reason?: string | null }

/**
 * 落ちた枚ごとに後始末をやり直し、<b>まだ直っていない枚</b>を返す。
 * 返事が無い（古い後端・通信断）も直っていない扱い —— 直ったと言わない。
 */
export async function retryPostAttachAll(
  slipIds: readonly number[],
  call: (slipId: number) => Promise<PostAttachRetryResult | null>,
): Promise<number[]> {
  const remaining: number[] = [];
  for (const id of slipIds) {
    try {
      const r = await call(id);
      if (r?.ok !== true) remaining.push(id);
    } catch {
      remaining.push(id);
    }
  }
  return remaining;
}

/** 浮いた一行を出す口（sonner の toast と同じ形・試験で差し替える） */
export interface PostAttachToaster {
  warning: (message: string, options: { id: string; duration: number; action: { label: string; onClick: () => void } }) => unknown;
  success: (message: string, options: { id: string }) => unknown;
}

/** この一行が使う文言の鍵（画面の t は鍵の型が狭いので、ここも狭く書く） */
export type PostAttachMessageKey =
  | 'history.printSignature.postAttachFailed'
  | 'history.printSignature.retry'
  | 'history.printSignature.retryDone';

/** 同じ伝票の一行は 1 つだけ（刷り直す・再試行するたびに積まない） */
export function postAttachToastId(slipIds: readonly number[]): string {
  return `history-post-attach-${[...slipIds].sort((a, b) => a - b).join('-')}`;
}

/**
 * 「署名は結びました。台帳などの更新に失敗」を浮いた一行で言い、「再試行」で落ちた枚だけやり直す。
 * 🔴 消えるまで残す（duration Infinity）—— 押さずに流れて、台帳が旧いまま誰も知らない、に戻さない。
 * 🔴 画面の物は動かさない（toast・裁定 111）。印刷は既に出ている。
 */
export function presentPostAttachFailures(
  slipIds: readonly number[],
  deps: {
    toast: PostAttachToaster;
    t: (key: PostAttachMessageKey) => string;
    retry: (slipId: number) => Promise<PostAttachRetryResult | null>;
  },
): void {
  if (slipIds.length === 0) return;
  const id = postAttachToastId(slipIds);
  deps.toast.warning(deps.t('history.printSignature.postAttachFailed'), {
    id,
    duration: Number.POSITIVE_INFINITY,
    action: {
      label: deps.t('history.printSignature.retry'),
      onClick: () => {
        void retryPostAttachAll(slipIds, deps.retry).then((remaining) => {
          if (remaining.length === 0) deps.toast.success(deps.t('history.printSignature.retryDone'), { id });
          else presentPostAttachFailures(remaining, deps);
        });
      },
    },
  });
}
