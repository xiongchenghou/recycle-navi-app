/**
 * 🔴 PC 側の「会社名の確認」（大王 2026-10-18 問答卡・草稿 v2 https://claude.ai/artifact/6VzvtQxvLgrxkwPmjZk9E3 ）。
 *
 * <ul>
 *   <li>琥珀の札: 客が OCR で「違います」を押した受付（サーバが受付中のものだけ送る）。直して戻すか、このままで戻す</li>
 *   <li>青の札: 客が自分で直した（顧客マスタは直り済み）。知らせだけで「閉じる」1 つ</li>
 *   <li>開単頁の会社名の横の小字「お客様が訂正」（hover で旧名）。伝票を保存したら出さない</li>
 * </ul>
 *
 * <p>札の有無はサーバの答え（{@code device-state.companyChecks}）だけで決める —— 押した後に次の輪詢を待つ間だけ、
 * 手元で隠す鍵を持つ。判断は全部ここ（frontend 規則：JSX に置かない）。</p>
 */
import type { CounterCompanyCheckCue } from '../api/counter';

/** 札を手元で隠す鍵。同じ受付で新しく直し直したら（時刻が変わる）また出す */
export function companyCueKey(cue: CounterCompanyCheckCue): string {
  return `${cue.sessionId}:${cue.state ?? ''}:${cue.at ?? ''}`;
}

export interface CompanyCueCards {
  disputed: CounterCompanyCheckCue[];
  edited: CounterCompanyCheckCue[];
}

/** 出す札。琥珀（違います）が先に決まり、同じ受付の青は琥珀が片付くまで出さない */
export function companyCueCards(cues: readonly CounterCompanyCheckCue[] | null | undefined,
  hidden: ReadonlySet<string>): CompanyCueCards {
  const live = (cues ?? []).filter((c) => c.sessionId && !hidden.has(companyCueKey(c)));
  return {
    disputed: live.filter((c) => c.state === 'DISPUTED'),
    edited: live.filter((c) => c.state !== 'DISPUTED' && c.editedByCustomer === true && c.acked !== true
      && Boolean(c.name?.trim())),
  };
}

/** 新しく来た「違います」の鍵（チン 1 回ぶん）。前に見た鍵は鳴らさない */
export function newDisputedKeys(cues: readonly CounterCompanyCheckCue[] | null | undefined,
  seen: ReadonlySet<string>): string[] {
  return (cues ?? []).filter((c) => c.state === 'DISPUTED' && !seen.has(companyCueKey(c))).map(companyCueKey);
}

export interface CorrectedCompany { name: string; oldName: string }

/**
 * 開単頁の会社名の横の小字。このタブの受付で客が直し、まだ伝票を保存していないときだけ。
 * タブの会社名が旧名のままでも新名でも出す（旧名のままなら {@link companyNameRefreshes} が新名へ替える）。
 */
export function correctedCompanyFor(cues: readonly CounterCompanyCheckCue[] | null | undefined,
  tab: { id: string; savedSlipId?: number | null } | null | undefined): CorrectedCompany | null {
  if (!tab || tab.savedSlipId != null) return null;
  for (const c of cues ?? []) {
    if (c.pcTabKey !== tab.id || c.editedByCustomer !== true) continue;
    const name = c.name?.trim() ?? '', oldName = c.oldName?.trim() ?? '';
    if (name && oldName && name !== oldName) return { name, oldName };
  }
  return null;
}

/**
 * 客が直した会社名をタブへ映す: まだ保存していないタブで、会社名が旧名のまま（係員が別の名前を打っていない）ときだけ。
 * 打ち直した名前は上書きしない（10-02 裁定 13「PC が最後に手入力した氏名を迟到の回填で上書きしない」と同じ線）。
 */
export function companyNameRefreshes(cues: readonly CounterCompanyCheckCue[] | null | undefined,
  tabs: readonly { id: string; customerName?: string | null; savedSlipId?: number | null }[]): { tabId: string; name: string }[] {
  const out: { tabId: string; name: string }[] = [];
  for (const tab of tabs) {
    const fix = correctedCompanyFor(cues, tab);
    if (fix && (tab.customerName ?? '').trim() === fix.oldName) out.push({ tabId: tab.id, name: fix.name });
  }
  return out;
}
