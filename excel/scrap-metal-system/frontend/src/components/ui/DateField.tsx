import {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { twMerge } from 'tailwind-merge';
import { useLayer } from '../../hooks/useLayer';
import { useI18n } from '../../i18n/useI18n';
import {
  birthYearPage, boundViolation, formatDay, formatMonth, initialPanelMonth, isCompleteDayText, isCompleteMonthText,
  isCompleteTimeText, isoDay, normalizeDateText, parseDayText, parseMonthText, parseTimeText, placeFloating, rangeAfterPick,
  rangeAfterTyped, shiftMonth, stepDayText, stepMonthText, stepTimeText, yearPageStart, type FloatPlacement, type RangeValue,
} from '../../utils/dateInput';
import { jstToday } from '../../utils/transitionalDeduction';
import DatePanel, { type DatePanelView } from './DatePanel';

type Size = 's' | 'm' | 'l';

interface CommonProps {
  /** s = 30px（表の行内）/ m = 36px（既定）/ l = 44px（表単） */
  size?: Size;
  /** 親の幅いっぱい */
  full?: boolean;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  /** 枠の形のまま灰色の帯（読み込み中） */
  loading?: boolean;
  id?: string;
  ariaLabel?: string;
  /** 枠の属性（呼び出し側の幅・枠線の色など）。twMerge で後勝ち */
  className?: string;
  title?: string;
  /** 回車。値が親へ届いた後に呼ぶので、中で読む state は新しい */
  onEnter?: () => void;
  /**
   * 枠の字が読めない・範囲外のときの文言（直ったら空文字）。値は直前の有効値のままなので、
   * 「押したら画面を閉じる」保存はこれを見て止める —— さもないと古い値のまま黙って閉じる。
   */
  onErrorChange?: (message: string) => void;
  ariaDescribedBy?: string;
  /** 親が持つ検査で誤りのとき（範囲の上限など）。赤枠と aria-invalid だけ付ける */
  invalid?: boolean;
}

interface DayProps extends CommonProps {
  kind?: 'day';
  value: string | null | undefined;
  onChange: (value: string) => void;
  /** 生年月日: 空で開くと年盤から（年 → 月 → 日） */
  birth?: boolean;
  testId?: string;
}

interface MonthProps extends CommonProps {
  kind: 'month';
  value: string | null | undefined;
  onChange: (value: string) => void;
  testId?: string;
}

interface DateTimeProps extends CommonProps {
  kind: 'datetime';
  /** 原生 `datetime-local` と同じ `YYYY-MM-DDTHH:mm`。日付か時刻の片方だけのときは親へ知らせない */
  value: string | null | undefined;
  onChange: (value: string) => void;
  testId?: string;
}

interface RangeProps extends CommonProps {
  kind: 'range';
  from: string | null | undefined;
  to: string | null | undefined;
  onChange: (range: RangeValue) => void;
  /** 片方だけでも意味がある画面（「この日以降」）。無ければ離れるときに「もう片方も」と言う */
  allowOpen?: boolean;
  ariaLabelFrom?: string;
  ariaLabelTo?: string;
  testIdFrom?: string;
  testIdTo?: string;
  idTo?: string;
}

export type DateFieldProps = DayProps | MonthProps | DateTimeProps | RangeProps;

type PartKey = 'd' | 'mo' | 'a' | 'b' | 't';
type Parts = Partial<Record<PartKey, string>>;

const PART_KEYS: Record<NonNullable<DateFieldProps['kind']>, readonly PartKey[]> = {
  day: ['d'], month: ['mo'], range: ['a', 'b'], datetime: ['d', 't'],
};

const asDay = (v: string | null | undefined) => (/^\d{4}-\d{2}-\d{2}/.test(v ?? '') ? v!.slice(0, 10) : '');
const asMonth = (v: string | null | undefined) => (/^\d{4}-\d{2}/.test(v ?? '') ? v!.slice(0, 7) : '');
const asTime = (v: string | null | undefined) => (/T\d{2}:\d{2}/.test(v ?? '') ? v!.slice(11, 16) : '');

function partsOf(p: DateFieldProps): Parts {
  switch (p.kind) {
    case 'month': return { mo: asMonth(p.value) };
    case 'range': return { a: asDay(p.from), b: asDay(p.to) };
    case 'datetime': return { d: asDay(p.value), t: asTime(p.value) };
    default: return { d: asDay(p.value) };
  }
}

const formatPart = (k: PartKey, v: string | undefined) => (!v ? '' : k === 'mo' ? formatMonth(v) : k === 't' ? v : formatDay(v));
const textsOf = (parts: Parts): Parts => {
  const out: Parts = {};
  for (const k of Object.keys(parts) as PartKey[]) out[k] = formatPart(k, parts[k]);
  return out;
};
const keyOf = (parts: Parts) => JSON.stringify(parts);

function parsePart(k: PartKey, raw: string, today: string): string | null {
  return k === 'mo' ? parseMonthText(raw) : k === 't' ? parseTimeText(raw) : parseDayText(raw, today);
}
function isCompletePart(k: PartKey, raw: string): boolean {
  return k === 'mo' ? isCompleteMonthText(raw) : k === 't' ? isCompleteTimeText(raw) : isCompleteDayText(raw);
}

function nowTimeJst(): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
}

