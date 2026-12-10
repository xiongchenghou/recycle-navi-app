import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { closeCounterIpad, getCounterDetailConfirmation, getCounterDetailConfirmationSignature, reshowCounterIpad,
  type CounterDetailConfirmation, type CounterSession } from '../../api/counter';
import { useI18n } from '../../i18n/useI18n';
import { confirmBarState, confirmChipFace, confirmClock, ipadSlotState, slotClock } from '../../utils/counterSaleConfirm';

const POLL_MS = 3000;

/**
 * 「お客様確認：済 10:12 ／ iPad 表示中」と「iPad を閉じる」（大王 2026-10-06 Q-20260926-05）。
 * 🔴 表示だけ。印刷・出納帳へ記入は、確認が未でも・iPad が応答しなくても止めない（赤も出さない）。
 * 確認後の iPad は、ここの「閉じる」か、印刷結果の「印刷成功」（大王 2026-10-08）を押すまで客の前に明細を出し続ける（記入・無操作では閉じない）。
 * 閉じるは 2 段で聞く（alert / confirm は焦点を奪う・取消と同じ作法）。
 *
 * 🔴 `chipHost` を渡すと、確認の小札（未確認／確認・署名済 10:12＋署名の縮小図／OCR 表示中）を<b>客名の行</b>へも出す
 * （大王 2026-10-14・RULINGS 92 ③「司机签字后 PC 没反应」—— 帯は「更多 ▾」の中で見えなかった）。
 * 読み直しはこの部品の 1 本だけ（小札のために 2 本目を走らせない）。閉じる釦は「更多」に残す。印刷後も消さない。
 *
 * 🔴 裁定 253〔仮番〕（大王 2026-11-10・D 草稿 FrWUjRy5PBLEERgrViShpr）: 印刷を出したら 30 秒で iPad は歓迎頁へ戻る。
 * 客名の行に<b>64×20 の枠</b>を 1 つ置き、中身だけ替える（青い点／秒読み／「再表示」／「接客中」）—— 枠の大きさは変えない（111）。
 * 案内と失敗は枠の下に浮かせる（行を押し広げない）。再表示は確認なしの 1 押し・失敗しても印刷や記入を止めない。
 * 買取は小札を出さないが、枠だけは同じ場所へ出す。
 */
