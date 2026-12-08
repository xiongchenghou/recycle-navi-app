/**
 * 面板 ⇄ 大きい開単窓（dialog.html）のやりとり。
 *   Excel の中: Office の dialog API（displayDialogAsync / messageParent / messageChild）
 *   ブラウザで開いたとき: 面板の窓に重ねた iframe + postMessage（同じ origin・相手の窓だけ受ける）
 * 窓には Excel の API が無い（台帳に書けない）ので、保存（台帳 → 後端）と断網時の名簿引きは面板がやる。
 */
import type { Session } from './api';
import type { Draft } from './model';
import type { Product } from './suggest';
import type { Kept } from './tabs';
import type { Conflict } from './sync';
import type { WebSlip } from './webPull';

export type ToParent =
  | { t: 'ready' }
  | { t: 'save'; draft: Draft }
  | { t: 'plate'; seq: number; plate: string }
  | { t: 'close' }
  /** 打ちかけの伝票（本機に残す分）と、その伝票で取った大秤の読み（窓を閉じたら面板が返す） */
  | { t: 'tabs'; kept: Kept[]; takeSeqs: number[] }
  /** 断網中に台帳へ残った伝票で「印刷成功」「出納帳へ記入」を押した（at＝本地の時刻・ledgerConfirm.localStamp） */
  | { t: 'local'; what: 'printed' | 'ledger'; clientId: string; at: string }
  /** 「どちらの版を使いますか」の答え（later＝あとで決める・台帳は要選択のまま。コピーは窓の中で later＋新しい標签） */
  | { t: 'resolve'; clientId: string; choice: 'excel' | 'web' | 'later' }
  /** 窓の中（商品選択）で期限が切れた: 面板のログインを出してもらう */
  | { t: 'relogin' }
  /** 大窓の中の入り直し窓から: 面板のいつものログインで入る（relogin.ts。パスワードは残さない） */
  | { t: 'login'; code: string; pw: string };

export type ToChild =
  | { t: 'init'; session: Session; products: Product[]; online: boolean; restore?: Kept[]; book?: string }
  /** 面板で入り直した: 新しい鍵（窓と商品選択がそのまま続ける） */
  | { t: 'session'; session: Session }
  /** 大窓から頼まれたログインが通らなかった（理由をそのまま入り直し窓へ） */
  | { t: 'loginFailed'; message: string }
  /** まだ誰も入っていない（初めて・ログアウト後）: 大窓の中のログイン箱を「初回」の文言で出す。通ったら init が来る */
  | { t: 'needLogin'; code?: string }
  | { t: 'saved'; draft: Draft }
  | { t: 'kept'; slipNo: number | string; check: boolean; note: string }
  | { t: 'failed'; message: string; relogin?: boolean }
  | { t: 'plate'; seq: number; hits: Array<{ id: number; name: string; region?: string; salesTaxRate?: number | null; idMissing?: boolean }> }
  /** kept: 断網で残した伝票の見出しを台帳の今の状態で（補発が済めば正式番号） */
  | { t: 'status'; online: boolean; pending: string; provisional?: boolean; kept?: { clientId: string; title: string }; unsaved?: boolean }
  /** online: 補発が先に済んでいたので後端へ直接付けた。error: 付けられなかった */
  | { t: 'localDone'; what: 'printed' | 'ledger'; online: boolean; error?: string }
  /** 「この伝票を直す」: 直す下書きを標签で開く（note＝標签の上に出す一言） */
  | { t: 'open'; draft: Draft; note: string }
  /** Excel と Web の両方で直された: どちらの版を使うか聞く（conflict.ts） */
  | { t: 'conflict'; conflict: Conflict }
  /** 拉回で届いた伝票（開いている標签が Web で変わったか・webWatch.ts） */
  | { t: 'web'; at: string; slips: Array<{ slip: WebSlip; who: string; by?: string }> };

const O = () => (globalThis as any).Office;

export interface ChildLink { send(m: ToChild): void; close(): void }

/** 面板側: 窓を開く。開けなければ例外（呼んだ側で面板の中で打つ道に倒す） */
export function openSlipWindow(onMessage: (m: ToParent) => void, onClosed: () => void): Promise<ChildLink> {
  const office = O()?.context?.ui?.displayDialogAsync;
  const url = new URL('dialog.html', location.href);
  if (office) {
    url.searchParams.set('host', 'office');
    return new Promise((resolve, reject) => {
      O().context.ui.displayDialogAsync(url.href, { width: 92, height: 92, displayInIframe: false }, (r: any) => {
        if (r.status !== 'succeeded') return reject(new Error(r.error?.message || '窓を開けませんでした'));
        const dlg = r.value;
        // gone: Office が「閉じた／読み込めなかった（12002）」と言った後。読み込めなかった窓は黄色い帯の「再試行」で
        // 中身だけ出てくることがある（11-19 f 版 jinwa-pc）→ 面板はもう相手にしないが、その窓の「閉じる」だけは聞いて閉じる
        let gone = false;
        dlg.addEventHandler(O().EventType.DialogMessageReceived, (a: any) => {
          let m: ToParent;
          try { m = JSON.parse(a.message); } catch { return; /* 読めない便りは捨てる */ }
          if (gone) { if (m.t === 'close') try { dlg.close(); } catch { /* もう無い */ } return; }
          onMessage(m);
        });
        // 利用者が窓の × で閉じた（12006）も、こちらから閉じたも同じ扱い
        dlg.addEventHandler(O().EventType.DialogEventReceived, () => { gone = true; onClosed(); });
        if (typeof dlg.messageChild !== 'function') {
          dlg.close();
          return reject(new Error('この Excel は窓へ返事を送れません（DialogApi 1.2 が要る）'));
        }
        resolve({ send: (m) => dlg.messageChild(JSON.stringify(m)), close: () => { dlg.close(); onClosed(); } });
      });
    });
  }
  // ブラウザ: 面板の窓いっぱいに重ねる（ポップアップは止められることがあり、別窓だと opener が切れることもある）
  url.searchParams.set('host', 'frame');
  const f = document.createElement('iframe');
  f.src = url.href;
  f.title = '開単';
  f.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:2147483647;background:#f5f5f7';
  f.addEventListener('load', () => f.focus());
  document.body.append(f);
  const onMsg = (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== f.contentWindow) return;
    onMessage(e.data as ToParent);
  };
  window.addEventListener('message', onMsg);
  const close = () => { window.removeEventListener('message', onMsg); f.remove(); onClosed(); };
  return Promise.resolve({ send: (m) => f.contentWindow?.postMessage(m, location.origin), close });
}

export interface ParentLink { send(m: ToParent): void }

/** 窓側: 面板とつなぐ */
export function connectParent(onMessage: (m: ToChild) => void): ParentLink {
  const host = new URLSearchParams(location.search).get('host');
  if (host === 'office') {
    O().context.ui.addHandlerAsync(O().EventType.DialogParentMessageReceived, (a: any) => {
      try { onMessage(JSON.parse(a.message)); } catch { /* 捨てる */ }
    });
    return { send: (m) => O().context.ui.messageParent(JSON.stringify(m)) };
  }
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent) return;
    onMessage(e.data as ToChild);
  });
  return { send: (m) => window.parent.postMessage(m, location.origin) };
}
