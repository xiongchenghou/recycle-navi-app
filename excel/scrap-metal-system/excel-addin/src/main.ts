import { ApiError, createApi, type Session } from './api';
import { MemoryBook, type Book, type CustomerCache } from './book';
import { inExcel } from './excel';
import { ExcelBook } from './excelBook';
import { withAutoSave, type SaveState } from './autoSave';
import { openSlipWindow, type ChildLink, type ToChild, type ToParent } from './channel';
import { CHECK, ID_MISSING, PENDING, SYNCED, keptTitle, slipKeyOf } from './ledger';
import { pullOnce } from './pull';
import { HAND_IDLE_MS, HandWatch, handSlips, handText } from './handWatch';
import { DRIFT_TEXT, driftFixChanges, driftSlips, headMismatch, headNotices, mixedText, noticeCount, noticeText } from './drift';
import { rollCutoff, rollNote, rollOffOnce } from './rollOff';
import { PICK, webSlipRows } from './webPull';
import { editRows, editSaveError, ledgerBlock, reopenDraft, webBlock } from './reopen';
import { isProvisionalKey, keptLead, type ProvisionalWhy, type SlipKey } from './provisional';
import { openSlip } from './openSlip';
import { report } from './metrics';
import { applyServerSlip, type Draft } from './model';
import { exclusive, resync, type Conflict } from './sync';
import { alreadyConfirmed, localStamp } from './ledgerConfirm';
import { restorable, type Kept } from './tabs';
import { rememberWeb, replayFor, type SeenWeb } from './webWatch';
import { serial } from './once';
import { bookKey, loadForBook } from './bookStore';
import { createReach } from './reach';
import { load, save, uuid } from './store';
import { bindDevice, normPlace, REISSUE_NOTE, type Here } from './deviceIdentity';
import { buildRoster, plateHits } from './roster';
import type { Product } from './suggest';
import { applyModLabels, modLabel } from './platformKey';
import { SCALE_METER_PALETTES, readScaleMeterColor, writeScaleMeterColor } from './scaleMeterColor';
import { createCommands } from './commands';
import { AUTO_OPEN_MS, SERVER_DOWN, reachable, sharedRuntime } from './entry';
import { createSalePanel } from './salePanel';
import { waitSaleBook } from './saleLedgerBook';
import { showPane } from './saleRefuse';

const T0 = performance.now();
const API_BASE: string = import.meta.env.VITE_API_BASE || '/api'; // 本機の小服務（と dev の vite）が /api を後端へ転送する

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let session: Session | undefined = load<Session | undefined>('xl.session', undefined);
if (session && !session.operatorName) session = undefined; // 古い形の保存値は捨ててログインし直す
let products: Product[] = load<Product[]>('xl.products', []);
/** 工作簿が正本（台帳・端末ID・名簿）。ブラウザで開いたときだけメモリ版を localStorage に置く */
// Office.onReady の後でないと Excel の中かどうか判らない（先に作るとメモリ版に落ちる・実機で踏んだ）→ start() で作る
let book: Book;
function openBook(): Book {
  return inExcel() ? withAutoSave(new ExcelBook(), setSaveBar) : MemoryBook.from(load('xl.book', undefined), (b) => save('xl.book', b.toJSON()));
}
/** 台帳を書いたのにファイルを保存できなかった: 赤い帯（開単・印刷は止めない）。保存できたら消す */
let unsaved = false;
function setSaveBar(s: SaveState) {
  unsaved = s === 'unsaved';
  $('save-bar').hidden = !unsaved;
  child?.send({ t: 'status', online: $('st').classList.contains('ok'), pending: $('sync').textContent ?? '', unsaved });
}
let customers: CustomerCache[] = [];

/** 接続中／離線は「後端から返事が来たか」だけで決める（④: 未同期 0 件だと何も送らず、止まっていても接続中のままだった） */
const reach = createReach((ok, was) => {
  showReach();
  if (ok && was === false) void afterOnline('reach'); // 戻った: 送り残しと番号の補充（端末の online イベントが来ない後端障害でも）
});
const api = createApi(API_BASE, () => session?.token, undefined, (ok) => reach.report(ok));
/** 何も送らない間も 30 秒ごとに確かめる（表示が古いままにならないように。1 回は小さい GET 1 本） */
const PING_MS = 30_000;
/** Web → Excel 拉回の間隔（面板が開いていてログイン中だけ・草稿 v3） */
const PULL_MS = 5_000;
/** 取れない状態がこの回数続いたら面板に出す（一度の取りこぼしで文字を跳ねさせない） */
const PULL_WARN_AFTER = 2;

function showReach() {
  if (reach.ok === true) status('接続中', 'ok');
  else if (reach.ok === false) status('離線', 'wn');
  else status('確認中', 'wn');
}

function msg(text: string, kind: '' | 'ok' | 'wn' | 'bad' = '') {
  const m = $('msg');
  m.textContent = text;
  m.className = `msg ${kind}`;
}

function status(text: string, kind: 'ok' | 'wn' | 'bd') {
  const s = $('st');
  s.textContent = text;
  s.className = `dot ${kind}`;
  child?.send({ t: 'status', online: kind === 'ok', pending: $('sync').textContent ?? '', unsaved });
}

function nowLabel() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function today() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/* ---------- 画面の状態 ---------- */

function showLogin() {
  $('login').hidden = false;
  $('entry').hidden = true;
  $('sale').hidden = true;
  $<HTMLInputElement>('lg-code').focus();
}

function showEntry() {
  $('login').hidden = true;
  $('entry').hidden = false;
  $('lc-who').textContent = `入力者 ${session!.operatorName}`;
  $('who').textContent = `入力者 ${session!.operatorName}`;
  showReach();
  $('lc-open').focus();
}

/* ---------- 番号・補発 ---------- */

/** 今のファイルの場所と、この PC の印（アドインのブラウザ保存に 1 度だけ作る。使えなければ空＝分からない） */
function hereNow(): Here {
  const place = inExcel() ? normPlace((globalThis as any).Office?.context?.document?.url) : '';
  let machine = load<string>('xl.machine', '');
  if (!machine) { save('xl.machine', uuid()); machine = load<string>('xl.machine', ''); }
  return { place, machine };
}

