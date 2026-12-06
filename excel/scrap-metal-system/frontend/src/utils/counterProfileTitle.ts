import type { CounterResignNotice } from './counterResign';

/**
 * 確認頁の見出しを「客の名前」にするか、その字の大きさ（③b 3-9・iPad 流程改版草稿 52HLVbtLd7ojozowwZKt12 画面①）。
 *
 * <p>今まで見出しは「ご確認ください」で、名前は下の行にしか無かった。草稿は名前を大字で一番上に置く
 * （日本語は「〇〇 様」、中英は敬称を付けない）。<b>省略号で切らない</b> —— 長い名前は字を小さくし、
 * 2 行まで。それでも入らない名前・名前が無い便・署名し直し／印刷後の帯が出ている便は今までの見出しへ戻す。</p>
 *
 * <p>🔴 見出しの行の高さは<b>どの段でも同じ</b>（{@link PROFILE_TITLE_ROW_PX}）。名前が入った瞬間・
 * 字の段が変わった瞬間に下の 4 行を動かさない（裁定 111）。</p>
 */

/** 見出しの行の高さ（px）。40px 1 行・32px 1 行・26px 2 行・既定の見出し＋種別の釦（56px）が全部入る */
export const PROFILE_TITLE_ROW_PX = 64;

export type ProfileTitleFit = { fontPx: 40 | 32 | 26; lines: 1 | 2 };

/**
 * 字の幅のおおよその単位（全角 1・半角 0.62・空白 0.3）。名前の字数ではなく<b>幅</b>で段を決める ——
 * 「TARO YAMADA」は 11 字でも「サンプル ジョナサン」より狭い。
 */
export function profileTitleWidthUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (ch === ' ' || ch === '　') units += ch === ' ' ? 0.3 : 1;
    else if (/[ -~｡-ﾟ]/.test(ch)) units += 0.62;
    else units += 1;
  }
  return units;
}

/** 段の境（単位）。横 1024 の iPad で、右に種別の釦 3 つを置いても入る幅（11-12 実測で確かめる） */
const ONE_LINE_40 = 9;
const ONE_LINE_32 = 15;
const TWO_LINES_26 = 34;

/**
 * 見出しの字の段。入らなければ null（今までの見出しへ戻す）。
 * 日本語の画面は「 様」（i18n `counterTablet.profile.nameTitle`）の幅も足す —— 中英は敬称を付けない。
 */
export function profileTitleFit(name: string, locale: string): ProfileTitleFit | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const units = profileTitleWidthUnits(trimmed) + (locale === 'ja-JP' ? profileTitleWidthUnits(' 様') : 0);
  if (units <= 0) return null;
  if (units <= ONE_LINE_40) return { fontPx: 40, lines: 1 };
  if (units <= ONE_LINE_32) return { fontPx: 32, lines: 1 };
  if (units <= TWO_LINES_26) return { fontPx: 26, lines: 2 };
  return null;
}

/**
 * 名前の見出しを使ってよい便か。法人（会社の頁・取引先の帯・会社待ち）は今までどおり ——
 * 法人の頁は「読み取りました：〇〇 様」の副文と「以下はご来店者様ご本人の情報です」を持つので見出しを替えない。
 */
export function profileUsesNameTitle(input: {
  name: string | null | undefined;
  resignNotice: CounterResignNotice;
  corporate: boolean;
}): boolean {
  if (input.corporate) return false;
  if (input.resignNotice.kind !== 'none') return false;
  return Boolean(input.name?.trim());
}
