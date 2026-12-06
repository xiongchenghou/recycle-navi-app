/**
 * 売鉄記録「入金待ち」の照合リスト（第 4 便④・大王 11-20 問答卡「系统里一键打印（推荐）」・草稿 WWLZrVbKbrqgD2eZRigaeV
 * 「照这版做（推荐）」＋「旧单不印，和画面一致（推荐）」）。
 *
 * <p>通帳と突き合わせるための紙。買主ごとに A4 縦 1 枚（多ければ続きの頁）・行ごとに空の ✓ 欄。
 * <b>紙に付けた ✓ は系統へ戻らない</b>（入金は画面の「入金を記録」で人が記録する）。ここは読むだけで何も書かない。</p>
 *
 * <p>載せるのは画面の「入金待ち」と同じ行だけ（{@link ledgerFilterHit}）＝ 11/1 より前の「旧・未照合」「入金の記録なし」は
 * 載らない（裁定 263）。紙は画面の言語で変えない（i18n を import しない・businessOutputIsolation 守衛）。</p>
 *
 * <p>後端の iText ではなくブラウザ印刷（仕入記録と同じ・{@link ./purchaseMatrixPrint}）。画面の印刷 CSS（伝票用の
 * `.print-area`）とぶつからないよう、独立した文書を隠した iframe に入れて刷る。</p>
 */
import type { InspectionBuyerTerms, SalesPeriodParams } from '../api/salesRecords';
import { ledgerFilterHit, type LedgerRow } from './saleLedger';

export interface ReconLine {
  date: string;
  label: string;
  total: number;
  paid: number;
  rest: number;
  dueDate: string | null;
  provisional: boolean;
  overdue: boolean;
}

export interface ReconBuyer {
  customerId: number | null;
  name: string;
  /** 「締め日 20日 ／ 支払日 10日」。両方入っていなければ「条件未設定」 */
  terms: string;
  lines: ReconLine[];
  restSum: number;
  overdueCount: number;
}

export interface ReconPage {
  buyer: ReconBuyer;
  lines: ReconLine[];
  /** この買主の中で何枚目か（1 から）・全部で何枚か */
  page: number;
  pages: number;
}

/** 1 枚に載せる行。1 行 1 段（品名は切る）なので、見出し・合計・確認欄を入れても A4 縦に収まる数 */
export const RECON_LINES_PER_PAGE = 24;

const num = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const dayText = (d: number) => (d >= 31 ? '末日' : `${d}日`);

export function reconTermsText(terms: InspectionBuyerTerms | undefined): string {
  if (!terms || terms.closingDay == null || terms.paymentDay == null) return '条件未設定';
  return `締め日 ${dayText(terms.closingDay)} ／ 支払日 ${dayText(terms.paymentDay)}`;
}

const lineLabel = (r: Pick<LedgerRow, 'firstName' | 'moreNames'>) =>
  (r.firstName || '—') + (r.moreNames > 0 ? ` 他${r.moreNames}` : '');

/**
 * 画面の行から紙に載せる買主を作る。入金待ちの行だけ・onlyBuyer があればその買主だけ。
 * 買主は名前順（同名は id 順）・行は売った日の順（同じ日は画面の並びのまま）。
 */
export function reconBuyers(rows: readonly LedgerRow[], termsOf: (customerId: number) => InspectionBuyerTerms | undefined,
  onlyBuyer: number | null = null): ReconBuyer[] {
  const map = new Map<string, ReconBuyer>();
  for (const r of rows) {
    if (!ledgerFilterHit(r, 'payWait')) continue;
    if (onlyBuyer != null && r.customerId !== onlyBuyer) continue;
    const key = r.customerId != null ? `id:${r.customerId}` : `name:${r.customerName}`;
    let b = map.get(key);
    if (!b) {
      b = { customerId: r.customerId, name: r.customerName || '（買主なし）',
        terms: r.customerId != null ? reconTermsText(termsOf(r.customerId)) : '条件未設定', lines: [], restSum: 0, overdueCount: 0 };
      map.set(key, b);
    }
    const rest = num(r.rest);
    b.lines.push({ date: r.date, label: lineLabel(r), total: num(r.receivableTotal), paid: num(r.paid), rest,
      dueDate: r.dueDate, provisional: r.dueProvisional, overdue: r.overdue });
    b.restSum += rest;
    if (r.overdue) b.overdueCount += 1;
  }
  const out = [...map.values()];
  for (const b of out) b.lines = b.lines.map((l, i) => ({ l, i })).sort((a, z) => (a.l.date < z.l.date ? -1 : a.l.date > z.l.date ? 1 : a.i - z.i)).map(x => x.l);
  return out.sort((a, z) => a.name.localeCompare(z.name, 'ja') || num(a.customerId) - num(z.customerId));
}

