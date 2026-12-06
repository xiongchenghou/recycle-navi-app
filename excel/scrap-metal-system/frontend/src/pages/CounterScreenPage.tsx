import { useCallback, useEffect, useRef, useState } from 'react';
import { Replayer, type eventWithTime } from 'rrweb';
import 'rrweb/dist/style.css';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/useI18n';
import SelectMenu from '../components/ui/SelectMenu';
import Segmented from '../components/ui/Segmented';
import { uxAddDays } from '../utils/counterUxStats';
import { useAuthStore } from '../stores/useAuthStore';
import {
  fetchScreenDevices, fetchScreenLive, fetchScreenLiveNext, fetchScreenRecording, fetchScreenRecordings, fetchScreenStatus,
  type ScreenChunk, type ScreenDevice, type ScreenLive, type ScreenRecording, type ScreenStatus,
} from '../api/counterScreen';
import { formatSigningClock, nextSigningSince, watchBadge } from '../utils/counterScreenStatus';
import { decodeScreenEvents } from '../utils/counterScreenCodec';
import { fitScale, liveBaseline, liveFace, pickDevice, replayWindow } from '../utils/counterScreenLive';
import { createLagStats } from '../utils/counterScreenLagStats';
import { flushUsageNow, traceUsage } from '../utils/pcTrace/usageTrace';

/** 最初の絵を待つ間・長ポーリングを持たない旧い後端の相手は、従来どおり 1 秒ごとに聞く */
const LIVE_POLL_MS = 1000;
/** 失敗したら少し置いて聞き直す */
const LIVE_RETRY_MS = 1000;
/** 長ポーリングがこれより早く空で返ったら、置いてから聞く（後端の不具合で熱い繰り返しにならない） */
const LIVE_MIN_WAIT_MS = 500;
const DEVICES_POLL_MS = 5000;
/** 遅れの記録を畳んで送る周期（大王 2026-11-20「先在PC端记延迟」） */
const LAG_REPORT_MS = 60_000;
/**
 * 再生を遅らせる幅。1500 → 600（大王 2026-10-18「有点滞后」）。束は長ポーリングで届いた瞬間に来るので、
 * 長く遅らせる理由が無くなった。届くのが緩衝より遅れた事象は、その場で（少し跳んで）再生される
 */
const LIVE_BUFFER_MS = 600;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isNotFound = (e: unknown) => (e as { response?: { status?: number } })?.response?.status === 404;
/**
 * 再生の iframe では CSS の動きを止めて最終の姿で見せる。端末の面は入場の淡入
 * （`.counter-face-in` = opacity 0→1）で出るが、再生器の中では動きが進まず
 * <b>文字が透明のまま</b>残った（2026-10-16 実測:「しばらくお待ちください」が DOM に在るのに見えない）。
 */
const FREEZE_MOTION = ['*, *::before, *::after { animation: none !important; transition: none !important; }'];

/** 後端の LocalDateTime（JST・小数秒つき）を epoch ms へ */
function jstMs(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{1,3})?/.exec(s);
  return m ? new Date(`${m[1]}${m[2] ?? ''}+09:00`).getTime() : null;
}

function todayJst(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}

function hhmm(ms: number): string {
  return new Date(ms + 9 * 3600_000).toISOString().slice(11, 16);
}

async function decodeAll(chunks: ScreenChunk[]): Promise<eventWithTime[]> {
  const parts = await Promise.all(chunks.map((c) => decodeScreenEvents<eventWithTime>(c.encoding, c.payload)));
  return parts.flat();
}

