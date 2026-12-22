/**
 * 大きい開単窓（PC 専用）。Excel の「開単」ボタンで面板が開く。Web 版 開単画面の PC レイアウトと同じ並び。
 * 窓には Excel の API が無いので、保存（台帳 → 後端）と断網時の名簿引きは面板に頼む（channel.ts）。
 * 車号の照会・PDF の取得・大秤の読み値・前回売値は窓が自分で後端へ（面板から預かったログインで）。
 * 右の列は大秤の方块（scale.ts）と合計。品名の ▼・F2・空欄で Space は商品選択（productPick.ts）。
 */
/** 大窓の中は日本語 1 つ（字が日本語だけなので、iframe・大秤も揃える・大王 11-19「两边要统一」・Excel 既定は日本語） */
import { loginRequest } from './relogin';
import { ApiError, createApi, type Session } from './api';
import { connectParent, type ParentLink, type ToChild } from './channel';
import { parseNum } from './keyflow';
import { report } from './metrics';
import { computeLine, computeTotals, emptyLine, inLedger, isBlankLine, isSlipLine, isUnpricedLine, newDraft, saleRate, slipNoLabel, unpricedNote, unpricedRows, validateForSave, type Draft, type Line, type PaymentMethod, type SlipType } from './model';
import { PRINT_CONFIRM } from './printConfirm';
import { KEPT_PRINT_NOTE, printView } from './printView';
import { LEDGER_ASK, alreadyConfirmed, ledgerAsk, ledgerFace, localStamp } from './ledgerConfirm';
import { continuationSizes, splitNote } from './continuation';
import { FIELD_LABEL, NOISE_KG, RESERVE_TIMEOUT_MS, band, nextAfterTake, pressAction, reservationStep, startScaleLoop, takeRefusal, targetFor, type Band, type Field, type ScaleBoth } from './scale';
import { candEnter, candMove, plateOutcome, PLATE_CANDS_HINT } from './plateCands';
import { candView, type CandHit } from './candRow';
import { plateButtonText, plateFromHit } from './plateDetail';
import { NAME_DEBOUNCE_MS, PLATE_DEBOUNCE_MS, nameSearchWanted, plateTyped } from './custSearch';
import { canPay, copyToNextEmpty, gridNext, pickProduct, PICK_FROM_LIST, productEnter, salePriceSource, setCustomer, setPrice, switchType, type Col } from './slipEdit';
import { keptSyncedNote } from './ledger';
import { uuid } from './store';
import { suggest, type Product } from './suggest';
import { hasUnsavedInput, type DiscardKind } from './discard';
import { tabCloseView } from './tabCloseView';
import { CLEAR_BLOCK_TEXT, UNDO_FULL, UNDO_MS, clearBlock, clearSummary, isClearShortcut, isPristine, undoPlace, unheld } from './clearSlip';
import { meterFace, renderMeter } from './scaleMeter';
import { recentView } from './recent';
import type { HistorySlip } from './api';
import { footTotals } from './gridFoot';
import { MAX_TABS, TAB_FULL, afterNew, keepable, otherTabWithPlate, restoredNote, slipHeader, tabLabel, tabParts, tabStatus, type Kept, cardFromDraft } from './tabs';
import { editSaveError } from './reopen';
import { conflictRows, conflictTexts, conflictTitle, totalRow } from './conflict';
import { isPickerMsg, type PlateReq, type PrintView, type TabCloseTab, matchPicked, pickerMsg, pickerUrl, type PickerMsg } from './pickerBridge';
import { editKey, watchSlip, type WebMark } from './webWatch';
import type { Conflict } from './sync';
import type { WebSlip } from './webPull';
import { applyModLabels, modLabel } from './platformKey';
import { SCALE_METER_COLOR_KEY, applyScaleMeterColor, readScaleMeterColor } from './scaleMeterColor';

const T0 = performance.now();
const API_BASE: string = import.meta.env.VITE_API_BASE || '/api'; // 本機の小服務（と dev の vite）が /api を後端へ転送する
/** 表は画面の高さいっぱいに行を並べる（下に空白を残さない）。最低 7 行 */
let fitRows = 7;
function measureFit(): boolean {
  const wrap = document.getElementById('grid-wrap');
  const head = wrap?.querySelector('thead');
  const row = wrap?.querySelector('tbody tr');
  if (!wrap || !head || !row) return false;
  const n = Math.max(7, Math.floor((wrap.clientHeight - head.getBoundingClientRect().height - 2) / row.getBoundingClientRect().height));
  if (n === fitRows) return false;
  fitRows = n;
  return true;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const yen = (n: number) => `¥${Math.trunc(n).toLocaleString('ja-JP')}`;
const kg = (n: number) => n.toLocaleString('ja-JP', { minimumFractionDigits: 1, maximumFractionDigits: 2 });

let session: Session | undefined;
/** 面板の端末ID（商品選択の本機設定をブックごとに分ける） */
let book: string | undefined;
let products: Product[] = [];
let draft: Draft = newDraft(uuid());
let curRow = 0;
let customerFound = false;
let suggList: Product[] = [];
let suggIdx = 0;
let busy = false;
let pdfUrl: string | undefined;
/** 前回売値（品目名 → 最新の販売単価）。起動時に後端から・断網なら前回の写し */
let saleRefs: Map<string, number> | null = loadRefs();
const api = createApi(API_BASE, () => session?.token);

let link: ParentLink;

/* ---------- 面板からの便り ---------- */

const platePending = new Map<number, (hits: Array<{ id: number; name: string; region?: string }>) => void>();
let saveStarted = 0;

function onParent(m: ToChild) {
  switch (m.t) {
    case 'init':
      if (firstLogin) { firstLogin = false; hideRelogin(); reloginTexts(); }
      session = m.session;
      book = m.book;
      products = m.products;
      $('who').textContent = `入力者 ${m.session.operatorName}`;
      setOnline(m.online);
      $('boot').hidden = true;
      restoreTabs(m.restore ?? []);
      void refreshSaleRefs();
      startScale();
      report('dialog_ready', performance.now() - T0, { products: products.length, sinceNavStart: Math.round(performance.now()) });
      // 商品選択（Web の ProductSelector）は大窓が出た後の空き時間に先読み。大窓の開きは待たせない
      (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300)))(() => preloadPicker());
      $<HTMLInputElement>('f-plate').focus();
      return;
    case 'session':
      session = m.session;
      $('who').textContent = `入力者 ${m.session.operatorName}`;
      hideRelogin();
      webPicker.renew();
      return;
    case 'needLogin':
      // 初回（まだ誰も入っていない）: 開単画面の上に同じ入り直し箱を「初回」の文言で。通ると面板が init を送る
      firstLogin = true;
      $('boot').hidden = true;
      $('rl-t').textContent = 'ログインしてください';
      $('rl-note').textContent = 'ログインすると、そのまま開単画面になります。';
      $('rl-later').textContent = 'Excel に戻る';
      if (m.code && !$<HTMLInputElement>('rl-code').value) $<HTMLInputElement>('rl-code').value = m.code;
      showRelogin();
      return;
    case 'loginFailed':
      reloginBusy(false);
      $('rl-err').textContent = m.message;
      $<HTMLInputElement>('rl-pw').select();
      return;
    case 'status':
      setOnline(m.online);
      $('sync').textContent = m.pending;
      $('sync').title = m.pending; // 狭いと … で切れる
      $('sync').className = m.pending.includes('要確認') ? 'sync bad' : m.pending ? 'sync wn' : 'sync';
      $('prov-bar').hidden = !m.provisional;
      $('save-bar').hidden = !m.unsaved;
      if (m.kept && m.kept.clientId === draft.clientId && isKept()) {
        $('p-title').textContent = m.kept.title;
        const note = keptSyncedNote(m.kept.title);
        if (note) $('p-note').textContent = note;
      }
      return;
    case 'plate':
      platePending.get(m.seq)?.(m.hits);
      platePending.delete(m.seq);
      return;
    case 'saved':
      endSave();
      if (marks.get(m.draft.clientId)?.kind === 'changed' || marks.get(m.draft.clientId)?.kind === 'reloaded') marks.delete(m.draft.clientId);
      draft = m.draft;
      report('dialog_save', performance.now() - saveStarted, { slipNo: draft.slipNo });
      renderAll();
      sendTabs();
      void showPdf();
      return;
    case 'kept':
      endSave();
      draft = typeof m.slipNo === 'number' ? { ...draft, slipNo: m.slipNo } : { ...draft, provisionalNo: m.slipNo };
      renderAll();
      sendTabs();
      showKept(m.slipNo, m.check, m.note);
      return;
    case 'localDone':
      localWait?.(m);
      localWait = undefined;
      return;
    case 'open':
      openTabWith(m.draft, m.note);
      return;
    case 'conflict':
      showConflict(m.conflict);
      return;
    case 'web':
      applyWeb(m.slips, m.at);
      return;
    case 'failed':
      endSave();
      msg(m.relogin ? 'ログインの期限が切れました。ログインし直してから、もう一度「保存」を押してください（入力はこのまま残っています）。' : `保存できませんでした: ${m.message}`, 'bad');
      if (m.relogin) showRelogin();
      return;
  }
}

/* ---------- 期限切れ: 大窓の中で入り直す（relogin.ts） ---------- */
/** 初回ログイン（needLogin）中。この間は後ろに開単画面が無いので「あとで」は Excel に戻る */
let firstLogin = false;
function reloginTexts() {
  $('rl-t').textContent = 'ログインの期限が切れました';
  $('rl-note').textContent = 'ここで入り直すと、打っている伝票も商品選択もこのまま続きます。';
  $('rl-later').textContent = 'あとで';
}
function reloginLater() {
  // 初回はまだ標签を戻していない＝ここで stash/sendTabs すると、前に残した打ちかけを空の標签で上書きする。閉じるだけ
  if (firstLogin) link.send({ t: 'close' }); else hideRelogin();
}
function showRelogin() {
  if (!$('rl').hidden) return;
  $('rl-err').textContent = '';
  reloginBusy(false);
  $('rl').hidden = false;
  const code = $<HTMLInputElement>('rl-code');
  (code.value ? $<HTMLInputElement>('rl-pw') : code).focus();
}
function hideRelogin() {
  $<HTMLInputElement>('rl-pw').value = '';
  $('rl').hidden = true;
}
function reloginBusy(on: boolean) {
  const b = $<HTMLButtonElement>('rl-go');
  b.disabled = on;
  b.textContent = on ? 'ログイン中…' : 'ログイン';
}
function submitRelogin() {
  const r = loginRequest($<HTMLInputElement>('rl-code').value, $<HTMLInputElement>('rl-pw').value);
  if ('error' in r) { $('rl-err').textContent = r.error; return; }
  $('rl-err').textContent = '';
  reloginBusy(true);
  link.send(r);
}
/** 入り直し窓が出ている間は大窓の近道を止める（Esc＝あとで）。打った字は欄へ */
function reloginKey(e: KeyboardEvent): boolean {
  if ($('rl').hidden) return false;
  if (e.key === 'Escape') { e.preventDefault(); reloginLater(); }
  return true;
}

function setOnline(on: boolean) {
  const s = $('st');
  // 札は短く（長い札は 800 幅で見出しを 1 段増やし、下の保存ボタンを画面外へ押した）。説明は title で読める
  s.textContent = on ? '接続中' : '離線';
  s.title = on ? '' : '離線：台帳に残して、つながったら後で送ります';
  s.className = `dot ${on ? 'ok' : 'wn'}`;
}

function msg(text: string, kind: '' | 'ok' | 'wn' | 'bad' = '') {
  const m = $('msg');
  m.textContent = text;
  m.className = `msg ${kind}`;
}

/* ---------- 表 ---------- */

function lineAt(i: number): Line {
  while (draft.lines.length <= i) draft.lines.push(emptyLine());
  return draft.lines[i];
}

function rowCount() {
  let last = -1;
  draft.lines.forEach((l, i) => { if (!isBlankLine(l)) last = i; });
  return Math.max(last + 2, fitRows);
}

/** Web が開いている伝票を変えた印（clientId → 印・webWatch.ts）。作廃・完了は直せない */
const marks = new Map<string, WebMark & { seen?: boolean }>();
const webLockOf = (id: string) => { const k = marks.get(id)?.kind; return k === 'void' || k === 'done'; };
const webLock = () => webLockOf(draft.clientId);
const locked = () => inLedger(draft) || webLock();

function cellInput(i: number, c: Col): HTMLInputElement | null {
  return document.querySelector(`#rows input[data-r="${i}"][data-c="${c}"]`);
}

