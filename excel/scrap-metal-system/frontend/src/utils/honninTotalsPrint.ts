/**
 * 「合計表」の紙（A4 縦。大王 2026-12-17「照这版做」）。合計・月別・品目別を 1 つの文書にし、長ければ続きの頁へ送る。
 *
 * <p>紙は画面の言語で変えない（i18n を import しない・businessOutputIsolation 守衛）。計算はしない ——
 * 数字は画面・Excel と同じ応答（{@link HonninTotals}）をそのまま刷る。刷り方は {@link ./saleLedgerReconPrint} と同じ。</p>
 */
import { periodText, qtyText, type HonninTotals, type TotalsGroup } from './honninTotals';

export interface TotalsPrintWho { name: string; birth?: string | null; phone?: string | null }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const yen = (n: number) => `¥${n.toLocaleString('en-US')}`;

const CSS = `@page{size:A4 portrait;margin:12mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:'Hiragino Sans','Hiragino Kaku Gothic ProN','Yu Gothic Medium','Yu Gothic','Meiryo','Noto Sans JP',sans-serif;font-size:10.5pt;line-height:1.5}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:2mm}
h1{margin:0;font-size:17pt;letter-spacing:.08em} header span{color:#555;font-size:9pt}
.who{margin:5mm 0 1mm;font-size:15pt;font-weight:700;overflow-wrap:anywhere} .sub{margin:0;color:#333}
dl{display:grid;grid-template-columns:repeat(2,1fr);margin:4mm 0 0;border:1px solid #888}
dl div{padding:2mm 3mm;border:1px solid #ccc} dt{font-size:9pt;color:#555} dd{margin:0;font-size:14pt;font-weight:700;font-variant-numeric:tabular-nums}
h2{margin:6mm 0 1.5mm;font-size:12pt;break-after:avoid}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{border:1px solid #888;padding:1.3mm 2mm;text-align:right} th{background:#f0f0f0;font-size:9pt}
th:first-child,td:first-child{text-align:left;overflow-wrap:anywhere} td:not(:first-child){white-space:nowrap}
tr{break-inside:avoid} tr.sum td{font-weight:700;background:#fafafa}
.note{margin-top:5mm;font-size:9pt;color:#555}`;

function table(title: string, first: string, groups: readonly TotalsGroup[], t: HonninTotals, rest: boolean): string {
  const line = (label: string, slips: number, qty: string, amount: number, cls = '') =>
    `<tr${cls}><td>${esc(label)}</td><td>${slips.toLocaleString('en-US')}</td><td>${esc(qty)}</td><td>${yen(amount)}</td></tr>`;
  // 合計は tfoot にしない（頁ごとに繰り返されて、途中の頁の小計に見える）
  return `<h2>${title}</h2><table><thead><tr><th>${first}</th><th>回数</th><th>重量・数量</th><th>金額</th></tr></thead><tbody>`
    + groups.map(g => line(g.label || '（記録なし）', g.slips, qtyText(g.qty), g.amount)).join('')
    + (rest && t.restSlips > 0 ? line('品目の明細に無い分', t.restSlips, '', t.restAmount) : '')
    + line('合計', t.count, qtyText(t.qty), t.amount, ' class="sum"') + '</tbody></table>';
}

/** @param who 画面で選んだ人。null なら「全部の伝票」 */
export function totalsPrintHtml(t: HonninTotals, who: TotalsPrintWho | null, printedAt: string, title: string): string {
  const sub = who ? [who.birth && `生年月日 ${who.birth.replace(/-/g, '/')}`, who.phone && `電話 ${who.phone}`].filter(Boolean).join('　') : '';
  const fact = (k: string, v: string) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>`
    + `<header><h1>取引の合計</h1><span>印刷 ${esc(printedAt)}</span></header>`
    + `<p class="who">${esc(who ? who.name : '全部の伝票')}</p>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}`
    + `<dl>${fact('取引の回数', `${t.count.toLocaleString('en-US')} 回`)}${fact('重量・数量', qtyText(t.qty))}`
    + `${fact('お支払いした金額（税込）', yen(t.amount))}${fact('期間', periodText(t) || '—')}</dl>`
    + table('月別', '月', t.months, t, false) + table('品目別', '品目', t.products, t, true)
    + '<p class="note">作廃した伝票・売却の伝票・まだ印刷していない伝票は入っていません。</p></body></html>';
}

/** 印刷ダイアログの既定ファイル名 */
export function totalsPrintTitle(who: TotalsPrintWho | null): string {
  return `取引の合計_${(who ? who.name : '全部の伝票').replace(/[\\/:*?"<>|\s]+/g, '')}`;
}