const SIZE_CLASS: Record<Size, string> = {
  s: 'h-[30px] rounded-md pl-2 pr-0.5 text-[13px] max-md:h-9 max-md:text-base',
  m: 'h-9 rounded-lg pl-2.5 pr-[3px] text-sm max-md:h-auto max-md:min-h-touch max-md:text-base',
  l: 'h-11 rounded-[10px] pl-2.5 pr-[3px] text-[15px] max-md:h-auto max-md:min-h-touch max-md:text-base',
};

function widthClass(kind: NonNullable<DateFieldProps['kind']>, size: Size): string {
  // 幅の根拠: 系統の日本語書体で最も広い Hiragino が「2026/11/05」= 6.2em・「yyyy/mm/dd」= 6.32em（1280 幅の実測）。
  // 字の席を 6.4em＋光標分で取り、×（20）・日歴（22〜26）・内側の余白を足す。手機は字 16px・釦 32px 四方なので別に取る。
  // ⚠️ 預覧で測るときは <html lang> を入れること（LanguageProvider の外だと日本語書体にならず、裁たれていても見えない）
  if (kind === 'range') return size === 'l' ? 'w-[282px] max-md:w-full' : 'w-[270px] max-md:w-full';
  if (kind === 'month') return size === 'l' ? 'w-[138px] max-md:w-[164px]' : 'w-[134px] max-md:w-[164px]';
  if (kind === 'datetime') return size === 'l' ? 'w-[226px] max-md:w-full' : 'w-[216px] max-md:w-full';
  if (size === 's') return 'w-[142px] max-md:w-[192px]';
  return size === 'l' ? 'w-[162px] max-md:w-[192px]' : 'w-[156px] max-md:w-[192px]';
}

interface PanelState {
  view: DatePanelView;
  y: number;
  m: number;
  yearPage: number;
  pick: 'from' | 'to';
  hover: string;
  narrow: boolean;
  today: string;
}

/**
 * 通用の日付欄（草稿 Q5H12HDiUehjaxayZPRVqz・大王問答卡「照这版做」「合成一个框」「点了就弹」）。
 * 原生の `type=date/month/datetime-local` の置き換え。三語・亮暗は系統に従い、値の形は原生のまま。
 *
 * - 打てる: `20261103`・`11/3`・`S50.3.12`・`昭和50年3月12日`（読み方は `utils/dateInput.ts`）
 * - 鼠标で枠を押すと日歴が開く。Tab で入っただけでは開かない。光標は枠に残るので開いたまま打てる
 * - 浮き層は body 直下の fixed（z-70）。弹窗（z-60・overflow）の中でも裁たれず、下に入らなければ上へ開く
 * - 誤りは赤枠＋浮く小札。席を取らないので周りは動かない（裁定 111）。直前の有効値は失わない
 * - Escape: 開いていれば閉じる → 打ちかけなら直前の値へ戻す → どちらでもなければ親へ渡す。組字中は何もしない
 */