/**
 * 端末ID（仮番の端末記号の元）を このファイル × この PC に結び付けて返す（deviceIdentity.ts）。
 * コピーされた工作簿なら新しい端末ID（2 冊が同じ記号で仮番を切らないように）。起動時と保存が同時に来ても 1 本ずつ
 */
let bindLock: Promise<unknown> = Promise.resolve();
/** このブックの端末ID（ブラウザ保存の鍵を分ける・bookStore.ts）。分かるまでは空＝前の共用の鍵 */
let bookId = '';
const safeStore = { getItem: (k: string) => localStorage.getItem(k), setItem: (k: string, v: string) => localStorage.setItem(k, v), removeItem: (k: string) => localStorage.removeItem(k) };
/** このブックの分だけ読む・書く（xl.tabs・xl.webSeen） */
function mine<T>(base: string, fallback: T): T { return loadForBook(safeStore, base, bookId, fallback); }
function saveMine(base: string, value: unknown) { save(bookKey(base, bookId), value); }
/** 台帳の紫の底は当日だけ（草稿 v3）: このブックで日が替わって最初の取り込みの前に消す */
async function dailyWebFill() {
  if (!bookId) await boundDevice().catch(() => ''); // 取り込みのたびに _端末 を読まない
  if (mine<string>('xl.webFillDay', '') !== today()) {
    await book.clearWebFill?.().catch(() => undefined);
    saveMine('xl.webFillDay', today());
  }
}
function boundDevice(): Promise<string> {
  const p = bindLock.then(async () => {
    const r = await bindDevice(book, hereNow(), uuid);
    if (r.verdict.kind === 'reissue') {
      report('device_reissue', 0, { why: r.verdict.why });
      msg(REISSUE_NOTE[r.verdict.why], 'wn');
    }
    bookId = r.deviceId;
    return r.deviceId;
  });
  bindLock = p.catch(() => undefined);
  return p;
}

/** 面板に出している食い違いの数（見回りで変わったら出し直す） */
let driftShown = 0;
/** 面板に出している「行ごとに違う（1 行目の値で入る・入った）」の数 */
let noticeShown = 0;
async function showPending() {
  const rows = await book.readLedger();
  const pend = new Set(rows.filter((r) => r.状態 === PENDING).map((r) => r.伝票番号)).size;
  // 証件の写しの無い個人の伝票（断網で開いた）。送れるまで数を出す。来網後は Web で写しを登録
  const noId = new Set(rows.filter((r) => r.状態 === PENDING && String(r.証件 ?? '') === ID_MISSING).map((r) => r.伝票番号)).size;
  // 仮番の伝票が送れずに残っている間は黄色い帯（来網して正式番号に変わったら消える）
  const prov = rows.some((r) => r.状態 !== CHECK && isProvisionalKey(String(r.伝票番号 ?? '')));
  $('prov-bar').hidden = !prov;
  const chk = new Set(rows.filter((r) => r.状態 === CHECK).map((r) => r.伝票番号)).size;
  // あとで決める: 選ぶまで Web の方が系統に残る・面板の上にずっと出す（大王 11-18）
  const pick = new Set(rows.filter((r) => r.状態 === PICK).map((r) => r.伝票番号)).size;
  // 手で書いて送っていない伝票（#1690 線上実測②: 送られないまま「すべて系統に入っています」と言っていた）
  const hand = handSlips(rows).size;
  // 送った後に Excel で直された伝票（A 差し戻し②: 台帳と系統が黙って食い違っていた）
  const drift = driftSlips(rows);
  driftShown = drift.length;
  // 行ごとに頭の欄（車号など）が違う伝票は「直す」で送らない（1 行目しか送られず黄字だけ消える・A の観察）
  const mixed = headMismatch(rows, drift);
  const fixable = drift.filter((no) => !mixed.has(no));
  // 送る前・送った後の伝票で行ごとに違う: 1 行目の値で送ったまま言うだけ（止めると系統に入らない・A の観察）
  const notice = headNotices(rows, drift);
  noticeShown = notice.before.size + notice.after.size;
  $('lc-drift').hidden = !drift.length && !noticeShown;
  $('lc-drift-t').textContent = [fixable.length ? `${DRIFT_TEXT}（No.${fixable.join('・')}）` : '', mixedText(mixed), noticeText(notice)].filter(Boolean).join('\n');
  $('lc-drift-fix').hidden = !fixable.length;
  shownPull = pullText();
  $('sync').textContent = [pend ? `未同期 ${pend} 枚${noId ? `（うち証件未登録 ${noId}）` : ''}` : '', chk ? `要確認 ${chk} 枚` : '', pick ? `選んでください ${pick} 件` : '', handText(hand), drift.length ? `Excel と系統が違う ${drift.length} 枚` : '', pullText()].filter(Boolean).join('・');
  $('sync').className = chk ? 'sync bad' : pend || pick || hand || drift.length || pullFails >= PULL_WARN_AFTER ? 'sync wn' : 'sync';
  $('lc-sync').textContent = $('sync').textContent || 'すべて系統に入っています';
  $('lc-sync').className = $('sync').className.replace('sync', 'lc-sync');
  $('lc-pick').hidden = !pick;
  $('lc-pick').textContent = `選んでください ${pick} 件（Excel と Web の両方で直された伝票）`;
  const kept = childKept && { clientId: childKept.clientId, title: keptTitle(rows, childKept.clientId, childKept.key, childKept.check) };
  child?.send({ t: 'status', online: $('st').classList.contains('ok'), pending: $('sync').textContent ?? '', provisional: prov, unsaved, kept });
}

/**
 * 送れなかった伝票が残っている間だけ、20 秒ごとに送り直す。
 * サーバー側の障害では端末の online イベントが来ないので、イベントだけに頼らない（来網後 1 分以内に補発）。
 */
const RETRY_MS = 20_000;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleRetry(on: boolean) {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = on ? setTimeout(() => { retryTimer = undefined; void afterOnline('retry'); }, RETRY_MS) : undefined;
}