function renderRows() {
  const tb = $('rows');
  tb.innerHTML = '';
  const n = rowCount();
  for (let i = 0; i < n; i++) {
    const tr = document.createElement('tr');
    tr.dataset.r = String(i);
    const td = (cls = '') => { const x = document.createElement('td'); if (cls) x.className = cls; tr.append(x); return x; };
    td('n').textContent = String(i + 1);
    const inp = (c: Col, ph = '') => {
      const x = document.createElement('input');
      x.dataset.r = String(i);
      x.dataset.c = c;
      x.autocomplete = 'off';
      x.placeholder = ph;
      x.disabled = locked();
      if (c === 'product') { x.className = 'name'; x.setAttribute('role', 'combobox'); } else x.inputMode = 'decimal';
      const cell = td();
      cell.dataset.c = c;
      cell.append(x);
      return x;
    };
    inp('product', i === 0 ? '品名（F2）' : ''); // 「F2 一覧」まで書くと狭い窓で切れた。F2 の意味は上の操作案内に出ている
    const tri = document.createElement('button');
    tri.className = 'tri'; tri.type = 'button'; tri.textContent = '▼'; tri.tabIndex = -1; tri.title = '商品選択（F2）';
    tri.disabled = locked();
    tri.addEventListener('mousedown', (e) => e.preventDefault());
    tri.addEventListener('click', () => openPicker(i));
    tr.lastElementChild!.append(tri);
    inp('gross'); inp('tare'); inp('dust'); inp('deduction');
    td('calc net');
    inp('price');
    td('calc amt');
    const acts = document.createElement('div');
    acts.className = 'rowacts';
    const cp = document.createElement('button');
    cp.className = 'cp'; cp.type = 'button'; cp.title = '品名・単価を次の空き行へコピー'; cp.textContent = '⧉'; cp.tabIndex = -1;
    cp.disabled = locked();
    cp.addEventListener('click', () => copyRow(i));
    const x = document.createElement('button');
    x.className = 'x'; x.type = 'button'; x.title = 'この行を消す'; x.textContent = '×'; x.tabIndex = -1;
    x.disabled = locked();
    x.addEventListener('click', () => clearRow(i));
    acts.append(cp, x);
    td().append(acts);
    tb.append(tr);
    paintRow(i);
  }
  paintGhost();
}

const show = (v: number) => (v ? String(v) : '');

/** 行 i の欄を下書きの値で塗る（打っている最中の欄は触らない） */
function paintRow(i: number) {
  const l = lineAt(i);
  const set = (c: Col, v: string) => {
    const el = cellInput(i, c);
    if (el && el !== document.activeElement) el.value = v;
  };
  set('product', l.productName);
  set('gross', show(l.gross));
  set('tare', show(l.tare));
  set('dust', show(l.dustRate));
  set('deduction', show(l.weightDeduction));
  set('price', show(l.unitPrice));
  const tr = document.querySelector<HTMLTableRowElement>(`#rows tr[data-r="${i}"]`);
  if (!tr) return;
  const blank = isBlankLine(l);
  tr.classList.toggle('empty', blank);
  const c = computeLine(l, draft.slipType);
  tr.querySelector('.net')!.textContent = blank ? '' : kg(c.netWeight);
  tr.querySelector('.amt')!.textContent = blank ? '' : yen(c.amount);
  const price = cellInput(i, 'price');
  price?.classList.toggle('hand', !!l.priceByHand);
  price?.classList.toggle('zero', !blank && !l.unitPrice);
  const unpriced = isUnpricedLine(l);
  tr.classList.toggle('unpriced', unpriced); // Web と同じ: 単価の無い行は灰色・伝票に入らない
  const wm = marks.get(draft.clientId);
  for (const c of ['product', 'gross', 'tare', 'dust', 'deduction', 'price'] as const) {
    const cell = cellInput(i, c)?.parentElement;
    if (!cell) continue;
    const h = wm?.kind === 'changed' ? wm.cells[`${i}:${c}`] : undefined;
    if (h) cell.dataset.web = h; else delete cell.dataset.web;
  }
  tr.title = unpriced ? unpricedNote(1) : '';
  if (price) price.title = unpriced ? unpricedNote(1) : l.priceByHand ? '手で打った単価（区分を切り替えても変えない）' : '品目の単価';
  for (const f of ['gross', 'tare'] as Field[]) {
    const el = cellInput(i, f);
    el?.classList.toggle('from-scale', takes.has(takeKey(i, f)));
    if (el) el.title = takes.has(takeKey(i, f)) ? '大秤から入れた値（消すと読み値を返します）' : '';
  }
}

function renderTotals() {
  queueTabs();
  const t = computeTotals(draft);
  const sale = draft.slipType === 'SALE';
  $('t-total').textContent = yen(t.totalAmount);
  $('t-total').style.setProperty('--len', String(yen(t.totalAmount).length));
  // 表の最後の「合計」行（Web と同じ: 総重量・正味・金額）
  const f = footTotals(draft);
  $('f-gross').textContent = f.gross ? kg(f.gross) : '';
  $('f-net').textContent = f.net ? kg(f.net) : '';
  $('f-amt').textContent = f.amount ? yen(f.amount) : '';
  $('f-amt').dataset.digits = String(Math.trunc(Math.abs(f.amount)).toString().length);
  $('t-tax').textContent = yen(t.taxAmount);
  $('t-ex').textContent = yen(t.totalAmount - t.taxAmount);
  $('t-weight').innerHTML = `${kg(t.totalNetWeight)}<i>kg</i>`;
  $('tax-lbl').textContent = sale ? `消費税（外税 ${saleRate(draft)}%）` : 'うち消費税（10%）';
  $('cash-lbl').textContent = sale ? 'ご請求金額（税込）'
    : draft.paymentMethod === 'MONTHLY' ? '月結（今日はお渡しなし）'
    : draft.paymentMethod === 'TRANSFER' ? 'お振込する金額（税込）' : 'お渡しする現金（税込）';
  const n = draft.lines.filter(isSlipLine).length;
  const sheets = continuationSizes(n).length;
  $('t-lines').textContent = sheets > 1 ? `${n} 行・${sheets} 枚` : `${n} 行`; // 7 行を超えたら続き伝票に分かれることを保存前から見せる
  const u = unpricedRows(draft).length;
  $('t-lines').title = [splitNote(n), u ? unpricedNote(u) : ''].filter(Boolean).join('\n');
  $('t-lines').classList.toggle('wn', u > 0);
  $('sum-name').textContent = draft.customerName.trim() ? `${draft.customerName.trim()} 様` : '顧客名';
  $('sum-name').title = draft.customerName.trim(); // 右の列は狭いので長い名前は「…」で切る。全部は左の顧客名欄と、ここにマウスを載せると出る
}

function renderTrade() {
  const sale = draft.slipType === 'SALE';
  $('app').className = `app ${sale ? 'sale' : 'buy'}`;
  $('kind-badge').textContent = sale ? '販売' : '買取';
  for (const b of $('seg-type').querySelectorAll('button')) {
    const on = b.dataset.v === draft.slipType;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
    b.disabled = locked();
  }
  $('seg-pay').classList.toggle('off', sale);
  for (const b of $('seg-pay').querySelectorAll('button')) {
    const v = b.dataset.v as PaymentMethod;
    const on = !sale && v === draft.paymentMethod;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
    b.disabled = locked() || sale || !canPay(draft, v);
  }
  $('pay-note').textContent = sale ? '販売は支払方法を選びません' : draft.customerId == null ? '月結・振込は登録済みのお客様だけ' : '';
  $('slip-no').textContent = slipHeader(draft);
  renderClear();
  $('price-unit').textContent = sale ? '¥/kg 売値' : '¥/kg';
  renderRecent();
}

function renderAll() {
  renderTrade();
  renderRows();
  renderTotals();
  const lockedNow = locked();
  for (const id of ['f-plate', 'f-customer', 'f-remarks']) $<HTMLInputElement>(id).disabled = lockedNow;
  $<HTMLInputElement>('f-plate').value = draft.plateNo;
  $<HTMLInputElement>('f-customer').value = draft.customerName;
  $<HTMLButtonElement>('b-plate').disabled = lockedNow;
  paintPlate();
  $<HTMLInputElement>('f-remarks').value = draft.remarks ?? '';
  renderScale();
  renderWebBar();
  renderTabs();
}

/** 開いている伝票が Web で変わった帯（黄＝直された・赤＝作廃・灰＝完了）。読み込んだだけ（紫の点）は帯を出さない */
function renderWebBar() {
  const m = marks.get(draft.clientId);
  const bar = $('web-bar');
  // 作廃・完了は保存できない（save() でも止める）。押せそうに見せない
  if (!busy) $<HTMLButtonElement>('b-save').disabled = webLock();
  renderClear();
  const show = !!m && m.kind !== 'reloaded';
  bar.hidden = !show;
  if (!show) return;
  bar.className = `web-bar ${m!.kind}`;
  $('web-text').textContent = m!.text;
  $('web-copy').hidden = m!.kind !== 'void';
}

/** 拉回で届いた伝票を、開いている標签に当てる（webWatch.ts）。打っている欄の光標は動かさない */
function applyWeb(list: Array<{ slip: WebSlip; who: string; by?: string }>, at: string) {
  if (!tabs.length) return;
  stash();
  let redraw = false, hints = false;
  tabs.forEach((t, i) => {
    for (const { slip, who, by } of list) {
      if (i === active && busy) continue; // 保存の返事を待っている標签は返事に任せる
      const w = watchSlip(t.draft, t.orig ?? '', slip, at, who, by);
      if (!w) continue;
      if (w.draft) { t = tabs[i] = { ...t, draft: w.draft, orig: editKey(w.draft) }; if (i === active) draft = w.draft; }
      marks.set(t.draft.clientId, { ...w.mark, seen: i === active });
      report('dlg_web_mark', 0, { kind: w.mark.kind });
      if (i === active) { if (w.mark.kind === 'changed') hints = true; else redraw = true; }
      // 帯が出る（直された・作廃・完了）ときは下の注記（「直しています」「読み込みました」）が古い嘘になるので消す
      if (i === active) msg(w.mark.kind === 'reloaded' ? w.mark.text : '', 'wn');
    }
  });
  if (redraw) {
    const el = document.activeElement as HTMLInputElement | null;
    const at2 = el?.dataset?.r != null ? { r: Number(el.dataset.r), c: el.dataset.c as Col } : undefined;
    renderAll();
    if (at2 && !locked()) cellInput(at2.r, at2.c)?.focus();
  } else if (hints) {
    for (let i = 0; i < rowCount(); i++) paintRow(i);
    renderWebBar();
  }
  renderTabs();
  sendTabs();
}

/** 打った内容を新しい伝票（番号なし・自動では保存しない）として標签に開く */
function copyToNewTab(src: Draft, note: string) {
  const copy: Draft = { ...JSON.parse(JSON.stringify(src)), clientId: uuid(), edit: undefined, saved: undefined, slipNo: undefined, provisionalNo: undefined };
  openTabWith(copy, note);
}

function markCur(i: number) {
  curRow = i;
  for (const tr of document.querySelectorAll('#rows tr')) tr.classList.toggle('cur', (tr as HTMLElement).dataset.r === String(i));
}

function focusCell(i: number, c: Col) {
  if (i < 0) { $<HTMLInputElement>('f-customer').focus(); return; }
  if (i >= document.querySelectorAll('#rows tr').length) renderRows();
  const el = cellInput(i, c);
  if (!el) return;
  el.focus();
  el.select();
  el.scrollIntoView({ block: 'nearest' });
}

function clearRow(i: number) {
  if (locked()) return;
  shiftTakes(i);
  draft.lines.splice(i, 1);
  if (!draft.lines.length) draft.lines.push(emptyLine());
  renderRows();
  renderTotals();
  focusCell(Math.min(i, rowCount() - 1), 'product');
}

/** ⧉ 品名・単価・ダスト率を次の空き行へ（重量は量り直す）。写した行の総重量へ */
function copyRow(i: number) {
  if (locked()) return;
  const r = copyToNextEmpty(draft.lines, i);
  if (!r) { msg('品名の無い行はコピーできません', 'wn'); return; }
  draft.lines = r.lines;
  renderRows();
  renderTotals();
  focusCell(r.row, 'gross');
}

/* ---------- 候補 ---------- */

function closeSugg() {
  $('sugg').hidden = true;
  suggList = [];
}

function renderSugg(input: HTMLInputElement) {
  const box = $('sugg');
  suggList = suggest(products, input.value);
  if (!suggList.length || products.some((p) => p.name === input.value)) return closeSugg();
  suggIdx = Math.min(suggIdx, suggList.length - 1);
  box.innerHTML = '';
  suggList.forEach((p, k) => {
    const d = document.createElement('div');
    d.setAttribute('role', 'option');
    d.className = k === suggIdx ? 'hl' : '';
    d.textContent = p.name;
    const s = document.createElement('span');
    s.textContent = priceLabel(p);
    d.append(s);
    d.addEventListener('mousedown', (e) => { e.preventDefault(); pick(Number(input.dataset.r), p); });
    box.append(d);
  });
  // 打っている品名の欄の真下に出す（表の中で位置を取る）
  const wrap = $('grid-wrap').getBoundingClientRect();
  const r = input.getBoundingClientRect();
  box.style.left = `${r.left - wrap.left + $('grid-wrap').scrollLeft}px`;
  box.style.top = `${r.bottom - wrap.top + $('grid-wrap').scrollTop}px`;
  box.style.width = `${Math.max(r.width, 320)}px`;
  box.hidden = false;
  box.querySelector('.hl')?.scrollIntoView({ block: 'nearest' });
}

