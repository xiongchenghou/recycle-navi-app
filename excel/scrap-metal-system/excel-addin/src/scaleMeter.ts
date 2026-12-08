/**
 * 大秤の仪表（大王 11-18「照草稿做」https://claude.ai/artifact/QKr1juDoAX9kffR3W4EvQm ＋「能取」は太い青枠）。
 * 見た目だけを決める部品: 取る・予約する・行き先を決める判断は scale.ts（裁定 215・228）のまま、ここは変えない。
 * Web の改版でもそのまま使えるように、Excel・Office・dialog.ts には依存しない（入力は値だけ、出力は MeterFace と DOM）。
 *
 *   - 仪表の面はいつも濃色。状態は左の色帯と丸だけ（配色宪法 2・3）。数字はいつも白（宪法 4）
 *   - 灰＝取れない・琥珀＝揺れ／予約・青＝取れる・緑＝入れた・赤＝秤側の不具合
 *   - 取れるとき（安定・下りた直後）だけ枠全体を太い青に。枠は inset の影なので大きさは変わらない（111）
 *   - 断網と秤の未接続を分けて言う。最後の読み値の時刻は ageMs があるときだけ（大王 11-18）
 */
import type { Band, Field, ScaleOne } from './scale';

export type MeterKind = 'netDown' | 'scaleDown' | 'empty' | 'moving' | 'reserved' | 'ready' | 'taking' | 'taken' | 'justLeft' | 'stepUnset';
export type MeterTone = 'off' | 'err' | 'wait' | 'ready' | 'ok';

export interface MeterInput {
  /** scale.ts の band()。hidden のときは仪表を出さない（呼ぶ側で） */
  band: Band;
  /** 後端へ届かない（読みに行けない）。秤そのものの未接続とは別 */
  netDown: boolean;
  one?: ScaleOne | null;
  now: number;
  reservation?: { row: number; field: Field; elapsedMs: number } | null;
  taking: boolean;
  plate: string;
  /** F8・F9 の行き先（scale.ts targetFor の結果・0 始まり） */
  targets: { gross: number | null; tare: number | null };
  /** 予告の数字が出ている側（実心にするキー） */
  primary: Field;
  /** 進み具合を出す行 */
  stepRow?: { row: number; gross: number; tare: number } | null;
  keyLabels?: { gross: string; tare: string };
  locked: boolean;
  noiseKg: number;
  reserveTimeoutMs: number;
}

export interface MeterKey { field: Field; key: string; title: string; note: string; go: boolean; enabled: boolean }
export interface MeterBar { kind: 'range' | 'count'; left: number; width: number; mark?: number; textL: string; textR: string }
export interface MeterSteps { labels: [string, string, string]; values: [string, string, string]; cur: 0 | 1 | null }
export interface MeterFace {
  kind: MeterKind;
  tone: MeterTone;
  /** 太い青枠 */
  canTake: boolean;
  title: string;
  pill: string;
  plate: string;
  num: string;
  dim: boolean;
  sub: string;
  bar: MeterBar | null;
  say: string;
  sayNote: string;
  steps: MeterSteps | null;
  keys: [MeterKey, MeterKey];
}

type T = {
  title: string; pill: Record<MeterKind, string>; row: (n: number, f: Field) => string; noRow: string; field: Record<Field, string>;
  net: [string, string]; scale: [string, string]; last: (hm: string) => string; empty: string; emptySay: string;
  step: (s: number) => string; stepUnset: [string, string]; moving: [string, string]; swing: string; reserve: (n: number, f: Field) => string;
  reserveNote: string; countRes: (s: number) => string; countLeft: (s: number) => string; taking: string; taken: (n: number, f: Field) => string;
  takenNext: (f: Field) => string; noteOff: string; noteMoving: string; noteReserved: string; noteTaking: string; net3: string;
};
const TEXT: T = {
  title: '大秤', pill: { netDown: 'ネット切断', scaleDown: '秤 未接続', empty: '空', moving: '揺れています', reserved: '予約中', ready: '安定', taking: '取得中', taken: '入れました', justLeft: '下りた直後', stepUnset: '設定待ち' },
  row: (n, f) => `${n}行目 ${TEXT.field[f]}`, noRow: '入れる行なし', field: { gross: '総重量', tare: '皮重' },
  net: ['ネットにつながりません', '重さは手で打ってください'], scale: ['秤から読み値が来ていません', '重さは手で打ってください'], last: (hm) => `最後の読み値 ${hm}`,
  empty: '空', emptySay: '秤の上は空です', step: (s) => `${s} kg 単位で切り下げ`, stepUnset: ['刻み（切り下げ単位）が未設定です', '管理者に設定を頼んでください'],
  moving: ['止まるのを待っています', '今押すと予約'], swing: '最近の揺れ', reserve: (n, f) => `止まったら ${TEXT.row(n, f)}へ`, reserveNote: 'Esc で取り消し',
  countRes: (s) => `あと ${s} 秒で取り消し`, countLeft: (s) => `あと ${s} 秒取れます`, taking: 'この読み値を確かめています…',
  taken: (n, f) => `${TEXT.row(n, f)}に入れました`, takenNext: (f) => `次: ${TEXT.field[f]}`,
  noteOff: '取れません', noteMoving: '押す＝予約', noteReserved: '予約中', noteTaking: '取得中…', net3: '正味',
};

