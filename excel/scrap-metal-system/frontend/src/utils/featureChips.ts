/**
 * 顧客の「特徴メモ」を点選で入れるための語彙と純関数。
 *
 * 背景: 車号だけでは客を特定できない（同じ車号が何人もいる）。写真が一番強いが
 * 撮るのに手が要るので、まず「一言の特徴」を打たずに足せるようにする。
 *
 * 語彙は本番の実データから決めた（2026-08-16 時点で特徴メモが入っている 8 人を実測）。
 * 実際に書かれていたのは「绿色翻斗」「白色翻斗车」「黑色MVP」——
 * **色 → 車型 の順**で、色は緑も使われていた。並び順と語彙はこれに合わせてある。
 *
 * 手打ちのテキスト欄は残す（点選に無い言葉のため）。この関数群は
 * 点選と手打ちが同じ 1 本の文字列を共有しても壊れないことを保証する。
 */

/** 区切り。「白・ダンプ」と自然に読める。 */
export const FEATURE_SEPARATOR = '・';

/** customers.features は VARCHAR(255)。後端で切り詰められないよう前端で止める。 */
export const FEATURES_MAX_LENGTH = 255;

/** 色。塗りつぶさず「小さい丸＋文字」で出す（配色憲法③ データ色は点だけ）。 */
export const FEATURE_COLOR_CHIPS: ReadonlyArray<{ label: string; dot: string }> = [
  { label: '白', dot: '#F5F5F4' },
  { label: '黒', dot: '#292524' },
  { label: '青', dot: '#2563EB' },
  { label: '赤', dot: '#DC2626' },
  { label: '緑', dot: '#16A34A' },
  { label: '銀', dot: '#9CA3AF' },
];

/** 車型。 */
export const FEATURE_TYPE_CHIPS: ReadonlyArray<string> = [
  '軽トラ',
  'バン',
  '平ボディ',
  'ダンプ',
  '2t',
  '4t',
];

/** 点選で出せる語の全部（守衛テストと画面の両方がここを正本にする）。 */
export const ALL_FEATURE_CHIPS: ReadonlyArray<string> = [
  ...FEATURE_COLOR_CHIPS.map((c) => c.label),
  ...FEATURE_TYPE_CHIPS,
];

/**
 * 文字列を区切りで分ける。空片は落とし、前後の空白は削る。
 * 点選に無い語（手打ち）もそのまま 1 片として残る。
 */
export function splitFeatures(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(FEATURE_SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/** 片の配列を 1 本の文字列へ戻す。 */
export function joinFeatures(segments: readonly string[]): string {
  return segments.join(FEATURE_SEPARATOR);
}

/** その語が既に入っているか（チップの押下表示に使う）。 */
export function isChipActive(raw: string | null | undefined, token: string): boolean {
  return splitFeatures(raw).includes(token);
}

/**
 * 語を足す / 外す。
 *
 * - 既に在れば**全部**外す（重複が紛れていても 1 回で消えるように）
 * - 無ければ末尾に足す
 * - 手打ちの語は順序ごと温存する
 * - 足すと 255 を超える場合は **null を返す**（黙って切り詰めない。
 *   呼び出し側が「入りません」と言えるようにするため）
 */
export function toggleFeatureChip(
  raw: string | null | undefined,
  token: string
): string | null {
  const segments = splitFeatures(raw);
  if (segments.includes(token)) {
    return joinFeatures(segments.filter((s) => s !== token));
  }
  const next = joinFeatures([...segments, token]);
  if (next.length > FEATURES_MAX_LENGTH) return null;
  return next;
}