/** 候補・商品選択の右に出す単価。販売は 売 ¥X（主档）／前売 ¥X（前回売値）／売値なし（Web と同じ言い分け） */
function priceLabel(p: Product): string {
  if (draft.slipType !== 'SALE') return p.unitPrice ? `${yen(p.unitPrice)}/kg` : '';
  const s = salePriceSource(p, saleRefs);
  return !s ? '売値なし' : s.source === 'MASTER' ? `売 ${yen(s.price)}` : `前売 ${yen(s.price)}`;
}

function pick(i: number, p: Product) {
  draft.lines[i] = pickProduct(lineAt(i), p, draft.slipType, saleRefs);
  closeSugg();
  msg('');
  const el = cellInput(i, 'product');
  if (el) el.value = p.name;
  paintRow(i);
  renderTotals();
  if (draft.slipType === 'SALE' && !draft.lines[i].unitPrice) msg(`${p.name} は売値がありません。単価を入れてください`, 'wn');
  // 最後の行で品名を選んだら、下に空の行を 1 本足す（打鍵の経路 onCellInput を通らないため）
  if (document.querySelectorAll('#rows tr').length < rowCount()) renderRows();
  focusCell(i, 'gross');
}

/* ---------- 入力 ---------- */

function onCellInput(el: HTMLInputElement) {
  const i = Number(el.dataset.r);
  const c = el.dataset.c as Col;
  const l = lineAt(i);
  const t = performance.now();
  if (c === 'product') {
    l.productName = el.value;
    const exact = products.find((p) => p.name === el.value.trim());
    if (exact && l.productId !== exact.id) draft.lines[i] = pickProduct(l, exact, draft.slipType, saleRefs);
    else if (!exact) l.productId = undefined;
    suggIdx = 0;
    renderSugg(el);
  } else {
    const v = parseNum(el.value);
    el.classList.toggle('bad', Number.isNaN(v));
    const val = Number.isNaN(v) ? 0 : v;
    if ((c === 'gross' || c === 'tare') && takes.has(takeKey(i, c))) releaseTake(i, c);
    if (c === 'price') draft.lines[i] = setPrice(l, val);
    else if (c === 'gross') l.gross = val;
    else if (c === 'tare') l.tare = val;
    else if (c === 'dust') l.dustRate = val;
    else if (c === 'deduction') l.weightDeduction = val;
  }
  paintRow(i);
  renderTotals();
  paintGhost();
  // rowCount() は打った後の値（i+2）なので比べられない。画面に出ている行の数で見る
  if (i >= document.querySelectorAll('#rows tr').length - 1 && !isBlankLine(draft.lines[i])) {
    // 最後の行に打ち始めたら、下に空の行を 1 本足す（打っている欄の焦点は保つ）
    const keep = { c, s: el.selectionStart };
    renderRows();
    const again = cellInput(i, keep.c);
    again?.focus();
    if (again && keep.s != null) again.setSelectionRange(keep.s, keep.s);
  }
  report('dlg_keystroke_to_amount', performance.now() - t, { col: c });
}

function onCellKey(e: KeyboardEvent, el: HTMLInputElement) {
  if (e.isComposing) return; // 変換確定の Enter は欄移動にしない
  const i = Number(el.dataset.r);
  const c = el.dataset.c as Col;
  const sugg = c === 'product' && !$('sugg').hidden && suggList.length > 0;
  if (sugg && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    suggIdx = (suggIdx + (e.key === 'ArrowDown' ? 1 : suggList.length - 1)) % suggList.length;
    renderSugg(el);
    return;
  }
  if (sugg && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSugg(); return; }
  if (c === 'product' && e.key === ' ' && !el.value) { e.preventDefault(); openPicker(i); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const j = i + (e.key === 'ArrowDown' ? 1 : -1);
    if (j >= 0 && j < rowCount()) focusCell(j, c);
    return;
  }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  if (c === 'product' && !e.shiftKey) {
    const l = lineAt(i);
    const hits = suggest(products, el.value);
    const act = productEnter({ productId: l.productId, text: el.value, hits: hits.length });
    if (act === 'pick') { pick(i, (sugg && suggList[suggIdx]) || hits[0]); return; }
    if (act === 'reject') { msg(`${i + 1} 行目: ${PICK_FROM_LIST}（F2 で一覧）`, 'wn'); el.select(); return; }
  }
  closeSugg();
  const to = gridNext(c, e.shiftKey);
  const j = i + to.dRow;
  // 最後の行より下へは、今の行に何か入っているときだけ（空の行を延々と足さない）
  if (j >= rowCount() && isBlankLine(lineAt(i))) { el.select(); return; }
  if (j < 0) { $<HTMLInputElement>('f-customer').focus(); return; }
  focusCell(j, to.col);
}

/* ---------- お客様 ---------- */

let plateSeq = 0;
/** typing＝打ちながらの照会（Web と同じ）: 選び済みの客は車号を打ち替えても消さない（11-06 の規則） */
async function lookupPlate(opts: { typing?: boolean } = {}) {
  const plateEl = $<HTMLInputElement>('f-plate');
  const nameEl = $<HTMLInputElement>('f-customer');
  const plate = plateEl.value.trim();
  draft.plateNo = plate;
  const seq = ++plateSeq;
  const card = $('cust-card');
  const tag = $('cust-tag');
  if (!opts.typing || draft.customerId == null) {
    customerFound = false;
    draft = setCustomer(draft, undefined, nameEl.value);
    card.hidden = true;
  }
  closeCands();
  tag.textContent = plate ? '照会中…' : '';
  tag.className = 'tag';
  renderTrade();
  if (!plate) return;
  const typedBefore = nameEl.value;
  const t = performance.now();
  let hits: Hit[];
  let local = false;
  try {
    hits = await api.customersByPlate(plate);
    report('dlg_plate_lookup', performance.now() - t, { hits: hits.length });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { tag.textContent = 'ログイン切れ（面板で入り直して）'; return; }
    local = true;
    hits = await new Promise((resolve) => {
      platePending.set(seq, resolve);
      link.send({ t: 'plate', seq, plate });
      setTimeout(() => { if (platePending.delete(seq)) resolve([]); }, 3000);
    });
  }
  if (seq !== plateSeq) return; // 車号が打ち直された
  if (plateOutcome(hits.length) === 'cands' && nameEl.value === typedBefore) {
    // 1 人でも人が選ぶまで決めない（大王 11-19・Web の車号候補と同じ・plateCands.ts）
    tag.textContent = PLATE_CANDS_HINT(hits.length);
    tag.className = 'tag wn';
    showCands(hits, local, 'plate');
  } else if (draft.customerId != null) {
    tag.textContent = ''; // 選び済みの客のまま（「新客」と言わない）
  } else {
    tag.textContent = hits.length ? `${hits.length} 人該当・名前を入れて` : local ? '照会できず（そのまま入力可）' : '新客';
    tag.className = 'tag wn';
  }
  renderTrade();
  renderTotals();
}

type Hit = CandHit;
/** 会社既定と違う販売税率の客は名乗る（販売の外税がその率になる） */
const taxNote = (c: Hit) => c.salesTaxRate != null && saleRate({ taxRate: Number(c.salesTaxRate) }) !== saleRate({}) ? `販売税率 ${Number(c.salesTaxRate)}%` : '';
const hitSub = (c: Hit, local: boolean) =>
  [taxNote(c), // 狭い窓で切れないよう先頭
    c.region, c.lastTransactionAt ? `前回 ${c.lastTransactionAt.slice(5, 10).replace('-', '/')}` : '',
    local ? '手元の名簿から' : ''].filter(Boolean).join(' ・ ');

/** 客の ✓ 札を描く（候補から選んだ時・札の残っていない標签を開いた時） */
function paintCard(name: string, subText: string) {
  const card = $('cust-card');
  card.innerHTML = '';
  const chk = document.createElement('span'); chk.className = 'chk'; chk.textContent = '✓';
  const box = document.createElement('div');
  const b = document.createElement('b'); b.textContent = name;
  const sub = document.createElement('span'); sub.textContent = subText;
  box.append(b, sub);
  card.append(chk, box);
  card.title = subText ? `${name}　${subText}` : name; // 狭い窓・長い名前は … で切るので全文はここ
  card.hidden = false;
}

function chooseCustomer(c: Hit, local: boolean) {
  paintCard(`${c.name} 様`, hitSub(c, local));
  $('cust-tag').textContent = '';
  customerFound = true;
  draft = setCustomer(draft, c);
  // 車牌詳細は档案の値（この車号で切った別の車ならその時の値・この伝票だけ）。Web の pendingPlate* と同じ
  const pd = plateFromHit(c, $<HTMLInputElement>('f-plate').value);
  if (pd.plateRegion || pd.plateClass || pd.plateKana || !draft.plateRegion && !draft.plateClass && !draft.plateKana || draft.plateAuto) {
    draft = { ...draft, plateRegion: pd.plateRegion, plateClass: pd.plateClass, plateKana: pd.plateKana, plateAuto: true, plateHistoryCar: pd.historyCar };
  }
  paintPlate();
  const nameEl = $<HTMLInputElement>('f-customer');
  nameEl.value = c.name;
  renderTrade();
  renderTotals();
  if (document.activeElement === nameEl || document.activeElement === $('f-plate')) focusFirstEmpty();
}

/* 車号候補（1 人でも出す・最初はだれも光らない） */
let cands: { hits: Hit[]; local: boolean; idx: number | null; mode: 'plate' | 'name' } | null = null;
function closeCands() { cands = null; $('cands').hidden = true; }
function showCands(hits: Hit[], local: boolean, mode: 'plate' | 'name') {
  cands = { hits, local, idx: null, mode };
  $('cands').setAttribute('aria-label', mode === 'plate' ? '同じ車号のお客様' : '名前が近いお客様');
  paintCands();
}
function paintCands() {
  const box = $('cands');
  if (!cands) { box.hidden = true; return; }
  box.innerHTML = '';
  const typedPlate = $<HTMLInputElement>('f-plate').value;
  const n = cands.hits.length;
  // Web の候補行と同じ材料（candRow.ts）: 名前＋目印／いつもの品目・地区・車牌／右に実績
  cands.hits.forEach((c, k) => {
    const v = candView(c, { local: cands!.local, typedPlate, taxNote: taxNote(c) });
    const d = document.createElement('div');
    d.setAttribute('role', 'option');
    d.className = `cand${k === cands!.idx ? ' hl' : ''}`;
    const main = document.createElement('div'); main.className = 'cand-main';
    const top = document.createElement('div'); top.className = 'cand-top';
    const b = document.createElement('b'); b.className = 'cand-nm'; b.textContent = v.name;
    top.append(b);
    for (const ch of v.chips) {
      const i = document.createElement('i'); i.className = `chip ${ch.cls}`; i.textContent = ch.t;
      if (ch.title) i.title = ch.title;
      top.append(i);
    }
    const sub = document.createElement('span'); sub.className = 'cand-sub'; sub.textContent = v.sub.join(' ・ ');
    main.append(top, sub);
    const st = document.createElement('span'); st.className = 'cand-stat';
    for (const line of v.stat) { const l = document.createElement('span'); l.textContent = line; st.append(l); }
    d.append(main, st);
    d.title = [v.name, ...v.chips.map((x) => x.t), ...v.sub, ...v.stat].join('　');
    d.addEventListener('mousedown', (e) => { e.preventDefault(); pickCand(k); });
    box.append(d);
  });
  const nw = document.createElement('div');
  nw.setAttribute('role', 'option');
  nw.className = `cand new${n === cands.idx ? ' hl' : ''}`;
  const nb = document.createElement('b'); nb.textContent = cands.mode === 'plate' ? '＋ 新しいお客様として名前を打つ' : '＋ この名前のまま新しいお客様';
  nw.append(nb);
  nw.addEventListener('mousedown', (e) => { e.preventDefault(); pickCand(n); });
  box.append(nw);
  box.hidden = false;
  box.querySelector('.hl')?.scrollIntoView({ block: 'nearest' });
}
function pickCand(k: number) {
  if (!cands) return;
  const { hits, local, mode } = cands;
  closeCands();
  if (k < hits.length) {
    const c = hits[k];
    // 名前から選んで車号が空なら、その客の車号を入れる（Web と同じ）
    const plateEl = $<HTMLInputElement>('f-plate');
    if (mode === 'name' && !plateEl.value.trim() && c.plateNo) { plateEl.value = c.plateNo; draft.plateNo = c.plateNo; }
    chooseCustomer(c, local);
    return;
  }
  $('cust-tag').textContent = '新客として入力';
  const nameEl = $<HTMLInputElement>('f-customer');
  nameEl.focus();
  if (mode === 'plate') nameEl.select();
}

