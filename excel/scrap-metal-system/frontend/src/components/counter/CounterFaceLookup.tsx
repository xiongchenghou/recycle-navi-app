import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { counterFaceApi, type CounterFaceSearchCard, type FaceLookupView } from '../../api/counterFace';
import type { PlateHistoryCar } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useFaceLookupEnabled } from '../../hooks/useFaceLookupEnabled';
import {
  faceLookupAfterChoice, faceLookupButton, faceLookupCardKey, faceLookupCards, faceLookupCars, faceLookupChosenShown, faceLookupCloseNow,
  faceLookupConfirmedCard, faceLookupLine, faceLookupPhotoCaption, faceLookupPollMs, faceLookupPress, faceLookupSubtitle, type FaceLookupTone,
} from '../../utils/counterFaceLookup';
import { cardNames, idLine, plateText, shortDay, similarityTone } from '../../utils/counterFaceSearchView';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';
import FloatingNotice from '../ui/FloatingNotice';
import { Button, Spinner } from '../ui';

const TONE: Record<FaceLookupTone, string> = {
  info: 'border-l-[#0071e3]',
  ok: 'border-l-green-600',
  warn: 'border-l-amber-500',
};

function FaceScanIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
      <circle cx="12" cy="10.5" r="3" />
      <path d="M7.6 17c1-1.7 2.5-2.5 4.4-2.5s3.4.8 4.4 2.5" />
    </svg>
  );
}

/**
 * 「顔で探す」（大王 2026-11-23・D 稿 PMLXkWKEqJ6rs4S9fTYt72）の PC 側。
 * 釦（開単の客人確認の区・上の 26px の行の右端）を押す → iPad が顔読み取りの頁になる → お客様が撮る →
 * 似ている方を 1〜3 人だけ浮かぶ窓に並べる。🔴 押した時だけ客を入れる・今日の車番は触らない。
 * 例外（大王 2026-12-04）: 1 人に絞れたときだけ iPad に名字を出し、お客様が「はい、私です」と答えたらその方を自動で選ぶ。
 * 「いまどこまで」の 1 行・候補の窓・選んだ後の 1 行はどれも浮かぶ知らせ（裁定 111・下を動かさない）。
 * 何を出すかの判断は utils/counterFaceLookup.ts。
 */
