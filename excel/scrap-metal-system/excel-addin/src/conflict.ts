/**
 * 「どちらの版を使いますか」（大王 11-18 草稿 v3 ②）の表の言葉。値は後端 diff（ExcelSyncService.diff）のまま、
 * 欄の名前と見せ方だけ画面の言葉にする（計算しない・合計も後端の値）。
 */
import { PAYMENT_LABEL, SLIP_TYPE_LABEL } from './model';

export interface DiffEntry { field: string; excel: unknown; server: unknown }
export interface ConflictRow { label: string; excel: string; server: string }

const HEAD: Record<string, string> = {
  customerName: 'お客様', plateNo: '車号', region: '地域', plateRegion: '車号の地域', plateClass: '分類番号', plateKana: 'かな',
  operatorName: '担当', remarks: '備考', slipType: '区分', paymentMethod: '支払', 'items.length': '行の数', itemsTotal: '品目の合計（税の前）',
};
const LINE: Record<string, string> = {
  productId: '品目', productName: '品名', grossWeight: '総重量', emptyWeight: '皮重', dustRate: 'ダスト率', weightDeduction: '重量引',
  unitPrice: '単価', netWeight: '正味', dustDeduction: 'ダスト引', amount: '金額',
};
/** 名前の行で見える差（ID だけ違っても人には同じに見える） */
const HIDDEN = new Set(['customerId']);

const empty = (v: unknown) => v == null || String(v).trim() === '';
const fmtNum = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) ? Number(v).toLocaleString('ja-JP') : String(v));

function show(field: string, v: unknown): string {
  if (field.endsWith('.line')) return empty(v) ? 'なし' : 'あり';
  if (empty(v)) return '—';
  if (field === 'paymentMethod') return (PAYMENT_LABEL as Record<string, string>)[String(v)] ?? (v === 'PAY_LATER' ? '後日払い' : String(v));
  if (field === 'slipType') return (SLIP_TYPE_LABEL as Record<string, string>)[String(v)] ?? String(v);
  if (field === 'itemsTotal' || field.endsWith('.amount')) return `¥${fmtNum(v)}`;
  return fmtNum(v);
}

function label(field: string): string {
  const m = /^items\[(\d+)\]\.(\w+)$/.exec(field);
  if (m) return m[2] === 'line' ? `${m[1]} 行目` : `${m[1]} 行目 ${LINE[m[2]] ?? m[2]}`;
  return HEAD[field] ?? field;
}

export function conflictRows(diff: DiffEntry[]): ConflictRow[] {
  return diff.filter((d) => !HIDDEN.has(d.field)).map((d) => ({ label: label(d.field), excel: show(d.field, d.excel), server: show(d.field, d.server) }));
}

/** 表の一番下の合計（税込）。Excel＝大窓に出ている合計、Web＝系統の totalAmount（どちらも新しく計算しない） */
export function totalRow(excel: number, server: unknown): ConflictRow {
  return { label: '合計（税込）', excel: `¥${fmtNum(excel)}`, server: empty(server) ? '—' : `¥${fmtNum(server)}` };
}

/** 409 の changedVia（/excel/changes の source と同じ値）→ 言い方。EXCEL＝別の Excel、WEB・null・知らない値＝Web */
export const viaLabel = (v?: string | null) => (v === 'EXCEL' ? '別の Excel' : 'Web');

/** 選択窓の右の列・按钮・下の一文（見出しと同じ出どころの言い方） */
export function conflictTexts(v?: string | null) {
  const w = viaLabel(v);
  return {
    sub: `違うところ（左が Excel で直した値、右が ${w} の今の値）`, col: w, web: `${w} の版を使う`,
    note: `選ぶまで系統は ${w} の版のままです。台帳には「要選択」と出ます。`,
  };
}

export function conflictTitle(c: { slipNo: number; changedVia?: string | null; changedBy?: string | null; changedAt?: string | null }): string {
  const who = [String(c.changedAt ?? '').slice(11, 16), c.changedBy ?? ''].filter(Boolean).join(' ');
  return `No.${c.slipNo} は ${viaLabel(c.changedVia)} でも直されています${who ? `（${who}）` : ''}。どちらの版を使いますか`;
}