/* 打ちながら探す（custSearch.ts・Web の useCustomerSearch と同じ待ち時間） */
let plateTimer: ReturnType<typeof setTimeout> | undefined;
function schedulePlate() {
  clearTimeout(plateTimer);
  plateTimer = setTimeout(() => { void lookupPlate({ typing: true }); }, PLATE_DEBOUNCE_MS);
}
let nameTimer: ReturnType<typeof setTimeout> | undefined;
let nameSeq = 0;
let nameAbort: AbortController | undefined;
function scheduleName(composing: boolean) {
  clearTimeout(nameTimer);
  const nameEl = $<HTMLInputElement>('f-customer');
  if (!nameSearchWanted(nameEl.value, composing, draft.customerId)) {
    if (!composing && cands?.mode === 'name') closeCands();
    return;
  }
  const q = nameEl.value.trim();
  nameTimer = setTimeout(() => { void lookupName(q); }, NAME_DEBOUNCE_MS);
}
async function lookupName(q: string) {
  const seq = ++nameSeq;
  nameAbort?.abort();
  nameAbort = new AbortController();
  const nameEl = $<HTMLInputElement>('f-customer');
  const t = performance.now();
  try {
    const r = await api.customersSearch(q, nameAbort.signal);
    report('dlg_name_lookup', performance.now() - t, { hits: r.data.length });
    if (seq !== nameSeq || document.activeElement !== nameEl || draft.customerId != null || nameEl.value.trim() !== q) return;
    if (r.data.length) showCands(r.data, false, 'name');
    else if (cands?.mode === 'name') closeCands();
  } catch {
    // 名前は手で打てる: 探せなくても候補を出さないだけ（開単は止めない）
  }
}
/** 候補が開いているときの ↑↓ Enter Esc。扱ったら true */
function candKey(e: KeyboardEvent): boolean {
  if (!cands) return false;
  const n = cands.hits.length + 1;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    cands.idx = candMove(cands.idx, e.key === 'ArrowDown' ? 'down' : 'up', n);
    paintCands();
    return true;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const k = candEnter(cands.idx);
    if (k === null) { $('cust-tag').textContent = PLATE_CANDS_HINT(cands.hits.length); return true; } // 光っていない Enter では選ばない
    pickCand(k);
    return true;
  }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCands(); return true; }
  return false;
}

/* ---------- 商品選択 ---------- */

/** Web の商品選択（picker.html の iframe・pickerBridge.ts）。写しを作らず Web の組件そのものを出す */
const webPicker = (() => {
  let frame: HTMLIFrameElement | undefined;
  let ready = false;
  let want: number | null = null;
  let row = -1;
  let t0 = 0;
  /** 印刷の確認を開きたいが iframe がまだ（読み込み中）: 揃ったら出す */
  let wantPrint: PrintView | null = null;
  /** B2: 標签の × の箱を開きたいが iframe がまだ */
  let wantClose: TabCloseTab | null = null;
  let closing = false;
  /** 車牌詳細を開きたいが iframe がまだ */
  let wantPlate: PlateReq | null = null;
  const send = (m: PickerMsg) => frame?.contentWindow?.postMessage(m, location.origin);
  const hide = () => { if (frame) frame.hidden = true; };
  const showCloseFrame = (v: TabCloseTab) => {
    closing = true;
    frame!.hidden = false;
    frame!.focus();
    send(pickerMsg('tabClose', { tab: v}));
  };
  const showPlateFrame = (v: PlateReq) => {
    frame!.hidden = false;
    frame!.focus();
    send(pickerMsg('plate', { req: v}));
  };
  const showPrintFrame = (v: PrintView) => {
    frame!.hidden = false;
    frame!.focus();
    send(pickerMsg('print', { view: v}));
  };
  const show = (r: number) => {
    row = r;
    t0 = performance.now();
    frame!.hidden = false;
    frame!.focus();
    send(pickerMsg('open', { row: r, sale: draft.slipType === 'SALE', saleRefs: saleRefs ? [...saleRefs] : undefined, operatorId: session?.operatorId}));
  };
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== frame?.contentWindow || !isPickerMsg(e.data)) return;
    const m = e.data;
    if (m.t === 'ready') {
      ready = true;
      if (session) send(pickerMsg('session', { token: session.token, operatorId: session.operatorId, operatorName: session.operatorName, role: session.role, loginCode: session.loginCode }));
      report('dlg_picker_preloaded', performance.now() - T0);
      if (want != null) { const r = want; want = null; msg(''); show(r); }
      if (wantPrint) { const v = wantPrint; wantPrint = null; showPrintFrame(v); }
      if (wantClose) { const v = wantClose; wantClose = null; msg(''); showCloseFrame(v); }
      if (wantPlate) { const v = wantPlate; wantPlate = null; msg(''); showPlateFrame(v); }
    } else if (m.t === 'shown') {
      report('dlg_picker_shown', performance.now() - t0, { inner: Math.round(m.ms), vw: innerWidth, vh: innerHeight });
      requestAnimationFrame(() => report('dlg_picker_painted', performance.now() - t0));
    }
    else if (m.t === 'select') {
      hide();
      const p = matchPicked(m.product, products);
      if (p) pick(row, p);
      else { msg(`「${m.product.name}」は面板の品目にありません（面板で品目を読み込み直してください）`, 'wn'); focusCell(row, 'product'); }
    } else if (m.t === 'close') { hide(); focusCell(row, 'product'); }
    else if (m.t === 'printAct') {
      // 釦の中身は今までの処理のまま（印刷済・台帳への書き込み・二重押しの番は大窓）
      if (m.act === 'success') void printOk();
      else if (m.act === 'retry') printNow();
      else if (m.act === 'skip') printSkip();
      else closePrintConfirm();
    }
    else if (m.t === 'tabCloseAct') {
      // 中身は今までの処理のまま（大秤の読みを返す・標签を外す／光標を戻す）
      closing = false;
      hide();
      m.act === 'close' ? discardGo() : discardBack();
    }
    else if (m.t === 'plateDone') plateDone(m);
    else if (m.t === 'plateClose') { hide(); $('b-plate').focus(); }
    else if (m.t === 'expired') { link.send({ t: 'relogin' }); showRelogin(); } // 大窓の中で入り直す（面板は大窓の下・iframe は /login へ移らない）
  });
  return {
    preload() {
      if (frame) return;
      frame = document.createElement('iframe');
      frame.id = 'web-picker';
      frame.title = '商品選択';
      frame.hidden = true;
      frame.src = pickerUrl(book);
      document.body.append(frame);
    },
    /** 面板で入り直した: 新しい鍵を渡す（待っていた要求が出し直される） */
    renew() {
      if (ready && session) send(pickerMsg('session', { token: session.token, operatorId: session.operatorId, operatorName: session.operatorName, role: session.role, loginCode: session.loginCode }));
    },
    /** B1: Web の PrintResultDialog を出す・中身を差し替える（処理中・失敗の一言） */
    print(v: PrintView) {
      this.preload();
      if (ready) showPrintFrame(v);
      else { wantPrint = v; msg('印刷の確認を読み込み中…'); }
    },
    closePrint() {
      wantPrint = null;
      send(pickerMsg('printClose'));
      hide();
    },
    /** B2: 「このタブを閉じますか？」= Web の TabCloseDialog */
    tabClose(v: TabCloseTab) {
      this.preload();
      if (ready) showCloseFrame(v);
      else { wantClose = v; msg('確認の箱を読み込み中…'); }
    },
    /** 箱が出ている（または出る待ち）: 大窓のキーを背後へ漏らさない */
    closeOpen: () => closing || wantClose != null,
    /** 出る前に取り下げる（読み込み中に Esc） */
    cancelClose() {
      if (wantClose) { wantClose = null; msg(''); return true; }
      return false;
    },
    /** 車牌詳細 = Web の PlateQuickEntry */
    plate(v: PlateReq) {
      this.preload();
      if (ready) showPlateFrame(v);
      else { wantPlate = v; msg('車牌詳細を読み込み中…'); }
    },
    open(r: number) {
      this.preload();
      if (ready) show(r);
      else { want = r; msg('商品選択を読み込み中…'); }
    },
  };
})();
const preloadPicker = () => webPicker.preload();

function openPicker(row: number) {
  if (locked() || !products.length) { if (!products.length) msg('品目の一覧がまだありません（面板で品目を読み込んでください）', 'wn'); return; }
  closeSugg();
  webPicker.open(row);
  report('dlg_picker_open', 0, { row });
}

/* ---------- 車牌詳細（plateDetail.ts・中身は Web の PlateQuickEntry） ---------- */
function paintPlate() {
  const b = $('b-plate');
  const txt = plateButtonText(draft);
  b.querySelector('b')!.textContent = txt;
  b.classList.toggle('set', txt !== '車牌詳細');
  b.title = draft.plateHistoryCar ? `${txt}（この伝票だけ・档案の車ではない）` : txt;
}
function openPlate() {
  if (locked()) return;
  closeCands();
  webPicker.plate({
    customerId: draft.customerId ?? null,
    customerLabel: draft.customerId != null ? draft.customerName : '',
    plateNo: draft.plateNo,
    region: draft.plateRegion ?? '', plateClass: draft.plateClass ?? '', kana: draft.plateKana ?? '',
    historyCar: draft.plateHistoryCar,
  });
  report('dlg_plate_detail_open', 0, { customer: draft.customerId != null });
}
function plateDone(m: { region: string; plateClass: string; kana: string; wrote: 'master' | 'slip' | 'none'; note: string }) {
  draft = { ...draft, plateRegion: m.region, plateClass: m.plateClass, plateKana: m.kana, plateAuto: false };
  paintPlate();
  queueTabs();
  if (m.note) msg(m.note, m.wrote === 'slip' && m.note.startsWith('顧客台帳へ保存できません') ? 'wn' : undefined);
  report('dlg_plate_detail_done', 0, { wrote: m.wrote });
}

function focusFirstEmpty() {
  const i = draft.lines.findIndex((l) => isBlankLine(l));
  focusCell(i < 0 ? draft.lines.length : i, 'product');
}

/* ---------- 前回売値 ---------- */

function loadRefs(): Map<string, number> | null {
  try {
    const raw = localStorage.getItem('xl.saleRefs');
    return raw ? new Map(JSON.parse(raw) as Array<[string, number]>) : null;
  } catch { return null; }
}

async function refreshSaleRefs() {
  try {
    const list = await api.salePriceRefs();
    const m = new Map<string, number>();
    for (const r of list) { const v = Number(r.unitPrice); if (r.productName && v > 0 && !m.has(r.productName)) m.set(r.productName, v); }
    saleRefs = m;
    try { localStorage.setItem('xl.saleRefs', JSON.stringify([...m])); } catch { /* 写しが残せなくても続ける */ }
  } catch { /* 断網・権限なし: 前回の写し（無ければ主档の売値だけ）で続ける */ }
}

/* ---------- 大秤 ---------- */

let scale: ScaleBoth | null = null;
/** 読みに行けない理由（404・403 は口が無い／権限が無い → 方块を出さない） */
let scaleErr: number | undefined;
let stopScale: (() => void) | undefined;
/** 揺れている間に押した予約 */
let reservation: { field: Field; row: number; at: number } | null = null;
let reserveTick: ReturnType<typeof setInterval> | undefined;
/** 秤から入れた欄 → 読み値の seq（欄を打ち替え・消したら後端へ返す） */
const takes = new Map<string, number>();
const takeKey = (row: number, f: Field) => `${row}:${f}`;
let taking = false;

function startScale() {
  stopScale?.();
  stopScale = startScaleLoop(
    { first: (sig) => api.scaleStatus(sig), wait: (after, sig) => api.scaleWait(after, sig) },
    (both, err) => {
      scale = both;
      scaleErr = err;
      if (err === 401) { stopScale?.(); stopScale = undefined; }
      onScaleChange();
    },
  );
}

/** 今の大秤。クリアした伝票が「元に戻す」のために持っている読みは、まだ取れる物として見せる（取る時に先に返す） */
const truckNow = () => unheld(scale?.truck, heldSeqs());

function curBand(): Band {
  if (!scale) return scaleErr === 404 || scaleErr === 403 || scaleErr === 401 ? { kind: 'hidden' } : { kind: 'offline' };
  return band(truckNow(), reservation != null);
}

/** 今の光標（表の欄にいるときだけ） */
function focusPos(): { row: number; col: string } | null {
  const a = document.activeElement as HTMLElement | null;
  return a?.dataset?.r != null && a.dataset.c ? { row: Number(a.dataset.r), col: a.dataset.c } : null;
}

function weightRows() {
  const n = rowCount();
  return Array.from({ length: n }, (_, i) => ({ gross: lineAt(i).gross, tare: lineAt(i).tare }));
}

/** F8 / F9 を押した・方块のボタンを押した */
function press(field: Field) {
  if (locked() || taking) return;
  const b = curBand();
  const row = targetFor(field, weightRows(), focusPos());
  const act = pressAction(b, row != null);
  if (act.do === 'say') { msg(act.text, 'wn'); return; }
  if (act.do === 'none' || row == null) return;
  if (act.do === 'reserve') {
    reservation = { field, row, at: performance.now() };
    clearInterval(reserveTick);
    reserveTick = setInterval(onScaleChange, 1000);
    msg('');
    onScaleChange();
    return;
  }
  void take(field, row, act.justLeft?.seq ?? scale!.truck.seq!, act.justLeft ? 'JUST_LEFT' : undefined);
}

function endReservation(text?: string) {
  reservation = null;
  clearInterval(reserveTick);
  reserveTick = undefined;
  if (text) msg(text, 'wn');
  renderScale();
}