/** 再生器を観る窓いっぱいへ収める（端末の画面の大きさは Meta 事象で届く） */
function useFit(box: React.RefObject<HTMLDivElement | null>) {
  const size = useRef({ w: 0, h: 0 });
  const apply = useCallback(() => {
    const el = box.current;
    const wrapper = el?.querySelector<HTMLElement>('.replayer-wrapper');
    if (!el || !wrapper) return;
    const s = fitScale(size.current.w, size.current.h, el.clientWidth, el.clientHeight);
    wrapper.style.transformOrigin = 'top left';
    wrapper.style.transform = `scale(${s})`;
    wrapper.style.marginLeft = `${Math.max(0, (el.clientWidth - size.current.w * s) / 2)}px`;
  }, [box]);
  useEffect(() => {
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [apply]);
  const onResize = useCallback((d: { width: number; height: number }) => {
    size.current = { w: d.width, h: d.height };
    apply();
  }, [apply]);
  return onResize;
}

/**
 * OCR 端末の画面を PC で観る別窓（大王 2026-10-16）。
 *
 * <p>「客が OCR の前で立ったまま動かないのに、何が出ているか分からない」を解くための窓。
 * 端末が rrweb で送る DOM の変化をそのまま再生する（画像ではないので字が鮮明・遅れは 1〜2 秒）。
 * 生中継は柜台操作員も観られる。録画（48 時間保存）の回放は管理員だけ（大王裁定）。</p>
 *
 * <p>観るだけで、端末は操作しない（署名・同意は客本人の操作でなければ意味が無い）。</p>
 */
export default function CounterScreenPage() {
  const { t } = useI18n();
  const isAdmin = useAuthStore((s) => s.role === 'ADMIN');
  const [mode, setMode] = useState<'live' | 'replay'>('live');
  const [recStatus, setRecStatus] = useState<ScreenStatus | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => { fetchScreenStatus().then((s) => { if (alive) setRecStatus(s); }).catch(() => {}); };
    load();
    const id = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  const badge = watchBadge(recStatus);
  const openedAsPopup = typeof window !== 'undefined' && (window.name === 'ocr-screen' || !!window.opener);

  return (
    <div className="flex h-screen flex-col bg-gray-900 text-gray-100">
      <header className="flex flex-wrap items-center gap-3 border-b border-gray-700 px-3 py-2 text-sm">
        {/* 左メニュー「OCR 実況」から同じ窓で来たときの帰り道（受付 PC のボタンは別窓なので出さない） */}
        {!openedAsPopup && (
          <Link to="/" data-testid="counter-screen-back" className="rounded border border-gray-600 px-2 py-0.5 text-gray-300 hover:bg-gray-700">
            ← {t('counterScreen.backToMenu')}
          </Link>
        )}
        <strong className="text-base">{t('counterScreen.title')}</strong>
        {badge !== 'unknown' && recStatus && (
          <span data-testid="counter-screen-rec" data-badge={badge}
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge === 'recording' ? 'bg-red-600/20 text-red-300' : badge === 'full' ? 'bg-amber-500/20 text-amber-200' : 'bg-gray-700 text-gray-300'}`}>
            {badge === 'recording' ? `● ${t('counterScreen.rec.recording')} ${recStatus.percent}%`
              : badge === 'full' ? t('counterScreen.rec.full') : t('counterScreen.rec.off')}
          </span>
        )}
        {isAdmin && (
          <button type="button" data-testid="counter-screen-mode"
            className="ml-auto rounded border border-gray-500 px-3 py-1 hover:bg-gray-700"
            onClick={() => setMode(mode === 'live' ? 'replay' : 'live')}>
            {mode === 'live' ? t('counterScreen.replay') : t('counterScreen.backToLive')}
          </button>
        )}
      </header>
      {mode === 'live' ? <LiveView /> : <ReplayView />}
    </div>
  );
}

function LiveView() {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const onResize = useFit(box);
  const [devices, setDevices] = useState<ScreenDevice[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [lastAt, setLastAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** 端末が署名・手書きの頁にいる（録画を止めている）。入った時刻（この PC の時計） */
  const [signingSince, setSigningSince] = useState<number | null>(null);
  const wanted = useRef<string | null>(new URLSearchParams(window.location.search).get('device'));

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const ds = await fetchScreenDevices();
        if (!alive) return;
        setDevices(ds);
        setDeviceId((cur) => pickDevice(ds, wanted.current, cur));
      } catch { /* 次の周期で読み直す */ }
    };
    void load();
    const id = setInterval(load, DEVICES_POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; clearInterval(id); clearInterval(tick); };
  }, []);

  useEffect(() => {
    if (!deviceId || !box.current) return;
    const root = box.current;
    let alive = true;
    let afterId: number | null = null;
    let pageId: string | null = null;
    let replayer: Replayer | null = null;
    /** 後端が長ポーリングを知らない（前端だけ先に出た）。従来の 1 秒ごとへ戻す */
    let legacy = false;
    const lag = createLagStats(LIVE_BUFFER_MS);
    const report = () => {
      const m = lag.take();
      if (m) traceUsage('SCREEN_LIVE_LAG', { ...m }, false, 'page:counter-screen');
    };
    const reportTimer = setInterval(report, LAG_REPORT_MS);
    // 窓を閉じる・再読込では React の後始末が走らない。1 分に満たない残りを畳んで keepalive で送る（Codex P2 #1788）。
    // usageTrace 自身の pagehide は先に登録されていれば先に走り、ここで足した分を拾わないので自分で送る
    const onPageHide = () => { report(); flushUsageNow(); };
    window.addEventListener('pagehide', onPageHide);

    const reset = () => {
      try { replayer?.destroy(); } catch { /* noop */ }
      replayer = null;
      root.innerHTML = '';
    };

    /** 届いた束を再生へ足す */
    const apply = async (live: ScreenLive, measure: boolean) => {
      if (!alive || live.chunks.length === 0) return;
      const at = jstMs(live.lastReceivedAt);
      if (at != null) setLastAt(at);
      for (const chunk of live.chunks) {
        // 端末が頁を開き直した（再読込・資格の入れ直し）。新しい頁の全体スナップショットから作り直す
        if (pageId !== chunk.pageId) {
          if (!chunk.hasFullSnapshot) { afterId = chunk.id; continue; }
          if (pageId != null) lag.reset();
          reset();
          pageId = chunk.pageId;
        }
        const events = await decodeScreenEvents<eventWithTime>(chunk.encoding, chunk.payload);
        if (!alive) return;
        if (!replayer) {
          // 🔴 useVirtualDom: false —— 生中継の追い付き（最後の全体スナップショット以降の変化）は
          // 「同期で当てる」扱いになり、既定では仮想 DOM に溜まって play() の最後にしか反映されない。
          // addEvent では一度も反映されず、次の全体スナップショット（最大 2 分後）まで古い画面のまま
          // だった（2026-10-16 実測: 端末は中文・観る窓は日本語のまま）
          replayer = new Replayer([], {
            root, liveMode: true, useVirtualDom: false, mouseTail: false,
            UNSAFE_replayCanvas: true, insertStyleRules: FREEZE_MOTION,
          });
          replayer.on('resize', (d) => onResize(d as { width: number; height: number }));
          // 「いま」に合わせる。それより前（最後の全体スナップショット以降）は一気に早送り。
          // 最後の束が数十秒前でも、その無音の分を遅れとして抱え込まない（liveBaseline）
          const lastTs = live.chunks[live.chunks.length - 1].lastTs;
          replayer.startLive(liveBaseline(lastTs, at, Date.now(), LIVE_BUFFER_MS));
        }
        for (const e of events) replayer.addEvent(e);
        // 最初の一括（最後の全体スナップショットからの追い付き）は古いので数えない。続きから届いた束だけ
        if (measure) lag.add(Date.now() - chunk.lastTs, document.hidden, legacy);
        setSigningSince((cur) => nextSigningSince(cur, events, Date.now()));
        afterId = chunk.id;
      }
    };

    /**
     * 最初の絵は従来の一括取得で、その後は長ポーリングで「届いた瞬間」に受ける（大王 2026-10-18 提速）。
     * 1 秒ごとに聞き直す方式は、聞き直すまでの待ち（平均 0.5 秒）がそのまま遅れになっていた。
     */
    const loop = async () => {
      while (alive) {
        const started = Date.now();
        try {
          const longPoll = afterId != null && !legacy;
          const live = longPoll
            ? await fetchScreenLiveNext(deviceId, afterId as number)
            : await fetchScreenLive(deviceId, afterId);
          await apply(live, afterId != null || pageId != null);
          if (!longPoll) await sleep(LIVE_POLL_MS);
          else if (live.chunks.length === 0 && Date.now() - started < LIVE_MIN_WAIT_MS) await sleep(LIVE_POLL_MS);
        } catch (e) {
          // 一時的に読めないだけ。少し置いて続きから。404 は後端がまだ旧い版 —— 従来の聞き方へ戻す
          if (isNotFound(e)) legacy = true;
          lag.error();
          await sleep(LIVE_RETRY_MS);
        }
      }
    };
    void loop();
    return () => { alive = false; clearInterval(reportTimer); window.removeEventListener('pagehide', onPageHide); report(); reset(); setLastAt(null); setSigningSince(null); };
  }, [deviceId, onResize]);

  const face = liveFace(lastAt, now);
  const status = face.kind === 'LIVE' ? `● ${t('counterScreen.live')} · ${t('counterScreen.lag', { sec: face.sec })}`
    : face.kind === 'OFFLINE' ? `○ ${t('counterScreen.offline')}` : t('counterScreen.waiting');

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-3 py-1 text-xs">
        {devices.map((d) => (
          <button key={d.deviceId} type="button" onClick={() => { wanted.current = d.deviceId; setDeviceId(d.deviceId); }}
            className={`rounded px-2 py-0.5 ${d.deviceId === deviceId ? 'bg-[#0071e3] text-white' : 'bg-gray-700 text-gray-200'}`}>
            {d.deviceName || d.deviceId.slice(0, 8)}
          </button>
        ))}
        <span data-testid="counter-screen-status" data-kind={face.kind}
          className={face.kind === 'LIVE' ? 'text-green-400' : face.kind === 'OFFLINE' ? 'text-amber-300' : 'text-gray-300'}>
          {status}
        </span>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
        <div ref={box} className="absolute inset-0" data-testid="counter-screen-stage" />
        {signingSince != null && (
          // 署名中は正常な状態。最後の画を残したまま中立の色で覆う（琥珀・赤は上限と停止にだけ使う・D 2026-10-16）
          <div data-testid="counter-screen-signing"
            className="absolute inset-0 z-10 flex items-center justify-center bg-slate-800/70 text-center">
            {/* 文字は札に載せる。下に残した最後の画の大きな字と重なると読めない（2026-10-16 実測） */}
            <div className="flex flex-col gap-1 rounded-xl bg-slate-900/95 px-6 py-4 shadow-lg">
              <p className="text-lg text-white">
                {t('counterScreen.signing.title', { clock: formatSigningClock(now - signingSince) })}
              </p>
              <p className="text-sm text-slate-200">{t('counterScreen.signing.hint')}</p>
            </div>
          </div>
        )}
        {deviceId == null && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-gray-300">
            <p className="text-lg">{t('counterScreen.offline')}</p>
            <p className="text-sm text-gray-400">{t('counterScreen.offlineHint')}</p>
          </div>
        )}
      </div>
    </>
  );
}

function ReplayView() {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const onResize = useFit(box);
  const [date, setDate] = useState(todayJst);
  const [list, setList] = useState<ScreenRecording[] | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [from, setFrom] = useState('09:00');
  const [minutes, setMinutes] = useState(30);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [progress, setProgress] = useState({ cur: 0, total: 0 });
  const replayer = useRef<Replayer | null>(null);
  // 読み込みの番号。続けて 2 回押したとき、先に押したほうが後から返ってきても再生器を作らせない
  const loadSeq = useRef(0);

  useEffect(() => {
    let alive = true;
    setList(null);
    fetchScreenRecordings(date).then((r) => {
      if (!alive) return;
      setList(r);
      setPageId((cur) => (r.some((x) => x.pageId === cur) ? cur : r[0]?.pageId ?? null));
    }).catch(() => { if (alive) { setList([]); setError(t('counterScreen.loadFailed')); } });
    return () => { alive = false; };
  }, [date, t]);

  const sel = list?.find((x) => x.pageId === pageId);
  // 録画を選んだら、開始時刻はその録画の始まりへ合わせる（09:00 のままだと範囲外で空になる）
  const selFirst = sel?.firstTs;
  useEffect(() => {
    if (selFirst != null) setFrom(hhmm(selFirst));
  }, [selFirst]);

  const destroy = () => {
    try { replayer.current?.destroy(); } catch { /* noop */ }
    replayer.current = null;
    if (box.current) box.current.innerHTML = '';
    setPlaying(false);
    setProgress({ cur: 0, total: 0 });
  };
  useEffect(() => () => { loadSeq.current += 1; destroy(); }, []);

  useEffect(() => {
    const id = setInterval(() => {
      const r = replayer.current;
      if (r) setProgress({ cur: r.getCurrentTime(), total: r.getMetaData().totalTime });
    }, 250);
    return () => clearInterval(id);
  }, []);

  const load = async () => {
    if (!pageId || !box.current) return;
    const seq = ++loadSeq.current;
    setError(null);
    destroy();
    try {
      const { fromTs, toTs } = replayWindow(date, from, minutes);
      const events = await decodeAll(await fetchScreenRecording(pageId, fromTs, toTs));
      if (seq !== loadSeq.current || !box.current) return;
      if (events.length < 2) { setError(t('counterScreen.empty')); return; }
      const r = new Replayer(events, { root: box.current, skipInactive: true, mouseTail: false, UNSAFE_replayCanvas: true, insertStyleRules: FREEZE_MOTION, speed });
      r.on('resize', (d) => onResize(d as { width: number; height: number }));
      replayer.current = r;
      // 選んだ開始時刻へ飛ぶ（直前の全体スナップショットから組み立ててある）
      r.play(Math.max(0, fromTs - events[0].timestamp));
      setPlaying(true);
    } catch {
      if (seq === loadSeq.current) setError(t('counterScreen.loadFailed'));
    }
  };

  const toggle = () => {
    const r = replayer.current;
    if (!r) return;
    if (playing) { r.pause(); setPlaying(false); } else { r.play(r.getCurrentTime()); setPlaying(true); }
  };

  const changeSpeed = (s: number) => {
    setSpeed(s);
    replayer.current?.setConfig({ speed: s });
  };

  const seek = (ms: number) => {
    const r = replayer.current;
    if (!r) return;
    if (playing) r.play(ms); else r.pause(ms);
  };

  const startOf = replayer.current?.getMetaData().startTime ?? 0;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
        {/* 録画は 48 時間しか残らないので、日付は今日・昨日・一昨日の 3 つから選ぶ（F1・原生の日付欄を置き換え） */}
        <span className="flex items-center gap-1">{t('counterScreen.date')}
          <Segmented dark ariaLabel={t('counterScreen.date')} testId="counter-screen-date" value={date} onChange={setDate}
            options={[0, -1, -2].map((d) => {
              const day = uxAddDays(todayJst(), d);
              return { value: day, label: `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}` };
            })} />
        </span>
        {/* 一覧が空・読み込み中でも釦は同じ場所・同じ幅に居る（届いて周りを押さない・111） */}
        <SelectMenu dark ariaLabel={t('counterScreen.recording')} testId="counter-screen-recordings" className="w-[22rem] max-w-full"
          disabled={(list ?? []).length === 0}
          value={pageId ?? ''} onChange={(v) => setPageId(v || null)}
          options={(list ?? []).map((r) => ({
            value: r.pageId,
            label: `${hhmm(r.firstTs)}–${hhmm(r.lastTs)} ${r.deviceName ?? r.deviceId.slice(0, 8)} (${Math.round(r.bytes / 1024)} KB)`,
          }))} />
        <label className="flex items-center gap-1">{t('counterScreen.from')}
          <input type="time" value={from} onChange={(e) => setFrom(e.target.value)}
            min={sel ? hhmm(sel.firstTs) : undefined} max={sel ? hhmm(sel.lastTs) : undefined}
            className="rounded bg-gray-800 px-1 py-0.5 text-gray-100" />
        </label>
        <span className="flex items-center gap-1">{t('counterScreen.window')}
          <Segmented dark ariaLabel={t('counterScreen.window')} testId="counter-screen-window" value={minutes} onChange={setMinutes}
            options={[10, 30, 60, 120].map((m) => ({ value: m, label: t('counterScreen.minutes', { n: m }) }))} />
        </span>
        <button type="button" disabled={!pageId} onClick={() => { void load(); }}
          className="rounded bg-[#0071e3] px-3 py-1 text-white disabled:opacity-40">{t('counterScreen.load')}</button>
        <span className="text-gray-400">{t('counterScreen.retention')}</span>
      </div>
      {list && list.length === 0 && !error && <p className="px-3 text-sm text-gray-300">{t('counterScreen.noRecordings')}</p>}
      {error && <p className="px-3 text-sm text-amber-300">{error}</p>}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
        <div ref={box} className="absolute inset-0" />
      </div>
      <div className="flex items-center gap-3 border-t border-gray-700 px-3 py-2 text-xs">
        <button type="button" onClick={toggle} disabled={progress.total === 0}
          title={progress.total === 0 ? t('counterScreen.loadFirst') : undefined}
          className="w-20 rounded border border-gray-500 px-2 py-1 disabled:opacity-40">
          {playing ? t('counterScreen.pause') : t('counterScreen.play')}
        </button>
        <input type="range" min={0} max={Math.max(1, progress.total)} value={progress.cur}
          onChange={(e) => seek(Number(e.target.value))} className="flex-1" aria-label="seek" />
        {/* C1: 読み込む前の灰色の再生は理由をその場の字で言う（幅固定・その場の差し替え・裁定 111） */}
        <span className="w-44 shrink-0 truncate text-right tabular-nums" data-testid="counter-screen-time">
          {progress.total > 0 ? hhmm(startOf + progress.cur) : t('counterScreen.loadFirst')}
        </span>
        <Segmented dark ariaLabel={t('counterScreen.speed')} testId="counter-screen-speed" value={speed} onChange={changeSpeed}
          options={[1, 2, 4, 8].map((n) => ({ value: n, label: `×${n}` }))} />
      </div>
    </>
  );
}
