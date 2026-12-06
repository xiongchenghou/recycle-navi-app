/**
 * 外場の「履歴」面板の判断（純関数・D 草稿 v5・大王 10-23 選 B）。
 * 今日／7日間・状態の絞り込み（すべて／完了（伝票）／取消／削除（外場）／作廃（内場））・車番で探す・日付ごとのまとまり。
 */
import { fieldText, type FieldCopy } from './fieldCopy';
import type { FieldHistoryEntry } from './fieldPort';

/** 絞り込みの札（並びは histFilters と同じ）。live＝まだ動いている来場（すべての時だけ出る） */
export type FieldHistoryKind = 'done' | 'cancel' | 'fieldDel' | 'void' | 'live';
export const FIELD_HISTORY_FILTERS = ['all', 'done', 'cancel', 'fieldDel', 'void'] as const;
export type FieldHistoryFilter = (typeof FIELD_HISTORY_FILTERS)[number];

/** 来場が履歴のどの札か（printed かつ伝票が作廃＝作廃（内場）・管理者の強制終了＝取消・外場の削除＝削除（外場）） */
export function historyKind(e: Pick<FieldHistoryEntry, 'outcome' | 'voided'>): FieldHistoryKind {
  switch (e.outcome ?? 'printed') {
    case 'printed': return e.voided ? 'void' : 'done';
    case 'closedSameLoad': return 'done';
    case 'ended': return 'cancel';
    case 'discarded': return 'fieldDel';
    default: return 'live';
  }
}

/** 札・車番で絞る。車番は数字の前方一致（全角も半角へ） */
export function filterHistory(entries: FieldHistoryEntry[], filter: FieldHistoryFilter, query: string): FieldHistoryEntry[] {
  const q = query.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, '');
  return entries.filter((e) => (filter === 'all' || historyKind(e) === filter) && (q === '' || e.vehicleNo.startsWith(q)));
}

/** 日付ごとのまとまり（新しい日が上・その日の中は渡された順） */
export function groupHistoryByDate(entries: FieldHistoryEntry[]): { date: string; entries: FieldHistoryEntry[] }[] {
  const out: { date: string; entries: FieldHistoryEntry[] }[] = [];
  for (const e of [...entries].sort((a, b) => (b.dateJst ?? '').localeCompare(a.dateJst ?? ''))) {
    const last = out.at(-1);
    if (last && last.date === (e.dateJst ?? '')) last.entries.push(e);
    else out.push({ date: e.dateJst ?? '', entries: [e] });
  }
  return out;
}

/** 行の右の一言：伝票番号・誰が消したか */
export function historyNote(e: FieldHistoryEntry, copy: Pick<FieldCopy, 'histOffice' | 'stSameLoad'>): string {
  const slip = e.slipNo ?? e.closedSlipNo ?? null;
  const no = slip != null ? `No.${slip}` : '';
  // 内場が「今日の No.x と同じ荷」で閉じた（伝票にならない・大王 10-20）。番号だけだとこの来場の伝票に見える
  if (e.outcome === 'closedSameLoad') return copy.stSameLoad.replace('{no}', slip != null ? String(slip) : '—');
  const kind = historyKind(e);
  if (kind === 'fieldDel') return e.deletedBy ?? '';
  if (kind === 'cancel') return e.deletedBy ? `${copy.histOffice} · ${e.deletedBy}` : copy.histOffice;
  if (kind === 'void') return [no, copy.histOffice].filter(Boolean).join(' · ');
  return no;
}

/** 札の文言（histFilters の 1〜4 番・live は状態のまま） */
export function historyChipText(e: FieldHistoryEntry, copy: FieldCopy): string {
  const kind = historyKind(e);
  if (kind === 'live') return e.outcome === 'returned' ? copy.stBack : e.outcome === 'sent' ? copy.stSent : copy.stInput;
  return copy.histFilters[FIELD_HISTORY_FILTERS.indexOf(kind)];
}

/** 直近 n 日（今日を含む・新しい順）の JST の日付 */
export function lastDays(todayJst: string, n: number): string[] {
  const base = Date.parse(`${todayJst}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(base - i * 86400_000).toISOString().slice(0, 10));
}

/** 日付の見出し（日本語 10/23（木）・中文 10/23（周四）・EN 10/23 (Thu)・VI T5 23/10）。曜日は画面の言語で（審計 07 #5） */
export function historyDateLabel(dateJst: string, copy: Pick<FieldCopy, 'histDate' | 'histWeekdays'>): string {
  const d = new Date(`${dateJst}T00:00:00Z`);
  return fieldText(copy.histDate, { m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: copy.histWeekdays[d.getUTCDay()] });
}