/** 未同期を全部送る。起動時・来網時・保存のたび・送り残しがある間は 20 秒ごと */
async function syncNow(reason: string) {
  if (!session) return undefined;
  try {
    const r = await resync(book, api, uuid, { force: forceIds, hold: handWatch.held() });
    for (const [cid, c] of r.conflicts) conflicts.set(cid, c);
    for (const cid of r.slips.keys()) { conflicts.delete(cid); forceIds.delete(cid); }
    if (r.sent || r.failed || r.check) report('resync', r.ms, { reason, sent: r.sent, failed: r.failed, check: r.check, offline: r.offline });
    scheduleRetry(r.offline || r.failed > 0);
    return r;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) relogin();
    return undefined;
  } finally {
    void showPending();
  }
}

/*
 * 手書きの伝票（面板を通さず台帳へ書いた）: 手を止めて 30 秒で送る（大王 11-24・handWatch.ts）。
 * 台帳が変わった（事件）・手書きが残っている間は 5 秒ごと、それ以外も 30 秒に 1 回は見回る（事件の無い Excel）
 */
const HAND_SCAN_MS = 30_000;
const handWatch = new HandWatch(HAND_IDLE_MS);
let handDirty = true;
let handBusy = false;
let handScanAt = 0;
async function checkHand() {
  const now = Date.now();
  if (!session || handBusy || (!handDirty && !handWatch.count && now - handScanAt < HAND_SCAN_MS)) return;
  handBusy = true;
  handDirty = false;
  handScanAt = now;
  try {
    const before = handWatch.count;
    // 30 秒たった伝票だけ送る（書いている途中の手書きは syncNow が handWatch.held() で止める・A 差し戻し①）
    const rows = await book.readLedger();
    const ready = handWatch.observe(handSlips(rows), now);
    if (ready.size) await syncNow('hand');
    else if (handWatch.count !== before || driftSlips(rows).length !== driftShown || noticeCount(rows) !== noticeShown) void showPending();
  } catch { /* 読めなければ次の見回りで */ } finally {
    handBusy = false;
  }
}

async function afterOnline(reason: string) {
  await syncNow(reason);
  await pullNow();
}

/* ---------- Web → Excel 拉回（草稿 v3・① #1689） ---------- */

let pulling = false;
let pullFails = 0;
let pullOkAt: string | undefined;
let pulledNote: { text: string; until: number } | undefined;
/** 面板に今出ている拉回の文字（5 秒ごとに台帳を読み直さないため） */
let shownPull = '';
/** 前日までの伝票を外した切れ目（同じ切れ目では二度見ない・日が替わる／サーバーの日付が進むと見直す。rollOff.ts） */
let rolledFor: string | undefined;
/** 起動・来網の名簿の書き込み（新しい簿は台帳より先に・pull.ts rosterFirst） */
let customersRun: Promise<void> | undefined;

function pullText() {
  if (pullFails >= PULL_WARN_AFTER) return `Web の変更を取れていません（最後 ${pullOkAt ?? 'まだ'}）`;
  if (pulledNote && Date.now() < pulledNote.until) return pulledNote.text;
  return '';
}

/** 5 秒ごと・来網時。通信は順番待ちの外、台帳の読み書きだけ補発・開単と同じ順番待ち（sync.ts exclusive） */
async function pullNow() {
  if (!session || pulling) return;
  pulling = true;
  let changed = false;
  try {
    await dailyWebFill();
    if (pullOkAt === undefined) pullOkAt = (await book.readPull().catch(() => ({ okAt: undefined }))).okAt;
    const r = await pullOnce(book, api, new Date(), exclusive, { rosterFirst: () => customersRun ?? refreshCustomers() });
    if (r.ok) {
      pullFails = 0;
      pullOkAt = r.okAt ?? pullOkAt; // 読み直さない（印刷画面の間も工作簿に触らない）
      changed = r.slips > 0;
      if (r.slips) pulledNote = { text: `Web から ${r.slips} 枚取り込み`, until: Date.now() + 30_000 };
      // 大窓で開いている標签へ（多すぎる初回の取り込みは送らない: 開いている伝票は標签 5 枚まで）
      if (child && childReady && r.fresh?.length && r.fresh.length <= 300) child.send({ t: 'web', at: r.at ?? '', slips: r.fresh });
      // 大窓を閉じている間・開き直した後も印を戻せるよう覚えておく（replayFor）
      if (r.fresh?.length) saveMine('xl.webSeen', rememberWeb(mine<SeenWeb[]>('xl.webSeen', []), r.fresh, r.at ?? ''));
      if (r.customers) void refreshCustomers();
      if (r.products) void refreshProducts();
      const cut = rollCutoff(new Date(), r.serverDay);
      if (cut && cut !== rolledFor) {
        rolledFor = cut;
        const t = performance.now();
        // 外せなくても開単・拉回は続ける（台帳はそのまま・次の切れ目でまた見る）
        const p = await rollOffOnce(book, new Date(), nowLabel().slice(5), exclusive).catch((e: unknown) => {
          msg(`前日までの伝票を台帳から外せませんでした: ${(e as Error).message}${where(e)}`, 'wn');
          return undefined;
        });
        if (p?.slips) {
          changed = true;
          msg(rollNote(p.slips), 'ok');
          report('roll_off', performance.now() - t, { slips: p.slips, rows: p.idx.length, from: p.from, to: p.to });
        }
      }
      if (r.slips || r.snapshot) report('pull', 0, { slips: r.slips, snapshot: r.snapshot, customers: r.customers, products: r.products, truncated: r.truncated ?? false });
    } else {
      if (r.error instanceof ApiError && r.error.status === 401) { relogin(); return; }
      pullFails++;
    }
  } finally {
    pulling = false;
    // 台帳が変わった・面板の文字が変わる（失敗の表示・取り込みの知らせの出し入れ）ときだけ描き直す
    if (changed || pullText() !== shownPull) void showPending();
  }
}

/* ---------- 保存と印刷 ---------- */

type SaveOutcome =
  | { kind: 'saved'; draft: Draft }
  | { kind: 'kept'; no: SlipKey; check: boolean; note: string }
  | { kind: 'conflict'; conflict: Conflict };

/* ---------- この伝票を直す（reopen.ts）・どちらの版を使いますか（conflict.ts） ---------- */

