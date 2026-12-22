/**
 * 売鉄記録のブックで「開単」系のボタン・近道を押したときの断り（大王 12-22）。
 * 理由は面板に書くが、面板が隠れていると何も起きていないように見える → 面板を前に出す。
 * 出せなければ小窓（notice.html）で同じ理由を見せる。ブックには何も書かない。
 */
import { sharedRuntime } from './entry';
import { report } from './metrics';

export const SALE_NO_KAITAN = 'このファイルは売鉄記録です。開単は開単のファイルで';
const PANE_MS = 3_000;
const DIALOG_MS = 10_000;
/** 小窓がもう出ている（Office の displayDialogAsync の番号） */
const ALREADY_OPEN = 12007;

/** ms 待っても返事が無ければ undefined（ボタンを固めない） */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<undefined>((ok) => { t = setTimeout(() => ok(undefined), ms); })]).finally(() => clearTimeout(t));
}

/** 面板を前に出す（出せたら true・3 秒で諦める） */
export async function showPane(O: any): Promise<boolean> {
  if (typeof O?.addin?.showAsTaskpane !== 'function') return false;
  try { return !!(await within(Promise.resolve(O.addin.showAsTaskpane()).then(() => true), PANE_MS)); } catch { return false; }
}

/** 小窓を出す。出せたら「閉じた」を待てる約束を返す */
function showNotice(O: any): Promise<{ closed: Promise<void> } | undefined> {
  return within(new Promise<{ closed: Promise<void> } | undefined>((ok) => {
    O.context.ui.displayDialogAsync(new URL('notice.html', location.href).href, { width: 30, height: 30, displayInIframe: false }, (r: any) => {
      if (r.status !== 'succeeded') return ok(r.error?.code === ALREADY_OPEN ? { closed: Promise.resolve() } : undefined);
      ok({ closed: new Promise((done) => r.value.addEventHandler(O.EventType.DialogEventReceived, () => done())) });
    });
  }), DIALOG_MS).catch(() => undefined);
}

/** 面板を前に出す。だめなら小窓。どちらも出せなければ計測にだけ残る */
export async function showRefusal(O: any): Promise<void> {
  if (await showPane(O)) return;
  const n = await showNotice(O);
  report('sale_refuse', 0, { via: n ? 'dialog' : 'none' });
  // 共有ランタイムが無い Excel は completed で JS ごと終わり、小窓も消える → 閉じるまで待つ
  if (n && !sharedRuntime(O)) await n.closed;
}
