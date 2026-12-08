/**
 * 商品選択（iframe）の中の Web の client（axios）に付ける接線。Web の文件は触らない。
 * - 全部の要求に skipAuthRedirect: 期限切れの 401 で Web の client が iframe を /login へ移さない
 *   （iframe には Web のログイン頁も小窓も無い。移ると選択窓が真っ白になる）
 * - 401 を受けたら面板へ「入り直して」と 1 回だけ知らせ、面板で入り直して新しい鍵が届いたら
 *   断られた要求を 1 回だけ出し直す（401 は後端が中へ通す前に返すので二重にならない）
 * - 閉じたら待っている要求は断る（待たせっぱなしにしない）
 */
type Cfg = { url?: string; skipAuthRedirect?: boolean; _xlRetried?: boolean; [k: string]: unknown };
type Err = { config?: Cfg; response?: { status?: number } };
export interface ClientLike {
  (cfg: Cfg): Promise<unknown>;
  interceptors: {
    request: { use(f: (c: any) => any): unknown };
    response: { use(ok: (r: any) => any, err: (e: any) => any): unknown };
  };
}
export interface PickerAuth { renewed(): void; abandoned(): void; waiting(): boolean }

export function installPickerAuth(client: ClientLike, opts: { onExpired: () => void; onWaiting?: (w: boolean) => void }): PickerAuth {
  let wait: { p: Promise<boolean>; done: (ok: boolean) => void } | null = null;
  const finish = (ok: boolean) => {
    if (!wait) return;
    const w = wait; wait = null;
    opts.onWaiting?.(false);
    w.done(ok);
  };
  client.interceptors.request.use((c: Cfg) => { c.skipAuthRedirect = true; return c; });
  client.interceptors.response.use((r) => r, async (e: Err) => {
    const c = e?.config;
    if (!c || e.response?.status !== 401 || c._xlRetried || (c.url ?? '').includes('/auth/login')) throw e;
    if (!wait) {
      let done!: (ok: boolean) => void;
      const p = new Promise<boolean>((r) => { done = r; });
      wait = { p, done };
      opts.onWaiting?.(true);
      opts.onExpired();
    }
    const ok = await wait.p;
    if (!ok) throw e;
    c._xlRetried = true;
    return client(c);
  });
  return { renewed: () => finish(true), abandoned: () => finish(false), waiting: () => !!wait };
}

/** 選品窓が /auth/me で知った loginCode の置き場（ブックごとの本機。auth_operator は iframe のメモリだけなので大窓を開き直すと消える） */
export const loginCodeKey = (operatorId: number) => `xl.loginCode.${operatorId}`;

/**
 * 選品窓の login() に渡す loginCode。Web の選品窓は本機設定の鍵を loginCode 優先で作る（productSelectorPrefs.ts:185）ので、
 * 渡さないと在線（/auth/me が補う）と断網（補えない）で鍵が分かれ、断網のとき並びとテンプレートの枠が消える。
 * 面板が送ってきた値が正。無い（前の版で保存した session）ときは、この操作員について選品窓が前に覚えた値。
 */
export function pickerLoginCode(sent: string | undefined, remembered: string | null): string | null {
  return sent?.trim() || remembered?.trim() || null;
}