/** 要選択の直し（clientId → 差）。面板を開き直すと消える → 台帳の要選択から送り直して聞き直す（choosePicked） */
const conflicts = new Map<string, Conflict>();
/** 「Excel の版を使う」を押した直し（補発が force で送る・送れたら消す） */
const forceIds = new Set<string>();

/** 直しの保存: その伝票の行を未同期で書き直す → 補発が PUT（番号は変わらない） */
async function saveEdit(d: Draft): Promise<SaveOutcome> {
  const err = editSaveError(d);
  if (err) throw new Error(err);
  const e = d.edit!;
  await exclusive(async () => {
    const rows = await book.readLedger();
    const idx = rows.flatMap((r, i) => (slipKeyOf(r.伝票番号) === e.slipNo ? [i] : []));
    if (!idx.length) throw new Error(`No.${e.slipNo} が台帳に見つかりません（行を消しましたか）`);
    const st = String(rows[idx[0]].状態 ?? '').trim();
    const mine = String(rows[idx[0]].clientId ?? '') === d.clientId;
    // 同期済・自分の直しの続き（要選択・未同期）だけ書き直す。間に Web で作廃・記入された等は止める
    if (st !== SYNCED && !(mine && (st === PICK || st === PENDING))) throw new Error(`No.${e.slipNo} は台帳で「${st}」になりました。この直しは保存できません（このタブは閉じてください。打った内容が要るときは新しい伝票で）`);
    await book.replaceSlipRows(idx, editRows(d, idx.map((i) => rows[i])));
  });
  conflicts.delete(d.clientId);
  const r = await syncNow('edit');
  const hit = r?.slips.get(d.clientId);
  if (hit) {
    report('edit_save', 0, { slipNo: e.slipNo });
    return { kind: 'saved', draft: applyServerSlip({ ...d, edit: undefined, slipNo: e.slipNo }, hit.slip, hit.slips) };
  }
  const c = r?.conflicts.get(d.clientId);
  if (c) { report('edit_conflict', 0, { slipNo: e.slipNo, fields: c.diff.length }); return { kind: 'conflict', conflict: c }; }
  const row = (await book.readLedger()).find((x) => slipKeyOf(x.伝票番号) === e.slipNo);
  const check = row?.状態 === CHECK;
  await book.showPrint(e.slipNo);
  return {
    kind: 'kept', no: e.slipNo, check,
    note: check
      ? `No.${e.slipNo} の直しは台帳に残しましたが、系統に入れられません（要確認）:\n${row?.最後エラー ?? ''}`
      : `No.${e.slipNo} の直しは台帳に残しました（未同期）。ネットが戻ると自動で送ります（番号は変わりません）。\n`
        + `Excel の「印刷」シートに出しました。${modLabel('P')} で印刷できます。`,
  };
}

/** 台帳で今選んでいる伝票を大窓で直す。止める理由はその場で言う（lc-err） */
async function reopenSelected() {
  $('lc-err').textContent = '';
  const err = (t: string) => { $('lc-err').textContent = t; };
  const rows = await book.readLedger();
  const idx = await book.activeLedgerRow?.().catch(() => undefined);
  const b = ledgerBlock(rows, idx);
  if (b.error) return err(b.error);
  if (b.pick) return choosePicked(b.slipNo!);
  const no = b.slipNo!;
  if (reach.ok === false) return err('ネットにつながっていません。直すときは Web の今の伝票を確かめるので、つながってからもう一度押してください');
  let s;
  let size = 1;
  try {
    s = (await api.lookup([no])).slips.find((x) => x.slipNo === no);
    if (s) size = (await api.continuationGroup(s.id)).slips.length;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return relogin();
    return err(`Web の今の伝票を確かめられませんでした（${(e as Error).message}）。もう一度押してください`);
  }
  if (!s) return err(`No.${no} が系統に見つかりません（Web で消された可能性）`);
  const w = webBlock(s, size);
  if (w) return err(w);
  const cid = String(rows[idx!].clientId ?? '').trim() || uuid();
  report('edit_open', 0, { slipNo: no });
  await toChild({ t: 'open', draft: reopenDraft(s, cid), note: `No.${no} を直しています。保存すると系統の No.${no} を書き直します（番号は変わりません）` });
}

/** 要選択の伝票: 控えがあればすぐ聞く。無ければ（面板を開き直した等）もう一度送って差を取り直す */
/** 「直す」: 食い違っている伝票を未同期（版は残す）にして補発＝直しの PUT（drift.ts・A 差し戻し②） */
async function fixDrift() {
  await exclusive(async () => {
    const rows = await book.readLedger();
    await book.applyChanges(driftFixChanges(rows, driftSlips(rows)));
  });
  await syncNow('drift'); // 終わると showPending（帯が消える）
}

async function choosePicked(no: number) {
  const rows = await book.readLedger();
  const cid = String(rows.find((r) => slipKeyOf(r.伝票番号) === no)?.clientId ?? '');
  let c = conflicts.get(cid);
  if (!c) {
    if (reach.ok === false) { $('lc-err').textContent = 'ネットにつながってから選べます（選ぶまで Web の版のまま）'; return; }
    await setPick(cid, PICK, PENDING);
    c = (await syncNow('pick'))?.conflicts.get(cid);
    if (!c) { void showPending(); return; } // 送れた（Web と同じ中身に戻っていた）・送れなかった → 面板の表示に任せる
  }
  await toChild({ t: 'conflict', conflict: c });
}

/** clientId の行の状態を from → to（要選択 ⇄ 未同期） */
async function setPick(cid: string, from: string, to: string) {
  await exclusive(async () => {
    const rows = await book.readLedger();
    const ch = rows.flatMap((r, i) => (cid && String(r.clientId ?? '') === cid && r.状態 === from ? [{ idx: i, set: { 状態: to, 最後エラー: '' } }] : []));
    if (ch.length) await book.applyChanges(ch);
  });
}

const hhmm = () => localStamp(new Date()).slice(11, 16);

