/**
 * 開単軌跡の「問題台帳」（docs/ux-findings/LEDGER.md）の読み書きと、日々の所見の合流（純関数・I/O なし）。
 *
 * 台帳 1 行: | ID | 标题 | 哪里 | 类别 | 首次 | 最近 | 天数 | 状态 | 版本 | 依据 |
 * key（= category|where）は保存しない。合流のたびに行から再計算する。
 *
 * 🔴 依据は単号（数字）か、単の無い trace の traceId 先頭 8 字（小文字 hex）だけ。最大 3 件。
 *    顧客名などの実データを台帳へ入れないための関門で、mergeFindings / renderLedger の両方で投げる。
 *    セルに「|」や改行があっても投げる（表が壊れる）。
 * 🔴 自由文の欄（标题・哪里・类别）は日報と同じ客の資料の門（piiGuard.mjs の checkString:
 *    電話様式・10 桁以上の数字・メール・200 字・NFKC）を通す。台帳は git に残り消せないので、
 *    mergeFindings（書く前）・renderLedger・parseLedger のどこでも違反なら投げる。
 */

import { checkString } from './piiGuard.mjs';

export const STATUSES = ['新', '反复', '大王已采纳', '已修好', '大王不采纳'];
const COLUMNS = ['ID', '标题', '哪里', '类别', '首次', '最近', '天数', '状态', '版本', '依据'];
const EVIDENCE_MAX = 3;
const EVIDENCE_SEP = '、';
const EVIDENCE_RE = /^(\d+|[0-9a-f]{8})$/;

/** LEDGER.md の前文（表の上）。renderLedger の既定値。parseLedger は前文を読まない。 */
export const LEDGER_PREAMBLE = `# 開単 UX 問題台帳

毎日の軌跡分析（scripts/pc-trace）が見つけた「操作しづらい所」を 1 問題 1 行で記録する。
実データ（客名・住所・電話など）は書かない。依据は単号の数字、または単の無い trace の ID 先頭 8 字だけ（最大 3 件）。

列の意味:
- ID: UX-001 から連番。欠番は再利用しない
- 标题 / 哪里 / 类别: 問題の名前・画面の場所・分類。同じ「类别|哪里」は同じ問題として扱う
- 首次 / 最近: 初めて見つかった日 / 最後に見つかった日
- 天数: 見つかった日の数（同じ日に 2 回流しても増えない）
- 版本: 最後に見つかったときのアプリ版
- 依据: 根拠の単号

状态:
- 新: 初めて見つかった
- 反复: 修好したはずが再び出た
- 大王已采纳: 直すと決まった（出現は記録するが日報では再報告しない）
- 已修好: 直した（再び出たら「反复」へ）
- 大王不采纳: 直さないと決まった（記録だけ更新し、報告しない）

`;

/** 自由文の欄（Claude が毎日手で書く） */
const PROSE_KEYS = ['title', 'where', 'category'];

function assertCell(v, label) {
  const s = String(v);
  if (/[|\r\n]/.test(s)) throw new Error(`台帳のセルに | や改行は入れられません: ${label}`);
  return s;
}

/** 自由文のセル: 表の形に加えて客の資料の門も通す（例外文には欄名だけ・値は入れない） */
function assertProse(v, label) {
  const s = assertCell(v, label);
  checkString(s, `台帳の ${label}`);
  return s;
}

function assertEvidence(list) {
  if (!Array.isArray(list)) throw new Error('依据は配列');
  if (list.length > EVIDENCE_MAX) throw new Error(`依据は最大 ${EVIDENCE_MAX} 件`);
  for (const id of list) {
    if (!EVIDENCE_RE.test(String(id))) throw new Error(`依据に使えない値: ${String(id).slice(0, 20)}`);
  }
  return list.map(String);
}

function assertEntry(e) {
  if (!STATUSES.includes(e.status)) throw new Error(`不正な状态: ${e.status}`);
  if (!/^UX-\d{3,}$/.test(e.id)) throw new Error(`不正な ID: ${e.id}`);
  if (!Number.isInteger(e.days) || e.days < 0) throw new Error('天数は 0 以上の整数');
  for (const k of PROSE_KEYS) assertProse(e[k], k);
  for (const k of ['first', 'last', 'version']) assertCell(e[k], k);
  assertEvidence(e.evidence);
}

