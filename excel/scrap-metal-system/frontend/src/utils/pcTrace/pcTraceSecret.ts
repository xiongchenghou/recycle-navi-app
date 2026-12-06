/**
 * 開単軌跡に<b>1 字も入れない欄</b>の判定。後端 {@code PcTraceSecretFields} と同じ語・同じ切り方。
 *
 * ⚠️ 2 つの一覧は後端の定数の写し。{@code PcTraceSecretFieldsParityTest}（後端の Java 試験）が
 * このファイルの字面を読んで突き合わせる。片方だけ直すと赤くなる。
 * ⚠️ 配列は<b>1 行・単引用符</b>で書くこと（突き合わせの正規表現がそう読む）。
 */

/** 欄名に<b>含まれていれば</b>秘密（小文字化して部分一致） */
export const SECRET_SUBSTRING_WORDS: readonly string[] = ['password', 'passcode', 'one-time-code'];
/** 欄名を語に割ったとき、語が<b>等しければ</b>秘密（pin は語としてだけ。shipping・pinyin は秘密でない） */
export const SECRET_TOKEN_WORDS: readonly string[] = ['pin'];

/** 2 つを合わせた一覧（公開用） */
export const SECRET_FIELD_WORDS: readonly string[] = [...SECRET_SUBSTRING_WORDS, ...SECRET_TOKEN_WORDS];

/** camelCase の境目と英数字以外の連なりで割る（後端 SPLIT と同じ） */
const SPLIT = /(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|[^A-Za-z0-9]+/;

export function isSecretName(name: string | null | undefined): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  for (const w of SECRET_SUBSTRING_WORDS) {
    if (lower.includes(w)) return true;
  }
  for (const token of name.split(SPLIT)) {
    if (token && SECRET_TOKEN_WORDS.includes(token.toLowerCase())) return true;
  }
  return false;
}

/**
 * 入力欄が秘密か。欄名に加え、{@code type=password} と
 * {@code autocomplete} が password / one-time-code を含むものは名前に関わらず秘密。
 */
export function isSecretInput(
  field: string,
  el?: { type?: string; autocomplete?: string },
): boolean {
  if (isSecretName(field)) return true;
  if (!el) return false;
  if ((el.type ?? '').toLowerCase() === 'password') return true;
  const ac = (el.autocomplete ?? '').toLowerCase();
  return ac.includes('password') || ac.includes('one-time-code');
}