/** 「どちらの版を使いますか」の答え（later はそのまま・台帳は要選択で、面板の上に出し続ける） */
async function resolve(cid: string, choice: 'excel' | 'web' | 'later') {
  const c = conflicts.get(cid);
  report('edit_resolve', 0, { choice });
  if (choice === 'later' || !c) { void showPending(); return; }
  if (choice === 'excel') {
    forceIds.add(cid);
    await setPick(cid, PICK, PENDING);
    const r = await syncNow('force');
    const hit = r?.slips.get(cid);
    if (hit && c.mine) child?.send({ t: 'saved', draft: applyServerSlip({ ...c.mine, edit: undefined, slipNo: c.slipNo }, hit.slip, hit.slips) });
    else child?.send({ t: 'kept', slipNo: c.slipNo, check: false, note: `No.${c.slipNo} は Excel の版で送る途中です。ネットが戻ると自動で送ります（選ぶまでは Web の版のまま）。` });
    return;
  }
  // web: 台帳を Web の今の版に戻す（直しは捨てる）
  await exclusive(async () => {
    const rows = await book.readLedger();
    const idx = rows.flatMap((r, i) => (slipKeyOf(r.伝票番号) === c.slipNo ? [i] : []));
    if (idx.length) await book.replaceSlipRows(idx, webSlipRows(c.server, `${hhmm()} Web の版を使用`).map((r) => ({ ...r, clientId: cid })));
  });
  conflicts.delete(cid);
  forceIds.delete(cid);
  void showPending();
  child?.send({ t: 'saved', draft: applyServerSlip({ ...reopenDraft(c.server, cid), edit: undefined, slipNo: c.slipNo }, c.server as any) });
}

/**
 * 保存の芯（大きい窓から来た伝票。面板の小画面は 11-18 大王裁定で無くした）。大王 11-18「断网一律仮番」:
 *   1) 有網: 番号を空で送り、サーバーの番号を待ってから台帳へ（同期済）→ 後端の PDF で印刷
 *   2) 送れない・時間切れ: その場で仮番を付けて台帳へ（未同期）→ Excel の印刷シート。ネットが戻れば同じ clientId＋仮番で補発
 *   3) 中身の問題（400 等）: 台帳に書かずにエラー（大窓で直してもう一度）
 * 既に台帳に書いた伝票（仮番が付いている）はもう 1 度書かない・番号も取り直さない（補発だけ）
 */
async function saveCore(input: Draft): Promise<SaveOutcome> {
  const t0 = performance.now();
  if (input.edit) return saveEdit(input);
  let d = input;
  let why: ProvisionalWhy | undefined;
  if (d.slipNo == null && !d.provisionalNo) {
    if (!customers.length) customers = await book.readCustomers().catch(() => []);
    const idMissing = (id: number) => customers.some((c) => c.id === id && c.idMissing);
    const o = await openSlip({ book, api, deviceId: boundDevice, online: reach.ok !== false, date: today(), idMissing }, d);
    d = o.draft;
    report('ledger_write', performance.now() - t0, { kind: o.kind, why: o.kind === 'provisional' ? o.why : undefined, lines: d.lines.length, sheets: o.nos.length });
    if (o.kind === 'online') {
      report('save', performance.now() - t0, { slipNo: o.nos[0], sheets: o.nos.length });
      void syncNow('save'); // 前に残っていた未同期も
      return { kind: 'saved', draft: applyServerSlip(d, o.slip, o.slips) };
    }
    report('provisional_no', 0, { sheets: o.nos.length, why: o.why });
    why = o.why;
  }
  const no: SlipKey = d.slipNo ?? d.provisionalNo!;
  try {
    const r = await syncNow('save');
    const hit = r?.slips.get(d.clientId);
    if (hit) {
      report('save', performance.now() - t0, { slipNo: hit.slipNo, resent: true });
      return { kind: 'saved', draft: applyServerSlip(d, hit.slip, hit.slips) };
    }
    const rows = await book.readLedger();
    const mine = rows.filter((x) => x.clientId === d.clientId);
    const keys = [...new Set(mine.map((x) => String(x.伝票番号 ?? '')))].filter(Boolean);
    const row = mine[0];
    const noLabel = keys.length > 1 ? `仮番 ${keys.join('・')}（${keys.length} 枚）` : isProvisionalKey(String(no)) ? `仮番 ${no}` : `No.${no}`;
    report('save_offline', performance.now() - t0, { state: row?.状態 });
    await book.showPrint(no);
    const check = row?.状態 === CHECK;
    const lead = keptLead(why);
    return {
      kind: 'kept', no, check,
      note: check
        ? `${noLabel} は台帳に残しましたが、系統に入れられません（要確認）:\n${row!.最後エラー}`
        : `${lead.why}仮番 ${noLabel.replace(/^仮番 /, '')} で台帳に残しました（未同期）。${lead.back}\n`
          + `Excel の「印刷」シートに出しました。${modLabel('P')} で印刷（プリンタが無ければ PDF に保存）。紙には仮番が出ます（Web では仮番で探せます）。`
          + (keys.length > 1 ? `\n続き伝票です。1 枚印刷したら、印刷シートの B1 の ▼ で次の枚（${keys.join('・')}）を選んで、また印刷してください。` : ''),
    };
  } catch (e) {
    return { kind: 'kept', no, check: false, note: `${String(no)} は台帳に残しました（送る途中で止まりました: ${(e as Error).message}）。ネットが戻ると自動で送ります。` };
  }
}

/* ---------- 大きい開単窓 ---------- */

let child: ChildLink | undefined;
let childBusy = false;
/** 大窓の打ちかけで取った大秤の読み（窓を閉じたら返す・残した伝票を開き直しても秤は塞がない） */
let childTakes: number[] = [];

/** 大窓がまだ開いていない・準備中に送りたい便り（「この伝票を直す」「どちらの版」）。ready で流す */
let childReady = false;
/** 大窓が開いたがまだ誰も入っていない（初回）。ログインが通ったら init を送る */
let childAwaitLogin = false;
let childQueue: ToChild[] = [];
/** 窓の中身が ready を送ってきた（ログイン前でも）。来ないまま残った窓は開単で開き直す（11-23 Mac: 幅 0 の窓が残った） */
let childLoaded = false;
let childOpenedAt = 0;
/** 開くたびに進める。閉じた古い窓から後で届く「閉じた」「便り」で新しい窓を片付けない */
let childGen = 0;
/** これだけ待って中身が来なければ「残った窓」。普通の読み込み（数秒）より十分長く */
const STUCK_MS = 10_000;
async function toChild(m: ToChild) {
  if (child && childReady) { child.send(m); return; }
  childQueue.push(m);
  if (!child) await openBig();
  if (!child) childQueue = []; // 開けなかった（lc-err に出ている）
}

