/**
 * 大窓の標签（統括窗 11-18 C・大王全按推荐）。
 *   - 打ちかけの伝票を標签で並べる。最多 MAX_TABS 枚。標签の帯は 1 枚でも出す（大王 11-19「照草稿全改」＝Web と同じ）。
 *   - 本機だけに残す（面板の localStorage `xl.tabs`）。残すのは打ちかけの伝票の中身だけ。
 *     今どの標签を見ていたか・大秤の読みの印・予約は残さない（persisted-ui-state-trap）。
 *   - 開き直すと、台帳に clientId がある伝票（保存済・断網で台帳入り）は戻さない。
 *   - 日付: 伝票は日付を持たない（保存した日の日付で入る）。前の日に打ちかけた伝票は、
 *     開いたときに「保存すると今日の日付で入ります」と言う。断網中も同じ（台帳に入る日＝保存を押した日）。
 */
import { hasUnsavedInput } from './discard';
import { inLedger, slipNoLabel, type Draft } from './model';

export const MAX_TABS = 5;
export const TAB_FULL = `タブは ${MAX_TABS} 枚までです。どれかを保存するか閉じてから新しい伝票を開いてください`;

/** 本機に残す 1 枚（day＝打ちかけた日 yyyy-MM-dd） */
export interface Kept { draft: Draft; day: string }

export function tabLabel(d: Draft): string {
  const plate = d.plateNo.trim(), name = d.customerName.trim();
  if (plate && name) return `${plate} ${name}`;
  if (name) return name;
  if (plate) return `車号 ${plate}`;
  return '新規伝票';
}

/** 標签 1 枚の中身（Web の TabBar と同じ並び: 買/売の札・車号・名前・状態） */
export function tabParts(d: Draft): { kind: 'buy' | 'sale'; badge: '買' | '売'; plate: string; name: string; status: ReturnType<typeof tabStatus> } {
  const sale = d.slipType === 'SALE';
  return { kind: sale ? 'sale' : 'buy', badge: sale ? '売' : '買', plate: d.plateNo.trim(), name: d.customerName.trim() || '新規伝票', status: tabStatus(d) };
}

/** 窓の頭の伝票番号: 番号 → 仮番 → 直し中（まだ保存していない直し）→ 新規伝票 */
export function slipHeader(d: Draft): string {
  return slipNoLabel(d) ?? (d.edit ? `No.${d.edit.slipNo} を直し中` : '新規伝票');
}

export function tabStatus(d: Draft): '入力中' | '保存済' | '未同期' | '直し中' {
  if (d.saved) return '保存済';
  if (d.edit && !inLedger(d)) return '直し中';
  return inLedger(d) ? '未同期' : '入力中';
}

/**
 * 「新しい伝票」を押した。add＝今のを標签に残して足す / stay＝今のが空なのでそのまま /
 * replace＝今のは台帳に入ったので閉じて新しく / full＝打ちかけが上限まであって開けない
 */
export function afterNew(tabs: Draft[], active: number): 'add' | 'stay' | 'replace' | 'full' {
  const cur = tabs[active];
  if (cur && inLedger(cur)) return 'replace';
  if (cur && !hasUnsavedInput(cur, 0)) return 'stay';
  return tabs.length >= MAX_TABS ? 'full' : 'add';
}

/** 本機に残す分（打ちかけで台帳に入っていない伝票だけ） */
export function keepable(tabs: Draft[], day: string): Kept[] {
  return tabs.filter((t) => !inLedger(t) && hasUnsavedInput(t, 0)).map((draft) => ({ draft, day }));
}

const isDraft = (v: unknown): v is Draft => {
  const x = v as Draft | null;
  return !!x && typeof x === 'object' && typeof x.clientId === 'string' && typeof x.plateNo === 'string'
    && typeof x.customerName === 'string' && Array.isArray(x.lines);
};

/** 開き直したときに戻す分。ledgerIds＝台帳にある clientId（保存の返事の前に閉じた伝票も、ここで落ちる） */
export function restorable(kept: Kept[], ledgerIds: Set<string>): Kept[] {
  if (!Array.isArray(kept)) return [];
  return kept
    .filter((k) => k && isDraft(k.draft) && typeof k.day === 'string')
    // 直し中（この伝票を直す）は clientId が台帳にあっても戻す（直しはまだ台帳に書いていない）
    .filter((k) => (k.draft.edit != null || !ledgerIds.has(k.draft.clientId)) && !inLedger(k.draft) && hasUnsavedInput(k.draft, 0))
    // 閉じた時に開いていた標签は全部戻す（最多 MAX_TABS。5 枚なら先頭の空の伝票は出さない・dialog restoreTabs）
    .slice(0, MAX_TABS);
}

const md = (day: string) => { const [, m, dd] = day.split('-'); return `${Number(m)}/${Number(dd)}`; };

export function restoredNote(day: string, today: string): string {
  return day && day !== today ? `${md(day)} に打ちかけた伝票です。保存すると今日（${md(today)}）の日付で入ります` : '';
}

const normPlate = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');

/** 同じ車号を打ちかけている別の標签（無ければ -1） */
export function otherTabWithPlate(tabs: Draft[], i: number): number {
  const p = normPlate(tabs[i]?.plateNo ?? '');
  if (!p) return -1;
  return tabs.findIndex((t, j) => j !== i && !inLedger(t) && normPlate(t.plateNo) === p);
}

/**
 * 札（客の ✓ カード）が残っていない標签用: 開き直し・面板から開いた伝票は draft しか持っていない。
 * 客が決まっていれば名前と車牌詳細で札を作る（候補の細目＝地域・前回は draft に無いので出さない）
 */
export function cardFromDraft(d: Draft): { name: string; sub: string } | null {
  if (d.customerId == null || !d.customerName) return null;
  return { name: `${d.customerName} 様`, sub: [d.plateRegion, d.plateClass, d.plateKana].filter(Boolean).join(' ') };
}
