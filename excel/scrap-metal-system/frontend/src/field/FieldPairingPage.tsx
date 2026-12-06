/**
 * 外場の接続コード画面（D 草稿 v1 https://claude.ai/artifact/LjjGehDh5FoSAjBwD9Bg4p ・大王 10-18 点頭）。
 * 左に一言＋6 つの大きな格子、右に大きな数字鍵盤。6 桁そろって初めて「接続」が青くなる。
 * 固定端末（ポートに entry がある）は、鍵があれば開いた途端に鍵で入り、6 桁は /field-agent/code へ送る
 * （登録する／今日だけ・名前・待ち・未登録の画面 —— 大王 2026-10-19 草稿 v2 https://claude.ai/artifact/GAvdtZJbvaF7Y3H4j9pZcV ）。
 * 判断は fieldPairing.ts、文言は fieldPairingCopy.ts。ここは並べて、ポートへ渡すだけ。
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FIELD_COPY, FIELD_LANGS, FIELD_LANG_SHORT, type FieldLang } from './fieldCopy';
import { loadFieldLang, saveFieldLang, useFieldHtmlLang } from './fieldLangStore';
import {
  PAIRING_CODE_LENGTH, PAIRING_KEYS, canConnectPairing, codeAfterJoin, formatPairingCountdown, lockRemainingSec,
  pairingBanner, pairingKeySize, pairingKeypadEnabled, pressPairingKey, settlePairingView, viewAfterJoin, viewAfterKey,
  ENTRY_NAME_MAX, ENTRY_POLL_MS, REGISTERED_SHOW_MS, canSubmitEntryName, defaultEntryName, entryPolls, initialPairingView, isEntryView,
  normalizeEntryName, viewAfterEntry,
  type EntryRequest, type FieldJoinOutcome, type PairingKey, type PairingNotice, type PairingView,
} from './fieldPairing';
import { FIELD_PAIRING_COPY } from './fieldPairingCopy';
import type { FieldEntryOutcome, FieldPairingPort } from './fieldPairingPort';
import './field.css';
import ReservedSlot from '../components/ui/ReservedSlot';

export type FieldPairingPageProps = {
  port: FieldPairingPort;
  onJoined: () => void;
  initialLang?: FieldLang;
  /** ⑤ 開単画面から戻されたとき（班が終わった・外された）は 'ended' */
  initialNotice?: PairingNotice;
  /** false＝この端末で「外す」を押して戻ってきた（鍵があっても自動では入り直さない） */
  autoEnter?: boolean;
  /** 截图・描画テスト用 */
  initialView?: PairingView;
  initialCode?: string;
  demoLabel?: string;
};

/** ⑧ 状態帯のふだんの一言（D 草稿 1q5KQBbEtZegrNymWk3U9p）。中・英・越は D の起草 */
const PAIRING_HINT: Record<FieldLang, string> = {
  ja: '6 桁のコードを入れてください',
  zh: '请输入 6 位连接码',
  en: 'Enter the 6-digit code',
  vi: 'Nhập mã 6 chữ số',
};
/** 状態帯は高さ 46px 固定（最高指示 111）。文は太字の見出し＋短い説明を 2 行で切る・待ち時間は右端 */
const BAR_BOX: CSSProperties = {
  height: 46, minHeight: 46, maxHeight: 46, boxSizing: 'border-box', padding: '0 14px', alignItems: 'center',
  fontSize: 15, lineHeight: 1.25, overflow: 'hidden', flex: 'none',
};
const BAR_TEXT: CSSProperties = {
  flex: '1 1 auto', minWidth: 0, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
};
const BAR_SUB: CSSProperties = { fontWeight: 600, opacity: 0.9 };
const BAR_COUNTDOWN: CSSProperties = {
  flex: 'none', marginLeft: 'auto', paddingLeft: 10, fontSize: 18, fontWeight: 800, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
};