function onChildClosed() {
  child = undefined;
  childReady = false;
  childLoaded = false;
  childAwaitLogin = false;
  childQueue = [];
  for (const seq of childTakes) void api.scaleDiscard(seq).catch(() => undefined);
  childTakes = [];
  void showPending();
}

/** 開いている途中（タブの「開単」・近道・自動が重なっても 1 枚だけ。11-19 草稿「もう開いていれば 2 枚目を出さない」） */
let opening: Promise<void> | undefined;
function openBig(): Promise<void> {
  if (child && !childLoaded && Date.now() - childOpenedAt > STUCK_MS) dropStuckChild();
  if (child) return Promise.resolve();
  if (opening) return opening;
  opening = (async () => {
    $('lc-err').textContent = '';
    try {
      if (!(await reachable(new URL('dialog.html', location.href).href))) { showFallback(SERVER_DOWN); $('lc-err').textContent = SERVER_DOWN; return; }
      const gen = ++childGen;
      child = await openSlipWindow((m) => { if (gen === childGen) void onChild(m); }, () => { if (gen === childGen) onChildClosed(); });
      childOpenedAt = Date.now();
      hideFallback();
      report('dialog_open', 0);
    } catch (e) {
      const why = `大きい画面を開けませんでした: ${(e as Error).message}`;
      $('lc-err').textContent = `${why}。もう一度「開単」を押してください。続けて開けないときは Excel を開き直すか、Web で開単してください。`;
      showFallback(why); // 面板が隠れていても理由が見えるように前に出す
    }
  })().finally(() => { opening = undefined; });
  return opening;
}

/** 中身が来ないまま残った窓を捨てる（見えない窓が child のままだと「開単」が何もしない） */
function dropStuckChild() {
  const old = child;
  childGen++;
  report('dialog_stuck', 0);
  try { old?.close(); } catch { /* 壊れた窓 */ }
  onChildClosed();
}

/* ---------- 入口（大王 11-19 草稿 GBVx6REfHqGVhnCNWnWRtx）---------- */

/** 面板を大きい字の案内にして前に出す（開けなかった・古い Excel）。開単ボタンはその下にそのまま */
function showFallback(why: string) {
  $('lc-fallback').hidden = false;
  $('lc-fb-why').textContent = why;
  void Promise.resolve(O?.addin?.showAsTaskpane?.()).catch(() => undefined);
}
function hideFallback() { $('lc-fallback').hidden = true; }

/** タブのボタン・近道の中身。失敗の理由は面板に出す（登録と completed は commands.ts） */
function command(fn: () => Promise<unknown>) {
  return () => fn().catch((e) => { $('lc-err').textContent = (e as Error).message; });
}

let autoTimer: ReturnType<typeof setTimeout> | undefined;
function cancelAutoOpen() { if (autoTimer) { clearTimeout(autoTimer); autoTimer = undefined; } }

function wireEntry() {
  const open = command(() => openBig());
  const fix = command(async () => { cancelAutoOpen(); await reopenSelected(); if ($('lc-err').textContent) showFallback($('lc-err').textContent!); });
  commands.ready({ openBig: open, fixSelected: fix });
  if (!sharedRuntime(O)) {
    // 古い Excel: 自動では開けない。面板の「開単」で（今までの開き方）
    showFallback('この Excel では自動で開けません。下の「開単」を押してください');
    $('lc-fb-t').textContent = '「開単」を押して始めてください';
    return;
  }
  // 次から Excel を開いたら裏で読み込む（ブックを初めて開いたときは効かない＝そのときだけ「開単」を一度押す）
  try { void Promise.resolve(O?.addin?.setStartupBehavior?.(O?.StartupBehavior?.load)).catch(() => undefined); } catch { /* 無い */ }
  autoTimer = setTimeout(() => { autoTimer = undefined; void openBig(); }, AUTO_OPEN_MS);
}

/** 大窓へ最初の一式（ログイン済みのときだけ） */
async function sendInit() {
  // 台帳にある clientId（保存済・断網で台帳入り・保存の返事の前に閉じた）は打ちかけとして戻さない
  await boundDevice().catch(() => ''); // 鍵をこのブックのものに（2 冊目が 1 冊目の標签を戻さない）
  const ids = new Set((await book.readLedger().catch(() => [])).map((r) => String(r.clientId ?? '')));
  const restore = restorable(mine<Kept[]>('xl.tabs', []), ids);
  child?.send({ t: 'init', session: session!, products, online: reach.ok === true, restore, book: bookId });
  // 戻した標签が閉じている間に作廃・完了・直されていたら、その印をもう一度（11-18 実機: 作廃の標签が開き直すと直せた）
  for (const g of replayFor(mine<SeenWeb[]>('xl.webSeen', []), restore.map((k) => k.draft))) child?.send({ t: 'web', at: g.at, slips: g.slips });
  childReady = true;
  for (const q of childQueue.splice(0)) child?.send(q);
  void showPending();
}

/** ログイン ID だけ覚えておく（パスワードは持たない）。初回の箱に入れておく */
function lastLoginCode(): string | undefined {
  try { return localStorage.getItem('xl.lastLoginCode') ?? undefined; } catch { return undefined; }
}

