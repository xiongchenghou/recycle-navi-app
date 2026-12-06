import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { recognizeHandwrittenName } from '../../api/counterHandwriting';
import { useI18n } from '../../i18n/useI18n';
import { HANDWRITING_HEIGHT, HANDWRITING_WIDTH, handwritingPoint, paintHandwriting, paintHandwritingTail } from '../../utils/handwritingCanvas';
import type { HandwritingStroke } from '../../utils/handwritingCanvas';
import { blockSystemTouchHandling, coalescedSamples } from '../../utils/inkStroke';
import { useScreenRecordingPause } from '../../utils/counterScreenPause';

export interface NameHandwritingEditorProps {
  currentName: string;
  sessionId: string;
  onAdopt: (name: string) => void;
  onBack: () => void;
}

/**
 * 氏名の整屏修正（大王 2026-10-16 草稿 v2 点頭）。
 *
 * <p>🔴 <b>キーボードが主</b>。開いた瞬間に読み取った氏名を入れた入力欄へ焦点を当て、
 * iPad の日本語かなキーボードをそのまま出す（客は違う字だけ直す）。
 * 手書きは「手で書く」を押したときだけの予備。</p>
 *
 * <p>⚠️ 網頁は OS の入力法を選べない（`lang` も `inputmode` も効かない）。出るのは
 * 端末で最後に使ったキーボード —— 店の OCR 端末は 設定→一般→キーボード で
 * 「日本語‐かな」を先頭に置く運用で揃える。画面は 🌐 で切り替えられることだけ言う。</p>
 */
export function NameHandwritingEditor(props: NameHandwritingEditorProps) {
  // 書いている間は画面の録画を丸ごと止める（署名欄と同じ・D 2026-10-16）
  useScreenRecordingPause();
  return <NameHandwritingForm key={props.sessionId} {...props} />;
}