export default function FieldPairingPage({ port, onJoined, initialLang, initialNotice, autoEnter = true, initialView, initialCode, demoLabel }: FieldPairingPageProps) {
  const [lang, setLangState] = useState<FieldLang>(() => initialLang ?? loadFieldLang());
  const t = FIELD_PAIRING_COPY[lang];
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const entry = port.entry;
  const [view, setView] = useState<PairingView>(() => initialView ?? initialPairingView(!!entry?.hasKey() && autoEnter, initialNotice ?? null));
  const [code, setCode] = useState(initialCode ?? '');
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [quitAsk, setQuitAsk] = useState(false);
  const [entryName, setEntryName] = useState('');
  const [sending, setSending] = useState(false);
  // 聞き直しの重なり・画面を離れた後の返事を捨てる
  const inflight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const setLang = (l: FieldLang) => { setLangState(l); saveFieldLang(l); };
  useFieldHtmlLang(lang);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => port.onOnline(setOnline), [port]);

  // 待ちの数え（秒数があるときだけ・0 で ① へ戻る）
  const counting = view.kind === 'locked' && view.retryAtMs !== null;
  useEffect(() => {
    if (!counting) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [counting]);
  useEffect(() => {
    const next = settlePairingView(view, now);
    if (next !== view) setView(next);
  }, [view, now]);

  const settle = (out: FieldJoinOutcome, sent: string) => {
    const next = viewAfterJoin(out, Date.now());
    if (next === 'joined') { onJoined(); return; }
    setNow(Date.now());
    setView(next);
    setCode(codeAfterJoin(out, sent));
  };
  /** 入場の口へ送って画面を進める。quiet＝待ちの聞き直し（網で落ちても「待ち」のまま） */
  const runEntry = async (req: EntryRequest, call: () => Promise<FieldEntryOutcome>, quiet = false) => {
    if (inflight.current) return;
    inflight.current = true;
    if (!quiet) setSending(true);
    let out: FieldEntryOutcome;
    try { out = await call(); } catch { out = req.via === 'key' ? { kind: 'retry' } : { kind: 'unknown' }; }
    inflight.current = false;
    if (!alive.current) return;
    setSending(false);
    if (quiet && out.kind === 'retry') return;
    const next = viewAfterEntry(out, req, Date.now());
    if (next === 'joined') { onJoined(); return; }
    setNow(Date.now());
    setView(next);
    // 今日だけのコードは名前へ直行する —— 名前の初期値を入れる（断られて名前へ戻ったときは打った名前のまま）
    if (next.kind === 'name' && view.kind !== 'name') setEntryName(defaultEntryName(next.choice));
    if (next.kind === 'input' || next.kind === 'unknown') setCode(next.kind === 'unknown' && req.via !== 'key' ? req.code : '');
  };
  const enterWithKey = (quiet = false) => { if (entry) void runEntry({ via: 'key' }, () => entry.enterWithKey(), quiet); };

  const connect = async () => {
    if (!canConnectPairing(view, code, online)) return;
    const sent = code;
    if (entry) {
      setView({ kind: 'busy' });
      await runEntry({ via: 'code', code: sent }, () => entry.code(sent));
      return;
    }
    setView({ kind: 'busy' });
    let out: FieldJoinOutcome;
    try { out = await port.join(sent); } catch { out = { kind: 'unknown' }; }
    if (!alive.current) return; // 外れた後の返事で setState しない（試験の後片付けで window が消えると React が落ちる）
    settle(out, sent);
  };
  const submitName = () => {
    if (!entry || view.kind !== 'name' || sending || !canSubmitEntryName(entryName)) return;
    const name = normalizeEntryName(entryName);
    const { code: c, choice } = view;
    void runEntry({ via: 'enroll', code: c, choice, name }, () => entry.enroll(c, choice, name));
  };

  // 鍵があれば開いた途端に入る（1 回）
  const started = useRef(false);
  useEffect(() => {
    if (started.current || view.kind !== 'entering' || view.retrying) return;
    started.current = true;
    enterWithKey();
  });
  // 待ち・網で落ちた鍵の入場は 10 秒ごとに聞き直す
  const polls = entryPolls(view);
  useEffect(() => {
    if (!polls || !entry) return;
    const id = window.setInterval(() => {
      if (view.kind === 'waiting' && view.retry.kind === 'today') {
        const { code: c, name } = view.retry;
        void runEntry({ via: 'enroll', code: c, choice: 'TODAY', name }, () => entry.enroll(c, 'TODAY', name), true);
      } else {
        enterWithKey(true);
      }
    }, ENTRY_POLL_MS);
    return () => window.clearInterval(id);
  });
  // D「登録しました」は読める長さだけ見せて先へ
  useEffect(() => {
    if (view.kind !== 'registered') return;
    const then = view.then;
    const id = window.setTimeout(() => {
      if (then === 'joined') onJoined();
      else setView({ kind: 'waiting', name: then.waitingName, retry: { kind: 'key' } });
    }, REGISTERED_SHOW_MS);
    return () => window.clearTimeout(id);
  }, [view, onJoined]);
  const leaveRegistered = () => {
    if (view.kind !== 'registered') return;
    if (view.then === 'joined') onJoined();
    else setView({ kind: 'waiting', name: view.then.waitingName, retry: { kind: 'key' } });
  };
  const checkResult = async () => {
    setView({ kind: 'busy' });
    let out: FieldJoinOutcome;
    try { out = await port.checkResult(); } catch { out = { kind: 'unknown' }; }
    if (!alive.current) return;
    // 確認しても分からない → ⑦ のまま（送った数字を見せ続ける）
    settle(out, code);
  };
  const quit = async () => {
    setQuitAsk(false);
    try { await port.abandon(); } catch { /* 手元を捨てるだけ。サーバーに残る端末は事務所が外す */ }
    if (!alive.current) return;
    setView({ kind: 'input', notice: null });
    setCode('');
  };
  const press = (k: PairingKey) => {
    if (!pairingKeypadEnabled(view)) return;
    setCode((c) => pressPairingKey(c, k));
    setView(viewAfterKey);
  };

  // 物の鍵盤でも打てる（PC で見本を触るとき・外付け鍵盤）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (quitAsk || isEntryView(view)) return;
      if (/^[0-9]$/.test(e.key)) press(e.key as PairingKey);
      else if (e.key === 'Backspace') press('back');
      else if (e.key === 'Enter') void connect();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const ks = pairingKeySize(size.w, size.h);
  const keypadOn = pairingKeypadEnabled(view);
  const canGo = canConnectPairing(view, code, online);
  const banner = pairingBanner(view, online);
  const cellsLocked = view.kind === 'busy' || view.kind === 'unknown' || (view.kind === 'locked' && view.retryAtMs !== null);
  const left = lockRemainingSec(view, now);
  const net = !online ? 'off' : 'no';

  const msg = (tone: 'err' | 'warn' | 'info' | 'grey', ic: string, a: string, b: string, extra?: ReactNode) => (
    <div className={`fm-msg ${tone}`} role="status" data-testid="pairing-banner">
      <span className="ic">{ic}</span><div>{a}<small>{b}</small>{extra}</div>
    </div>
  );

  // ⑧ 状態帯の中身（5 状態＋結果不明）。帯そのものは常に在り、高さは 46px 固定・2 行で切る
  const bar: { tone: 'err' | 'warn' | 'info' | 'grey'; ic: ReactNode; a: string; b: string; right?: ReactNode } | null =
    banner === 'busy' ? { tone: 'info', ic: <span className="fm-spin" />, a: t.connecting, b: '' }
    : banner === 'bad' ? { tone: 'err', ic: '!', a: t.bad, b: t.badSub }
    : banner === 'ended' ? { tone: 'info', ic: 'i', a: t.ended, b: t.endedSub }
    : banner === 'offline' ? { tone: 'grey', ic: '!', a: t.offline, b: t.offlineSub }
    : banner === 'locked' ? { tone: 'warn', ic: '!', a: t.locked, b: t.lockedSub,
      right: <span className="fm-num" data-testid="pairing-countdown" style={BAR_COUNTDOWN}>{left !== null ? t.lockedLeft.replace('{t}', formatPairingCountdown(left)) : t.lockedSoon}</span> }
    : banner === 'unknown' ? { tone: 'warn', ic: '?', a: t.unknown, b: t.unknownSub }
    : null;
  const statusBar = (
    <div className={`fm-msg ${bar ? bar.tone : 'grey'}`} role="status" data-no-jump="replace"
      data-testid={bar ? 'pairing-banner' : 'pairing-hint'} data-pairing-status=""
      title={bar ? `${bar.a} ${bar.b}`.trim() : PAIRING_HINT[lang]} style={BAR_BOX}>
      {bar && (typeof bar.ic === 'string' ? <span className="ic">{bar.ic}</span> : bar.ic)}
      <div style={BAR_TEXT}>
        {bar ? <><strong>{bar.a}</strong>{bar.b && <span style={BAR_SUB}> {bar.b}</span>}</> : <span style={BAR_SUB}>{PAIRING_HINT[lang]}</span>}
      </div>
      {bar?.right}
    </div>
  );

  const et = t.entry;
  const entryBody = (() => {
    switch (view.kind) {
      case 'entering':
        return (
          <div className="fm-msg info" role="status" data-testid="entry-entering">
            <span className="fm-spin" /><div>{view.retrying ? et.enteringRetry : et.entering}</div>
          </div>
        );
      case 'waiting':
        return (
          <>
            <div><div className="fm-ph">{et.waitingTitle}</div><div className="fm-pp">{et.waitingNote}</div></div>
            <div className="fm-msg info" role="status" data-testid="entry-waiting">
              <span className="fm-spin" />
              <div>{(view.retry.kind === 'today' ? et.waitingToday : et.waitingRegistered).replace('{name}', view.name ?? '—')}</div>
            </div>
          </>
        );
      case 'unregistered':
        return (
          <>
            <div><div className="fm-ph">{et.notRegTitle}</div><div className="fm-pp">{et.notRegSub}</div></div>
            <div className="fm-pbtns">
              <button className="fm-pbtn pri" data-testid="entry-to-code" onClick={() => { setCode(''); setView({ kind: 'input', notice: null }); }}>{et.notRegButton}</button>
            </div>
            <div className="fm-pp">{et.notRegNote}</div>
          </>
        );
      case 'choose':
        return (
          <>
            <div className="fm-ph">{et.chooseTitle}</div>
            <div className="fm-pbtns">
              <button className="fm-pbtn pri" data-testid="entry-choose-register" onClick={() => { setEntryName(defaultEntryName('REGISTER')); setView({ kind: 'name', code: view.code, choice: 'REGISTER', notice: null }); }}>{et.chooseRegister}</button>
              <button className="fm-pbtn" data-testid="entry-choose-today" onClick={() => { setEntryName(defaultEntryName('TODAY')); setView({ kind: 'name', code: view.code, choice: 'TODAY', notice: null }); }}>{et.chooseToday}</button>
            </div>
            <div className="fm-pp">{et.chooseNote}</div>
          </>
        );
      case 'name': {
        const ok = canSubmitEntryName(entryName) && !sending && online;
        const notice = view.notice === 'taken' ? et.nameTaken : view.notice === 'invalid' ? et.nameInvalid : view.notice === 'todayOnly' ? et.todayOnlyCode : null;
        return (
          <>
            <div className="fm-ph">{view.choice === 'TODAY' ? et.nameTodayTitle : et.nameTitle}</div>
            <input
              className="fm-pname" data-testid="entry-name" autoFocus maxLength={ENTRY_NAME_MAX + 8}
              onFocus={(e) => e.currentTarget.select()}
              value={entryName} placeholder={view.choice === 'TODAY' ? et.nameTodayPlaceholder : et.namePlaceholder}
              onChange={(e) => { setEntryName(e.target.value); if (view.notice) setView({ ...view, notice: null }); }}
              onKeyDown={(e) => { if (e.key === 'Enter') submitName(); }}
            />
            {/* 最高指示 111: 名前の注意・送信中は決定釦の上の予約枠に出す */}
            <ReservedSlot heightClass="h-24">
              {notice && msg('err', '!', notice, '')}
              {sending && <div className="fm-msg info" role="status" data-no-jump="reserved"><span className="fm-spin" /><div>{et.sending}</div></div>}
            </ReservedSlot>
            <div className="fm-pbtns">
              <button className="fm-pbtn pri" data-testid="entry-name-submit" disabled={!ok} onClick={submitName}>{view.choice === 'TODAY' ? et.nameToday : et.nameRegister}</button>
            </div>
            <div className="fm-pp">{et.nameNote}</div>
          </>
        );
      }
      case 'registered':
        return (
          <>
            <div className="fm-ph" data-testid="entry-registered">✓ {et.registeredTitle.replace('{name}', view.name)}</div>
            <div className="fm-msg warn" role="status"><span className="ic">!</span><div>{et.registeredNote}</div></div>
            <div className="fm-pbtns"><button className="fm-pbtn pri" onClick={leaveRegistered}>{et.next}</button></div>
          </>
        );
      default:
        return null;
    }
  })();

  if (entryBody !== null) {
    return (
      <div className={`fm-app fm-pair ${lang}${ks.tight ? ' ptight' : ''}${ks.portrait ? ' pport' : ''}`} data-testid="field-pairing">
        <div className="fm-pbar">
          <span className="fm-chip fm-type">{t.brand}</span>
          <div className="sp" />
          <div className="fm-lang">
            {FIELD_LANGS.map((l) => <button key={l} className={l === lang ? 'on' : ''} onClick={() => setLang(l)}>{FIELD_LANG_SHORT[l]}</button>)}
          </div>
          <div className={`fm-rb ${net}`}><i />{online ? t.notConnected : FIELD_COPY[lang].offline}</div>
        </div>
        <div className="fm-pbody fm-pentry" data-testid="entry-view" data-view={view.kind}>
          <div className="fm-pleft">{entryBody}</div>
        </div>
        {demoLabel && <div className="fm-size" data-testid="field-demo-mark">{demoLabel}</div>}
      </div>
    );
  }

  return (
    <div
      className={`fm-app fm-pair ${lang}${ks.tight ? ' ptight' : ''}${ks.portrait ? ' pport' : ''}`}
      style={{ ['--k' as string]: `${ks.keyW}px`, ['--kh' as string]: `${ks.keyH}px` }}
      data-testid="field-pairing"
    >
      <div className="fm-pbar">
        <span className="fm-chip fm-type">{t.brand}</span>
        <div className="sp" />
        <div className="fm-lang">
          {FIELD_LANGS.map((l) => <button key={l} className={l === lang ? 'on' : ''} onClick={() => setLang(l)}>{FIELD_LANG_SHORT[l]}</button>)}
        </div>
        <div className={`fm-rb ${net}`}><i />{online ? t.notConnected : FIELD_COPY[lang].offline}</div>
      </div>

      <div className="fm-pbody">
        <div className="fm-pleft">
          <div>
            <div className="fm-ph">{entry && !entry.hasKey() ? et.unregTitle : t.title}</div>
            <div className="fm-pp">{entry && !entry.hasKey() ? et.unregLead : t.lead}</div>
          </div>
          <div className="fm-cells fm-num" data-testid="pairing-cells">
            {Array.from({ length: PAIRING_CODE_LENGTH }, (_, i) => {
              const c = code.charAt(i);
              const cur = !cellsLocked && keypadOn && !c && i === code.length;
              return <div key={i} className={`fm-cell${cellsLocked ? ' lock' : cur ? ' cur' : ''}`}>{c}</div>;
            })}
          </div>
          {/* 🔴 最高指示 111（D 草稿 1q5KQBbEtZegrNymWk3U9p ⑧）: 格子の下は高さ 46px の状態帯を常に 1 本置き、
              中身だけ差し替える（ふだんは灰色の一言）。帯の有無・高さで鍵盤が下がらない。全文は title */}
          {statusBar}
          {entry?.hasKey() && view.kind === 'input' && (
            <div className="fm-pbtns">
              <button className="fm-pbtn pri" data-testid="entry-reconnect" disabled={!online} onClick={() => { setView({ kind: 'entering', retrying: false }); enterWithKey(); }}>{et.reconnect}</button>
            </div>
          )}
          {banner === 'unknown' && (
            <>
              <div className="fm-pbtns">
                <button className="fm-pbtn pri" disabled={!online} onClick={() => void checkResult()}>{t.checkResult}</button>
                <button className="fm-pbtn" onClick={() => setQuitAsk(true)}>{t.quit}</button>
              </div>
            </>
          )}
        </div>
        <div className="fm-pright">
          <div className={`fm-pkp fm-num${keypadOn ? '' : ' dis'}`} data-testid="pairing-keypad">
            {PAIRING_KEYS.map((k) => (
              <button key={k} className="fm-pkey" disabled={!keypadOn} aria-label={k === 'back' ? '⌫' : k} onClick={() => press(k)}>{k === 'back' ? '⌫' : k}</button>
            ))}
            <button className={`fm-pkey go${canGo ? '' : ' off'}`} disabled={!canGo} onClick={() => void connect()} data-testid="pairing-connect">{t.connect}</button>
          </div>
        </div>
      </div>

      {quitAsk && (
        <div className="fm-scrim">
          <div className="fm-dlg" role="dialog" aria-modal="true" aria-label={t.quitTitle}>
            <h3>{t.quitTitle}</h3>
            <p>{t.quitBody1}</p>
            <p>{t.quitBody2}</p>
            <div className="fm-pbtns">
              <button className="fm-pbtn pri" autoFocus onClick={() => setQuitAsk(false)}>{t.back}</button>
              <button className="fm-pbtn redf" onClick={() => void quit()}>{t.quitYes}</button>
            </div>
          </div>
        </div>
      )}
      {demoLabel && <div className="fm-size" data-testid="field-demo-mark">{demoLabel}</div>}
    </div>
  );
}