async function onChild(m: ToParent) {
  if (!child) return;
  switch (m.t) {
    case 'ready': {
      childLoaded = true;
      if (!session) { childAwaitLogin = true; child.send({ t: 'needLogin', code: lastLoginCode() }); return; } // 初回: 大窓の中で入る
      await sendInit();
      return;
    }
    case 'tabs':
      saveMine('xl.tabs', m.kept);
      childTakes = m.takeSeqs;
      return;
    case 'plate': {
      if (!customers.length) customers = await book.readCustomers().catch(() => []);
      const hits = plateHits(customers, m.plate).map((c) => ({ id: c.id, name: c.name, region: c.region, salesTaxRate: c.salesTaxRate, ...(c.idMissing ? { idMissing: true } : {}) }));
      child?.send({ t: 'plate', seq: m.seq, hits });
      return;
    }
    case 'save': {
      if (childBusy) return;
      childBusy = true;
      try {
        const r = await saveCore(m.draft);
        child?.send(r.kind === 'saved' ? { t: 'saved', draft: r.draft } : r.kind === 'conflict' ? { t: 'conflict', conflict: r.conflict } : { t: 'kept', slipNo: r.no, check: r.check, note: r.note });
        if (r.kind === 'kept') childKept = { clientId: m.draft.clientId, key: r.no, check: r.check };
      } catch (e) {
        const relog = e instanceof ApiError && e.status === 401;
        child?.send({ t: 'failed', message: (e as Error).message, relogin: relog });
        if (relog) relogin();
      } finally {
        childBusy = false;
        void showPending();
      }
      return;
    }
    case 'close':
      child.close();
      return;
    case 'relogin':
      relogin();
      return;
    case 'login': {
      const err = await doLogin(m.code, m.pw);
      if (err) child?.send({ t: 'loginFailed', message: err });
      return;
    }
    case 'resolve':
      if (childBusy) return;
      childBusy = true;
      try { await resolve(m.clientId, m.choice); } catch (e) {
        child?.send({ t: 'failed', message: (e as Error).message, relogin: e instanceof ApiError && e.status === 401 });
      } finally { childBusy = false; }
      return;
    case 'local': {
      try {
        const online = await markLocal(m.clientId, m.what, m.at);
        child?.send({ t: 'localDone', what: m.what, online });
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) relogin();
        child?.send({ t: 'localDone', what: m.what, online: false, error: (e as Error).message });
      }
      return;
    }
  }
}

/**
 * 断網で台帳に残した伝票の「印刷成功」「出納帳へ記入」。
 * まだ送れていなければ台帳の全行に本地の時刻（来網後の補発で後端へ・sync.ts）。
 * 押すまでの間に補発が済んでいた（同期済）なら、後端へ直接 印刷済／記入（Web と同じ口）。true を返す
 */
async function markLocal(clientId: string, what: 'printed' | 'ledger', at: string): Promise<boolean> {
  return exclusive(async () => {
    const rows = await book.readLedger();
    const idx = rows.flatMap((r, i) => (String(r.clientId ?? '') === clientId ? [i] : []));
    if (!idx.length) throw new Error('台帳にこの伝票が見つかりません');
    if (!idx.every((i) => rows[i].状態 === SYNCED)) {
      const col = what === 'printed' ? '印刷時刻' : '記入時刻';
      await book.applyChanges(idx.map((i) => ({ idx: i, set: { [col]: at.replace('T', ' ') } })));
      return false;
    }
    const nos = [...new Set(idx.map((i) => Number(rows[i].伝票番号)))];
    for (const no of nos) {
      const s = await api.slipByNo(no);
      if (what === 'printed') {
        void api.printResult(s.id, 'SUCCESS').catch(() => undefined);
        await api.markPrinted(s.id);
      } else {
        try { await api.confirmLedger(s.id); } catch (e) { if (!alreadyConfirmed(e)) throw e; }
      }
    }
    return true;
  });
}

/** 断網で台帳に残した伝票（大窓）。見出しを台帳の今の状態で出し直すため */
type KeptRef = { clientId: string; key: SlipKey; check: boolean };
let childKept: KeptRef | undefined;

/** ログイン（面板の欄から・大窓の入り直し窓から共通）。通れば null、だめなら理由 */
async function doLogin(code: string, pw: string): Promise<string | null> {
  try {
    session = { ...(await api.login(code, pw)), loginCode: code.trim() };
    save('xl.session', session);
    $<HTMLInputElement>('lg-pw').value = '';
    $('lg-err').textContent = '';
    try { localStorage.setItem('xl.lastLoginCode', code.trim()); } catch { /* 覚えられなくても入れる */ }
    if (sale) { sale.afterLogin(); return null; } // 売鉄記録のブック: 開単の物は起こさない
    if (child && childAwaitLogin) { childAwaitLogin = false; await sendInit(); } // 初回: ここで初めて開単画面へ
    else child?.send({ t: 'session', session: session! }); // 開いている大窓（と商品選択）へ新しい鍵
    showEntry();
    online('login');
    return null;
  } catch (e) {
    return e instanceof ApiError ? e.message : `つながりません: ${(e as Error).message}`;
  }
}

function relogin() {
  session = undefined;
  save('xl.session', undefined);
  msg('');
  showLogin();
  $('lg-err').textContent = 'ログインの期限が切れました。もう一度入ってください（入力中の伝票は残っています）。';
}

/** Office の例外がどの命令で落ちたか（debugInfo.errorLocation・例 TableRowCollection.add）。原因が追えるよう画面に添える */
const where = (e: unknown) => { const l = (e as { debugInfo?: { errorLocation?: string } }).debugInfo?.errorLocation; return l ? `（${l}）` : ''; };

const refreshProducts = serial(async () => {
  const t = performance.now();
  try {
    const list = await api.products();
    products = list.map((p) => ({ id: p.id, name: p.name, unitPrice: Number(p.unitPrice) || 0, salePrice: p.salePrice == null ? null : Number(p.salePrice), dustRate: Number(p.dustRate) || 0, sortOrder: p.sortOrder, category: p.category ?? null }));
    save('xl.products', products);
    await book.writeProducts(products, nowLabel().slice(5));
    report('products_refresh', performance.now() - t, { count: products.length });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) relogin();
    else if (!(e instanceof ApiError) && !(e instanceof TypeError)) msg(`ブックへ品目を書けませんでした: ${(e as Error).message}${where(e)}`, 'wn');
  }
});