async function take(field: Field, row: number, seq: number, mode?: 'JUST_LEFT') {
  taking = true;
  renderClear();
  const t = performance.now();
  try {
    await giveBackHeld(seq);
    const r = await api.scaleTake({ source: 'truck', seq, targetRef: draft.clientId, targetRow: row, targetField: field, mode });
    if (!r.ok || r.value == null) { msg(takeRefusal(r.code), 'wn'); return; }
    returning.delete(r.seq ?? seq); // 取り直せた＝前の返却はもう気にしない
    unreturned.delete(r.seq ?? seq);
    if (locked()) return;
    const l = lineAt(row);
    const old = takes.get(takeKey(row, field));
    if (old != null && old !== r.seq) void api.scaleDiscard(old).catch(() => undefined);
    if (field === 'gross') l.gross = r.value; else l.tare = r.value;
    takes.set(takeKey(row, field), r.seq ?? seq);
    if (row >= document.querySelectorAll('#rows tr').length - 1) renderRows();
    paintRow(row);
    renderTotals();
    msg(`大秤 ${kg(r.value)} kg を ${row + 1} 行目の${FIELD_LABEL[field]}に入れました`, 'ok');
    report('dlg_scale_take', performance.now() - t, { field, mode: mode ?? 'NORMAL' });
    focusCell(row, nextAfterTake(field));
  } catch (e) {
    const expired = e instanceof ApiError && e.status === 401;
    msg(expired ? 'ログインの期限が切れました。ログインし直してください（重さは手で打てます）' : '秤に届きませんでした。重さは手で打ってください', 'wn');
    if (expired) showRelogin();
  } finally {
    taking = false;
    renderClear();
    renderScale();
  }
}

/** 秤から入れた値を打ち替え・消した → その読み値を返す（もう一度取れるように） */
function releaseTake(row: number, f: Field) {
  const seq = takes.get(takeKey(row, f));
  takes.delete(takeKey(row, f));
  if ($('msg').textContent?.startsWith('大秤 ')) msg('');
  if (seq != null) void api.scaleDiscard(seq).catch(() => undefined);
}

/** 行 i を消した: その行の読み値は返し、下の行の印を 1 つ上へ */
function shiftTakes(i: number) {
  for (const f of ['gross', 'tare'] as Field[]) if (takes.has(takeKey(i, f))) releaseTake(i, f);
  const moved = [...takes].map(([k, v]) => { const [r, f] = k.split(':'); return [Number(r) > i ? takeKey(Number(r) - 1, f as Field) : k, v] as const; });
  takes.clear();
  for (const [k, v] of moved) takes.set(k, v);
}

function onScaleChange() {
  if (reservation) {
    const st = reservationStep(truckNow(), performance.now() - reservation.at);
    if (st.do === 'fire' && scale?.truck.seq != null) {
      const { field, row } = reservation;
      endReservation();
      void take(field, row, scale.truck.seq);
    } else if (st.do === 'cancel') endReservation(st.text);
  }
  renderScale();
}

function renderScale() {
  const el = $('scale');
  const b = curBand();
  if (b.kind === 'hidden') { el.hidden = true; paintGhost(); renderRecent(); return; }
  el.hidden = false;
  const fp = focusPos();
  const rows = weightRows();
  const targets = { gross: targetFor('gross', rows, fp), tare: targetFor('tare', rows, fp) };
  const primary: Field = fp?.col === 'tare' ? 'tare' : 'gross'; // paintGhost の予告と同じ側
  const sr = targets[primary];
  renderMeter(el, meterFace({
    band: b,
    netDown: !scale, // 読みに行けない（404・403・401 は上で hidden）。秤そのものの未接続は scale.truck.connected=false
    one: truckNow(),
    now: Date.now(),
    reservation: reservation && { row: reservation.row, field: reservation.field, elapsedMs: performance.now() - reservation.at },
    taking,
    plate: draft.plateNo,
    targets,
    primary,
    stepRow: sr == null ? null : { row: sr, gross: rows[sr]?.gross ?? 0, tare: rows[sr]?.tare ?? 0 },
    locked: locked(),
    noiseKg: NOISE_KG,
    reserveTimeoutMs: RESERVE_TIMEOUT_MS,
  }));
  paintGhost();
  renderRecent();
}

/* ---------- このお客様の最近（大王 11-19 A 版: 秤が帯に縮んだときだけ・表示だけ） ---------- */
const recentCache = new Map<number, HistorySlip[]>();
let recentBusy: number | undefined;
let recentErr: number | undefined;

function stripped(): boolean {
  const el = $('scale');
  return el.hidden || el.dataset.kind === 'netDown' || el.dataset.kind === 'scaleDown';
}

async function loadRecent(id: number) {
  recentBusy = id;
  try {
    const r = await api.customerHistory(id);
    recentCache.set(id, r.slips ?? []);
    if (recentErr === id) recentErr = undefined;
  } catch { recentErr = id; }
  finally { if (recentBusy === id) recentBusy = undefined; renderRecent(); }
}

function renderRecent() {
  const box = $('recent');
  const show = stripped();
  if (box.hidden === show) box.hidden = !show;
  if (!show) return;
  const id = draft.customerId;
  if (id != null && !recentCache.has(id) && recentBusy !== id && recentErr !== id && session) void loadRecent(id);
  const v = recentView({ customerId: id, loading: recentBusy === id, error: id != null && recentErr === id, slips: id == null ? null : recentCache.get(id) ?? null });
  const note = $('rc-note');
  if (note.textContent !== v.note) note.textContent = v.note;
  const list = $('rc-list');
  const rows = v.kind === 'rows' || v.kind === 'error' ? v.rows : [];
  const key = JSON.stringify(rows);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  const span = (cls: string, text: string) => { const e = document.createElement('span'); e.className = cls; e.textContent = text; return e; };
  list.replaceChildren(...rows.map((r) => {
    const li = document.createElement('li');
    const p = span('rc-p', r.products);
    if (r.sale) p.prepend(span('rc-sale', '販売'));
    const a = span('rc-a', r.amount);
    if (r.weight) { const w = document.createElement('i'); w.textContent = r.weight; a.prepend(w); }
    li.append(span('rc-d', r.date), p, a);
    return li;
  }));
}

/** 取れる読み値があるとき、F8（光標が皮重なら F9）で入る欄に青枠と予告の数字（まだ書かない・裁定 215） */
function paintGhost() {
  for (const td of document.querySelectorAll('#rows td.target')) { td.classList.remove('target'); td.querySelector('.ghost')?.remove(); }
  const b = curBand();
  if ((b.kind !== 'ready' && b.kind !== 'justLeft') || locked()) return;
  const fp = focusPos();
  const field: Field = fp?.col === 'tare' ? 'tare' : 'gross';
  const row = targetFor(field, weightRows(), fp);
  // 予告は空の欄にだけ（打っている数字・入っている数字は隠さない。押せば上書きはできる）
  if (row == null || lineAt(row)[field]) return;
  const td = cellInput(row, field)?.parentElement;
  if (!td) return;
  td.classList.add('target');
  const g = document.createElement('span');
  g.className = 'ghost';
  g.innerHTML = `${Math.round(b.value ?? 0).toLocaleString('ja-JP')}<i>${field === 'gross' ? 'F8' : 'F9'}</i>`;
  td.append(g);
}

/* ---------- 保存・印刷 ---------- */

function endSave() {
  busy = false;
  const b = $<HTMLButtonElement>('b-save');
  b.disabled = webLock();
  b.innerHTML = `保存して印刷 <kbd>${modLabel('P')}</kbd>`;
  renderClear();
}

function save() {
  if (busy) return;
  if (webLock()) { msg(marks.get(draft.clientId)!.text, 'bad'); return; }
  if (draft.saved) { void showPdf(); return; }
  if (inLedger(draft)) return;
  closeSugg();
  // Web と同じ: 単価未入力の行は伝票に入れない（止めない・保存時に件数を言う）
  const unpriced = unpricedRows(draft).length;
  const compact: Draft = { ...draft, lines: draft.lines.filter(isSlipLine) };
  const errs = validateForSave(compact);
  if (errs.length) { msg(errs.join('\n'), 'bad'); return; }
  const editErr = editSaveError(compact);
  if (editErr) { msg(editErr, 'bad'); return; }
  draft = compact;
  busy = true;
  saveStarted = performance.now();
  const b = $<HTMLButtonElement>('b-save');
  b.disabled = true;
  b.textContent = '保存中…';
  renderClear();
  msg([splitNote(compact.lines.length), unpriced ? unpricedNote(unpriced) : ''].filter(Boolean).join('　'), unpriced ? 'wn' : '');
  link.send({ t: 'save', draft });
}

function openPrinter(title: string, sum: string) {
  // 札は伝票ごとに付け直す（前の伝票の「印刷済」「記入済」が次の伝票に残っていた）
  const badge = document.querySelector('#printer .done-bar .badge');
  if (badge) badge.textContent = draft.saved ? '保存済' : '台帳に保存';
  $('p-title').textContent = title;
  $('p-sum').textContent = sum;
  $('printer').hidden = false;
}

async function showPdf() {
  const s = draft.saved!;
  const mm = s.mismatch;
  $('p-warn').textContent = mm.length ? `系統の金額が画面と違います（台帳の該当セルを赤にしました）: ${mm.join(' / ')}` : '';
  $('p-note').hidden = true;
  $('p-frame').hidden = false;
  $('p-print').hidden = false;
  $('p-open').hidden = false;
  const nos = s.sheets.map((x) => x.slipNo);
  openPrinter(nos.length > 1 ? `No.${nos.join('・')}（続き伝票 ${nos.length} 枚）` : `No.${draft.slipNo}`, `${draft.customerName} 様 ・ ${yen(s.totalAmount)}`);
  $('p-print').focus();
  const t = performance.now();
  try {
    const blob = await (s.sheets.length > 1 ? api.slipPdfGroup(s.id) : api.slipPdf(s.id)); // 続き伝票は束で 1 つの PDF（印刷画面 1 回）
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(blob);
    const f = $<HTMLIFrameElement>('p-frame');
    f.onload = () => report('dlg_pdf_shown', performance.now() - t, { bytes: blob.size });
    f.src = pdfUrl;
    $<HTMLAnchorElement>('p-open').href = pdfUrl;
    $<HTMLAnchorElement>('p-open').download = `slip-${draft.slipNo}.pdf`;
  } catch (e) {
    $('p-frame').hidden = true;
    $('p-note').hidden = false;
    $('p-note').textContent = `PDF を取れませんでした（伝票は保存済み）: ${(e as Error).message}\nExcel の「印刷」シートからも印刷できます。`;
  }
}

function showKept(no: number | string, check: boolean, note: string) {
  $('p-frame').hidden = true;
  $('p-print').hidden = true;
  $('p-open').hidden = true;
  $('p-warn').textContent = '';
  $('p-note').hidden = false;
  $('p-note').textContent = note;
  openPrinter(`${typeof no === 'number' ? `No.${no}` : no}（${check ? '要確認' : '未同期'}）`, `${draft.customerName} 様`);
  $('p-back').focus();
  // 断網: 紙は Excel の印刷シートから。刷れたら「印刷成功」→ 台帳に印刷時刻（来網後に印刷済で入る・① d5cfe736b）
  if (!check) openPrintConfirm();
}

function printNow() {
  if (marks.get(draft.clientId)?.kind === 'void') { msg('作廃の伝票は印刷できません', 'bad'); return; }
  if (isKept()) { pr.status = KEPT_PRINT_NOTE; showPrint(); return; } // 断網の紙は Excel の印刷シートから（この窓からは刷れない）
  const w = $<HTMLIFrameElement>('p-frame').contentWindow;
  try { w?.focus(); w?.print(); } catch { if (pdfUrl) window.open(pdfUrl, '_blank'); }
  if (draft.saved && !draft.saved.printed) openPrintConfirm();
}

/* ---------- 印刷は成功しましたか？（統括窗裁定: 確認してから印刷済・印刷は今まで通り） ---------- */

/** 確認の窓の中身の状態（見た目は Web の PrintResultDialog・picker.html の iframe） */
const pr = { open: false, busy: false, status: '' };
const prOpen = () => pr.open;
/** 断網で台帳に残した伝票（draft.saved が無い）は、ここで刷らずに Excel の印刷シートで刷る */
const isKept = () => !draft.saved && inLedger(draft);
let localWait: ((m: Extract<ToChild, { t: 'localDone' }>) => void) | undefined;
/** 面板に台帳への書き込みを頼み、返事を待つ（窓には Excel の API が無い） */
function askLocal(what: 'printed' | 'ledger'): Promise<Extract<ToChild, { t: 'localDone' }>> {
  return new Promise((resolve) => {
    localWait = resolve;
    link.send({ t: 'local', what, clientId: draft.clientId, at: localStamp() });
  });
}

