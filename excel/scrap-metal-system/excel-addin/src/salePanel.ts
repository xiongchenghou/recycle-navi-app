/**
 * 売鉄記録のブックで開いたときの面板（裁定 307）。開単の物（台帳・大窓・拉回・名簿）は一切起こさない
 * —— 起こすと売鉄記録のブックに開単のシートが作られる。
 */
import type { Api } from './api';
import { NotSent, excelReason, goRow, readBookId, readForSend } from './saleLedgerBook';
import { SALE_SHEET } from './saleLedger';
import { createSaleSender, type Draft } from './saleSend';
import { comboOf, lastText, viewOf, type SaleState } from './saleView';
import { load, save, uuid } from './store';
import { isMacLike } from './platformKey';

export const SEND_ACTION = 'sendSale';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function createSalePanel(o: { api: Api; toLogin: () => void; operatorName: () => string }) {
  const O = (globalThis as any).Office;
  const sender = createSaleSender({ sync: (b) => o.api.saleLedgerSync(b), newId: uuid, load, save });
  let workbookId = '';
  let running = false;

  function deviceId(): string {
    let d = load<string>('xl.saleDevice', '');
    if (!d) { d = uuid(); save('xl.saleDevice', d); }
    return d;
  }
  const path = () => String(O?.context?.document?.url ?? '');

  function paint(st: SaleState) {
    const v = viewOf(st, path());
    const box = $('sl-res');
    box.className = `sl-res ${v.tone}`;
    box.hidden = !v.title;
    $('sl-res-t').textContent = v.title;
    $('sl-res-p').textContent = v.body;
    const ul = $('sl-res-l');
    ul.replaceChildren(...v.lines.map((l) => {
      const li = document.createElement('li');
      const t = document.createElement('span'); t.textContent = l.text; li.append(t);
      if (l.excelRow != null) {
        const b = document.createElement('button');
        b.className = 'link'; b.textContent = '行へ';
        const row = l.excelRow;
        b.addEventListener('click', () => void goRow(row).catch(() => undefined));
        li.append(b);
      }
      return li;
    }));
    const btn = $<HTMLButtonElement>('sl-res-btn');
    btn.hidden = !v.button;
    btn.textContent = v.button === 'login' ? 'ログイン' : 'もう一度送る／さっきと同じ内容';
    btn.dataset.act = v.button ?? '';
    $<HTMLButtonElement>('sl-send').disabled = v.busy;
    if (workbookId) $('sl-last').textContent = lastText(sender.last(workbookId));
  }

  async function finish(out: Awaited<ReturnType<typeof sender.send>> | null) {
    if (!out) return paint({ k: 'idle' });
    if (out.kind === 'done') return paint({ k: 'done', s: out.summary, rows: out.rows });
    if (out.kind === 'bad') return paint({ k: 'bad', message: out.message });
    paint({ k: out.kind });
    if (out.kind === 'login') o.toLogin();
  }

  /** 表を読み直して送る（押すたびに新しい中身） */
  async function send() {
    if (running) return;
    running = true;
    try {
      paint({ k: 'sending' });
      let read;
      try {
        read = await readForSend(uuid, (step) => paint({ k: 'first', step }));
      } catch (e) {
        return paint({ k: 'notSent', reason: e instanceof NotSent ? e.message : excelReason(e) });
      }
      workbookId = read.workbookId;
      const b = read.built;
      paint({ k: 'sending', rows: b.rows.length });
      const d: Draft = {
        body: {
          deviceId: deviceId(), workbookId, workbookName: read.workbookName, workbookPath: path() || undefined,
          workbookIdWrittenAt: read.workbookIdWrittenAt, sheetName: SALE_SHEET, scope: b.scope, rows: b.rows,
        },
        rowOf: b.rows.map((r) => [r.clientId, r.excelRow] as [string, number]),
      };
      await finish(await sender.send(d, () => paint({ k: 'sending', retry: true })));
    } finally {
      running = false;
    }
  }

  /** さっきと同じ内容・同じ番号で */
  async function resend() {
    if (running) return;
    running = true;
    try {
      paint({ k: 'sending', rows: sender.pending()?.body.rows.length });
      await finish(await sender.resend(() => paint({ k: 'sending', retry: true })));
    } finally {
      running = false;
    }
  }

  /* ---------- 近道（裁定 234: 既定キーなし・本人が録る） ---------- */
  let recording = false;
  const keyMsg = (t: string) => { $('sl-key-msg').textContent = t; };
  function keyText(k: string | null | undefined) {
    $('sl-key').textContent = k ? k.replace('Command', '⌘') : '未設定';
    $('sl-key-rec').textContent = recording ? 'やめる' : k ? '変える' : 'キーを録る';
    $('sl-key-clear').hidden = recording || !k;
  }
  async function loadKey() {
    if (!O?.actions?.getShortcuts) { $('sl-key-rec').hidden = true; keyMsg('この Excel ではショートカットを設定できません'); return; }
    try { const all = await O.actions.getShortcuts(); keyText(all?.[SEND_ACTION] ?? null); } catch { keyText(null); }
  }
  async function onKey(e: KeyboardEvent) {
    if (!recording) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { recording = false; keyMsg(''); return void loadKey(); }
    const combo = comboOf(e, isMacLike());
    if (!combo) return; // 修飾キーだけ押している途中
    recording = false;
    try {
      const used = await O.actions.areShortcutsInUse?.([combo]);
      if (used?.[0]?.inUse) { keyMsg(`${combo} はほかの操作と重なります。ほかのキーにしてください`); return void loadKey(); }
      await O.actions.replaceShortcuts({ [SEND_ACTION]: combo });
      keyMsg('');
    } catch (err) {
      keyMsg(`録れませんでした: ${(err as Error)?.message ?? err}`);
    }
    void loadKey();
  }

  function wire() {
    $('sl-send').addEventListener('click', () => void send());
    $('sl-res-btn').addEventListener('click', () => {
      if ($('sl-res-btn').dataset.act === 'login') o.toLogin(); else void resend();
    });
    $('sl-key-rec').addEventListener('click', () => {
      recording = !recording;
      keyMsg(recording ? 'キーを押してください…（Esc でやめる）' : '');
      keyText($('sl-key').textContent === '未設定' ? null : $('sl-key').textContent);
    });
    $('sl-key-clear').addEventListener('click', () => void Promise.resolve(O?.actions?.replaceShortcuts?.({ [SEND_ACTION]: '' }))
      .then(() => keyMsg(''), (err) => keyMsg(`消せませんでした: ${(err as Error)?.message ?? err}`)).then(loadKey));
    document.addEventListener('keydown', (e) => void onKey(e), true);
    const run = (event?: { completed?: () => void }) => { void send().finally(() => event?.completed?.()); };
    const g = globalThis as any;
    g.sendSale = run;
    // 開単のボタン・近道は、このブックでは開単をしない（押しても固まらないように受けて断る）
    g.openBig = (event?: { completed?: () => void }) => { paint({ k: 'notSent', reason: 'このファイルは売鉄記録です。開単は開単のファイルで' }); event?.completed?.(); };
    g.fixSelected = g.openBig;
    try {
      O?.actions?.associate?.(SEND_ACTION, run);
      O?.actions?.associate?.('openBig', g.openBig);
      O?.actions?.associate?.('fixSelected', g.openBig);
    } catch { /* 古い Excel */ }
  }

  return {
    wire,
    show() {
      $('login').hidden = true;
      $('entry').hidden = true;
      $('sale').hidden = false;
      $('sl-who').textContent = `入力者 ${o.operatorName()}`;
      void loadKey();
      void readBookId().then((id) => { if (id && !workbookId) workbookId = id; $('sl-last').textContent = lastText(id ? sender.last(id) : null); });
      $('sl-send').focus();
    },
    /** ログインし直したら、ログイン切れで止まっていた分を同じ内容で */
    afterLogin() {
      this.show();
      if (sender.pending() && $('sl-res-btn').dataset.act === 'login') void resend();
    },
  };
}
