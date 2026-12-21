import { useCallback, useEffect, useState } from 'react';
import { scaleHistoryApi, type ScaleHistoryPurgeLog } from '../../api/scaleHistory';
import { useI18n } from '../../i18n/useI18n';
import { addDays, confirmWordTyped, retentionMonths } from '../../utils/scaleHistoryQuery';
import RangeCalendar from './RangeCalendar';

interface Props {
  today: string;
  recordStart: string | null;
  onClose: () => void;
  /** 消した・期限を変えた（一覧を読み直す） */
  onChanged: () => void;
}

type Unit = 'month' | 'year';
const kg = (n: number) => n.toLocaleString('en-US');
const slash = (d: string | null | undefined) => (d ? d.replace(/-/g, '/') : '');

/** 保存と削除（管理者だけ）。二度確かめる。読数を 1 件ずつ消す・書き換える道は無い。 */
export default function ScaleHistoryAdminPanel({ today, recordStart, onClose, onChanged }: Props) {
  const { t } = useI18n();
  const [months, setMonths] = useState<number | null | undefined>(undefined);
  const [mode, setMode] = useState<'forever' | 'custom'>('forever');
  const [num, setNum] = useState('3');
  const [unit, setUnit] = useState<Unit>('year');
  const [from, setFrom] = useState(() => recordStart ?? addDays(today, -6));
  const [to, setTo] = useState(() => recordStart ?? addDays(today, -6));
  const [cal, setCal] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [rev, setRev] = useState(0); // 消した・期限を変えた後だけ数え直す（記録の読込では数え直さない）
  const [logs, setLogs] = useState<ScaleHistoryPurgeLog[]>([]);
  const [msg, setMsg] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const [ask, setAsk] = useState<null | { type: 'purge'; n: number } | { type: 'keep'; months: number | null; n: number }>(null);

  const label = useCallback((m: number | null | undefined) => {
    if (m == null) return t('scaleHistory.admin.forever');
    return m % 12 === 0 ? t('scaleHistory.admin.years', { n: m / 12 }) : t('scaleHistory.admin.months', { n: m });
  }, [t]);

  const reload = useCallback(async () => {
    try {
      const [s, l] = await Promise.all([scaleHistoryApi.settings(), scaleHistoryApi.purges()]);
      setMonths(s.retentionMonths ?? null);
      setLogs(l);
      if (s.retentionMonths != null) {
        setMode('custom');
        if (s.retentionMonths % 12 === 0) { setNum(String(s.retentionMonths / 12)); setUnit('year'); }
        else { setNum(String(s.retentionMonths)); setUnit('month'); }
      } else setMode('forever');
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    let live = true;
    setCount(null);
    scaleHistoryApi.purgePreview(from, to).then((n) => { if (live) setCount(n); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [from, to, rev]);

  const wanted = mode === 'forever' ? null : retentionMonths(num, unit);
  const askKeep = async () => {
    if (mode === 'custom' && wanted == null) return;
    setBusy(true);
    try {
      const n = await scaleHistoryApi.retentionPreview(wanted);
      setAsk({ type: 'keep', months: wanted, n: wanted == null ? 0 : n });
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  const doKeep = async (m: number | null) => {
    setBusy(true);
    try {
      await scaleHistoryApi.setRetention(m);
      setMsg(t('scaleHistory.admin.keepDone', { keep: label(m) }));
      setAsk(null);
      setRev((v) => v + 1);
      await reload();
      onChanged();
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  const doPurge = async (n: number) => {
    setBusy(true);
    setNote('');
    try {
      const r = await scaleHistoryApi.purge(from, to, n);
      setMsg(t('scaleHistory.admin.purgeDone', { n: kg(r.events) }));
      setAsk(null);
      setRev((v) => v + 1);
      await reload();
      onChanged();
    } catch (e) {
      setTyped('');
      if ((e as { response?: { status?: number } }).response?.status !== 409) { setNote(t('scaleHistory.admin.failed')); return; }
      // 確かめた後に件数が変わった。何も消えていないので、今の件数で打ち直してもらう
      try {
        const now = await scaleHistoryApi.purgePreview(from, to);
        setCount(now);
        if (now === 0) { setAsk(null); return; }
        setAsk({ type: 'purge', n: now });
        setNote(t('scaleHistory.admin.purgeChanged'));
      } catch { setAsk(null); setCount(null); setFailed(true); }
    } finally { setBusy(false); }
  };

  if (ask?.type === 'purge') {
    const word = t('scaleHistory.admin.purgeWord', { n: ask.n });
    return (
      <div className="shv-ov" role="dialog" aria-modal="true">
        <div className="shv-pn">
          <h4>{t('scaleHistory.admin.purgeAsk')}</h4>
          <div className="shv-num">{t('scaleHistory.admin.nRows', { n: kg(ask.n) })}</div>
          <p>{t('scaleHistory.admin.purgeWhat', { from: slash(from), to: slash(to) })}</p>
          <p><b className="shv-red">{t('scaleHistory.admin.noUndo')}</b>{t('scaleHistory.admin.purgeBoth')}</p>
          <p>{t('scaleHistory.admin.purgeKeepSlip')}</p>
          <label className="shv-word">
            {t('scaleHistory.admin.purgeType', { word })}
            <input className="shv-in" autoFocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <div className="shv-msg" role="status"><span className="shv-red">{note}</span></div>
          <div className="shv-pnb">
            <button type="button" className="shv-bt pl" onClick={() => setAsk(null)}>{t('scaleHistory.admin.cancel')}</button>
            <button type="button" className="shv-bt del" disabled={busy || !confirmWordTyped(typed, word)} onClick={() => doPurge(ask.n)}>{t('scaleHistory.admin.purgeGo', { n: kg(ask.n) })}</button>
          </div>
        </div>
      </div>
    );
  }
  if (ask?.type === 'keep') {
    const k = label(ask.months);
    return (
      <div className="shv-ov" role="dialog" aria-modal="true">
        <div className="shv-pn">
          <h4>{t('scaleHistory.admin.keepAsk', { keep: k })}</h4>
          {ask.months == null ? <p>{t('scaleHistory.admin.keepForever')}</p> : (
            <>
              <div className="shv-num">{t('scaleHistory.admin.keepNow', { n: kg(ask.n) })}</div>
              <p>{t('scaleHistory.admin.keepNightly')}<b className="shv-red">{t('scaleHistory.admin.noUndo')}</b>{t('scaleHistory.admin.keepBoth')}</p>
            </>
          )}
          <div className="shv-pnb">
            <button type="button" className="shv-bt pl" onClick={() => setAsk(null)}>{t('scaleHistory.admin.cancel')}</button>
            <button type="button" className={`shv-bt ${ask.months == null ? '' : 'del'}`} disabled={busy} onClick={() => doKeep(ask.months)}>{t('scaleHistory.admin.keepGo', { keep: k })}</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="shv-ov" role="dialog" aria-modal="true" onClick={() => setCal(false)}>
      <div className="shv-pn">
        <div className="shv-pnr">
          <h4>{t('scaleHistory.admin.title')}</h4>
          <span className="shv-bg">{t('scaleHistory.admin.only')}</span>
          <button type="button" className="shv-bt pl shv-ml" onClick={onClose}>{t('scaleHistory.admin.close')}</button>
        </div>
        <div className="shv-sec">
          <h5>{t('scaleHistory.admin.keep')}{'\u3000'}<span className="shv-light">{months === undefined ? '…' : t('scaleHistory.admin.keepCurrent', { keep: label(months) })}</span></h5>
          <div className="shv-pnr">
            <div className="shv-seg">
              <button type="button" className={mode === 'forever' ? 'on' : ''} onClick={() => setMode('forever')}>{t('scaleHistory.admin.forever')}</button>
              <button type="button" className={mode === 'custom' ? 'on' : ''} onClick={() => setMode('custom')}>{t('scaleHistory.admin.custom')}</button>
            </div>
            <input
              className="shv-in sm" inputMode="numeric" value={num} aria-label={t('scaleHistory.admin.keep')}
              style={{ visibility: mode === 'custom' ? 'visible' : 'hidden' }}
              onChange={(e) => setNum(e.target.value.replace(/\D/g, '').slice(0, 4))}
            />
            <div className="shv-seg" style={{ visibility: mode === 'custom' ? 'visible' : 'hidden' }}>
              <button type="button" className={unit === 'month' ? 'on' : ''} onClick={() => setUnit('month')}>{t('scaleHistory.admin.unitMonth')}</button>
              <button type="button" className={unit === 'year' ? 'on' : ''} onClick={() => setUnit('year')}>{t('scaleHistory.admin.unitYear')}</button>
            </div>
            <button type="button" className="shv-bt sub shv-ml" disabled={busy || (mode === 'custom' && wanted == null)} onClick={askKeep}>{t('scaleHistory.admin.change')}</button>
          </div>
        </div>
        <div className="shv-sec">
          <h5>{t('scaleHistory.admin.purgeTitle')}</h5>
          <div className="shv-pnr">
            <div className="shv-relpop">
              <button type="button" className="shv-datebtn" onClick={(e) => { e.stopPropagation(); setCal((v) => !v); }}>{slash(from)} 〜 {slash(to)} ▾</button>
              {cal && <RangeCalendar today={today} recordStart={recordStart} from={from} to={to} onPick={(a, b) => { setFrom(a); setTo(b); setCal(false); }} />}
            </div>
            <span className="shv-cnt">{count == null ? '—' : t('scaleHistory.admin.nRows', { n: kg(count) })}</span>
            <button type="button" className="shv-bt del shv-ml" disabled={!count || busy} onClick={() => { if (count) { setTyped(''); setNote(''); setAsk({ type: 'purge', n: count }); } }}>{t('scaleHistory.admin.purgeNext')}</button>
          </div>
          <p>{t('scaleHistory.admin.purgeNote')}</p>
        </div>
        <div className="shv-msg">{failed ? t('scaleHistory.admin.failed') : msg}</div>
        <div className="shv-sec shv-log">
          <h5>{t('scaleHistory.admin.log')}</h5>
          {logs.length === 0 ? <div>{t('scaleHistory.admin.logEmpty')}</div> : logs.map((l) => (
            <div key={l.id}>
              {slash(l.purgedAt.slice(0, 10))} {l.purgedAt.slice(11, 16)}{'\u3000'}{l.actor}{'\u3000'}
              {l.kind === 'SETTING'
                ? t('scaleHistory.admin.logSetting', { keep: l.note === 'forever' ? t('scaleHistory.admin.forever') : label(Number(l.note)) })
                : `${slash(l.fromDay) || t('scaleHistory.admin.logBegin')}〜${slash(l.toDay)}\u3000${t('scaleHistory.admin.nRows', { n: kg(l.events) })}${l.kind === 'RETENTION' ? `（${t('scaleHistory.admin.logAuto')}）` : ''}`}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