/** 今の状態で窓を出す・差し替える */
function showPrint() {
  webPicker.print(printView(draft, { kept: isKept(), busy: pr.busy, status: pr.status }));
}
function openPrintConfirm() {
  pr.open = true; pr.busy = false; pr.status = '';
  webPicker.print(printView(draft, { kept: isKept(), busy: false, status: '' }));
}
function closePrintConfirm() {
  pr.open = false; pr.busy = false; pr.status = '';
  webPicker.closePrint();
  ($('p-print').hidden ? $('p-back') : $('p-print')).focus();
}
/** 印刷済になった: 窓を閉じて次へ（出納帳の確認があれば続けて） */
function printDone(note?: string, online?: boolean) {
  closePrintConfirm();
  const badge = document.querySelector('#printer .done-bar .badge');
  if (badge) badge.textContent = '印刷済';
  if (note) msg(note, 'ok');
  $('p-next').focus();
  if (ledgerAsk(draft)) openLedger(online);
}
async function printOk() {
  const s = draft.saved;
  if (pr.busy) return;
  if (!s) { if (isKept()) void keptPrintOk(); return; }
  pr.busy = true; pr.status = '印刷済にしています…'; showPrint();
  // 結果の記録は待たない（Web も落ちたら知らせるだけ）。印刷済は待って確かめる
  for (const sh of s.sheets) void api.printResult(sh.id, 'SUCCESS').catch(() => msg('印刷結果の記録に失敗しました（伝票は保存済み）', 'wn'));
  try {
    for (const sh of s.sheets) await api.markPrinted(sh.id); // 束は全枚（Web も X-Slip-Group-Ids の全枚へ）
    s.printed = true;
    printDone();
  } catch (e) {
    pr.busy = false;
    pr.status = `印刷済にできませんでした: ${(e as Error).message}（もう一度「${PRINT_CONFIRM.ok}」を押してください。伝票は保存済み）`;
    showPrint();
  }
}
/** 断網: 台帳に印刷時刻を書く（補発が先に済んでいたら面板が後端へ直接 印刷済） */
async function keptPrintOk() {
  pr.busy = true; pr.status = '台帳に書いています…'; showPrint();
  const r = await askLocal('printed');
  if (r.error) {
    pr.busy = false;
    pr.status = `印刷済にできませんでした: ${r.error}（もう一度「${PRINT_CONFIRM.ok}」を押してください）`;
    showPrint();
    return;
  }
  printDone(r.online ? '印刷済にしました' : '台帳に印刷時刻を残しました。ネットが戻ると印刷済で入ります', r.online);
}

/* ---------- 出納帳へ記入しますか？（Web の LedgerConfirmDialog・ledgerConfirm.ts） ---------- */

const lgOpen = () => !$('lg').hidden;
/** 台帳に残した伝票の番号（正式番号か仮番・「No.」は文言の側が付ける） */
const keyOf = () => String(draft.slipNo ?? draft.provisionalNo ?? '');
/** online＝断網で残した伝票でも、押すまでに補発が済んでいた（後端へ直接記入する） */
function openLedger(online = false) {
  const total = draft.saved?.totalAmount ?? computeTotals(draft).totalAmount;
  const f = ledgerFace({ slipType: draft.slipType, paymentMethod: draft.paymentMethod, totalAmount: total });
  const nos = draft.saved ? draft.saved.sheets.map((x) => String(x.slipNo)) : [keyOf()];
  $('lg-t').textContent = LEDGER_ASK.action;
  $('lg-total-l').textContent = LEDGER_ASK.total;
  $('lg-total').textContent = yen(f.total);
  $('lg-stamp-row').hidden = !f.stamp;
  $('lg-stamp-l').textContent = LEDGER_ASK.stamp;
  $('lg-big-l').textContent = f.bigLabel;
  $('lg-big').textContent = yen(f.big);
  $('lg-q').textContent = nos.length > 1 ? LEDGER_ASK.questionGroup(nos.join('・'), nos.length) : LEDGER_ASK.question(nos[0]);
  $('lg-rows').hidden = nos.length < 2;
  $('lg-rows').textContent = nos.length > 1 ? LEDGER_ASK.groupRows(nos.length) : '';
  $('lg-ex').textContent = LEDGER_ASK.explanation + (isKept() && !online ? `（${LEDGER_ASK.keptAsk}）` : '');
  $('lg-effect').textContent = f.cash ? LEDGER_ASK.cashEffect : LEDGER_ASK.nonCashEffect;
  $('lg-err').textContent = '';
  $('lg-skip').innerHTML = `${LEDGER_ASK.skip} <kbd>Esc</kbd>`;
  lgIdle();
  $('lg').hidden = false;
  $('lg-ok').focus();
}
function lgIdle() {
  const b = $<HTMLButtonElement>('lg-ok');
  b.disabled = false;
  b.innerHTML = `${LEDGER_ASK.action} <kbd>Enter</kbd>`;
}
function closeLedger() {
  $('lg').hidden = true;
  $('p-next').focus();
}
async function ledgerOk() {
  const b = $<HTMLButtonElement>('lg-ok');
  if (b.disabled) return;
  b.disabled = true;
  b.textContent = LEDGER_ASK.confirming;
  const s = draft.saved;
  if (!s) {
    const r = await askLocal('ledger');
    if (r.error) { $('lg-err').textContent = `${LEDGER_ASK.failed}: ${r.error}`; lgIdle(); return; }
    closeLedger();
    msg(r.online ? LEDGER_ASK.success(keyOf()) : LEDGER_ASK.keptLocal, 'ok');
    return;
  }
  // 束は 1 枚ずつ順に。途中で止まったら残りは記入しない（Web と同じ）。もう記入済みは成功と同じ
  const done: number[] = [];
  for (const sh of s.sheets) {
    try {
      const res = await api.confirmLedger(sh.id);
      done.push(sh.slipNo);
      if (res?.warning) msg(res.warning, 'wn');
    } catch (e) {
      if (alreadyConfirmed(e)) { done.push(sh.slipNo); continue; }
      $('lg-err').textContent = `${LEDGER_ASK.failed}: ${(e as Error).message}${done.length ? `（No.${done.join('・')} は記入済み）` : ''}`;
      lgIdle();
      return;
    }
  }
  closeLedger();
  const badge = document.querySelector('#printer .done-bar .badge');
  if (badge) badge.textContent = '記入済';
  if (!$('msg').classList.contains('wn')) msg(LEDGER_ASK.success(done.join('・')), 'ok');
}
function ledgerKey(e: KeyboardEvent): boolean {
  if (!lgOpen()) return false;
  if (e.key === 'Enter' && !e.isComposing && document.activeElement?.id !== 'lg-skip') { e.preventDefault(); void ledgerOk(); return true; }
  if (e.key === 'Escape') { e.preventDefault(); if (!$<HTMLButtonElement>('lg-ok').disabled) closeLedger(); return true; }
  return true; // 窓の外へキーを漏らさない
}

function printSkip() {
  const s = draft.saved;
  if (s) for (const sh of s.sheets) void api.printResult(sh.id, 'SKIPPED').catch(() => undefined);
  closePrintConfirm();
}
/** 確認の窓が開いている間のキー。true を返したら他へ回さない */
function printConfirmKey(e: KeyboardEvent): boolean {
  if (!prOpen()) return false;
  // 焦点はふつう iframe の中（Web の組件が Enter＝印刷成功）。大窓に残っていたときも同じに
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void printOk(); return true; }
  if (e.key === 'Escape') { e.preventDefault(); closePrintConfirm(); return true; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); printNow(); return true; }
  return true; // 窓の外へキーを漏らさない（N で次の伝票へ等が背後で走らない）
}

/* ---------- 入力中の伝票を捨てる前の確認（discard.ts） ---------- */

let dcKind: DiscardKind | undefined;
let dcReturn: HTMLElement | null = null;

/** 消えるものが無ければそのまま進む。あれば Web の TabCloseDialog で聞く（光標は「キャンセル」・Web と同じ） */
function askDiscard(kind: DiscardKind) {
  if (!hasUnsavedInput(draft, takes.size)) { discardDo(kind); return; }
  closeSugg();
  dcKind = kind;
  dcReturn = document.activeElement as HTMLElement | null;
  webPicker.tabClose(tabCloseView(draft));
}

function discardDo(kind: DiscardKind) {
  if (kind === 'tab') dropTab();
}

function discardGo() {
  const k = dcKind;
  dcKind = undefined;
  if (k) discardDo(k);
}

function discardBack() {
  dcKind = undefined;
  (dcReturn && document.contains(dcReturn) ? dcReturn : $<HTMLInputElement>('f-plate')).focus();
}

/** 箱が出ている間: キーは iframe の中（Esc・Enter は Web の組件）。大窓に来たキーは背後へ漏らさない。読み込み中の Esc は取り下げ */
function discardKey(e: KeyboardEvent): boolean {
  if (!webPicker.closeOpen()) return false;
  if (e.key === 'Escape' && webPicker.cancelClose()) { e.preventDefault(); discardBack(); return true; }
  e.preventDefault();
  return true;
}

/** 今の画面を白紙に（読み値の印は呼ぶ側で返すか標签に残す） */
function resetBlank() {
  takes.clear();
  closeCands();
  draft = newDraft(uuid());
  customerFound = false;
  $('cust-card').hidden = true;
  $('cust-tag').textContent = '';
  $('printer').hidden = true;
  msg('');
  renderAll();
  $<HTMLInputElement>('f-plate').focus();
}

/** 「新しい伝票」・N: 打ちかけは標签に残して新しく開く（捨てない）。台帳に入った伝票は閉じる。上限なら開かない */
function newSlip() {
  if (busy || taking) return;
  stash();
  const r = afterNew(tabs.map((t) => t.draft), active);
  if (r === 'full') { msg(TAB_FULL, 'wn'); return; }
  leaveTab();
  if (r === 'stay') { $('printer').hidden = true; $<HTMLInputElement>('f-plate').focus(); return; }
  if (r === 'add') { tabs.push(blankTab()); active = tabs.length - 1; } else tabs[active] = blankTab();
  resetBlank();
  renderTabs();
  sendTabs();
}

/* ---------- 標签（tabs.ts）: 打ちかけの伝票を並べる・本機（面板）に残す ---------- */

interface Tab { draft: Draft; takes: [string, number][]; customerFound: boolean; curRow: number; note: string;
  /** 開いた時の中身の鍵（webWatch editKey）。同じなら「打っていない」→ Web の直しを黙って読み込む */
  orig?: string;
  card: { html: string; title: string; hidden: boolean; tag: string; tagCls: string } }
const blankTab = (): Tab => ({ draft: newDraft(uuid()), takes: [], customerFound: false, curRow: 0, note: '',
  card: { html: '', title: '', hidden: true, tag: '', tagCls: 'tag' } });
let tabs: Tab[] = [blankTab()];
let active = 0;
let tabsShown = false;
let tabsTimer: ReturnType<typeof setTimeout> | undefined;
const today = () => localStamp(new Date()).slice(0, 10);

/** 今の画面の中身を tabs[active] へ書き戻す */
function stash() {
  const card = $('cust-card'), tag = $('cust-tag');
  tabs[active] = { ...tabs[active], draft, takes: [...takes], customerFound, curRow,
    card: { html: card.innerHTML, title: card.title, hidden: card.hidden, tag: tag.textContent ?? '', tagCls: tag.className } };
}

/** 標签を離れる前: 予約・候補・商品選択を閉じ、走っている車号照会の返事は捨てる */
function leaveTab() {
  if (reservation) endReservation();
  plateSeq++;
  closeSugg();
  closeCands();
}

function loadTab() {
  const t = tabs[active];
  draft = t.draft;
  takes.clear();
  for (const [k, v] of t.takes) takes.set(k, v);
  customerFound = t.customerFound;
  curRow = t.curRow;
  const card = $('cust-card'), tag = $('cust-tag');
  card.innerHTML = t.card.html; card.title = t.card.title; card.hidden = t.card.hidden;
  tag.textContent = t.card.tag; tag.className = t.card.tagCls;
  // 開き直し・面板から開いた標签は札を持っていない → draft の客から作り直す（11-19 実機で客が消えて見えた）
  const rebuilt = !t.card.html ? cardFromDraft(draft) : null;
  if (rebuilt) { paintCard(rebuilt.name, rebuilt.sub); customerFound = true; }
  $('printer').hidden = true;
  msg(t.note, t.note ? 'wn' : '');
  const wm = marks.get(draft.clientId);
  if (wm?.kind === 'reloaded' && !wm.seen) { wm.seen = true; msg(wm.text, 'wn'); }
  renderAll();
  renderTabs();
  $<HTMLInputElement>('f-plate').focus();
}

function switchTab(i: number) {
  if (i === active || i < 0 || i >= tabs.length || busy || taking) return;
  leaveTab();
  stash();
  const from = active;
  active = i;
  // 台帳に入った標签は離れたら閉じる（保存済が打ちかけとして並び続けない・戻らない）
  if (inLedger(tabs[from].draft)) { tabs.splice(from, 1); if (active > from) active--; }
  loadTab();
  sendTabs();
}

/** 標签の × : 打ちかけなら「保存しないで閉じる／戻る」を聞く */
function closeTab(i: number) {
  if (busy || taking) return;
  const target = tabs[i];
  if (i !== active) switchTab(i);
  if (tabs[active] !== target) return;
  askDiscard('tab');
}