/** 断網用の手元名簿（档案の車号 ＋ 伝票で使った別の車号・roster.ts。旧車号＝合併前の档案は含まない） */
const refreshCustomers = serial(async () => {
  const t = performance.now();
  try {
    const soft = (e: unknown) => { if (e instanceof ApiError && e.status === 401) throw e; return null; };
    const [list, uses, missing] = await Promise.all([
      api.customersAll(),
      // 取れなければ档案の車号だけ（前の版の後端・一時の失敗）。名簿そのものは止めない
      api.plateRoster().catch(soft),
      // 証件の写しの無い個人（断網の候補に「証件未登録」）。取れなければ前の名簿の印のまま
      api.customersIdImageMissing().catch(soft),
    ]);
    if (!customers.length) customers = await book.readCustomers().catch(() => []);
    customers = buildRoster(list, uses ?? [], missing, customers);
    await book.writeCustomers(customers, nowLabel());
    report('customers_refresh', performance.now() - t, { count: customers.length, all: list.length, slipPlates: uses?.length ?? -1, idMissing: missing ? customers.filter((c) => c.idMissing).length : -1 });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) relogin();
    else if (!(e instanceof ApiError) && !(e instanceof TypeError)) msg(`ブックへ名簿を書けませんでした: ${(e as Error).message}${where(e)}`, 'wn');
  }
});

/** 起動・ログイン・来網: 名簿と品目を最新に、未同期を送り、番号を補充 */
function online(reason: string) {
  void boundDevice().catch(() => undefined); // 端末記号（手書き仮番の式が読む）を工作簿に置く・コピーなら取り直す
  void refreshProducts();
  customersRun = refreshCustomers();
  void afterOnline(reason);
}

/* ---------- 起動 ---------- */

/** 大秤の色の札（6 つ）。この PC に 1 つ・人で分けない（大王 11-19）。押すと開いている大窓もすぐ替わる */
function paintMeterColors() {
  const cur = readScaleMeterColor(localStorage);
  const box = $('meter-colors');
  if (!box.childElementCount) {
    for (const p of SCALE_METER_PALETTES) {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.color = p.id; b.title = p.name; b.setAttribute('aria-label', p.name);
      b.style.background = `linear-gradient(180deg,${p.colors[0]},${p.colors[1]})`;
      b.addEventListener('click', () => { writeScaleMeterColor(localStorage, p.id); paintMeterColors(); });
      box.append(b);
    }
  }
  for (const b of box.querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-pressed', String(b.dataset.color === cur));
}

function wire() {
  applyModLabels(); // 札: Mac ⌘P / Windows Ctrl+P（キーはどちらでも効く）
  paintMeterColors();
  $('lg-btn').addEventListener('click', async () => {
    $('lg-err').textContent = '';
    const err = await doLogin($<HTMLInputElement>('lg-code').value.trim(), $<HTMLInputElement>('lg-pw').value);
    if (err) $('lg-err').textContent = err;
  });
  $('lg-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lg-btn').click(); });
  $('lg-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lg-pw').focus(); });
  $('logout').addEventListener('click', () => { session = undefined; save('xl.session', undefined); showLogin(); });

  $('lc-open').addEventListener('click', () => void openBig());
  $('lc-fix').addEventListener('click', () => void reopenSelected().catch((e) => { $('lc-err').textContent = (e as Error).message; }));
  $('lc-pick').addEventListener('click', () => void book.readLedger().then((rows) => {
    const no = slipKeyOf(rows.find((r) => r.状態 === PICK)?.伝票番号);
    if (typeof no === 'number') return choosePicked(no);
  }).catch((e) => { $('lc-err').textContent = (e as Error).message; }));
  $('lc-drift-fix').addEventListener('click', () => void fixDrift().catch((e) => { $('lc-err').textContent = (e as Error).message; }));
  window.addEventListener('online', () => online('online'));
  window.addEventListener('offline', () => reach.report(false));
  setInterval(() => { if (session) void api.ping(); }, PING_MS);
  setInterval(() => { if (session) { void pullNow(); void checkHand(); } }, PULL_MS);
}

/** 売鉄記録のブック（売鉄記録があり伝票台帳が無い）なら売鉄の面板だけ（openBook は開単のシートを作るので呼ばない） */
let sale: ReturnType<typeof createSalePanel> | undefined;
function startSale() {
  sale = createSalePanel({ api, toLogin: () => { session = undefined; save('xl.session', undefined); showLogin(); }, operatorName: () => session?.operatorName ?? '' });
  sale.wire();
  $('lg-btn').addEventListener('click', async () => {
    $('lg-err').textContent = '';
    const err = await doLogin($<HTMLInputElement>('lg-code').value.trim(), $<HTMLInputElement>('lg-pw').value);
    if (err) $('lg-err').textContent = err;
  });
  $('lg-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lg-btn').click(); });
  $('lg-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lg-pw').focus(); });
  $('sl-logout').addEventListener('click', () => { session = undefined; save('xl.session', undefined); showLogin(); });
  if (session) sale.show(); else showLogin();
  commands.ready(sale.commands);
  report('panel_ready', performance.now() - T0, { sale: true });
}

/** ブックの種類が判るまでの帯。why＝読めない理由・late＝その間に押されたボタンを放した */
const bootWait = { why: '', late: false };
function paintBootWait() {
  $('boot-wait').textContent = [bootWait.why, bootWait.late ? 'まだ準備ができていません。始まったら、もう一度ボタンを押してください' : ''].filter(Boolean).join('。');
  $('boot-wait').hidden = false;
}
const commands = createCommands(async () => { bootWait.late = true; paintBootWait(); await showPane(O); });

async function boot() {
  commands.register(O, globalThis); // 読み込んだ時に Office.actions がまだ無かった場合の念押し
  if (inExcel()) {
    const sale = await waitSaleBook((why) => { bootWait.why = why; paintBootWait(); });
    $('boot-wait').hidden = true;
    if (sale) return startSale();
  }
  start();
}

function start() {
  book = openBook();
  book.onLedgerChanged?.(() => { handDirty = true; });
  wire();
  wireEntry();
  if (!products.length) void book.readProducts().then((p) => { if (!products.length) products = p; }).catch(() => undefined);
  if (session) {
    showEntry();
    online('start');
  } else {
    showLogin();
  }
  report('panel_ready', performance.now() - T0, { sinceNavStart: Math.round(performance.now()), products: products.length });
}

const O = (globalThis as any).Office;
commands.register(O, globalThis); // onReady より前（面板を起こした最初の一押しを捨てさせない）
if (O?.onReady) O.onReady(() => void boot());
else start();
