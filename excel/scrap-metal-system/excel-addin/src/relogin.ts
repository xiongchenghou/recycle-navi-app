/**
 * 大窓の中で入り直す（期限切れ）。大窓（Office の窓）は面板の上に浮いたままで、面板は下に隠れて触れない
 * （11-18 真 Excel: ウィンドウ メニューで本を前にしても大窓が上）。だから入り直しの窓を大窓に出し、
 * ID とパスワードは面板へ送って、面板のいつものログイン（main.ts doLogin）で入る。
 * 入れたら面板が新しい鍵を配る（大窓・商品選択は断られた要求を出し直してそのまま続く）。
 * パスワードは便りで渡すだけ。どこにも残さない・記録しない
 */
export type LoginRequest = { t: 'login'; code: string; pw: string };

export function loginRequest(code: string, pw: string): LoginRequest | { error: string } {
  const c = code.trim();
  if (!c) return { error: 'ログイン ID を入れてください' };
  if (!pw) return { error: 'パスワードを入れてください' };
  return { t: 'login', code: c, pw };
}