function dropTab() {
  if (!inLedger(draft)) for (const k of [...takes.keys()]) { const [r, f] = k.split(':'); releaseTake(Number(r), f as Field); }
  takes.clear();
  leaveTab();
  tabs.splice(active, 1);
  if (!tabs.length) tabs.push(blankTab());
  active = Math.min(active, tabs.length - 1);
  loadTab();
  sendTabs();
  report('dlg_tab_drop', 0, { tabs: tabs.length });
}

/**
 * 面板から来た伝票（「この伝票を直す」・どちらの版）を標签で開く。同じ clientId の標签があればそこへ（打った直しを残す）。
 * 今の標签が白紙・保存済なら置き換え、打ちかけなら新しい標签（上限なら開かない）。開けたら true
 */
function openTabWith(d: Draft, note: string): boolean {
  if (busy || taking) { msg('保存・読み取りの途中です。終わってからもう一度押してください', 'wn'); return false; }
  const at = draftsNow().findIndex((x) => x.clientId === d.clientId);
  if (at >= 0) {
    if (at !== active) switchTab(at);
    if (note) msg(note, 'wn');
    return active === at;
  }
  stash();
  const t = { ...blankTab(), draft: d, note, orig: d.edit ? editKey(d) : undefined };
  const reuse = inLedger(draft) || !hasUnsavedInput(draft, takes.size);
  if (!reuse && tabs.length >= MAX_TABS) { msg(TAB_FULL, 'wn'); return false; }
  leaveTab();
  if (reuse) tabs[active] = t; else { tabs.push(t); active = tabs.length - 1; }
  loadTab();
  sendTabs();
  return true;
}

/* ---------- どちらの版を使いますか（Excel と Web の両方で直された・大王 11-18） ---------- */

let cf: Conflict | undefined;
const cfOpen = () => !$('cf').hidden;

function showConflict(c: Conflict) {
  endSave();
  // 答えの「保存済」は今の標签に入る → その直しの標签を前に出してから聞く
  if (c.mine && !openTabWith(c.mine, '')) return;
  cf = c;
  $('cf-t').textContent = conflictTitle(c);
  const tx = conflictTexts(c.changedVia);
  $('cf-sub').textContent = tx.sub;
  $('cf-col').textContent = tx.col;
  $('cf-web').textContent = tx.web;
  $('cf-note').textContent = tx.note;
  // 5 枚の時に押すと窓だけ閉じて開けなかった（11-18 実機）→ 押せなくして理由を出す（Excel／Web の版・あとで は選べる）
  $<HTMLButtonElement>('cf-copy').disabled = tabs.length >= MAX_TABS;
  $('cf-full').hidden = tabs.length < MAX_TABS;
  const body = $('cf-rows');
  const mine = c.mine ?? draft;
  const sum = totalRow(mine.saved?.totalAmount ?? computeTotals(mine).totalAmount, c.server?.totalAmount);
  body.replaceChildren(...[...conflictRows(c.diff), sum].map((r) => {
    const tr = document.createElement('tr');
    if (r === sum) tr.className = 'sum';
    for (const [v, cls] of [[r.label, 'k'], [r.excel, 'x'], [r.server, 'w']] as const) {
      const td = document.createElement(cls === 'k' ? 'th' : 'td');
      td.textContent = v;
      td.className = cls;
      tr.append(td);
    }
    return tr;
  }));
  $('cf').hidden = false;
  $('cf-later').focus();
  report('dlg_conflict', 0, { fields: c.diff.length });
}

function cfDone(choice: 'excel' | 'web' | 'copy' | 'later') {
  const c = cf;
  if (!c) return;
  cf = undefined;
  $('cf').hidden = true;
  if (choice === 'copy') {
    link.send({ t: 'resolve', clientId: c.clientId, choice: 'later' });
    // 新しい伝票にコピー: 番号なし・自動では保存しない（打ち直して「保存」で新しい伝票になる）
    copyToNewTab(c.mine ?? draft, `No.${c.slipNo} の直しを新しい伝票にコピーしました（まだ保存していません）。No.${c.slipNo} は「要選択」のままです`);
    return;
  }
  if (choice === 'later') {
    link.send({ t: 'resolve', clientId: c.clientId, choice });
    msg(`あとで決める: No.${c.slipNo} は台帳で「要選択」のまま、選ぶまで Web の版です。面板の「選んでください」から選べます`, 'wn');
    $<HTMLInputElement>('f-plate').focus();
    return;
  }
  busy = true;
  const b = $<HTMLButtonElement>('b-save');
  b.disabled = true;
  b.textContent = choice === 'excel' ? 'Excel の版を送っています…' : 'Web の版に戻しています…';
  renderClear();
  saveStarted = performance.now();
  link.send({ t: 'resolve', clientId: c.clientId, choice });
}

/** 箱が出ている間のキー: Esc＝あとで決める。Tab・Enter は箱の中のボタン。他は背後へ漏らさない */
function cfKey(e: KeyboardEvent): boolean {
  if (!cfOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); cfDone('later'); return true; }
  if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') return true;
  e.preventDefault();
  return true;
}

/** 開いたとき: 前回の打ちかけを後ろの標签に戻す（先頭は新しい伝票）。読み値の印・予約は戻らない */
function restoreTabs(kept: Kept[]) {
  if (!kept.length) { renderTabs(); return; } // 戻す物が無くても条は出す（新規伝票 1 枚・Web と同じ）
  const d = today();
  const back = kept.map((k) => ({ ...blankTab(), draft: k.draft, note: restoredNote(k.day, d) }));
  // 5 枚あれば全部打ちかけ: 空の新しい伝票は足さない（足すと 1 枚が黙って消える・11-18 実機）
  tabs = kept.length >= MAX_TABS ? back.slice(0, MAX_TABS) : [tabs[0], ...back];
  if (kept.length >= MAX_TABS) { active = 0; loadTab(); } // loadTab: 札も draft から作り直す
  renderTabs();
  msg(`前回の打ちかけ ${kept.length} 枚をタブに戻しました（上のタブで開けます）`, 'wn');
  report('dlg_tab_restore', 0, { tabs: kept.length });
}

const draftsNow = () => tabs.map((t, i) => (i === active ? draft : t.draft));

function renderTabs() {
  const bar = $('tabs');
  const was = !bar.hidden;
  bar.hidden = false; // 1 枚でも出す（Web と同じ・大王 11-19）
  const ds = draftsNow();
  const items = ds.map((d, i) => {
    const p = tabParts(d);
    const tab = document.createElement('div');
    const wm = marks.get(ds[i].clientId);
    tab.className = `tab ${p.kind}${i === active ? ' on' : ''}${otherTabWithPlate(ds, i) >= 0 ? ' dup' : ''}${wm?.kind === 'reloaded' && !wm.seen ? ' webdot' : ''}${wm?.kind === 'void' ? ' void' : ''}`;
    const go = document.createElement('button');
    go.className = 'tab-go';
    go.setAttribute('role', 'tab');
    go.setAttribute('aria-selected', String(i === active));
    go.innerHTML = '<i class="tab-bd"></i><span class="tab-tx"><b class="tab-pl"></b><b class="tab-nm"></b></span><small></small>';
    go.querySelector('.tab-bd')!.textContent = p.badge;
    const pl = go.querySelector<HTMLElement>('.tab-pl')!;
    pl.textContent = p.plate; pl.hidden = !p.plate;
    go.querySelector('.tab-nm')!.textContent = p.name;
    const sm = go.querySelector('small')!;
    sm.textContent = p.status;
    sm.dataset.st = p.status;
    go.title = otherTabWithPlate(ds, i) >= 0 ? `${tabLabel(d)}（この車号は別のタブでも入力中）` : tabLabel(d);
    go.addEventListener('click', () => switchTab(i));
    const x = document.createElement('button');
    x.className = 'tab-x';
    x.textContent = '×';
    x.setAttribute('aria-label', `${tabLabel(d)} を閉じる`);
    x.addEventListener('click', () => closeTab(i));
    tab.append(go, x);
    return tab;
  });
  const plus = document.createElement('button');
  plus.id = 'tab-new';
  plus.className = 'tab-new';
  plus.textContent = '＋';
  plus.title = '新しい伝票';
  plus.setAttribute('aria-label', '新しい伝票');
  plus.addEventListener('click', newSlip);
  bar.replaceChildren(...items, plus);
  if (!tabsShown && tabs.length > 1) { tabsShown = true; report('dlg_tabs_shown', 0, { tabs: tabs.length }); }
  if (!was && measureFit()) refit();
  // 満杯で止めていた「元に戻す」は、1 枚空いたらまた数え始める
  if (undo?.stopped && tabs.length < MAX_TABS) runUndo();
}

/** 打ちかけを面板へ（面板が本機の localStorage に残す）。読み値は窓を閉じたら面板が返す */
function sendTabs() {
  clearTimeout(tabsTimer);
  tabsTimer = undefined;
  const ds = draftsNow();
  const held = heldSeqs(); // クリアした伝票の読みも、窓を閉じたら面板が返す
  const seqs = tabs.flatMap((t, i) => (inLedger(ds[i]) ? [] : i === active ? [...takes.values()] : t.takes.map(([, v]) => v)));
  link.send({ t: 'tabs', kept: keepable(ds, today()), takeSeqs: [...seqs, ...held] });
}

/** 打つたびに送らない（0.8 秒まとめる）。標签の名前はすぐ直す */
function queueTabs() {
  if (!link) return;
  renderTabs();
  clearTimeout(tabsTimer);
  tabsTimer = setTimeout(sendTabs, 800);
}

/* ---------- この伝票をクリア（clearSlip.ts・大王 2026-12-22 草稿承認） ---------- */

/** クリアした伝票（標签まるごと）と、代わりに置いた白紙の clientId。1 つだけ持つ */
let undo: { tab: Tab; blankId: string; stopped: boolean } | undefined;
let undoTimer: ReturnType<typeof setTimeout> | undefined;
/** 返そうとして届かなかった読み。まだこちらの物なので忘れない（次の F8・F9 で返し直す。窓を閉じたら面板が返す） */
const unreturned = new Set<number>();
/** 期限の返却の返事待ち（読み → その回の印）。待つ間に同じ読みを取り直したら外す: 後から失敗と分かっても、使っている読みを「返せなかった」に入れない */
const returning = new Map<number, symbol>();
const undoSeqs = () => undo?.tab.takes.map(([, seq]) => seq) ?? [];
const heldSeqs = () => [...undoSeqs(), ...unreturned];

/** 釦の出し方: 使えない伝票は席だけ残す・待てば押せるなら灰色 */
function renderClear() {
  const b = $<HTMLButtonElement>('b-clear');
  const block = clearBlock(draft, { webLocked: webLock(), busy: busy || taking });
  b.classList.toggle('off', block === 'locked' || block === 'edit');
  b.disabled = block != null;
}

/** 走っている車号・名前の照会を捨てる（返事が別の中身に書き込まない） */
function dropLookups() {
  leaveTab();
  clearTimeout(plateTimer);
  clearTimeout(nameTimer);
  nameSeq++;
}

function clearSlip() {
  if (clearBlock(draft, { webLocked: webLock(), busy: busy || taking }) || isPristine(draft, takes.size)) return;
  endUndo(); // 前のクリアはもう戻せない
  dropLookups();
  stash();
  const tab = tabs[active];
  tabs[active] = blankTab();
  curRow = 0;
  resetBlank();
  undo = { tab, blankId: draft.clientId, stopped: false };
  runUndo();
  renderScale();
  sendTabs();
  report('dlg_clear', 0, { lines: tab.draft.lines.length });
}

/** 8 秒を（はじめから）数える */
function runUndo() {
  if (!undo) return;
  undo.stopped = false;
  showUndo('入力内容をクリアしました', clearSummary(undo.tab.draft));
  $('undo').style.setProperty('--undo-ms', `${UNDO_MS}ms`);
  void $('undo').offsetWidth; // 蓝条を頭から
  $('undo').classList.add('run');
  undoTimer = setTimeout(endUndo, UNDO_MS);
}

function showUndo(title: string, text: string, cls = '') {
  clearTimeout(undoTimer);
  $('undo-t').textContent = title;
  $('undo-p').textContent = text;
  $('undo').className = `undo ${cls}`.trim();
  $('undo').hidden = false;
}

function hideUndo() {
  clearTimeout(undoTimer);
  $('undo').hidden = true;
}

/** 戻せる時間が終わった: 持っていた読みを返す（届かなくても開単は止めない） */
function endUndo() {
  hideUndo();
  const seqs = undoSeqs();
  undo = undefined;
  if (!seqs.length) return;
  for (const s of seqs) {
    const mark = Symbol();
    returning.set(s, mark);
    void api.scaleDiscard(s).then(() => true, () => false).then((ok) => {
      if (returning.get(s) !== mark) return; // 取り直された・新しい返却が走っている
      returning.delete(s);
      if (ok) return;
      unreturned.add(s);
      renderScale();
      sendTabs();
    });
  }
  renderScale();
  sendTabs();
}