export default function CounterFaceLookup({ active, locked, customerId, plateNo, deviceId, onChoose, onPickCar }: {
  /** 開いている伝票タブか（裏のタブは知らせを出さない・快捷键も効かない。探索は裏でも続く） */
  active: boolean;
  locked: boolean;
  customerId: number | null;
  plateNo: string;
  /** いま渡し先に選んでいる iPad（無ければ null） */
  deviceId: () => string | null;
  /** 候補を押した: その客を伝票へ入れる（今日の車番は触らない）。入れられたら true */
  onChoose: (card: CounterFaceSearchCard) => Promise<boolean>;
  /** 選んだ後に「以前の車」を押した: その車を今日の車として入れる */
  onPickCar: (card: CounterFaceSearchCard, car: PlateHistoryCar) => Promise<void>;
}) {
  const { t } = useI18n();
  const enabled = useFaceLookupEnabled();
  const [starting, setStarting] = useState(false);
  const [lookupId, setLookupId] = useState<string | null>(null);
  const [view, setView] = useState<FaceLookupView | null>(null);
  const [lost, setLost] = useState(false);
  const [chosen, setChosen] = useState<CounterFaceSearchCard | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const lookupIdRef = useRef<string | null>(null);
  lookupIdRef.current = lookupId;
  const plateNoRef = useRef(plateNo);
  plateNoRef.current = plateNo;
  /** 「停止」や出し直しのたびに進める。送り中に止めたら、後から始まった探索をその場で閉じる */
  const seq = useRef(0);
  const mounted = useRef(true);

  const close = useCallback((id: string | null) => { if (id) counterFaceApi.closeLookup(id).catch(() => { /* 10 分で勝手に消える */ }); }, []);
  const clear = useCallback(() => { setLookupId(null); setView(null); setLost(false); setStarting(false); }, []);

  const stop = useCallback(() => { seq.current += 1; close(lookupIdRef.current); clear(); }, [close, clear]);

  const start = useCallback(async () => {
    const device = deviceId();
    if (!device) { toast.error(t('faceLookup.noDevice')); return; }
    const mine = ++seq.current;
    close(lookupIdRef.current);
    clear();
    setChosen(null);
    setStarting(true);
    try {
      const { data } = await counterFaceApi.startLookup(device);
      if (!mounted.current || seq.current !== mine) { close(data?.id ?? null); return; }
      setLookupId(data.id);
    } catch {
      if (mounted.current && seq.current === mine) toast.error(t('faceLookup.startFailed'));
    } finally {
      if (mounted.current && seq.current === mine) setStarting(false);
    }
  }, [deviceId, t, close, clear]);

  // 探索の今を聞く。見比べる物も「もう一度」も無い結果が出たら、その場で閉じる（＝撮った 1 枚を 10 分待たずに消す）
  useEffect(() => {
    if (!lookupId) return;
    let alive = true, timer = 0, noShotSince: number | null = null;
    const controller = new AbortController();
    const tick = async () => {
      let next: FaceLookupView | null = null, gone = false;
      try { next = (await counterFaceApi.lookup(lookupId, controller.signal)).data ?? null; }
      catch (e) { gone = (e as { response?: { status?: number } })?.response?.status === 404; }
      if (!alive) return;
      if (gone) { setLookupId(null); setView(null); setLost(true); return; }
      if (next) {
        setView(next);
        if (faceLookupCloseNow(next)) { close(lookupId); setLookupId(null); return; }
        noShotSince = next.stage === 'NO_SHOT' ? (noShotSince ?? Date.now()) : null;
      }
      const ms = faceLookupPollMs(next, noShotSince == null ? 0 : Date.now() - noShotSince);
      if (ms == null) {
        // 「もう一度」を押せる間が過ぎた → 閉じる。候補を見比べている間（FOUND）は写真のために開けておく
        if (next?.stage === 'NO_SHOT') { close(lookupId); setLookupId(null); }
        return;
      }
      timer = window.setTimeout(tick, ms);
    };
    void tick();
    return () => { alive = false; controller.abort(); window.clearTimeout(timer); };
  }, [lookupId, close]);

  // 伝票の客が替わったら、前の結果の 1 行は片付ける（走っている探索は止めない＝操作員が自分で始めたもの）
  useEffect(() => {
    if (lookupIdRef.current == null) { setView(null); setLost(false); }
  }, [customerId]);

  // 伝票タブを閉じた・錠がかかった（＝この部品が外れた）ら探索も閉じる
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; seq.current += 1; close(lookupIdRef.current); };
  }, [close]);

  const cards = faceLookupCards(view);
  const people = lookupId ? cards.map(faceLookupCardKey).join(',') : '';
  useEffect(() => {
    if (!lookupId || !people) { setPhotos({}); return; }
    const controller = new AbortController(), urls: string[] = [];
    const want: { key: string; load: () => Promise<{ data: Blob }> }[] = [
      { key: 'probe', load: () => counterFaceApi.lookupPhoto(lookupId, null, null, controller.signal) },
      ...people.split(',').map(p => {
        const [c, k] = p.split(':');
        return { key: p, load: () => counterFaceApi.lookupPhoto(lookupId, Number(c), k ? Number(k) : null, controller.signal) };
      }),
    ];
    void Promise.all(want.map(w => w.load()
      .then(({ data }) => { const u = URL.createObjectURL(data); urls.push(u); return [w.key, u] as const; })
      .catch(() => null)))
      .then(list => { if (!controller.signal.aborted) setPhotos(Object.fromEntries(list.filter(Boolean) as [string, string][])); });
    return () => { controller.abort(); urls.forEach(URL.revokeObjectURL); };
  }, [lookupId, people]);

  const choose = useCallback(async (card: CounterFaceSearchCard, byCustomer = false) => {
    if (busy) return;
    setBusy(true);
    let ok = false;
    try { ok = await onChoose(card); } catch { ok = false; }
    if (!mounted.current) return;
    setBusy(false);
    if (!ok) return;
    stop();
    const names = cardNames(card);
    if (byCustomer) toast.success(t('faceLookup.confirmed.toast', { name: names.main || t('faceCheck.unknownName') }));
    if (faceLookupAfterChoice(plateNoRef.current) === 'line') setChosen(card);
    else if (!byCustomer) toast.success(t('faceLookup.chosen.toast', { name: names.main || t('faceCheck.unknownName') }));
  }, [busy, onChoose, stop, t]);

  // iPad でお客様が「はい、私です」と答えた → その方を選ぶ（1 つの探索につき 1 回だけ）
  const autoChosen = useRef<string | null>(null);
  const confirmed = faceLookupConfirmedCard(lookupId ? view : null);
  useEffect(() => {
    if (!confirmed || !view || busy || autoChosen.current === view.id) return;
    autoChosen.current = view.id;
    void choose(confirmed, true);
  }, [confirmed, view, busy, choose]);

  const pickCar = useCallback(async (card: CounterFaceSearchCard, car: PlateHistoryCar) => {
    if (busy) return;
    setBusy(true);
    try { await onPickCar(card, car); } catch { /* 伝票側が知らせる */ }
    if (mounted.current) setBusy(false);
  }, [busy, onPickCar]);

  const showPanel = lookupId != null && cards.length > 0;
  const face = faceLookupButton(lookupId ? view : null, starting);
  const actions = useRef({ toggle: () => {}, chooseFirst: () => {}, closePanel: () => {} });
  actions.current = {
    toggle: () => {
      const press = faceLookupPress(face, { enabled: enabled === true, locked });
      if (press === 'stop') stop();
      else if (press === 'start') void start();
      else if (press === 'locked') toast.error(t('faceLookup.locked'));
    },
    chooseFirst: () => { if (showPanel) void choose(cards[0]); },
    closePanel: () => { if (showPanel) stop(); },
  };
  useEffect(() => {
    if (!active) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d === 'faceLookup') actions.current.toggle();
      else if (d === 'faceSearchOpen') actions.current.chooseFirst();
      else if (d === 'faceSearchClose') actions.current.closePanel();
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, on);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, on);
  }, [active]);

  if (enabled === false) return null;

  const line = showPanel ? null : faceLookupLine(view, { starting, lost });
  const chosenShown = faceLookupChosenShown(chosen, { customerId, plateNo, locked });
  const chosenCars = chosenShown && chosen ? faceLookupCars(chosen.cars) : [];
  const photo = (key: string, caption: string, size: string) => (
    <figure className={`flex shrink-0 flex-col items-center gap-1 ${size}`} data-face-lookup-photo={key}>
      <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-alt">
        {photos[key] ? <img src={photos[key]} alt="" className="h-full w-full object-cover" />
          : <span className="text-[10px] text-content-tertiary">{t('faceCheck.photo.none')}</span>}
      </div>
      <figcaption className="w-full whitespace-pre-line text-center text-[10px] leading-tight text-content-secondary">{caption}</figcaption>
    </figure>
  );
  const carLabel = (car: PlateHistoryCar) => <>
    {plateText(car) && <span className="mr-1">{plateText(car)}</span>}
    <b className="tabular-nums">{car.plateNo}</b>
  </>;

  return (
    <>
      {/* 釦は PC だけ。「顔で探す」と「停止」を同じ格に重ねて置く＝切り替えても幅が動かない（裁定 111） */}
      <button type="button" data-testid="face-lookup-button" data-face-lookup-button={face} disabled={enabled !== true}
        title={t(face === 'stop' ? 'faceLookup.button.stopTitle' : 'faceLookup.button.startTitle')}
        aria-label={t(face === 'stop' ? 'faceLookup.button.stop' : 'faceLookup.button.start')}
        onClick={() => actions.current.toggle()}
        className={`ml-auto hidden h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-xs font-semibold md:inline-flex
          ${enabled == null ? 'invisible' : ''}
          ${face === 'stop'
            ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
            : 'border-[#0071e3] text-blue-700 hover:bg-surface-hover dark:text-blue-300'}`}>
        <FaceScanIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="grid">
          <span className={`col-start-1 row-start-1 text-center ${face === 'start' ? '' : 'invisible'}`}>{t('faceLookup.button.start')}</span>
          <span className={`col-start-1 row-start-1 text-center ${face === 'stop' ? '' : 'invisible'}`}>{t('faceLookup.button.stop')}</span>
        </span>
      </button>

      {/* 「いまどこまで」の 1 行。走っている間と結果とで別の知らせにする（走っている行を × で閉じても、結果は必ず出る） */}
      <FloatingNotice key={line ? (line.busy ? 'live' : `end-${line.code}`) : 'none'} testId="face-lookup-line">
        {active && line && (
          <div role="status" data-no-jump="float" data-face-lookup-line={line.code}
            className={`flex items-start gap-2 rounded-xl border-l-4 px-3 py-2.5 text-sm text-content ${TONE[line.tone]}`}>
            {line.busy ? <Spinner className="mt-0.5 h-4 w-4 shrink-0 text-[#0071e3]" /> : <FaceScanIcon className="mt-0.5 h-4 w-4 shrink-0 text-content-secondary" />}
            <span className="shrink-0 font-bold">{t('faceLookup.label')}</span>
            <span className="min-w-0">{t(line.key)}{line.hintKey ? t('faceLookup.hintWrap', { hint: t(line.hintKey) }) : ''}</span>
          </div>
        )}
      </FloatingNotice>

      {/* 候補の窓: 左にいま撮った 1 枚、右に似ている方 1〜3 人。押した時だけ客を入れる */}
      <FloatingNotice className="max-w-3xl" testId="face-lookup-panel">
        {active && showPanel && (
          <div role="dialog" aria-label={t('faceLookup.panel.title', { n: cards.length })} data-no-jump="float" className="rounded-xl border-l-4 border-l-[#0071e3] p-3">
            <div className="flex items-start gap-2">
              <FaceScanIcon className="mt-0.5 h-5 w-5 shrink-0 text-[#0071e3]" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-content">{t('faceLookup.panel.title', { n: cards.length })}</p>
                <p className="mt-0.5 text-xs text-content-secondary">{t(faceLookupSubtitle(view))}</p>
              </div>
            </div>
            <div className="mt-3 flex gap-3">
              {photo('probe', t('faceLookup.probeCaption'), 'w-28')}
              <ul className="flex max-h-[60vh] min-w-0 flex-1 flex-col gap-2 overflow-y-auto">
                {cards.map(card => {
                  const key = faceLookupCardKey(card);
                  const names = cardNames(card);
                  const cars = faceLookupCars(card.cars);
                  const meta = [idLine(card), card.area ?? '', t('faceSearch.visits', { n: card.visits ?? 0 }),
                    card.lastVisit ? t('faceSearch.lastVisit', { day: shortDay(card.lastVisit) }) : ''].filter(Boolean);
                  const tone = similarityTone(card.similarity);
                  return (
                    <li key={key} className="flex gap-3 rounded-lg border border-line p-2" data-face-lookup-card={key}>
                      {photo(key, t(faceLookupPhotoCaption(card)), 'w-20')}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="truncate text-base font-bold text-content" title={names.main}>{names.main || t('faceCheck.unknownName')}</span>
                          {names.kana && <span className="truncate text-[11px] text-content-secondary">{names.kana}</span>}
                          <span className={`ml-auto shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${tone === 'high' ? 'accent-green-bg text-content' : 'accent-amber-bg text-content'}`}
                            data-face-lookup-tone={tone}>{t('faceSearch.similar', { value: Math.round(card.similarity) })}</span>
                        </div>
                        {names.company && <p className="truncate text-[11px] text-content-secondary">{t('faceSearch.companyDriver', { company: names.company })}</p>}
                        {meta.length > 0 && <p className="mt-0.5 text-[11px] text-content-secondary">{meta.join(t('faceSearch.sep'))}</p>}
                        {cars.length > 0 && (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span className="text-[11px] text-content-secondary">{t('faceLookup.pastCars')}</span>
                            {cars.map(car => (
                              <span key={`${car.plateRegion}|${car.plateClass}|${car.plateKana}|${car.plateNo}`} className="rounded-md bg-surface-alt px-1.5 py-0.5 text-[11px] text-content">{carLabel(car)}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      <Button size="sm" variant="primary" disabled={busy} className="shrink-0 self-center" data-face-lookup-action="choose" onClick={() => void choose(card)}>{t('faceLookup.choose')}</Button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="mt-3 flex justify-end">
              <Button size="sm" variant="secondary" disabled={busy} data-face-lookup-action="close" onClick={() => actions.current.closePanel()}>{t('faceLookup.close')}</Button>
            </div>
          </div>
        )}
      </FloatingNotice>

      {/* 選んだ後の 1 行: 今日の車番がまだ空の間だけ。以前の車は「同じ車なら押す」釦 */}
      <FloatingNotice testId="face-lookup-chosen">
        {active && chosenShown && chosen && (
          <div role="status" data-no-jump="float" className={`rounded-xl border-l-4 px-3 py-2.5 text-sm text-content ${TONE.ok}`}>
            <p className="flex items-start gap-2">
              <FaceScanIcon className="mt-0.5 h-4 w-4 shrink-0 text-green-700 dark:text-green-400" />
              <span className="shrink-0 font-bold">{t('faceLookup.label')}</span>
              <span className="min-w-0">{t('faceLookup.chosen.line', { name: cardNames(chosen).main || t('faceCheck.unknownName') })}</span>
            </p>
            {chosenCars.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
                <span className="text-xs text-content-secondary">{t('faceLookup.chosen.cars')}</span>
                {chosenCars.map(car => (
                  <button key={`${car.plateRegion}|${car.plateClass}|${car.plateKana}|${car.plateNo}`} type="button" disabled={busy} data-face-lookup-car={car.plateNo}
                    className="rounded-md border border-[#0071e3] px-2 py-0.5 text-xs text-content hover:bg-surface-hover disabled:opacity-50"
                    onClick={() => void pickCar(chosen, car)}>{carLabel(car)}</button>
                ))}
              </div>
            )}
          </div>
        )}
      </FloatingNotice>
    </>
  );
}