const fmt = (n: number) => Math.round(n).toLocaleString('ja-JP');
const hm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function meterKind(i: MeterInput): MeterKind {
  if (i.taking && (i.band.kind === 'ready' || i.band.kind === 'justLeft')) return 'taking';
  switch (i.band.kind) {
    case 'offline': return i.netDown ? 'netDown' : 'scaleDown';
    case 'hidden': return 'scaleDown';
    default: return i.band.kind;
  }
}

const TONE: Record<MeterKind, MeterTone> = {
  netDown: 'off', scaleDown: 'err', empty: 'off', stepUnset: 'err', moving: 'wait', reserved: 'wait', ready: 'ready', taking: 'ready', justLeft: 'ready', taken: 'ok',
};

export function meterFace(i: MeterInput): MeterFace {
  const t = TEXT;
  const kind = meterKind(i);
  const b = i.band;
  const canTake = (kind === 'ready' || kind === 'justLeft') && !i.locked;
  const pressable = (kind === 'ready' || kind === 'justLeft' || kind === 'moving') && !i.locked && !i.taking;
  const labels = i.keyLabels ?? { gross: 'F8', tare: 'F9' };
  const key = (field: Field): MeterKey => {
    const row = i.targets[field];
    const note = kind === 'moving' ? t.noteMoving
      : kind === 'reserved' ? (i.reservation?.field === field ? t.noteReserved : '')
      : kind === 'taking' ? (field === i.primary ? t.noteTaking : '')
      : canTake ? i.plate : kind === 'taken' ? '' : t.noteOff;
    return { field, key: labels[field], title: row == null ? t.noRow : t.row(row + 1, field), note, go: canTake && field === i.primary && row != null, enabled: pressable && row != null };
  };

  let num = '—', dim = true, sub = '', bar: MeterBar | null = null, say = '', sayNote = '';
  if (b.value != null && kind !== 'netDown' && kind !== 'scaleDown') { num = fmt(b.value); dim = kind === 'empty' || kind === 'stepUnset'; }
  if (kind === 'empty') num = b.value != null && b.value > 0 ? fmt(b.value) : '0';
  if (kind === 'stepUnset' && i.one?.value != null) { num = fmt(i.one.value); dim = true; } // 帯は刻みが無いと数を持たない。生の読みを灰色で（旧版どおり）
  switch (kind) {
    case 'netDown': [say, sayNote] = t.net; break;
    case 'scaleDown': [say, sayNote] = t.scale; if (i.one?.ageMs != null) sub = t.last(hm(i.now - i.one.ageMs)); break;
    case 'empty': say = t.emptySay; sub = `${i.noiseKg} kg 未満は取りません`; break;
    case 'stepUnset': [say, sayNote] = t.stepUnset; break;
    case 'moving': {
      [say, sayNote] = t.moving;
      const s = i.one?.swing;
      if (s && s.max > s.min) {
        const pad = (s.max - s.min) * 0.6, lo = s.min - pad, hi = s.max + pad, p = (x: number) => ((x - lo) / (hi - lo)) * 100;
        bar = { kind: 'range', left: clamp(p(s.min)), width: clamp(p(s.max) - p(s.min)), mark: clamp(p(b.value ?? s.mode)), textL: t.swing, textR: `${fmt(s.min)}〜${fmt(s.max)} kg` };
      }
      break;
    }
    case 'reserved': {
      const r = i.reservation;
      if (r) { say = t.reserve(r.row + 1, r.field); sayNote = t.reserveNote; }
      const left = Math.max(0, i.reserveTimeoutMs - (r?.elapsedMs ?? 0));
      bar = { kind: 'count', left: 0, width: clamp((left / i.reserveTimeoutMs) * 100), textL: t.countRes(Math.ceil(left / 1000)), textR: '' };
      break;
    }
    case 'ready': case 'taking':
      if (i.one?.step) sub = t.step(i.one.step);
      if (kind === 'taking') sub = t.taking;
      break;
    case 'justLeft': {
      const jl = i.one?.justLeft;
      const remain = b.recent?.remainMs ?? jl?.remainMs ?? 0;
      const total = jl ? jl.agoMs + jl.remainMs : remain;
      bar = { kind: 'count', left: 0, width: total > 0 ? clamp((remain / total) * 100) : 0, textL: t.countLeft(Math.ceil(remain / 1000)), textR: '' };
      break;
    }
    case 'taken': {
      const r = i.stepRow;
      say = r ? t.taken(r.row + 1, r.tare ? 'tare' : 'gross') : '';
      sayNote = t.takenNext(i.primary);
      break;
    }
  }

  let steps: MeterSteps | null = null;
  if (say === '' || kind === 'taken') {
    const r = i.stepRow;
    const v = (n?: number) => (n ? fmt(n) : '—');
    const net = r && r.gross && r.tare ? fmt(r.gross - r.tare) : '—';
    steps = { labels: [`① ${t.field.gross}`, `② ${t.field.tare}`, t.net3], values: [v(r?.gross), v(r?.tare), net], cur: !r ? null : !r.gross ? 0 : !r.tare ? 1 : null };
    if (kind === 'taken') steps = { ...steps, cur: i.primary === 'tare' ? 1 : 0 };
  }

  return { kind, tone: TONE[kind], canTake, title: t.title, pill: t.pill[kind], plate: kind === 'netDown' || kind === 'scaleDown' ? '' : i.plate, num, dim, sub, bar, say, sayNote, steps, keys: [key('gross'), key('tare')] };
}