/** クリアした伝票が持っている読みをもう一度取る前に返す。元に戻しても、その欄は手で打った数字として残る */
async function giveBackHeld(seq: number) {
  const u = undo;
  if (!heldSeqs().includes(seq)) return;
  const before = u?.tab.takes;
  // 先に外す: 待つ間に 8 秒が過ぎても、取り直した読みを後から返してしまわない
  if (u) u.tab.takes = u.tab.takes.filter(([, s]) => s !== seq);
  unreturned.add(seq);
  try { await api.scaleDiscard(seq); } catch (e) {
    if (u && u === undo && before?.some(([, s]) => s === seq)) { u.tab.takes = before; unreturned.delete(seq); }
    throw e;
  }
  unreturned.delete(seq);
}

function undoClear() {
  if (!undo || busy || taking) return;
  stash();
  const place = undoPlace(tabs.map((t) => ({ draft: t.draft, takes: t.takes.length })), active, undo.blankId);
  if (place.do === 'full') { showUndo('まだ元に戻していません', UNDO_FULL); undo.stopped = true; return; }
  const { tab } = undo;
  undo = undefined;
  dropLookups();
  const left = tabs[active];
  tabs.splice(place.at, place.do === 'replace' ? 1 : 0, tab);
  // 台帳に入った標签は離れたら閉じる（switchTab と同じ）
  if (inLedger(left.draft)) tabs = tabs.filter((t) => t !== left);
  active = tabs.indexOf(tab);
  loadTab();
  sendTabs();
  showUndo(place.do === 'insert' && place.keptLeft ? '元に戻しました（今の入力は左のタブに残っています）' : '元に戻しました', '', 'ok');
  undoTimer = setTimeout(hideUndo, 4000);
  report('dlg_clear_undo', 0, { place: place.do });
}

/* 標签の右クリック */
let menuFor = '';
function openTabMenu(e: MouseEvent) {
  const el = (e.target as HTMLElement).closest('.tab');
  if (!el) return;
  e.preventDefault();
  const d = draftsNow()[[...$('tabs').querySelectorAll('.tab')].indexOf(el)];
  if (!d) return;
  menuFor = d.clientId;
  const block = clearBlock(d, { webLocked: webLockOf(d.clientId), busy: busy || taking });
  $<HTMLButtonElement>('tm-clear').disabled = block != null;
  $('tm-note').textContent = block ? CLEAR_BLOCK_TEXT[block] : '';
  const m = $('tmenu');
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.max(8, Math.min(e.clientX, innerWidth - r.width - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(e.clientY, innerHeight - r.height - 8))}px`;
}
const closeTabMenu = () => { $('tmenu').hidden = true; };
function menuClear() {
  closeTabMenu();
  const i = draftsNow().findIndex((d) => d.clientId === menuFor);
  if (i < 0) return;
  if (i !== active) switchTab(i); // 消す伝票を前に出してから（何が消えたか見える）
  if (draft.clientId === menuFor) clearSlip();
}

function samePlateHint() {
  const ds = draftsNow();
  const j = otherTabWithPlate(ds, active);
  if (j >= 0) msg(`この車号は別のタブ（${tabLabel(ds[j])}）でも入力中です`, 'wn');
}

function backToExcel() {
  stash();
  sendTabs(); // 打ちかけは本機に残る（次に開いたら標签で戻る）・捨てないので聞かない
  link.send({ t: 'close' });
}

/* ---------- つなぐ ---------- */

function wire() {
  applyModLabels(); // 札: Mac ⌘P / Windows Ctrl+P（キーはどちらでも効く）
  // 大秤の色（この PC に 1 つ・面板で選ぶ）。開くときに読み、面板で替えたら開いたままでも替わる
  applyScaleMeterColor(document.documentElement, readScaleMeterColor(localStorage));
  window.addEventListener('storage', (e) => { if (e.key === SCALE_METER_COLOR_KEY) applyScaleMeterColor(document.documentElement, readScaleMeterColor(localStorage)); });
  const rows = $('rows');
  rows.addEventListener('input', (e) => { const el = e.target as HTMLInputElement; if (el.dataset.c) onCellInput(el); });
  rows.addEventListener('keydown', (e) => { const el = e.target as HTMLInputElement; if (el.dataset?.c) onCellKey(e, el); });
  rows.addEventListener('focusin', (e) => {
    const el = e.target as HTMLInputElement;
    if (!el.dataset?.r) return;
    markCur(Number(el.dataset.r));
    if (el.dataset.c !== 'product') closeSugg();
    renderScale();
  });
  rows.addEventListener('focusout', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset?.c === 'product') setTimeout(() => { if (!document.activeElement?.closest('#sugg')) closeSugg(); }, 0);
    if (el.dataset?.r) paintRow(Number(el.dataset.r)); // 打ち終えた欄を整った表示に
  });

  const plate = $<HTMLInputElement>('f-plate');
  const name = $<HTMLInputElement>('f-customer');
  plate.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (candKey(e)) return;
    if (e.key !== 'Enter') return;
    e.preventDefault();
    void lookupPlate({ typing: true });
    samePlateHint();
    name.focus();
    name.select();
  });
  plate.addEventListener('input', (e) => {
    if ((e as InputEvent).isComposing) return;
    const v = plateTyped(plate.value); // 全角→半角・数字だけ・4 桁まで（Web と同じ）
    if (v !== plate.value) plate.value = v;
    draft.plateNo = v;
    schedulePlate();
  });
  plate.addEventListener('compositionend', () => plate.dispatchEvent(new Event('input')));
  name.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== plate) closeCands(); }, 0));
  $<HTMLInputElement>('f-remarks').addEventListener('input', (e) => { draft.remarks = (e.target as HTMLInputElement).value; });
  $<HTMLInputElement>('f-remarks').addEventListener('keydown', (e) => {
    if (e.isComposing || e.key !== 'Enter') return;
    e.preventDefault();
    $('b-save').focus();
  });
  name.addEventListener('input', (e) => {
    if (cands?.mode === 'plate') closeCands();
    if (draft.customerId != null && name.value !== draft.customerName) {
      // 名前を打ち替えたら車号の客とは別人扱い（後端の名寄せに任せる）
      draft = setCustomer(draft, undefined, name.value);
      customerFound = false;
      $('cust-card').hidden = true;
      renderTrade();
    } else draft.customerName = name.value;
    renderTotals();
    scheduleName((e as InputEvent).isComposing);
  });
  name.addEventListener('compositionend', () => scheduleName(false));
  name.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (candKey(e)) return;
    if (e.key !== 'Enter') return;
    e.preventDefault();
    focusFirstEmpty();
  });

  $('b-plate').addEventListener('click', () => openPlate());
  $('seg-type').addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).closest('button')?.dataset.v as SlipType | undefined;
    if (!v || v === draft.slipType || locked()) return;
    const r = switchType(draft, v, products, saleRefs);
    draft = r.draft;
    renderAll();
    const say = [r.repriced ? `${r.repriced} 行を${v === 'SALE' ? '売値' : '買値'}にしました` : '', r.blanked ? `${r.blanked} 行は売値が無いので単価が空です（入れてください）` : ''].filter(Boolean).join('・');
    msg(say, r.blanked ? 'wn' : '');
  });
  $('seg-pay').addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).closest('button')?.dataset.v as PaymentMethod | undefined;
    if (!v || !canPay(draft, v) || locked()) return;
    draft.paymentMethod = v;
    renderTrade();
    renderTotals();
  });

  $('b-save').addEventListener('click', save);
  $('b-new').addEventListener('click', newSlip);
  $('b-clear').addEventListener('click', clearSlip);
  $('undo-go').addEventListener('click', undoClear);
  $('tabs').addEventListener('contextmenu', openTabMenu);
  $('tm-clear').addEventListener('click', menuClear);
  document.addEventListener('mousedown', (e) => { if (!(e.target as HTMLElement).closest('#tmenu')) closeTabMenu(); });
  window.addEventListener('blur', closeTabMenu);
  $('b-close').addEventListener('click', backToExcel);
  $('web-copy').addEventListener('click', () => {
    const no = draft.edit?.slipNo ?? draft.slipNo;
    copyToNewTab(draft, `作廃された No.${no} の内容を新しい伝票にコピーしました（まだ保存していません）`);
  });
  $('cf-excel').addEventListener('click', () => cfDone('excel'));
  $('cf-web').addEventListener('click', () => cfDone('web'));
  $('cf-copy').addEventListener('click', () => cfDone('copy'));
  $('cf-later').addEventListener('click', () => cfDone('later'));
  $('p-print').addEventListener('click', printNow);
  $('lg-ok').addEventListener('click', () => void ledgerOk());
  $('lg-skip').addEventListener('click', () => { if (!$<HTMLButtonElement>('lg-ok').disabled) closeLedger(); });
  $('p-next').addEventListener('click', newSlip);
  $('p-back').addEventListener('click', backToExcel);

  $('rl-go').addEventListener('click', submitRelogin);
  $('rl-later').addEventListener('click', reloginLater);
  $('rl-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitRelogin(); } });
  $('rl-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $<HTMLInputElement>('rl-pw').focus(); } });
  for (const [id, f] of [['k-gross', 'gross'], ['k-tare', 'tare']] as const) {
    $(id).addEventListener('mousedown', (e) => e.preventDefault()); // 光標を表に残す（行き先が変わらない）
    $(id).addEventListener('click', () => press(f));
  }

  document.addEventListener('keydown', (e) => {
    if (reloginKey(e)) return;
    if (discardKey(e)) return;
    if (ledgerKey(e)) return;
    if (printConfirmKey(e)) return;
    if (cfKey(e)) return;
    if (!$('tmenu').hidden) { closeTabMenu(); if (e.key === 'Escape') { e.preventDefault(); return; } }
    // Ctrl+Tab / Ctrl+Shift+Tab: 標签を移る（Mac も Ctrl。Excel が取るかは実機で見る）
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
      e.preventDefault();
      if (tabs.length > 1) switchTab((active + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length);
      return;
    }
    const printing = !$('printer').hidden;
    if (!printing && (e.key === 'F8' || e.key === 'F9')) { e.preventDefault(); press(e.key === 'F8' ? 'gross' : 'tare'); return; }
    if (!printing && isClearShortcut(e)) { e.preventDefault(); clearSlip(); return; }
    if (!printing && e.key === 'F2') { e.preventDefault(); const fp = focusPos(); openPicker(fp ? fp.row : curRow); return; }
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'p' || e.key === 'Enter')) {
      e.preventDefault();
      if (printing) { if (!$('p-print').hidden) printNow(); } else save();
      return;
    }
    if (printing) {
      if (e.key === 'Escape') { e.preventDefault(); backToExcel(); }
      else if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); newSlip(); }
      return;
    }
    if (e.key === 'Escape' && !e.defaultPrevented) {
      if (reservation) { endReservation('予約を取り消しました'); return; }
      if (!$('sugg').hidden) { closeSugg(); return; }
      backToExcel();
    }
  });
  window.addEventListener('resize', () => {
    closeSugg();
    closeTabMenu();
    if (measureFit()) refit();
  });
  $('grid-wrap').addEventListener('scroll', () => {
    const el = document.activeElement as HTMLInputElement | null;
    if (!$('sugg').hidden && el?.dataset?.c === 'product') renderSugg(el);
  });
}

/** 行数が変わったら表だけ組み直す（打っている欄の焦点は保つ） */
function refit() {
  const a = document.activeElement as HTMLInputElement | null;
  const r = a?.dataset?.r, c = a?.dataset?.c as Col | undefined;
  renderRows();
  if (r != null && c) cellInput(Number(r), c)?.focus();
}

/** Excel とつながらない窓（例: 配信役が止まっていて「再試行」で中身だけ出た）。大きい字で、閉じてから入り直す道を出す */
const LOST_TITLE = 'この窓は Excel とつながっていません';
const LOST_BODY = '下の「この窓を閉じる」で閉じてから、Excel の「開単」タブの「開単」（または Ctrl+Alt+Shift+K）をもう一度押してください。';
function showLost() {
  const b = $('boot');
  b.textContent = '';
  b.classList.add('lost');
  const box = document.createElement('div');
  const t = document.createElement('div'); t.className = 'lost-t'; t.textContent = LOST_TITLE;
  const d = document.createElement('div'); d.className = 'lost-d'; d.textContent = LOST_BODY;
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn primary big lost-btn'; btn.textContent = 'この窓を閉じる';
  const n = document.createElement('div'); n.className = 'lost-n';
  btn.addEventListener('click', () => {
    try { link.send({ t: 'close' }); } catch { /* 送れない */ }
    setTimeout(() => { n.textContent = '閉じないときは、この窓の右上の × で閉じてください。'; }, 1500);
  });
  box.append(t, d, btn, n);
  b.append(box);
  btn.focus();
}

function start() {
  link = connectParent(onParent);
  wire();
  renderAll();
  if (measureFit()) refit();
  link.send({ t: 'ready' });
  setTimeout(() => { if (!session) showLost(); }, 5000);
}

// Office の窓のときだけ Office.onReady を待つ。ブラウザで面板に重ねた iframe では Office.js が
// 「Office Online の中」と思って host を待ち続け onReady が来ない（実測）→ すぐ始める
const O = (globalThis as any).Office;
if (new URLSearchParams(location.search).get('host') === 'office' && O?.onReady) O.onReady(() => start());
else start();
