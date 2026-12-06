/**
 * 重なっている層（モーダル・抽屉・インライン編集…）の帳簿。
 *
 * ## 直している壊れ方
 *
 * 同じ画面の宿主と子部品が**どちらも** `document` に bubble 段の keydown を張っていると、
 * Escape 1 回で 2 段閉じる。子は自分の内側の層（インライン編集など）が開いている間は
 * 自分を閉じないよう守れるが、**宿主にはその内側の層が見えない**ので、同じ Escape で
 * 子ごと閉じてしまう。
 *
 * 宿主の側に「この状態のときは早退する」を 1 件ずつ並べる方式は、
 * **子が持っている層には原理的に届かない** — 子が層を 1 つ足すたびに、
 * それを知らない宿主が黙って壊れる。実際 2026-09-03 に
 * `CustomerDetailModal` が登録番号の照会画面を足した時点で再発している。
 *
 * ## やり方
 *
 * 開いている層を**開いた順**に 1 本の帳簿へ積む。宿主も子も、動く前に
 * 「自分が最前面か」を帳簿に聞く。聞かれた側は状態を 1 つも知らなくてよい。
 *
 * ⚠️ **層を 1 つ足したら、必ずここへ積むこと。** 積み忘れた層は
 * 「Escape が奥まで突き抜ける」形で表に出る（＝今直している壊れ方そのもの）。
 *
 * ⚠️ 積む順は**開いた時刻**であって宣言順ではない。同じコミットで親子が同時に開くと
 * React の effect は**子が先**に走るので、子が自分の外枠（＝宿主が開閉を持つ層）を
 * 積むと上下が逆さになる。**子は自分の内側の層だけを積み、外枠は宿主に任せる。**
 */

/** 開いている層のトークンを、開いた順（末尾＝最前面）に並べたもの */
const stack: string[] = [];

/**
 * 層を積む。既に積まれているトークンは動かさない。
 *
 * ⚠️ 二重に積まないのは StrictMode 対策ではなく**順序の保護**。同じトークンを
 * 積み直すと、その層が「開き直した」ことになって最前面へ躍り出る。
 */
export function pushLayer(token: string): void {
  if (stack.includes(token)) return;
  stack.push(token);
}

/** 層を外す。積まれていなければ何もしない（閉じる側は二度呼ばれ得る） */
export function popLayer(token: string): void {
  const i = stack.indexOf(token);
  if (i === -1) return;
  stack.splice(i, 1);
}

/** 最前面の層。何も開いていなければ null */
export function topLayer(): string | null {
  return stack.length === 0 ? null : stack[stack.length - 1];
}

/** この層が最前面か。Escape・戻るを受け取ってよいのはこれが true のときだけ */
export function isTopLayer(token: string): boolean {
  return topLayer() === token;
}

/** 今開いている層の並び（奥→手前）。**控えを返す**ので書き換えても帳簿は動かない */
export function layerTokens(): readonly string[] {
  return [...stack];
}

/** テスト用。帳簿はモジュール級なので、ファイルを跨いで持ち越さないよう毎回空にする */
export function resetLayerStack(): void {
  stack.length = 0;
}
