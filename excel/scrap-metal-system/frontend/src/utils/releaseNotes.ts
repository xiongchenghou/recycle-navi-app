/**
 * 「今回の更新内容」の判断（大王 2026-11-19 問答卡「三个画面全做」「后台修正合成一句」・草稿 DcdTnSbRq9i7uyjgRVGbJQ）。
 *
 * <p>以前の知らせは「新しい版が在る」としか言わず、何が変わったかはどこにも出なかった
 * （大王「你让我点更新就点更新了，但是更新哪里呀、也没地方说」）。</p>
 *
 * <h2>出どころ</h2>
 * <p>`frontend/release-notes/*.json`（1 つの変更＝1 ファイル・書き方は同じ場所の README）。
 * 組み立ては `vite.config.ts` の `releaseNotesPlugin`: 配る物の横に `/release-notes.json` を置き、
 * その版が持っている id の一覧を `__RELEASE_NOTE_IDS__` として JS に焼く。</p>
 *
 * <h2>🔴 「何が新しいか」は時刻ではなく id の差で決める</h2>
 * <p>「配られている一覧」−「この画面が焼かれたときに持っていた id」＝今回の更新。
 * 時刻で比べると、書いた日・合流した日・配った日のずれと UTC/JST のずれで取りこぼす。
 * 何日も置きっぱなしの画面でも、間に配られた便の分が全部出る。</p>
 *
 * <p>ここは純関数だけ（JSX に判断を書かない・並行窓口の作法 6）。node の API も使わない
 * —— `vite.config.ts` と画面の両方がここを読む。</p>
 */

/** どの画面の話か。札の文言は i18n の `releaseNotes.area.<key>`。足すときは 3 語の訳も足す。 */
export const RELEASE_NOTE_AREAS = [
  'slip', 'history', 'customer', 'cash', 'product', 'counter', 'field', 'scale', 'sales', 'report', 'settings', 'other',
] as const;
export type ReleaseNoteArea = typeof RELEASE_NOTE_AREAS[number];

export interface ReleaseNote {
  /** ファイル名から `.json` を除いたもの（`20261119-update-notes`） */
  id: string;
  /** 書いた日（`2026-11-19`・JST）。回看の日付の見出しに使う */
  date: string;
  area: ReleaseNoteArea;
  /** 操作員の目に見える変化か。false＝後台の修正（1 句にまとめて件数だけ言う） */
  visible: boolean;
  ja: string;
  zh: string;
  en?: string;
}

/** 配る一覧に載せる日数。回看（30 日）より長く持ち、置きっぱなしの画面の差分に備える */
export const RELEASE_NOTES_KEEP_DAYS = 45;
/** 回看に出す日数（草稿「近 30 天」） */
export const RELEASE_NOTES_HISTORY_DAYS = 30;
/** 1 句の長さの上限（小窓 360px で 2 行に収まる量） */
export const RELEASE_NOTE_MAX_CHARS = 60;
/** 小窓で最初に見せる件数。残りは「あと N 件」を押して開く */
export const RELEASE_NOTES_FIRST = 5;
/** 触る端末の下の札で、開いたときに最初に見せる件数（草稿「先出 3 条，其余点开」） */
export const RELEASE_NOTES_FIRST_COMPACT = 3;