export default function DateField(props: DateFieldProps) {
  const { t } = useI18n();
  const kind = props.kind ?? 'day';
  const keys = PART_KEYS[kind];
  const size = props.size ?? 'm';
  const { min, max, required, disabled, readOnly, loading, full, id, ariaLabel, title, ariaDescribedBy, className, invalid: parentInvalid } = props;
  const allowOpen = props.kind === 'range' ? !!props.allowOpen : false;
  const birth = props.kind === undefined || props.kind === 'day' ? !!props.birth : false;

  const uid = useId();
  const token = `date-field:${uid}`;
  const box = useRef<HTMLDivElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  const inputs = useRef<Partial<Record<PartKey, HTMLInputElement | null>>>({});

  const [parts, setPartsState] = useState<Parts>(() => partsOf(props));
  const [texts, setTextsState] = useState<Parts>(() => textsOf(partsOf(props)));
  const [err, setErrState] = useState('');
  const [panel, setPanelState] = useState<PanelState | null>(null);
  const [placement, setPlacement] = useState<FloatPlacement | null>(null);
  const [tipStyle, setTipStyle] = useState<CSSProperties>({ visibility: 'hidden' });

  // 事件の中で続けて読むので、最新はいつも ref を見る
  const partsRef = useRef(parts);
  const textsRef = useRef(texts);
  const panelRef = useRef(panel);
  const errRef = useRef(err);
  const firedParts = useRef<Parts>(partsOf(props));
  const propsRef = useRef(props);
  const pendingFocus = useRef<string | null>(null);
  useLayoutEffect(() => { propsRef.current = props; });
  useLayer(token, !!panel);

  const setParts = (next: Parts) => { partsRef.current = next; setPartsState(next); };
  const setTexts = (next: Parts) => { textsRef.current = next; setTextsState(next); };
  const setPanel = useCallback((next: PanelState | null) => { panelRef.current = next; setPanelState(next); }, []);
  const setErr = (next: string) => {
    if (next !== errRef.current) propsRef.current.onErrorChange?.(next);
    errRef.current = next;
    setErrState(next);
  };
  // 枠ごと消えたら誤りも消える（編集をやめた後の次の編集で、見えない誤りに止められないように）
  useEffect(() => () => { if (errRef.current) propsRef.current.onErrorChange?.(''); }, []);

  // 親が値を変えた（プリセット釦・丸め直し）: 打ちかけより親を信じる
  const propKey = keyOf(partsOf(props));
  useEffect(() => {
    if (propKey === keyOf(firedParts.current)) return;
    const next = partsOf(propsRef.current);
    firedParts.current = next;
    setParts(next);
    setTexts(textsOf(next));
    setErr('');
  }, [propKey]);

  const isComplete = (p: Parts) => {
    if (kind === 'range') return allowOpen || (!!p.a && !!p.b) || (!p.a && !p.b);
    if (kind === 'datetime') return (!!p.d && !!p.t) || (!p.d && !p.t);
    return true;
  };

  const emit = (p: Parts) => {
    firedParts.current = p;
    const cur = propsRef.current;
    switch (cur.kind) {
      case 'month': cur.onChange(p.mo ?? ''); break;
      case 'range': cur.onChange({ from: p.a ?? '', to: p.b ?? '' }); break;
      case 'datetime': cur.onChange(p.d && p.t ? `${p.d}T${p.t}` : ''); break;
      default: cur.onChange(p.d ?? ''); break;
    }
  };
  const emitIfReady = (p: Parts) => {
    if (isComplete(p) && keyOf(p) !== keyOf(firedParts.current)) emit(p);
  };

  const describeBound = (k: PartKey, v: string): string => {
    if (k === 't') return '';
    const hit = boundViolation(v, min, max);
    if (!hit) return '';
    return t(hit.kind === 'max' ? 'dateField.errMax' : 'dateField.errMin', { d: formatPart(k, hit.limit) });
  };

  const commitPart = (k: PartKey, v: string, typed: boolean) => {
    let next: Parts = { ...partsRef.current, [k]: v };
    const nextTexts: Parts = { ...textsRef.current, [k]: formatPart(k, v) };
    if (kind === 'range' && typed) {
      const pushed = rangeAfterTyped({ from: partsRef.current.a ?? '', to: partsRef.current.b ?? '' }, k === 'a' ? 'from' : 'to', v);
      next = { a: pushed.from, b: pushed.to };
      nextTexts.a = formatPart('a', pushed.from);
      nextTexts.b = formatPart('b', pushed.to);
    }
    setParts(next);
    setTexts(nextTexts);
    emitIfReady(next);
    return next;
  };

  /** 1 つの枠の字を読む。問題があれば文言を返す */
  const readPart = (k: PartKey): string => {
    const raw = normalizeDateText(textsRef.current[k]);
    if (!raw) {
      if (required && kind !== 'range') return t('dateField.errRequired');
      if (partsRef.current[k]) commitPart(k, '', false);
      return '';
    }
    const parsed = parsePart(k, raw, jstToday());
    if (!parsed) return k === 't' ? t('dateField.errTime', { ex: '14:30' }) : t(k === 'mo' ? 'dateField.errMonth' : 'dateField.errDay');
    const bound = describeBound(k, parsed);
    if (bound) return bound;
    if (partsRef.current[k] !== parsed) commitPart(k, parsed, true);
    else setTexts({ ...textsRef.current, [k]: formatPart(k, parsed) });
    return '';
  };

  const halfMessage = (): string => {
    const p = partsRef.current;
    if (kind === 'range' && !isComplete(p)) return t(p.a ? 'dateField.errNeedTo' : 'dateField.errNeedFrom');
    if (kind === 'datetime' && !isComplete(p)) return t(p.d ? 'dateField.errNeedTime' : 'dateField.errNeedDate');
    return '';
  };

  /** 枠から離れた: 字を全部読む。誤りは赤枠＋小札、直前の有効値はそのまま */
  const leaveCheck = () => {
    const el = box.current;
    if (!el || !el.isConnected || panelRef.current) return;
    if (document.activeElement && el.contains(document.activeElement)) return;
    readAll();
  };
  const readAll = () => {
    let msg = '';
    for (const k of keys) {
      msg = readPart(k);
      if (msg) break;
    }
    if (!msg) msg = halfMessage();
    if (!msg) emitIfReady(partsRef.current);
    setErr(msg);
  };

  const closePanel = useCallback((after?: 'leave') => {
    setPanel(null);
    setPlacement(null);
    if (after === 'leave') queueMicrotask(() => leaveCheckRef.current());
  }, [setPanel]);
  const leaveCheckRef = useRef(leaveCheck);
  const readAllRef = useRef(readAll);
  useLayoutEffect(() => { leaveCheckRef.current = leaveCheck; readAllRef.current = readAll; });

  // 焦点を奪わない釦（mousedown を preventDefault する保存など）を押しても blur は来ないので、
  // 枠の外が押された瞬間に打ちかけを読む。click より先に親へ値が届く
  useEffect(() => {
    const onPress = (e: Event) => {
      const el = box.current;
      const n = e.target as Node;
      if (!el || propsRef.current.disabled || propsRef.current.readOnly) return;
      if (el.contains(n) || floating.current?.contains(n) || !el.contains(document.activeElement)) return;
      readAllRef.current();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  }, []);

  const selectedOf = (): string => {
    const p = partsRef.current;
    return kind === 'range' ? (p.a || p.b || '') : kind === 'month' ? (p.mo ?? '') : (p.d ?? '');
  };

  const openPanel = (k: PartKey, focusGrid: boolean) => {
    if (disabled || readOnly || loading || panelRef.current) return;
    const today = jstToday();
    const narrow = window.innerWidth < 640;
    const selected = selectedOf();
    const { y, m } = initialPanelMonth({ selected, isRange: kind === 'range', narrow, today, min, max });
    const empty = !selected;
    setPanel({
      view: kind === 'month' ? 'month' : birth && empty ? 'year' : 'day',
      y, m,
      yearPage: birth && empty ? birthYearPage(today) : yearPageStart(y),
      pick: k === 'b' ? 'to' : 'from',
      hover: '',
      narrow,
      today,
    });
    if (focusGrid) pendingFocus.current = '*';
  };

  const firstInput = () => inputs.current[keys[0]!] ?? null;
  const refocus = (k?: PartKey) => (k ? inputs.current[k] : firstInput())?.focus({ preventScroll: true });

  const pickDay = (day: string) => {
    setErr('');
    const P = panelRef.current;
    if (kind === 'range' && P) {
      const picked = rangeAfterPick({ from: partsRef.current.a ?? '', to: partsRef.current.b ?? '' }, P.pick, day);
      const next = { a: picked.range.from, b: picked.range.to };
      setParts(next);
      setTexts(textsOf(next));
      if (picked.next) {
        setPanel({ ...P, pick: picked.next, hover: '' });
        // 日歴の押下は光標を動かさない（onMouseDown）ので、光標が日歴の中＝鍵盤で選んだ人。そのまま矢印で終了日へ進ませる
        if (floating.current?.contains(document.activeElement)) pendingFocus.current = day;
        else refocus('b');
        return;
      }
      emitIfReady(next);
      closePanel();
      refocus('b');
      return;
    }
    if (kind === 'datetime') {
      commitPart('d', day, false);
      return;
    }
    commitPart('d', day, false);
    closePanel();
    refocus();
  };

  const pickMonth = (month: number) => {
    const P = panelRef.current;
    if (!P) return;
    if (kind === 'month') {
      setErr('');
      commitPart('mo', `${P.y}-${String(month).padStart(2, '0')}`, false);
      closePanel();
      refocus();
      return;
    }
    setPanel({ ...P, m: month, view: 'day' });
  };

  const pickYear = (year: number) => {
    const P = panelRef.current;
    if (P) setPanel({ ...P, y: year, view: 'month' });
  };

  const pickTime = (part: 'hour' | 'minute', value: number) => {
    const [h0, m0] = (partsRef.current.t || '00:00').split(':');
    const v = part === 'hour'
      ? `${String(value).padStart(2, '0')}:${m0}`
      : `${h0}:${String(value).padStart(2, '0')}`;
    setErr('');
    commitPart('t', v, false);
  };

  const navPanel = (dir: 1 | -1) => {
    const P = panelRef.current;
    if (!P) return;
    if (P.view === 'year') setPanel({ ...P, yearPage: P.yearPage + 12 * dir });
    else if (P.view === 'month') setPanel({ ...P, y: P.y + dir });
    else setPanel({ ...P, ...shiftMonth(P.y, P.m, dir) });
  };

  const titlePanel = () => {
    const P = panelRef.current;
    if (!P) return;
    if (P.view === 'day') setPanel({ ...P, view: 'month' });
    else if (P.view === 'month') setPanel({ ...P, view: 'year', yearPage: yearPageStart(P.y) });
  };

  const clearAll = () => {
    const next: Parts = {};
    for (const k of keys) next[k] = '';
    setParts(next);
    setTexts(textsOf(next));
    setErr('');
    emit(next);
    refocus();
    const P = panelRef.current;
    if (P) setPanel({ ...P, pick: 'from', hover: '' });
  };

  const revert = () => {
    const v = firedParts.current;
    setParts(v);
    setTexts(textsOf(v));
    setErr('');
  };

  const pickToday = () => {
    const P = panelRef.current;
    const today = jstToday();
    if (!P) return;
    const [y, m] = today.split('-').map(Number) as [number, number];
    if (kind === 'range') {
      panelRef.current = { ...P, y, m };
      setPanelState(panelRef.current);
    }
    pickDay(today);
  };

  const pickNow = () => {
    const P = panelRef.current;
    if (!P) return;
    const today = jstToday();
    const [y, m] = today.split('-').map(Number) as [number, number];
    const next = { d: today, t: nowTimeJst() };
    setErr('');
    setParts(next);
    setTexts(textsOf(next));
    emitIfReady(next);
    setPanel({ ...P, y, m, view: 'day' });
  };

  const onInputChange = (k: PartKey, raw: string) => {
    // 貼り付けた `2026-11-05T14:30` は日付と時刻へ分けて受ける
    const whole = kind === 'datetime' && k === 'd' ? /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(raw.trim()) : null;
    if (whole) {
      const next = { d: whole[1]!, t: whole[2]! };
      setErr('');
      setParts(next);
      setTexts(textsOf(next));
      emitIfReady(next);
      return;
    }
    setTexts({ ...textsRef.current, [k]: raw });
    if (errRef.current) setErr('');
    const norm = normalizeDateText(raw);
    // 字を全部消した: 原生の欄と同じくその場で空を知らせる（保存の釦を鍵盤で押しても古い値が残らない）
    if (!norm) {
      if (!required && partsRef.current[k]) commitPart(k, '', false);
      return;
    }
    const parsed = parsePart(k, norm, jstToday());
    if (!parsed) return;
    const P = panelRef.current;
    if (P && k !== 't' && k !== 'mo') {
      const [y, m] = parsed.split('-').map(Number) as [number, number];
      const inView = kind === 'range' && !P.narrow && (() => {
        const c = y * 12 + m; const l = P.y * 12 + P.m; return c === l || c === l + 1;
      })();
      if (!inView) setPanel({ ...P, y, m, view: 'day' });
    }
    if (isCompletePart(k, norm)) {
      const bound = describeBound(k, parsed);
      if (bound) { setErr(bound); return; }
      commitPart(k, parsed, true);
    }
  };

  const stepPart = (k: PartKey, el: HTMLInputElement, dir: 1 | -1) => {
    const caret = el.selectionStart ?? 0;
    const today = jstToday();
    const text = textsRef.current[k] ?? '';
    const res = k === 't' ? stepTimeText(text, caret, dir, nowTimeJst())
      : k === 'mo' ? stepMonthText(text, caret, dir, today)
      : stepDayText(text, caret, dir, today);
    if (describeBound(k, res.value)) return;
    setErr('');
    commitPart(k, res.value, true);
    requestAnimationFrame(() => el.setSelectionRange(res.selection[0], res.selection[1]));
  };

  const onInputKeyDown = (k: PartKey, e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' && e.altKey) {
      e.preventDefault();
      if (panelRef.current) focusGrid();
      else openPanel(k, true);
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      stepPart(k, e.currentTarget, e.key === 'ArrowUp' ? 1 : -1);
      return;
    }
    if (e.key === 'Enter') {
      let msg = '';
      flushSync(() => { msg = readPart(k); });
      if (msg) { e.preventDefault(); e.stopPropagation(); setErr(msg); return; }
      if (kind === 'range' && !isComplete(partsRef.current)) {
        e.preventDefault(); e.stopPropagation();
        refocus(partsRef.current.a ? 'b' : 'a');
        return;
      }
      if (kind === 'datetime' && k === 'd' && !partsRef.current.t) {
        e.preventDefault(); e.stopPropagation();
        refocus('t');
        return;
      }
      if (panelRef.current) closePanel();
      setErr('');
      const onEnter = propsRef.current.onEnter;
      if (onEnter) { e.preventDefault(); e.stopPropagation(); onEnter(); }
      return;
    }
    if (e.key === 'Escape') {
      if (panelRef.current) {
        e.preventDefault(); e.stopPropagation();
        closePanel();
        return;
      }
      const dirty = keyOf(partsRef.current) !== keyOf(firedParts.current)
        || !!errRef.current
        || keys.some(p => (textsRef.current[p] ?? '') !== formatPart(p, partsRef.current[p]));
      if (dirty) { e.preventDefault(); e.stopPropagation(); revert(); }
      return;
    }
    if (e.key === 'Tab' && panelRef.current) {
      const i = keys.indexOf(k);
      const next = e.shiftKey ? i - 1 : i + 1;
      if (next < 0 || next >= keys.length) closePanel();
    }
  };

  const focusGrid = () => {
    const el = floating.current;
    const cell = el?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not(:disabled)')
      ?? el?.querySelector<HTMLButtonElement>('button[aria-current="date"]:not(:disabled)')
      ?? el?.querySelector<HTMLButtonElement>('button[data-day]:not(:disabled),button[data-month]:not(:disabled),button[data-year]:not(:disabled)');
    if (cell) { cell.tabIndex = 0; cell.focus({ preventScroll: true }); }
  };

  const focusDay = (day: string) => {
    const c = floating.current?.querySelector<HTMLButtonElement>(`button[data-day="${day}"]`);
    if (c && !c.disabled) { c.tabIndex = 0; c.focus({ preventScroll: true }); }
  };

  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      closePanel();
      refocus();
      return;
    }
    if (!/^(Arrow|Page)/.test(e.key)) return;
    e.preventDefault();
    const f = document.activeElement as HTMLElement | null;
    const P = panelRef.current;
    if (!f || !P) return;
    const day = f.dataset.day;
    if (day) {
      const [y, m, d] = day.split('-').map(Number) as [number, number, number];
      let target: string;
      if (e.key.startsWith('Page')) {
        const n = shiftMonth(y, m, e.key === 'PageUp' ? -1 : 1);
        target = isoDay(n.y, n.m, Math.min(d, new Date(n.y, n.m, 0).getDate()));
      } else {
        const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[e.key] ?? 0;
        const dt = new Date(y, m - 1, d + step);
        target = isoDay(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
      }
      if ((max && target > max) || (min && target < min)) return;
      if (floating.current?.querySelector(`button[data-day="${target}"]`)) { focusDay(target); return; }
      const [ty, tm] = target.split('-').map(Number) as [number, number];
      // 2 か月並びで右へ出たら 1 か月だけ送る。左へ出たらその月を左に
      const twoMonths = kind === 'range' && !P.narrow;
      const n = twoMonths && target > day ? shiftMonth(P.y, P.m, 1) : { y: ty, m: tm };
      pendingFocus.current = target;
      setPanel({ ...P, y: n.y, m: n.m });
      return;
    }
    const cells = Array.from(floating.current?.querySelectorAll<HTMLButtonElement>('button[data-month]:not(:disabled),button[data-year]:not(:disabled)') ?? []);
    const i = cells.indexOf(f as HTMLButtonElement);
    if (i < 0) return;
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 } as Record<string, number>)[e.key] ?? 0;
    const n = cells[i + step];
    if (n) { n.tabIndex = 0; n.focus({ preventScroll: true }); }
  };

  // 日歴を描いた後: 置き場所を測る・鍵盤で入った光標を戻す
  const panelOpen = !!panel;
  const place = useCallback(() => {
    const el = floating.current;
    const anchor = box.current;
    if (!el || !anchor) return;
    const vv = window.visualViewport;
    const prevMax = el.style.maxHeight;
    el.style.maxHeight = '';
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    el.style.maxHeight = prevMax;
    setPlacement(placeFloating(anchor.getBoundingClientRect(), size, {
      width: document.documentElement.clientWidth,
      height: vv ? vv.height : window.innerHeight,
    }));
  }, []);
  useLayoutEffect(() => { if (panelOpen) place(); }, [panelOpen, place]);
  useLayoutEffect(() => {
    // 置き場所が決まるまでは visibility:hidden。実機は隠れた要素へ focus できず黙って失敗する（jsdom は通す）
    if (!pendingFocus.current || !panelOpen || !placement) return;
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === '*') focusGrid();
    else focusDay(target);
  });

  useEffect(() => {
    if (!panelOpen) return;
    const anchor = box.current;
    let mark = anchor?.getBoundingClientRect();
    let lastWidth = window.innerWidth;
    const onDown = (e: Event) => {
      const n = e.target as Node;
      if (floating.current?.contains(n) || anchor?.contains(n)) return;
      closePanel('leave');
    };
    // 枠が本当に動いたときだけ閉じる（滚动の事件は 1 拍遅れて来るので、滚動し終えてすぐ開いた直後に閉じないように）
    const onScroll = (e: Event) => {
      const n = e.target;
      if (n instanceof Node && floating.current?.contains(n)) return;
      const r = anchor?.getBoundingClientRect();
      if (r && mark && (Math.abs(r.left - mark.left) > 1 || Math.abs(r.top - mark.top) > 1)) closePanel('leave');
    };
    const onResize = () => {
      if (window.innerWidth !== lastWidth) { lastWidth = window.innerWidth; closePanel(); return; }
      mark = anchor?.getBoundingClientRect();
      place();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, [panelOpen, place, closePanel]);

  // 誤りの小札: 日歴が開いている間は日歴の脚に書くので出さない
  const tipVisible = !!err && !panel;
  useLayoutEffect(() => {
    if (!tipVisible) return;
    const update = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const vh = window.innerHeight;
      const off = r.bottom < 0 || r.top > vh;
      const flip = r.bottom + 40 > vh;
      setTipStyle({
        left: Math.max(8, Math.min(r.left, document.documentElement.clientWidth - 328)),
        ...(flip ? { bottom: vh - r.top + 4 } : { top: r.bottom + 4 }),
        visibility: off ? 'hidden' : 'visible',
      });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [tipVisible]);

  // 打ち間違いのまま表単を送らせない（原生の date 欄は不正な字を持てなかった）
  useEffect(() => {
    for (const k of keys) inputs.current[k]?.setCustomValidity(err);
  }, [err, keys]);

  const hasValue = keys.some(k => !!texts[k]);
  const invalid = !!err || !!parentInvalid;
  const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

  const boxClass = twMerge(
    'relative inline-flex max-w-full items-center gap-px border bg-surface-card align-top text-content transition-colors',
    SIZE_CLASS[size],
    full ? 'w-full' : widthClass(kind, size),
    disabled ? 'cursor-not-allowed border-line bg-surface-alt opacity-50'
      : invalid ? 'border-red-500 focus-within:ring-2 focus-within:ring-red-500/30'
      : panel ? 'border-blue-500 ring-2 ring-blue-500/30'
      : readOnly ? 'border-line' : 'border-line hover:border-blue-500/60 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30',
    className,
  );

  if (loading) {
    return (
      <div className={boxClass} aria-busy="true" title={title}>
        <span className="h-3 w-[70%] animate-pulse rounded bg-surface-skeleton motion-reduce:animate-none" />
      </div>
    );
  }

  const placeholder = (k: PartKey) => (k === 'mo' ? 'yyyy/mm' : k === 't' ? 'hh:mm' : 'yyyy/mm/dd');
  const labelFor = (k: PartKey) => {
    if (props.kind === 'range') {
      return k === 'a' ? (props.ariaLabelFrom ?? ariaLabel) : (props.ariaLabelTo ?? ariaLabel);
    }
    return ariaLabel;
  };
  const testIdFor = (k: PartKey) => {
    if (props.kind === 'range') return k === 'a' ? props.testIdFrom : props.testIdTo;
    return k === 't' ? undefined : props.testId;
  };
  const idFor = (k: PartKey) => {
    if (props.kind === 'range') return k === 'a' ? id : props.idTo;
    return k === 't' ? undefined : id;
  };

  const inputEl = (k: PartKey) => (
    <input
      key={k}
      ref={el => { inputs.current[k] = el; }}
      id={idFor(k)}
      type="text"
      data-testid={testIdFor(k)}
      data-date-part={k}
      autoComplete="off"
      spellCheck={false}
      inputMode={coarse ? 'none' : undefined}
      placeholder={placeholder(k)}
      value={texts[k] ?? ''}
      disabled={disabled}
      readOnly={readOnly}
      required={required}
      aria-label={k === 't' && ariaLabel ? `${ariaLabel} ${t('dateField.time')}` : labelFor(k)}
      aria-invalid={invalid || undefined}
      aria-describedby={ariaDescribedBy}
      aria-haspopup={readOnly ? undefined : 'dialog'}
      aria-expanded={readOnly ? undefined : !!panel}
      onChange={e => onInputChange(k, e.target.value)}
      onClick={() => {
        const P = panelRef.current;
        if (P) {
          if (kind === 'range') {
            const pick = k === 'b' ? 'to' : 'from';
            if (P.pick !== pick) setPanel({ ...P, pick });
          }
          return;
        }
        openPanel(k, false);
      }}
      onFocus={() => {
        const P = panelRef.current;
        if (P && kind === 'range') {
          const pick = k === 'b' ? 'to' : 'from';
          if (P.pick !== pick) setPanel({ ...P, pick });
        }
      }}
      onKeyDown={e => onInputKeyDown(k, e)}
      className={`h-full min-w-0 border-0 bg-transparent p-0 tabular-nums outline-none placeholder:text-content-tertiary ${k === 't' ? 'ml-1.5 w-[46px] flex-none max-md:w-14' : k === 'a' || k === 'b' ? 'w-0 flex-1 text-center max-md:w-[98px]' : 'w-0 flex-1 max-md:w-[98px]'} ${disabled || readOnly ? 'cursor-not-allowed' : ''}`}
    />
  );

  const rangeValue: RangeValue | undefined = kind === 'range' && panel
    ? { from: parts.a ?? '', to: parts.b ?? '' } : undefined;
  const selectedDay = kind === 'range' ? parts.a || parts.b : kind === 'month' ? '' : parts.d;
  const hint = err
    || (kind === 'range' && panel ? t(panel.pick === 'from' ? 'dateField.pickFrom' : 'dateField.pickTo') : '')
    || (kind === 'datetime' && parts.d && !parts.t ? t('dateField.pickTime') : '')
    || (min || max ? t('dateField.allowed', { r: `${min ? formatPart(kind === 'month' ? 'mo' : 'd', min.slice(0, kind === 'month' ? 7 : 10)) : ''} 〜 ${max ? formatPart(kind === 'month' ? 'mo' : 'd', max.slice(0, kind === 'month' ? 7 : 10)) : ''}`.trim() }) : '');

  const timeValue = kind === 'datetime'
    ? (parts.t ? { hour: Number(parts.t.slice(0, 2)), minute: Number(parts.t.slice(3)) } : null)
    : undefined;

  const twoMonths = kind === 'range' && !!panel && !panel.narrow;
  const floatWidth = twoMonths ? 'w-[548px]' : kind === 'datetime' ? 'w-[372px]' : 'w-[272px]';

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- 余白の押下と離れたことを知るだけ（鍵盤は中の入力欄が持つ）
    <div
      ref={box}
      className={boxClass}
      title={title}
      onClick={e => {
        // 枠の余白を押しても入力欄を押したのと同じ（問答卡③「点了就弹」）
        if (e.target !== e.currentTarget || disabled || readOnly) return;
        firstInput()?.focus({ preventScroll: true });
        openPanel(keys[0]!, false);
      }}
      onBlur={e => {
        const to = e.relatedTarget as Node | null;
        if (to && (box.current?.contains(to) || floating.current?.contains(to))) {
          // 枠の中で隣の欄へ移った: いまの欄を確定する。溜めたまま離れると、開始の確定が終了の打ちかけを上書きする
          const from = (e.target as HTMLElement).dataset.datePart as PartKey | undefined;
          if (from && to instanceof HTMLInputElement && to.dataset.datePart && to !== e.target) setErr(readPart(from));
          return;
        }
        leaveCheck();
      }}
    >
      {inputEl(keys[0]!)}
      {kind === 'range' && <span className="flex-none px-[3px] text-content-tertiary">〜</span>}
      {keys[1] ? inputEl(keys[1]) : null}
      {!readOnly && !disabled && (
        <>
          {!required && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('dateField.clearAria')}
              data-testid="date-field-clear"
              onMouseDown={e => e.preventDefault()}
              onClick={clearAll}
              className={`h-5 w-5 flex-none rounded-full p-0 text-sm leading-none text-content-tertiary hover:bg-surface-hover hover:text-content max-md:h-8 max-md:w-8 ${hasValue ? 'visible' : 'invisible'}`}
            >
              ×
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('dateField.open')}
            data-testid="date-field-open"
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              if (panelRef.current) { closePanel(); return; }
              const active = keys.find(k => inputs.current[k] === document.activeElement) ?? keys[0]!;
              inputs.current[active]?.focus({ preventScroll: true });
              openPanel(active, false);
            }}
            className={`flex flex-none items-center justify-center rounded-md p-0 text-content-secondary hover:bg-surface-hover hover:text-content ${size === 's' ? 'h-[22px] w-[22px]' : 'h-[26px] w-[26px]'} max-md:h-8 max-md:w-8`}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
              <path d="M3 8.5h14M7 2.5v3.5M13 2.5v3.5" />
            </svg>
          </button>
        </>
      )}
      {tipVisible && createPortal(
        <div role="alert" data-testid="date-field-error" style={{ position: 'fixed', ...tipStyle }}
          className="z-[72] max-w-[min(320px,calc(100vw-16px))] rounded-lg border border-red-500/40 bg-surface-card px-2.5 py-1 text-xs leading-snug text-red-600 shadow-lg dark:text-red-400">
          {err}
        </div>,
        document.body,
      )}
      {panel && createPortal(
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 鍵盤は日歴全体で受ける
        <div
          ref={floating}
          role="dialog"
          aria-label={ariaLabel ?? t('dateField.open')}
          data-testid="date-panel"
          style={{
            position: 'fixed',
            left: placement?.left ?? 0,
            top: placement?.top ?? 0,
            visibility: placement ? 'visible' : 'hidden',
            ...(placement?.maxHeight ? { maxHeight: placement.maxHeight, overflowY: 'auto' } : {}),
          }}
          onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}
          onClick={e => e.stopPropagation()}
          onKeyDown={onPanelKeyDown}
          onMouseLeave={() => { if (panelRef.current?.hover) setPanel({ ...panelRef.current, hover: '' }); }}
          className={`z-[10001] max-w-[calc(100vw-16px)] rounded-xl border border-line bg-surface-card p-2.5 text-sm leading-snug text-content shadow-lg ${floatWidth}`}
        >
          <DatePanel
            today={panel.today}
            view={panel.view}
            y={panel.y}
            m={panel.m}
            yearPage={panel.yearPage}
            twoMonths={twoMonths}
            min={min}
            max={max}
            selected={selectedDay ?? undefined}
            range={rangeValue}
            hover={panel.hover}
            selectedMonth={kind === 'month' ? parts.mo : (selectedDay ?? '').slice(0, 7)}
            selectedYear={selectedDay ? Number(selectedDay.slice(0, 4)) : null}
            hint={hint}
            hintIsError={!!err}
            showToday={kind === 'day' || kind === 'range'}
            showNow={kind === 'datetime'}
            showClear={!required}
            time={timeValue}
            onPickTime={kind === 'datetime' ? pickTime : undefined}
            onPickDay={pickDay}
            onPickMonth={pickMonth}
            onPickYear={pickYear}
            onNav={navPanel}
            onTitle={titlePanel}
            onToday={kind === 'range' ? pickToday : () => pickDay(jstToday())}
            onNow={pickNow}
            onClear={clearAll}
            onHover={day => {
              const P = panelRef.current;
              if (P && kind === 'range' && parts.a && !parts.b && P.hover !== day) setPanel({ ...P, hover: day });
            }}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}