/**
 * DOM へ映す。中身は data-m 属性で探す（id に頼らない＝別の画面でも同じ部品を置ける）。
 * キーのボタンは呼ぶ側が持つ（押したときの処理は画面ごと）。
 */
export function renderMeter(root: HTMLElement, f: MeterFace): void {
  const q = <E extends HTMLElement = HTMLElement>(k: string) => root.querySelector<E>(`[data-m="${k}"]`);
  root.dataset.tone = f.tone;
  root.dataset.kind = f.kind;
  root.classList.toggle('can', f.canTake);
  const set = (k: string, s: string) => { const e = q(k); if (e && e.textContent !== s) e.textContent = s; };
  set('title', f.title); set('plate', f.plate); set('pill', f.pill); set('num', f.num); set('sub', f.sub);
  q('num')?.classList.toggle('dim', f.dim);
  q('num')?.style.setProperty('--len', String(Math.max(f.num.length, 3))); // 桁が多い読み（12,340）は窓の幅で字を下げる
  const unit = q('unit'); if (unit) unit.hidden = !/\d/.test(f.num);
  const sub = q('sub'); if (sub) sub.hidden = !f.sub || !!f.bar;
  const bar = q('bar');
  if (bar) {
    bar.hidden = !f.bar;
    if (f.bar) {
      bar.dataset.kind = f.bar.kind;
      const fill = q('bar-fill'), mark = q('bar-mark');
      if (fill) { fill.style.left = `${f.bar.left}%`; fill.style.width = `${f.bar.width}%`; }
      if (mark) { mark.hidden = f.bar.mark == null; if (f.bar.mark != null) mark.style.left = `${f.bar.mark}%`; }
      set('bar-l', f.bar.textL); set('bar-r', f.bar.textR);
    }
  }
  const say = q('say');
  if (say) {
    say.hidden = !f.say;
    set('say-t', f.say); set('say-n', f.sayNote);
  }
  const st = q('steps');
  if (st) {
    st.hidden = !f.steps || !!f.say;
    if (f.steps) for (let n = 0; n < 3; n++) {
      set(`s${n}`, f.steps.labels[n]); set(`v${n}`, f.steps.values[n]);
      q(`s${n}`)?.classList.toggle('cur', f.steps.cur === n);
    }
  }
  for (const k of f.keys) {
    const btn = q<HTMLButtonElement>(`key-${k.field}`);
    if (!btn) continue;
    btn.disabled = !k.enabled;
    btn.classList.toggle('go', k.go);
    const kb = btn.querySelector('kbd'), b = btn.querySelector('b'), em = btn.querySelector('em');
    if (kb && kb.textContent !== k.key) kb.textContent = k.key;
    if (b && b.textContent !== k.title) b.textContent = k.title;
    if (em && em.textContent !== k.note) em.textContent = k.note;
  }
}