const keyOf = (e) => `${e.category}|${e.where}`;

export function renderLedger(entries, { preamble = LEDGER_PREAMBLE } = {}) {
  const lines = [`| ${COLUMNS.join(' | ')} |`, `| ${COLUMNS.map(() => '---').join(' | ')} |`];
  for (const e of entries) {
    assertEntry(e);
    const cells = [e.id, e.title, e.where, e.category, e.first, e.last, String(e.days), e.status, e.version, e.evidence.join(EVIDENCE_SEP)];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return `${preamble}${lines.join('\n')}\n`;
}

const ROW_RE = /^\| (UX-\d{3,}) \| (.*) \|$/;
const HEADER_LINE = `| ${COLUMNS.join(' | ')} |`;
const SEPARATOR_RE = /^\|(?:\s*:?-+:?\s*\|)+$/;

export function parseLedger(md) {
  const entries = [];
  const ids = new Set();
  const keys = new Set();
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd(); // CRLF と行末空白を落とす
    if (!line.startsWith('|')) continue;
    if (line === HEADER_LINE || SEPARATOR_RE.test(line)) continue;
    // 表の行は 1 本も黙って落とさない: 形が合わなければ投げる
    if (!ROW_RE.test(line)) throw new Error(`台帳の行を読めません: ${line.slice(0, 40)}`);
    const cells = line.slice(2, -2).split(' | ').map((c) => c.trim());
    if (cells.length !== COLUMNS.length) throw new Error(`台帳の列数が違います: ${line.slice(0, 40)}`);
    const [id, title, where, category, first, last, days, status, version, ev] = cells;
    const entry = {
      id, title, where, category, first, last, days: Number(days), status, version,
      evidence: ev === '' ? [] : ev.split(EVIDENCE_SEP),
    };
    assertEntry(entry);
    if (ids.has(id)) throw new Error(`台帳の ID が重複: ${id}`);
    if (keys.has(keyOf(entry))) throw new Error(`台帳の key が重複: ${keyOf(entry)}`);
    ids.add(id);
    keys.add(keyOf(entry));
    entries.push(entry);
  }
  return entries;
}

function nextId(entries) {
  let max = 0;
  for (const e of entries) max = Math.max(max, Number(e.id.slice(3)));
  return `UX-${String(max + 1).padStart(3, '0')}`;
}

/**
 * 今日の所見を台帳へ合流する。入力は破壊しない。
 * - 新 key: 次の番号・状态 新 → toReport
 * - 既存 新/反复: 日付・天数・版本・依据を更新 → toReport
 * - 既存 大王已采纳: 同上だが状态維持・toReport なし
 * - 既存 大王不采纳: 同上だが toReport なし
 * - 既存 已修好: 反复へ → toReport
 * - 今日見えなかった行: そのまま
 */
export function mergeFindings(entries, findings, { day, appVersion }) {
  const result = entries.map((e) => ({ ...e, evidence: [...e.evidence] }));
  const byKey = new Map(result.map((e) => [keyOf(e), e]));
  const toReport = [];
  const seen = new Set();
  for (const fnd of findings) {
    const key = `${fnd.category}|${fnd.where}`;
    for (const k of PROSE_KEYS) assertProse(fnd[k], k);
    const evidence = assertEvidence((fnd.evidenceSlipIds ?? []).slice(0, EVIDENCE_MAX).map(String));
    if (seen.has(key)) continue; // 同じ問題が 1 回の入力に重複しても 1 日 1 回しか数えない
    seen.add(key);
    const cur = byKey.get(key);
    if (!cur) {
      const e = {
        id: nextId(result), title: fnd.title, where: fnd.where, category: fnd.category,
        first: day, last: day, days: 1, status: '新', version: appVersion, evidence,
      };
      result.push(e);
      byKey.set(key, e);
      toReport.push(e);
      continue;
    }
    // 天数は day が最近より新しいときだけ +1。日付が逆順で来ても 最近 は戻らない
    if (day > cur.last) { cur.days += 1; cur.last = day; }
    if (day < cur.first) cur.first = day;
    cur.evidence = evidence;
    if (cur.status === '大王不采纳') continue; // 記録だけ。版本も触らない
    cur.version = appVersion;
    if (cur.status === '已修好') cur.status = '反复';
    if (cur.status !== '大王已采纳') toReport.push(cur);
  }
  return { entries: result, toReport };
}