function NameHandwritingForm({ currentName, sessionId, onAdopt, onBack }: NameHandwritingEditorProps) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<HandwritingStroke[]>([]);
  const active = useRef<{ id: number; stroke: HandwritingStroke } | null>(null);
  const requestEpoch = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState(false);
  const [keyboard, setKeyboard] = useState(true);
  /** null＝客がまだ触っていない（表示中の氏名に追従する）。空文字は「わざと消した」 */
  const [edited, setEdited] = useState<string | null>(null);
  const draft = edited ?? currentName;
  const input = useRef<HTMLInputElement>(null);
  const detachTouch = useRef<(() => void) | null>(null);
  // 手書き欄が出るたびに描き直し、スクリブルに筆を渡さない（署名欄と同じ・`utils/inkStroke.ts`）
  const attachCanvas = useCallback((el: HTMLCanvasElement | null) => {
    detachTouch.current?.(); detachTouch.current = null;
    canvas.current = el;
    if (!el) return;
    paintHandwriting(el, strokes.current);
    detachTouch.current = blockSystemTouchHandling(el);
  }, []);

  useEffect(() => {
    if (canvas.current) paintHandwriting(canvas.current, strokes.current);
    const epoch = requestEpoch;
    const controller = abort;
    return () => { epoch.current++; controller.current?.abort(); };
  }, [sessionId]);

  const redraw = () => { if (canvas.current) paintHandwriting(canvas.current, active.current ? [...strokes.current, active.current.stroke] : strokes.current); };
  const invalidateResult = () => { setResult(''); setError(false); requestEpoch.current++; abort.current?.abort(); };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (busy || active.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault(); invalidateResult();
    active.current = { id: e.pointerId, stroke: [handwritingPoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())] };
    e.currentTarget.setPointerCapture?.(e.pointerId); redraw();
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!active.current || active.current.id !== e.pointerId) return;
    e.preventDefault();
    // 束ねられた点を全部拾う（Pencil は毎秒 240 点。最後の 1 点だけだと速い字が折れ線になる）
    const rect = e.currentTarget.getBoundingClientRect();
    const stroke = active.current.stroke, from = stroke.length;
    for (const s of coalescedSamples(e.nativeEvent)) stroke.push(handwritingPoint(s.clientX, s.clientY, rect));
    // 新しい区間だけ描き足す（全体の描き直しは押した時・離した時だけ）
    if (canvas.current) paintHandwritingTail(canvas.current, stroke, from);
  };
  const end = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!active.current || active.current.id !== e.pointerId) return;
    e.preventDefault(); strokes.current.push(active.current.stroke); active.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setCount(strokes.current.length); redraw();
  };
  const remove = (all: boolean) => {
    invalidateResult(); active.current = null;
    strokes.current = all ? [] : strokes.current.slice(0, -1);
    setCount(strokes.current.length); redraw();
  };
  const read = async () => {
    if (busy || active.current || !strokes.current.length || !canvas.current) return;
    const ticket = ++requestEpoch.current;
    const controller = new AbortController(); abort.current = controller;
    setBusy(true); setError(false); setResult('');
    try {
      const name = await recognizeHandwrittenName(sessionId, canvas.current.toDataURL('image/png'), controller.signal);
      if (ticket === requestEpoch.current) setResult(name);
    } catch {
      if (ticket === requestEpoch.current) setError(true);
    } finally {
      if (ticket === requestEpoch.current) { setBusy(false); abort.current = null; }
    }
  };
  const useKeyboard = () => {
    invalidateResult(); setBusy(false);
    setKeyboard(true);
  };
  /** 焦点が来たら字の最後へ（全選択にすると 1 字目で全部消える） */
  const caretToEnd = (el: HTMLInputElement) => { const n = el.value.length; try { el.setSelectionRange(n, n); } catch { /* 古い端末 */ } };
  const clearField = () => { setEdited(''); input.current?.focus(); };
  const back = () => { requestEpoch.current++; abort.current?.abort(); onBack(); };
  const button = 'min-h-12 rounded-xl border-2 border-slate-300 bg-white px-4 py-2 text-xl font-semibold text-slate-700 disabled:bg-slate-100 disabled:text-slate-500';

  const canAdopt = !busy && Boolean(keyboard ? draft.trim() : result);
  const adopt = () => { if (canAdopt) onAdopt(keyboard ? draft.trim() : result); };

  const originalLine = <p className="shrink-0 text-base text-slate-500" data-testid="handwriting-original">
    {t('counterTablet.handwriting.original')}：<span className="font-semibold text-slate-700">{currentName || '—'}</span>
  </p>;

  return <section className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto bg-white p-4 text-slate-900 sm:p-6"
    style={{ colorScheme: 'light', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }} data-testid="name-handwriting-editor">
    {/* 進む・戻るは<b>上</b>に置く —— 横置きでソフトキーボードが出ると下半分が隠れる */}
    <div className="flex shrink-0 items-center gap-3">
      <h2 className="min-w-0 flex-1 text-3xl font-bold">{t('counterTablet.handwriting.title')}</h2>
      <button type="button" className={button + ' w-40'} onClick={back} data-testid="handwriting-back">{t('counterTablet.handwriting.back')}</button>
      <button type="button" className="min-h-14 w-56 rounded-2xl bg-blue-600 px-4 text-2xl font-bold text-white disabled:bg-slate-200 disabled:text-slate-500"
        disabled={!canAdopt} onClick={adopt} data-testid="handwriting-adopt">{t('counterTablet.handwriting.adopt')}</button>
    </div>
    {keyboard ? <>
      <label htmlFor="handwriting-keyboard-input" className="-mb-1 shrink-0 text-lg font-semibold text-slate-600">{t('counterTablet.handwriting.name')}</label>
      <div className="relative shrink-0">
        <input ref={input} id="handwriting-keyboard-input" autoFocus value={draft} onChange={e => setEdited(e.target.value)} maxLength={100}
          onFocus={e => caretToEnd(e.currentTarget)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); adopt(); } }}
          lang="ja" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done"
          className="min-h-20 w-full rounded-2xl border-[3px] border-blue-600 bg-white py-3 pl-5 pr-20 text-4xl font-bold text-slate-900 outline-none ring-4 ring-blue-100"
          style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a', WebkitTextFillColor: '#0f172a', userSelect: 'text', WebkitUserSelect: 'text' }} data-testid="handwriting-keyboard-input" />
        {draft && <button type="button" onPointerDown={e => e.preventDefault()} onClick={clearField}
          aria-label={t('counterTablet.handwriting.clearField')}
          className="absolute right-3 top-1/2 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full bg-slate-400 text-2xl font-bold text-white"
          data-testid="handwriting-keyboard-clear">✕</button>}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <p className="min-w-0 flex-1 text-lg text-slate-600" data-testid="handwriting-keyboard-hint">{t('counterTablet.handwriting.keyboardHint')}</p>
        <button type="button" className={button} onClick={() => setKeyboard(false)} data-testid="handwriting-use-hand">{t('counterTablet.handwriting.useHand')}</button>
      </div>
      {originalLine}
    </> : <>
      {originalLine}
      <p className="text-lg text-slate-600">{t('counterTablet.handwriting.hint')}</p>
      <canvas ref={attachCanvas} width={HANDWRITING_WIDTH} height={HANDWRITING_HEIGHT}
        onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onContextMenu={e => e.preventDefault()}
        className="w-full shrink-0 rounded-2xl border-2 border-slate-400 bg-white"
        style={{ touchAction: 'none', WebkitTapHighlightColor: 'transparent', aspectRatio: `${HANDWRITING_WIDTH} / ${HANDWRITING_HEIGHT}`, height: 'auto' }}
        aria-label={t('counterTablet.handwriting.canvas')} data-testid="handwriting-canvas" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || !count} onClick={() => remove(false)} data-testid="handwriting-undo">{t('counterTablet.handwriting.undo')}</button>
        <button type="button" className={button} disabled={busy || !count} onClick={() => remove(true)} data-testid="handwriting-clear">{t('counterTablet.handwriting.clear')}</button>
        <button type="button" className={button + ' flex-1 border-blue-600 text-blue-700'} disabled={busy || !count} onClick={() => void read()} data-testid="handwriting-read">{t(busy ? 'counterTablet.handwriting.reading' : 'counterTablet.handwriting.read')}</button>
        <button type="button" className={button} onClick={useKeyboard} data-testid="handwriting-keyboard">{t('counterTablet.handwriting.handwrite')}</button>
      </div>
      {result && <div data-no-jump="tail" role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3" data-testid="handwriting-result">
        <p className="text-sm">{t('counterTablet.handwriting.preview')}</p><p className="break-words text-2xl font-semibold">{result}</p>
      </div>}
      {error && <p data-no-jump="tail" role="alert" className="text-lg text-red-700">{t('counterTablet.handwriting.failed')}</p>}
    </>}
  </section>;
}