const ID_RE = /^(\d{4})(\d{2})(\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * 1 ファイルの不備を言葉で返す（空＝良い）。守衛テストがそのまま失敗の理由に出す。
 * 🔴 見える変更は日本語と中文の両方が要る（画面の言語に合わせて出すため）。
 */
export function releaseNoteProblems(id: string, raw: unknown): string[] {
  const out: string[] = [];
  const m = ID_RE.exec(id);
  if (!m) out.push('ファイル名は YYYYMMDD-小文字英数とハイフン.json');
  if (!isRecord(raw)) return [...out, '中身が JSON の object ではない'];
  if (typeof raw.date !== 'string' || !DATE_RE.test(raw.date)) out.push('date は "YYYY-MM-DD"');
  else if (m && raw.date !== `${m[1]}-${m[2]}-${m[3]}`) out.push('date とファイル名の日付が違う');
  if (typeof raw.area !== 'string' || !(RELEASE_NOTE_AREAS as readonly string[]).includes(raw.area)) out.push(`area は ${RELEASE_NOTE_AREAS.join(' / ')} のどれか`);
  if (typeof raw.visible !== 'boolean') out.push('visible は true / false');
  for (const lang of ['ja', 'zh', 'en'] as const) {
    const v = raw[lang];
    if (v == null) {
      if (lang !== 'en' && raw.visible === true) out.push(`${lang} が無い（見える変更は日本語と中文の両方が要る）`);
      continue;
    }
    if (typeof v !== 'string') { out.push(`${lang} は文字列`); continue; }
    if (v.trim() !== v || /[\r\n]/.test(v)) out.push(`${lang} の前後の空白・改行を取る`);
    if (lang !== 'en' && raw.visible === true && v.length === 0) out.push(`${lang} が空`);
    if (v.length > (lang === 'en' ? RELEASE_NOTE_MAX_CHARS * 2 : RELEASE_NOTE_MAX_CHARS)) out.push(`${lang} が長すぎる（1 句で）`);
  }
  return out;
}

/** 不備が在れば null（配る一覧からは黙って外す —— 1 枚の書き損じで配布を止めない）。 */
export function parseReleaseNote(id: string, raw: unknown): ReleaseNote | null {
  if (releaseNoteProblems(id, raw).length > 0 || !isRecord(raw)) return null;
  return {
    id,
    date: raw.date as string,
    area: raw.area as ReleaseNoteArea,
    visible: raw.visible as boolean,
    ja: typeof raw.ja === 'string' ? raw.ja : '',
    zh: typeof raw.zh === 'string' ? raw.zh : '',
    ...(typeof raw.en === 'string' && raw.en ? { en: raw.en } : {}),
  };
}

function ymdToMs(ymd: string): number {
  return Date.parse(`${ymd}T00:00:00+09:00`);
}

/** JST の今日（`YYYY-MM-DD`） */
export function jstToday(nowMs: number): string {
  return new Date(nowMs + 9 * 3600_000).toISOString().slice(0, 10);
}

function withinDays(note: ReleaseNote, nowMs: number, days: number): boolean {
  const at = ymdToMs(note.date);
  return Number.isFinite(at) && at >= ymdToMs(jstToday(nowMs)) - days * 86_400_000;
}

/** 新しい順（同じ日は id の逆順＝決まった順）。 */
function newestFirst(a: ReleaseNote, b: ReleaseNote): number {
  return a.date === b.date ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : (a.date < b.date ? 1 : -1);
}

/**
 * 配る一覧を組む（`vite.config.ts` が呼ぶ）。不備の在るファイルと、古すぎる物は載せない。
 * 返す `skipped` は不備で外した id（ビルドの警告に出す）。
 */
export function buildReleaseNotes(files: ReadonlyArray<{ id: string; raw: unknown }>, nowMs: number): { notes: ReleaseNote[]; skipped: string[] } {
  const notes: ReleaseNote[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    const note = parseReleaseNote(f.id, f.raw);
    if (!note) { skipped.push(f.id); continue; }
    if (withinDays(note, nowMs, RELEASE_NOTES_KEEP_DAYS)) notes.push(note);
  }
  return { notes: notes.sort(newestFirst), skipped };
}

/**
 * 取ってきた `/release-notes.json` を読む。形が違えば null
 * （この機能より前の配布には無く、Vercel が index.html を返す —— それも null）。
 */
export function parseReleaseNotesFile(json: unknown): ReleaseNote[] | null {
  if (!isRecord(json) || !Array.isArray(json.notes)) return null;
  const out: ReleaseNote[] = [];
  for (const row of json.notes) {
    if (!isRecord(row) || typeof row.id !== 'string') continue;
    const note = parseReleaseNote(row.id, row);
    if (note) out.push(note);
  }
  return out.sort(newestFirst);
}

/** 配られている一覧のうち、この画面がまだ持っていない物＝今回の更新。 */
export function notesNewSince(latest: readonly ReleaseNote[], runningIds: readonly string[]): ReleaseNote[] {
  const have = new Set(runningIds);
  return latest.filter(n => !have.has(n.id));
}

/**
 * 読み込み直した後、「まだ見せていない更新」の id。
 * `ackIds` が null＝この端末で初めて（何も知らせない —— 初回から「更新済み」と言うと嘘になる）。
 */
export function unseenNoteIds(runningIds: readonly string[], ackIds: readonly string[] | null): string[] {
  if (ackIds == null) return [];
  const seen = new Set(ackIds);
  return runningIds.filter(id => !seen.has(id));
}

/**
 * 菜单栏の会社ロゴの席の顔（`NavNewBuildSlot`）。
 * 新しい版が在れば何より先にそれ。「更新済み」は、まだ開いていない間と、開いた小窓が出ている間だけ ——
 * 閉じたらロゴへ戻る（草稿「看过就变回公司图标」）。
 */
export function navNoticeMode(s: { newer: boolean; updatedCount: number; updatedSeen: boolean; updatedPopOpen: boolean }): 'newer' | 'updated' | 'idle' {
  if (s.newer) return 'newer';
  if (s.updatedCount > 0 && (!s.updatedSeen || s.updatedPopOpen)) return 'updated';
  return 'idle';
}

/** 見える変更（新しい順）と、後台の修正の件数に分ける（大王 11-19「后台修正合成一句」）。 */
export function splitNotes(notes: readonly ReleaseNote[]): { shown: ReleaseNote[]; hiddenCount: number } {
  const shown = notes.filter(n => n.visible).sort(newestFirst);
  return { shown, hiddenCount: notes.length - shown.length };
}

/** 回看: この画面が持っている見える変更を、近 30 日ぶん日付ごとに（新しい日が上）。 */
export function historyByDate(latest: readonly ReleaseNote[], runningIds: readonly string[], nowMs: number): Array<{ date: string; notes: ReleaseNote[] }> {
  const have = new Set(runningIds);
  const rows = latest.filter(n => n.visible && have.has(n.id) && withinDays(n, nowMs, RELEASE_NOTES_HISTORY_DAYS)).sort(newestFirst);
  const out: Array<{ date: string; notes: ReleaseNote[] }> = [];
  for (const n of rows) {
    const last = out[out.length - 1];
    if (last && last.date === n.date) last.notes.push(n);
    else out.push({ date: n.date, notes: [n] });
  }
  return out;
}

/** 画面の言語の 1 句。英語が無ければ日本語（製品の既定語）。 */
export function noteText(note: ReleaseNote, locale: string): string {
  if (locale.startsWith('zh')) return note.zh || note.ja;
  if (locale.startsWith('en')) return note.en || note.ja || note.zh;
  return note.ja || note.zh;
}

/** `2026-11-19` → 月と日（見出しの「11月19日」を i18n で組むため）。 */
export function monthDayOf(ymd: string): { m: number; d: number } | null {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? { m: Number(m[1]), d: Number(m[2]) } : null;
}

/**
 * 前端の版（`b2026-11-19.1540.g…`・vite.config の appVersion）から、焼いた時刻を取り出す。
 * 判らなければ null（開発サーバは 'dev'）。
 */
export function buildStampOf(version: string | null | undefined): { m: number; d: number; hh: string; mm: string } | null {
  const m = /^b\d{4}-(\d{2})-(\d{2})\.(\d{2})(\d{2})/.exec(version ?? '');
  return m ? { m: Number(m[1]), d: Number(m[2]), hh: m[3], mm: m[4] } : null;
}

/** 端末に覚えさせる「見せ終わった id」の鍵（localStorage）。 */
export const RELEASE_NOTES_ACK_KEY = 'releaseNotes.ackIds';

/** 保存値を読む。無い・壊れている＝null（初回と同じ扱い）。 */
export function parseAckIds(raw: string | null): string[] | null {
  if (raw == null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) && v.every(x => typeof x === 'string') ? v as string[] : null;
  } catch {
    return null;
  }
}