/** 買主ごとに頁を分ける（行が多い買主は続きの頁・見出しは毎頁・合計は最後の頁だけ） */
/**
 * 買主ごとの最後の頁は合計の行と確認者の欄（約 26mm）を持つので、行を {@link RECON_TAIL_ROOM} 行ぶん減らす
 * （A4 実測: 24 行＋合計＋確認者で 7mm はみ出し、確認者の欄が次の紙へ落ちた）。
 */
export const RECON_TAIL_ROOM = 2;

export function reconPages(buyers: readonly ReconBuyer[], perPage = RECON_LINES_PER_PAGE): ReconPage[] {
  const out: ReconPage[] = [];
  const lastCap = Math.max(1, perPage - RECON_TAIL_ROOM);
  for (const buyer of buyers) {
    const chunks: ReconLine[][] = [];
    let rest = buyer.lines;
    // 残りが最後の頁に収まるまで、1 行は必ず残して前の頁へ詰める（最後の頁が空にならない）
    while (rest.length > lastCap) {
      const take = Math.min(perPage, rest.length - 1);
      chunks.push(rest.slice(0, take));
      rest = rest.slice(take);
    }
    chunks.push(rest);
    chunks.forEach((lines, i) => out.push({ buyer, lines, page: i + 1, pages: chunks.length }));
  }
  return out;
}

/** 紙の頭に書く「どの期間の入金待ちか」。検索や絞り込みで画面が狭まっていれば言う（紙の件数が画面と同じ理由を残す） */
export function reconScopeText(period: SalesPeriodParams, narrowed: boolean, searching: boolean): string {
  const base = searching ? '検索の結果'
    : period.year != null && period.month != null ? `${period.year}年${period.month}月`
    : period.fiscalYear != null ? `${period.fiscalYear}年度`
    : period.year != null ? `${period.year}年` : '画面の期間';
  return `${base}の入金待ち${narrowed ? '（絞り込み中）' : ''}`;
}

const yen = (n: number) => n.toLocaleString('ja-JP');
/**
 * 金額の欄。紙の金額は「…」で切らない（通帳と 1 円まで突き合わせる紙）: 欄は 10 字（99,999,999）まで 10pt（合計行の太字も）で収まる幅に取り、
 * それより長い額（1 億円以上）だけ字を小さくして収める（A4 実測 2026-11-21）。
 */
const amt = (n: number) => { const s = yen(n); return `<td class="r${s.length > 10 ? ' tight' : ''}">${s}</td>`; };
const md = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}` : '—');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function dueCell(l: ReconLine): string {
  if (!l.dueDate) return '—';
  return `${l.overdue ? '<b>※</b>' : ''}${l.provisional ? '仮 ' : ''}${md(l.dueDate)}`;
}

function pageHtml(p: ReconPage, printedAt: string, scope: string): string {
  const b = p.buyer;
  const last = p.page === p.pages;
  const body = p.lines.map(l => `<tr><td class="c"><span class="box"></span></td><td>${md(l.date)}</td><td class="name">${esc(l.label)}</td>`
    + `${amt(l.total)}${amt(l.paid)}${amt(l.rest)}<td>${dueCell(l)}</td><td></td><td></td></tr>`).join('');
  const total = b.lines.reduce((a, l) => a + l.total, 0);
  const paid = b.lines.reduce((a, l) => a + l.paid, 0);
  const foot = last ? `<tfoot><tr><td colspan="3">合計 ${b.lines.length} 件</td>${amt(total)}${amt(paid)}${amt(b.restSum)}<td colspan="3"></td></tr></tfoot>` : '';
  const hasProvisional = b.lines.some(l => l.provisional);
  return `<section class="page">