export default function CounterIpadConfirmBar({ sessionId, session, onClosed, chipHost }: {
  sessionId: string;
  session: CounterSession | null;
  onClosed?: () => void;
  /** 客名の行の差し込み口（PC の区のときだけ）。undefined/null なら小札は出さない */
  chipHost?: HTMLElement | null;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<CounterDetailConfirmation | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  /* 署名画像の控え。🔴 鍵は「受付 id ＋ 確認した時刻」（A の査読 #594 P1）——
     客が確認し直して署名し直すと confirmedAt が進むので、古い画像を出し続けない */
  const [signature, setSignature] = useState<{ key: string; src: string } | null>(null);
  /* 🔴 署名の窓を開いている<b>鍵</b>（開いていなければ null）。開閉の真偽ではなく鍵で持つ ——
     確認し直しで鍵が替われば、窓は「別の鍵のもの」になって自然に閉じる（effect で事後に畳まない）。
     以前は鍵の変化を effect で拾って閉じており、反映と同じ瞬間に押した「署名を見る」を、その effect が
     直後に畳んでしまう競合があった（CI の負荷で赤くなった #604・#612）。 */
  const [signatureOpenKey, setSignatureOpenKey] = useState<string | null>(null);
  /** 小札の縮小図を拡大している鍵（確認し直しで鍵が替われば自然に閉じる・上と同じ作法） */
  const [zoomKey, setZoomKey] = useState<string | null>(null);
  /* 閉じるまでの残り。後端の「あと何ミリ秒」を受け取った時刻と一緒に持ち、1 秒ごとに自分で減らす（3 秒おきの読み直しを待たない） */
  const [fetchedAt, setFetchedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [reshowing, setReshowing] = useState(false);
  /** 枠の下に浮かせる一行（busy＝接客中の案内・failed＝送れなかった） */
  const [hint, setHint] = useState<'busy' | 'failed' | null>(null);
  const chipFetched = useRef<string | null>(null);
  const alive = useRef(true);
  /* 🔴 応答が落ちる前に「まだ同じ受付か」を見る（A の査読 #594 P1）。
     s1 の画像が在途のうちに s2 へ替わると、遅着した s1 の画像／状態が s2 の帯に載る */
  const current = useRef(sessionId);
  current.current = sessionId;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const relevant = Boolean(session?.details?.rev) && session?.id === sessionId;
  const load = useCallback(async () => {
    const asked = sessionId;
    try {
      const v = await getCounterDetailConfirmation(asked);
      if (alive.current && current.current === asked) { const at = Date.now(); setFetchedAt(at); setNow(at); setView(v); }
      return v;
    } catch { return undefined; /* 読めなかっただけ。前の表示のまま（消すと閉じる口まで消える） */ }
  }, [sessionId]);

  useEffect(() => {
    setView(null); setAsking(false); setFailed(false); setSignature(null); setSignatureOpenKey(null); setZoomKey(null);
    setHint(null); setReshowing(false);
  }, [sessionId]);
  const counting = view?.ipadShowing === true && view.autoCloseInMs != null;
  useEffect(() => {
    if (!counting) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [counting]);
  // 「接客中」の案内は 4 秒で消える（失敗の一行は次に押すまで残す）
  useEffect(() => {
    if (hint !== 'busy') return;
    const id = setTimeout(() => setHint(h => (h === 'busy' ? null : h)), 4000);
    return () => clearTimeout(id);
  }, [hint]);
  useEffect(() => {
    if (!relevant) return;
    void load();
    const id = setInterval(() => { void load(); }, POLL_MS);
    return () => clearInterval(id);
  }, [relevant, load]);

  const state = confirmBarState(session, view);
  // 閉じた後（印刷後）も小札で署名を見せるので、鍵は showing／closed の両方で持つ
  const signatureKey = state.kind === 'showing' || state.kind === 'closed' ? `${sessionId}:${state.confirmedAt}` : null;
  const shownSignature = signature && signature.key === signatureKey ? signature.src : null;
  // 確認し直し（鍵が替わった）で、開いていた旧い画像の窓は閉じた扱いになる —— 次の「署名を見る」が新しい画像を取る
  const signatureOpen = signatureKey !== null && signatureOpenKey === signatureKey;
  const face = confirmChipFace(state);
  // 小札は販売だけ（買取は署名が明細より前で、受付条に署名の小図が既に在る）
  const chipOn = Boolean(chipHost) && session?.mode === 'SALE';
  const chipWantsSignature = chipOn && face?.signed === true && signatureKey !== null;
  // 小札の縮小図は自動で 1 回だけ取る（鍵ごと）。遅着は鍵が合わなければ出ない（下の toggleSignature と同じ）
  useEffect(() => {
    if (!chipWantsSignature || !signatureKey || shownSignature || chipFetched.current === signatureKey) return;
    chipFetched.current = signatureKey;
    const asked = sessionId, key = signatureKey;
    getCounterDetailConfirmationSignature(asked)
      .then(src => { if (alive.current) setSignature(prev => (prev?.key === key ? prev : { key, src })); })
      .catch(() => { if (chipFetched.current === key) chipFetched.current = null; });
  }, [chipWantsSignature, signatureKey, shownSignature, sessionId]);
  const msLeft = counting && view?.autoCloseInMs != null ? Math.max(0, view.autoCloseInMs - Math.max(0, now - fetchedAt)) : null;
  const slot = ipadSlotState(state, view, msLeft);
  if (state.kind === 'hidden' || session?.id !== sessionId) return null;
  const reshow = async () => {
    if (reshowing) return;
    const asked = sessionId;
    setReshowing(true); setHint(null);
    try {
      await reshowCounterIpad(asked);
      await load();
      onClosed?.();
    } catch {
      // 押した間に次のお客様が来ていたら「接客中」へ替わる（読み直しが言う）。それ以外は失敗の一行
      const v = await load();
      if (alive.current && current.current === asked) setHint(v?.ipadBusy ? 'busy' : 'failed');
    }
    if (alive.current) setReshowing(false);
  };
  /* 64×20 の枠。確認が在る間はずっと同じ大きさで居る（中身が空でも）—— 状態が替わっても隣を 1px も動かさない。
     印刷済みの伝票は客の欄ごと pointer-events-none なので、ここで戻す（「再表示」は印刷の後にしか出ない） */
  const slotBox = (state.kind === 'showing' || state.kind === 'closed') ? (
    <span className="pointer-events-auto relative inline-flex h-5 w-16 shrink-0 items-center justify-center gap-1" data-testid="counter-ipad-slot" data-state={slot.kind}>
      {(slot.kind === 'showing' || slot.kind === 'countdown') && (
        <span role="img"
              aria-label={slot.kind === 'countdown' ? t('counter.confirm.slotCountdown', { n: slot.seconds }) : t('counter.confirm.chipShowing')}
              title={slot.kind === 'countdown' ? t('counter.confirm.slotCountdown', { n: slot.seconds }) : t('counter.confirm.chipShowing')}
              className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#0071e3]" data-testid="counter-confirm-chip-showing" />
      )}
      {slot.kind === 'countdown' && (
        <span title={t('counter.confirm.slotCountdown', { n: slot.seconds })} className="text-[12px] font-bold leading-5 tabular-nums text-[#0071e3]"
              data-testid="counter-ipad-slot-clock">{slotClock(slot.seconds)}</span>
      )}
      {slot.kind === 'reshow' && (
        <button type="button" disabled={reshowing} onClick={() => void reshow()} title={t('counter.confirm.reshowTitle')}
                className="h-5 w-full rounded border border-[#0071e3] bg-white text-[12px] font-bold leading-none text-[#0071e3] disabled:opacity-50 dark:bg-transparent"
                data-testid="counter-ipad-slot-reshow">{t('counter.confirm.reshow')}</button>
      )}
      {slot.kind === 'busy' && (
        <button type="button" onClick={() => setHint('busy')} aria-disabled="true" title={t('counter.confirm.busyHint')}
                className="h-5 w-full rounded border border-line bg-surface-secondary text-[12px] font-bold leading-none text-content-secondary"
                data-testid="counter-ipad-slot-busy">{t('counter.confirm.busy')}</button>
      )}
      {hint === 'busy' && slot.kind === 'busy' && (
        <span role="status" className="absolute right-0 top-full z-50 mt-1 whitespace-nowrap rounded border border-line bg-white px-2 py-1 text-[12px] text-content shadow-lg dark:bg-neutral-900"
              data-testid="counter-ipad-slot-busy-hint">{t('counter.confirm.busyHint')}</span>
      )}
      {hint === 'failed' && (slot.kind === 'reshow' || slot.kind === 'busy') && (
        <span role="alert" className="absolute right-0 top-full z-50 mt-1 whitespace-nowrap rounded border border-red-300 bg-white px-2 py-1 text-[12px] font-bold text-red-700 shadow-lg dark:bg-neutral-900 dark:text-red-300"
              data-testid="counter-ipad-slot-failed">{t('counter.confirm.reshowFailed')}</span>
      )}
    </span>
  ) : null;
  const zoomOpen = signatureKey !== null && zoomKey === signatureKey && Boolean(shownSignature);
  const chip = face && chipOn && chipHost ? createPortal(
    // 🔴 縮んでよいのは小札の文字だけ（見出し・発票の札は縮めない）。「OCR 表示中」は点＋title —— 文字のままだと 1920 幅で
    //    客名の入力欄の右端を 20px 越えた（大王 10-10「不要超过客户名输入框的右边」・A 実測 2026-10-14）
    <span className="relative ml-1 inline-flex min-w-0 items-center gap-1 whitespace-nowrap" data-testid="counter-confirm-chip" data-tone={face.tone}>
      <span title={t(face.textKey, { time: face.time ?? '' })} className={`block min-w-0 truncate rounded px-1.5 py-0.5 text-[13px] font-bold leading-4 ${face.tone === 'done'
        ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
        : 'bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'}`} data-testid="counter-confirm-chip-text">
        {t(face.textKey, { time: face.time ?? '' })}
      </span>
      {face.signed && shownSignature && (
        <button type="button" onClick={() => setZoomKey(k => (k === signatureKey ? null : signatureKey))}
                className="pointer-events-auto inline-flex h-5 shrink-0 items-center rounded border border-line bg-white px-0.5"
                title={t('counter.confirm.signatureZoom')} aria-expanded={zoomOpen} data-testid="counter-confirm-chip-signature">
          <img src={shownSignature} alt={t('counter.confirm.signatureAlt')} className="h-full w-auto max-w-[56px] object-contain" />
        </button>
      )}
      {slotBox}
      {zoomOpen && shownSignature && (
        // 拡大は縮小図をもう一度押すと閉じる（拡大図は押しても何もしない・下の入力欄を覆う間も光標は奪わない）
        <img src={shownSignature} alt={t('counter.confirm.signatureAlt')}
             className="pointer-events-none absolute left-0 top-full z-50 mt-1 h-40 w-auto max-w-[24rem] rounded border border-line bg-white shadow-lg"
             data-testid="counter-confirm-chip-zoom" />
      )}
    </span>, chipHost)
    // 買取は小札を出さない（署名は受付条に在る）。枠だけ同じ行へ
    : chipHost && slotBox ? createPortal(<span className="ml-1 inline-flex items-center" data-testid="counter-ipad-slot-host">{slotBox}</span>, chipHost) : null;

  const close = async () => {
    setBusy(true); setFailed(false);
    try {
      await closeCounterIpad(sessionId);
      setAsking(false);
      await load();
      onClosed?.();
    } catch { setFailed(true); }
    if (alive.current) setBusy(false);
  };
  const toggleSignature = async () => {
    if (signatureOpen) { setSignatureOpenKey(null); return; }
    if (!signatureKey) return;
    setSignatureOpenKey(signatureKey);
    if (shownSignature) return;
    const asked = sessionId, key = signatureKey;
    try {
      const src = await getCounterDetailConfirmationSignature(asked);
      // 遅着しても鍵（受付 id ＋ 確認時刻）が合わなければ出ない —— 受付 id の比較はこの鍵に含まれている
      if (alive.current) setSignature({ key, src });
    } catch { if (alive.current && current.current === asked) setSignatureOpenKey(k => (k === key ? null : k)); }
  };

  return (<>
    {chip}
    <span className="flex flex-wrap items-center gap-2" data-testid="counter-confirm-bar" data-state={state.kind}>
      {state.kind === 'pending' && (
        <span className="rounded bg-amber-100 px-2 py-1 font-bold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
              data-testid="counter-confirm-pending">{t('counter.confirm.pending')}</span>
      )}
      {(state.kind === 'showing' || state.kind === 'closed') && (
        <span className="rounded bg-emerald-100 px-2 py-1 font-bold text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
              data-testid="counter-confirm-done">{t('counter.confirm.done', { time: confirmClock(state.confirmedAt) })}</span>
      )}
      {state.kind === 'showing' && <span className="text-content-secondary" data-testid="counter-confirm-showing">{t('counter.confirm.showing')}</span>}
      {state.kind === 'closed' && <span className="text-content-secondary" data-testid="counter-confirm-closed">{t('counter.confirm.closedState')}</span>}
      {state.kind === 'showing' && state.hasSignature && (
        <button type="button" onClick={() => void toggleSignature()} className="rounded border border-line px-3 py-1 max-md:min-h-touch"
                data-testid="counter-confirm-signature-toggle">
          {t(signatureOpen ? 'counter.confirm.hideSignature' : 'counter.confirm.viewSignature')}
        </button>
      )}
      {signatureOpen && shownSignature && (
        <img src={shownSignature} alt={t('counter.confirm.signatureAlt')} className="block h-16 rounded border border-line bg-white"
             data-testid="counter-confirm-signature" />
      )}
      {state.kind === 'showing' && !asking && (
        <button type="button" disabled={busy} onClick={() => setAsking(true)}
                className="rounded border border-line px-3 py-1 font-bold max-md:min-h-touch disabled:opacity-50"
                data-testid="counter-confirm-close">{t('counter.confirm.close')}</button>
      )}
      {state.kind === 'showing' && asking && (
        <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t('counter.confirm.closeAsk')} data-testid="counter-confirm-close-ask">
          <span className="text-sm text-content-secondary"><b>{t('counter.confirm.closeAsk')}</b> {t('counter.confirm.closeBody')}</span>
          <button type="button" disabled={busy} onClick={() => void close()}
                  className="rounded bg-red-600 px-3 py-1 font-bold text-white max-md:min-h-touch disabled:opacity-50"
                  data-testid="counter-confirm-close-yes">{t('counter.confirm.closeYes')}</button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)}
                  className="rounded border border-line px-3 py-1 max-md:min-h-touch"
                  data-testid="counter-confirm-close-no">{t('counter.confirm.closeNo')}</button>
        </span>
      )}
      {(slot.kind === 'reshow' || slot.kind === 'busy') && (
        <button type="button" disabled={reshowing || slot.kind === 'busy'} onClick={() => void reshow()}
                title={t(slot.kind === 'busy' ? 'counter.confirm.busyHint' : 'counter.confirm.reshowTitle')}
                className="rounded border border-line px-3 py-1 font-bold max-md:min-h-touch disabled:opacity-50"
                data-testid="counter-confirm-reshow">{t('counter.confirm.reshowEntry')}</button>
      )}
      {failed && <span data-no-jump="tail" role="alert" className="text-sm text-red-700 dark:text-red-300" data-testid="counter-confirm-close-failed">{t('counter.confirm.closeFailed')}</span>}
    </span>
  </>);
}
