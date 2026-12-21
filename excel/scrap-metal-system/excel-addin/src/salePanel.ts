/**
 * 売鉄記録のブックで開いたときの面板（裁定 307）。開単の物（台帳・大窓・拉回・名簿）は一切起こさない
 * —— 起こすと売鉄記録のブックに開単のシートが作られる。
 */
import type { Api } from './api';
import { NotSent, excelReason, goRow, readBookId, readForSend } from './saleLedgerBook';
import { SALE_SHEET } from './saleLedger';
import { SALE_NO_KAITAN, showRefusal } from './saleRefuse';
import { createSaleSender, type Draft } from './saleSend';
import { lastText, viewOf, type SaleState } from './saleView';
import { load, save, uuid } from './store';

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

  /** 開単を断る。送信の状態・結果が出ていれば消さず（「もう一度送る」「ログイン」が要る）、別の行に出す */
  function refuse() {
    const kept = !$('sl-res').hidden && $('sl-res-p').textContent !== SALE_NO_KAITAN;
    if (!kept) return paint({ k: 'notSent', reason: SALE_NO_KAITAN });
    $('sl-no').textContent = SALE_NO_KAITAN;
    $('sl-no').hidden = false;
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
    $('sl-no').hidden = true;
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
    $('sl-no').hidden = true;
    try {
      paint({ k: 'sending', rows: sender.pending()?.body.rows.length });
      await finish(await sender.resend(() => paint({ k: 'sending', retry: true })));
    } finally {
      running = false;
    }
  }

  function wire() {
    $('sl-send').addEventListener('click', () => void send());
    $('sl-res-btn').addEventListener('click', () => {
      if ($('sl-res-btn').dataset.act === 'login') o.toLogin(); else void resend();
    });
    const g = globalThis as any;
    // 開単のボタン・近道は、このブックでは開単をしない（押しても固まらないように受けて断る）
    g.openBig = (event?: { completed?: () => void }) => {
      refuse();
      if (!$('login').hidden) $('lg-err').textContent = SALE_NO_KAITAN; // ログイン前は売鉄の画面が隠れている
      void showRefusal(O).finally(() => event?.completed?.());
    };
    g.fixSelected = g.openBig;
    try {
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