<div class="ph"><div class="t">売掛金 照合リスト</div><div class="meta">${esc(scope)}<br>印刷 ${esc(printedAt)}</div></div>
<div class="buyer"><div class="n">${esc(b.name)} 御中${p.pages > 1 ? `（${p.page}/${p.pages}）` : ''}</div><div class="terms">${esc(b.terms)}</div></div>
<div class="sum"><span>入金待ち <b>${b.lines.length}</b> 件</span><span>残 合計 <b>¥${yen(b.restSum)}</b></span><span>うち期日超過 <b>${b.overdueCount}</b> 件</span></div>
<table><colgroup><col style="width:6%"><col style="width:8%"><col><col style="width:15%"><col style="width:15%"><col style="width:15%"><col style="width:12.5%"><col style="width:11%"><col style="width:6%"></colgroup>
<thead><tr><th>✓</th><th>売却日</th><th>品名</th><th>税込合計</th><th>入金済</th><th>残</th><th>入金予定日</th><th>通帳の日付</th><th>メモ</th></tr></thead>
<tbody>${body}</tbody>${foot}</table>
<div class="note"><div>※＝入金予定日を過ぎています。${hasProvisional ? '「仮」＝締め日・支払日が未設定のため系統が仮に置いた日です。' : ''}✓は通帳で確かめた印で、この紙は記録になりません。入金は画面の「入金を記録」で記録してください。</div>
${last ? '<div class="sign">確認者 <span></span> 確認日 <span></span></div>' : ''}
<div class="foot"><span>売鉄記録 › 入金待ち</span><span>${p.page} / ${p.pages}</span></div></div>
</section>`;
}

const CSS = `@page{size:A4 portrait;margin:12mm 12mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:'Hiragino Sans','Hiragino Kaku Gothic ProN','Yu Gothic Medium','Yu Gothic','Meiryo','Noto Sans JP',sans-serif;font-size:10pt;line-height:1.45}
.page{height:272mm;display:flex;flex-direction:column;break-after:page;page-break-after:always;overflow:hidden}
.page:last-child{break-after:auto;page-break-after:auto}
.ph{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:2mm}
.ph .t{font-size:16pt;font-weight:700;letter-spacing:.08em}
.ph .meta{text-align:right;color:#555;font-size:9pt}
.buyer{display:flex;justify-content:space-between;align-items:baseline;gap:4mm;margin:4mm 0 2mm}
.buyer .n{font-size:14pt;font-weight:700;min-width:0}
.buyer .terms{white-space:nowrap;flex-shrink:0}
.sum{display:flex;gap:8mm;margin-bottom:2.5mm}
.sum b{font-size:12pt}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-variant-numeric:tabular-nums}
th,td{border:1px solid #888;padding:1.4mm 1.6mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
th{background:#f0f0f0;font-weight:600;font-size:9pt}
td.r{text-align:right} td.c{text-align:center} td.tight{font-size:7.5pt}
.box{display:inline-block;width:4.2mm;height:4.2mm;border:1.5px solid #111;vertical-align:middle}
tfoot td{font-weight:700;background:#fafafa}
.note{margin-top:auto;padding-top:3mm;font-size:8.5pt;color:#555;display:flex;flex-direction:column;gap:2mm}
.sign{display:flex;gap:8mm;justify-content:flex-end;font-size:10pt;color:#111}
.sign span{display:inline-block;min-width:38mm;border-bottom:1px solid #111}
.foot{display:flex;justify-content:space-between;border-top:1px solid #aaa;padding-top:1mm;font-size:8pt}`;

/** 隠した iframe に入れる 1 枚の文書（買主ごとに改頁） */
export function reconChecklistHtml(pages: readonly ReconPage[], printedAt: string, scope: string, title: string): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>`
    + pages.map(p => pageHtml(p, printedAt, scope)).join('') + '</body></html>';
}

/** 印刷ダイアログの既定ファイル名（仕入記録と同じく日付を入れる） */
export function reconPrintTitle(printedDate: string): string {
  return `売掛金照合リスト_${printedDate.replace(/-/g, '')}`;
}

/** 「2026-11-21 10:32」 */
export function reconPrintedAt(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}`;
}

const CLEANUP_MS = 60_000;

/**
 * 文書を隠した iframe に入れて印刷ダイアログを出す。印刷ダイアログの既定名はタブ（上の文書）の title から来るので、
 * 印刷の間だけ差し替えて必ず戻す（{@link ./purchaseMatrixPrint} と同じ）。iframe は afterprint か 60 秒で外す。
 */
export function printReconHtml(html: string, title: string, doc: Document = document): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = doc.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('tabindex', '-1');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    let done = false;
    const cleanup = () => { if (done) return; done = true; frame.remove(); };
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) { cleanup(); reject(new Error('print frame')); return; }
      win.addEventListener('afterprint', cleanup);
      setTimeout(cleanup, CLEANUP_MS);
      const original = doc.title;
      doc.title = title;
      try {
        win.focus();
        win.print();
        resolve();
      } catch (e) {
        cleanup();
        reject(e);
      } finally {
        doc.title = original;
      }
    };
    frame.srcdoc = html;
    doc.body.appendChild(frame);
  });
}
