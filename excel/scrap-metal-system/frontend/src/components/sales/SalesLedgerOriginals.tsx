import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { salesInspectionApi, type SaleOriginal, type SaleOriginalLink } from '../../api/salesRecords';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import {
  ORIGINAL_ACCEPT, ORIGINAL_MAX_ACTIVE, ORIGINAL_REASON_MAX, fileSizeLabel, isRetired, orderOriginals, originalKind, originalWhen, reasonProblem, replacementOf,
} from '../../utils/saleLedgerOriginals';
import { prepareOriginal } from '../../utils/saleOriginalFile';
import Modal from '../ui/Modal';
import Skeleton from '../ui/Skeleton';

/**
 * 売鉄記録の抽屉「仕切書の原本」（第 3 便 D）。
 *
 * 紙（FAX）が正本で、ここへ置くのはその写し（走査・写真・PDF）。保存したら変えられず消せない ——
 * できるのは取り下げ（理由つき・灰色で残る）と差し替え（新しい 1 枚＋旧い 1 枚の取り下げ）だけ。
 * 確定は原本が無くても止めない（宁可记错也不挡营业）。
 *
 * 席は固定（111）: 枚数が変わっても欄の高さは変わらず、絵は横へ流れる。「追加」は左端から動かない。
 * 読めなかったときは「0 枚」と言わず、読めなかったと言って読み直す釦を出す。
 */
const btn = 'inline-flex min-h-[32px] items-center justify-center whitespace-nowrap rounded-md border px-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40';
/** 原本を開く窓の層（抽屉の上。Escape はこの窓だけを閉じる） */
export const ORIGINAL_VIEW_LAYER = 'sales-ledger-original-view';

export interface LedgerOriginalsHandle {
  /** ファイルを選ぶ窓を開く（快捷键） */
  pick: () => void;
  /** 1 枚目を開く（快捷键） */
  openFirst: () => void;
}

const PaperIcon = ({ filled, className = '' }: { filled: boolean; className?: string }) =>
  <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" fill="none" stroke={filled ? 'var(--card-bg, #fff)' : 'currentColor'} />
  </svg>;

/** 一覧の印。原本が在る＝塗り・無い＝線だけ・分からない（旧い後端）＝席だけ。幅は固定（111） */
export function OriginalMark({ count }: { count: number | null }) {
  const { t } = useI18n();
  if (count == null) return <span className="inline-block h-4 w-4 shrink-0" data-testid="sales-ledger-original-mark" data-originals="unknown" />;
  const label = count > 0 ? t('saleLedger.orig.mark.has', { count }) : t('saleLedger.orig.mark.none');
  return <span role="img" aria-label={label} title={label} data-testid="sales-ledger-original-mark" data-originals={count}
    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center ${count > 0 ? 'accent-blue' : 'text-content-tertiary opacity-60'}`}>
    <PaperIcon filled={count > 0} />
  </span>;
}

export function LedgerOriginals({ slipIds, hostLayer, handleRef, onLinks, onChanged }: {
  slipIds: number[];
  /** 宿主（抽屉）の層。貼り付け・ドロップはこの層が最前面のときだけ拾う */
  hostLayer: string;
  handleRef?: Ref<LedgerOriginalsHandle>;
  /** 読むたびに、この仕切の生きている結びを宿主へ（一覧の印を差し替える） */
  onLinks: (slipIds: number[], links: SaleOriginalLink[]) => void;
  /** 取り込んだ・取り下げた・差し替えた（経緯を読み直す） */
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const ids = slipIds.join(',');
  const [list, setList] = useState<SaleOriginal[] | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const busyRef = useRef(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLElement>(null);
  const shownFor = useRef('');
  const linksRef = useRef(onLinks);
  const changedRef = useRef(onChanged);
  useEffect(() => { linksRef.current = onLinks; changedRef.current = onChanged; });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = useCallback(async (forIds: string): Promise<SaleOriginal[] | null> => {
    const numbers = forIds.split(',').map(Number);
    try {
      const r = await salesInspectionApi.originals(numbers);
      if (!alive.current) return null;
      shownFor.current = forIds;
      const next = r.data.originals ?? [];
      setList(next); setFailed('');
      if (r.data.links) linksRef.current(numbers, r.data.links);
      return next;
    } catch (err) {
      // 取り込んだ・取り下げた後の読み直しに失敗したら、前の並び（旧い枚数）を出したままにしない。読めなかったと言う
      if (alive.current) { setList(null); setFailed(getApiErrorMessage(err, t('saleLedger.orig.failed'))); }
      return null;
    }
  }, [t]);
  useEffect(() => {
    // 別の仕切へ移ったら前の絵を出さない。同じ仕切の読み直しは前の並びを出したまま（111）
    if (shownFor.current !== ids) { setList(null); setFailed(''); }
    void read(ids);
  }, [ids, attempt, read]);

  const ordered = useMemo(() => (list == null ? [] : orderOriginals(list)), [list]);
  const active = ordered.filter(o => !isRetired(o));

  const take = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    if (busyRef.current) { toast.error(t('saleLedger.orig.busyNow'), { id: 'sale-original-busy' }); return; }
    // 上限は後端も断る。読めていないとき（枚数が分からない）は数えずに送って後端に任せる
    const room = list == null ? files.length : Math.max(0, ORIGINAL_MAX_ACTIVE - list.filter(o => !isRetired(o)).length);
    const todo = files.slice(0, room);
    if (todo.length < files.length) toast.error(t('saleLedger.orig.reject.full', { max: ORIGINAL_MAX_ACTIVE, count: files.length - todo.length }));
    if (todo.length === 0) return;
    busyRef.current = true;
    setBusy({ done: 0, total: todo.length });
    let saved = 0;
    const numbers = ids.split(',').map(Number);
    try {
      for (let i = 0; i < todo.length; i += 1) {
        const file = todo[i];
        const name = file.name || t('saleLedger.orig.noName');
        const prepared = await prepareOriginal(file);
        if (!prepared.ok) {
          toast.error(t(`saleLedger.orig.reject.${prepared.why}`, { name }));
        } else {
          try {
            await salesInspectionApi.addOriginal({ slipIds: numbers, file: prepared.upload });
            saved += 1;
          } catch (err) {
            toast.error(t('saleLedger.orig.addFailed', { name, reason: getApiErrorMessage(err, t('saleLedger.orig.addFailedUnknown')) }));
          }
        }
        if (alive.current) setBusy({ done: i + 1, total: todo.length });
      }
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
    if (saved > 0) {
      toast.success(t('saleLedger.orig.saved', { count: saved }));
      changedRef.current();
      if (alive.current) await read(ids);
    }
  }, [ids, list, read, t]);
  const takeRef = useRef(take);
  useEffect(() => { takeRef.current = take; });

  const pick = useCallback(() => { inputRef.current?.click(); }, []);
  useImperativeHandle(handleRef, () => ({
    pick,
    openFirst: () => { const first = ordered[0]; if (first) setViewing(first.id); },
  }), [ordered, pick]);

  // 貼り付け（Ctrl+V）とドロップ。抽屉が最前面のときだけ拾う（原本の窓・入金の窓が上に在る間は拾わない）
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!isTopLayer(hostLayer)) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      // 表計算の升目を写すと字と絵の両方が載る。欄に打っている最中の貼り付けは字のほうを通す
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
      if (typing && (e.clipboardData?.getData('text/plain') ?? '') !== '') return;
      e.preventDefault();
      void takeRef.current(files);
    };
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    let timer: number | undefined;
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      // 欄の外へ落としてもブラウザがそのファイルへ画面ごと移らないようにする（打ちかけの値が消える）
      e.preventDefault();
      if (!isTopLayer(hostLayer)) return;
      setDragOver(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setDragOver(false), 200);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      window.clearTimeout(timer); setDragOver(false);
      if (!isTopLayer(hostLayer)) return;
      const host = boxRef.current?.closest('[role="dialog"]');
      if (host && e.target instanceof Node && !host.contains(e.target)) return;
      void takeRef.current([...(e.dataTransfer?.files ?? [])]);
    };
    document.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.clearTimeout(timer);
    };
  }, [hostLayer]);

  const tile = 'relative flex h-20 w-[60px] shrink-0 items-center justify-center overflow-hidden rounded-md border text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600';
  const status = busy ? t('saleLedger.orig.busy', { done: busy.done, total: busy.total }) : t('saleLedger.orig.hint');
  return <section ref={boxRef} aria-labelledby="ledger-originals" data-testid="ledger-originals"
    className={`rounded-lg border px-3 pb-1 pt-2 ${dragOver ? 'border-blue-600 outline outline-2 outline-blue-600' : 'border-line'}`}>
    <div className="flex h-7 items-center gap-2">
      <h3 id="ledger-originals" className="shrink-0 font-semibold text-content-heading">{t('saleLedger.orig.title')}</h3>
      {/* 枚数の席は固定。読めていない間は「—」（0 枚と言わない） */}
      <span className="w-16 shrink-0 text-sm tabular-nums text-content-secondary" data-testid="ledger-originals-count">
        {list == null ? '—' : t('saleLedger.orig.count', { count: active.length })}</span>
      <span role="status" className="ml-auto min-w-0 flex-1 truncate text-right text-xs text-content-secondary" title={status}>{status}</span>
    </div>
    {/* 高さ 98px＝絵 80px＋横の滑り棒の分（Windows は棒が場所を取る。棒が出ても絵が欠けず、欄の高さも変わらない・111） */}
    <div className="mt-2 flex h-[98px] items-start gap-2 overflow-x-auto overflow-y-hidden [scrollbar-width:thin]">
      <input ref={inputRef} type="file" accept={ORIGINAL_ACCEPT} multiple hidden data-testid="ledger-originals-input"
        onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void take(files); }} />
      <button type="button" onClick={pick} disabled={busy != null} title={t('saleLedger.orig.addTitle')} data-testid="ledger-originals-add"
        className={`${tile} flex-col gap-1 border-dashed border-blue-600 text-blue-700 hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40 dark:text-blue-400`}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        <span>{t('saleLedger.orig.add')}</span>
      </button>
      {/* 追加の右は同じ席で入れ替える（111）: 読めなかった／読んでいる／まだ無い／絵の並び */}
      {list == null && failed ? <p className="flex h-20 min-w-0 flex-1 items-center gap-2 text-sm accent-red" role="alert">
        <span className="min-w-0 flex-1">{failed}</span>
        <button type="button" className={`${btn} border-line text-content`} onClick={() => setAttempt(a => a + 1)}>{t('saleLedger.orig.retry')}</button>
      </p>
        : list == null ? <div className="flex gap-2" aria-label={t('saleLedger.orig.loading')}>{[0, 1, 2].map(i => <Skeleton key={i} className="h-20 w-[60px] rounded-md" />)}</div>
        : ordered.length === 0 ? <p className="flex h-20 items-center text-sm text-content-secondary">{t('saleLedger.orig.none')}</p>
        : ordered.map((o, i) => {
          const retired = isRetired(o);
          const name = o.fileName || t('saleLedger.orig.noName');
          return <button key={o.id} type="button" onClick={() => setViewing(o.id)} data-testid="ledger-original-tile" data-retired={retired || undefined}
            aria-label={t(retired ? 'saleLedger.orig.tileRetired' : 'saleLedger.orig.tile', { n: i + 1, name })} title={name}
            className={`${tile} border-line bg-surface-alt hover:border-blue-600 ${retired ? 'opacity-50 grayscale' : ''}`}>
            {o.thumbBase64 && o.thumbMime
              ? <img src={`data:${o.thumbMime};base64,${o.thumbBase64}`} alt="" className="h-full w-full object-cover" draggable={false} />
              : <span className="flex flex-col items-center gap-1 text-content-secondary"><PaperIcon filled={false} className="h-6 w-6" />{originalKind(o.mime) === 'pdf' ? 'PDF' : ''}</span>}
            {retired && <span className="absolute inset-x-0 bottom-0 bg-black/70 py-0.5 text-center text-[10px] font-semibold text-white">{t('saleLedger.orig.retiredBadge')}</span>}
          </button>;
        })}
    </div>
    {viewing != null && list != null && ordered.some(o => o.id === viewing) && <OriginalViewer list={ordered} id={viewing} onPick={setViewing} onClose={() => setViewing(null)}
      onDone={async next => { changedRef.current(); await read(ids); if (alive.current && next != null) setViewing(next); }}
      onRefused={() => { void read(ids); }} />}
  </section>;
}

type Mode = 'none' | 'retire' | 'replace';

/** 原本 1 枚を大きく見る窓。右に素性（名前・大きさ・誰がいつ・sha256）と、取り下げ・差し替え */
function OriginalViewer({ list, id, onPick, onClose, onDone, onRefused }: {
  list: SaleOriginal[]; id: number; onPick: (id: number) => void; onClose: () => void;
  /** 取り下げた・差し替えた。next＝次に見せる原本（差し替えた新しい 1 枚） */
  onDone: (next: number | null) => Promise<void>;
  /** 後端に断られた（ほかの人が先に取り下げた等）。画面の状態が古いかもしれないので読み直す */
  onRefused: () => void;
}) {
  const { t } = useI18n();
  useLayer(ORIGINAL_VIEW_LAYER, true);
  const index = Math.max(0, list.findIndex(o => o.id === id));
  const o = list[index];
  const retired = isRetired(o);
  const kind = originalKind(o.mime);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<Mode>('none');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true; let made = '';
    setUrl(''); setFailed(false);
    salesInspectionApi.originalContent(o.id)
      .then(r => { if (!live) return; made = URL.createObjectURL(new Blob([r.data], { type: o.mime })); setUrl(made); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [o.id, o.mime, attempt]);
  // 別の 1 枚へ移ったら打ちかけの理由を持ち越さない
  useEffect(() => { setMode('none'); setReason(''); setFile(null); setNote(''); }, [o.id]);

  const go = (step: number) => { const next = list[index + step]; if (next) onPick(next.id); };
  const newer = retired ? replacementOf(list, o.id) : null;
  const older = o.replacesId != null ? list.find(x => x.id === o.replacesId) ?? null : null;
  const name = o.fileName || t('saleLedger.orig.noName');

  const submit = async () => {
    const problem = reasonProblem(reason);
    if (problem) { setNote(t(`saleLedger.orig.reason.${problem}`)); return; }
    if (mode === 'replace' && !file) { setNote(t('saleLedger.orig.noFile')); return; }
    setSending(true); setNote('');
    try {
      let replacement;
      if (mode === 'replace' && file) {
        const prepared = await prepareOriginal(file);
        if (!prepared.ok) { setNote(t(`saleLedger.orig.reject.${prepared.why}`, { name: file.name || t('saleLedger.orig.noName') })); return; }
        replacement = prepared.upload;
      }
      const r = await salesInspectionApi.retireOriginal(o.id, { reason: reason.trim(), ...(replacement ? { replacement } : {}) });
      toast.success(t(replacement ? 'saleLedger.orig.replaced' : 'saleLedger.orig.retired'));
      setMode('none'); setReason(''); setFile(null);
      await onDone(r.data.replacement?.id ?? null);
    } catch (err) {
      setNote(getApiErrorMessage(err, t('saleLedger.orig.retireFailed')));
      onRefused();
    } finally {
      setSending(false);
    }
  };

  const row = 'grid grid-cols-[5.5rem_1fr] gap-x-2 py-1';
  return <Modal title={t('saleLedger.orig.view.title', { n: index + 1, total: list.length })} ariaLabel={t('saleLedger.orig.view.title', { n: index + 1, total: list.length })}
    onClose={onClose} maxWidth="max-w-6xl" mobileFull>
    <div className="grid md:h-[min(78vh,860px)] md:grid-cols-[minmax(0,1fr)_320px]" data-testid="ledger-original-viewer">
      <div className="flex h-[52vh] min-h-0 items-center justify-center overflow-auto bg-surface-alt md:h-auto">
        {/* 3 つの状態は同じ席で入れ替える（111） */}
        {failed ? <p className="flex flex-col items-center gap-2 text-sm accent-red" role="alert">
          {t('saleLedger.orig.view.failed')}
          <button type="button" className={`${btn} border-line text-content`} onClick={() => setAttempt(a => a + 1)}>{t('saleLedger.orig.retry')}</button>
        </p>
          : !url ? <p className="text-sm text-content-secondary">{t('saleLedger.orig.view.loading')}</p>
          : kind === 'pdf' ? <iframe src={url} title={name} className="h-full w-full border-0 bg-white" data-testid="ledger-original-pdf" />
          : <img src={url} alt={name} className={`max-h-full max-w-full object-contain ${retired ? 'opacity-60' : ''}`} data-testid="ledger-original-image" />}
      </div>
      <aside className="flex min-h-0 flex-col gap-2 overflow-y-auto border-t border-line p-3 text-sm md:border-l md:border-t-0">
        <div className="flex items-center gap-1">
          <button type="button" disabled={index === 0} onClick={() => go(-1)} className={`${btn} w-16 border-line text-content`}>{t('saleLedger.orig.view.prev')}</button>
          <button type="button" disabled={index >= list.length - 1} onClick={() => go(1)} className={`${btn} w-16 border-line text-content`}>{t('saleLedger.orig.view.next')}</button>
          {/* 読めるまでは押せない釦として席だけ置く（111） */}
          {url ? <a href={url} target="_blank" rel="noopener noreferrer" className={`${btn} ml-auto border-line text-content`}>{t('saleLedger.orig.view.openTab')}</a>
            : <span aria-hidden="true" className={`${btn} ml-auto border-line text-content opacity-40`}>{t('saleLedger.orig.view.openTab')}</span>}
        </div>
        <dl className="divide-y divide-line">
          <div className={row}><dt className="text-content-secondary">{t('saleLedger.orig.view.file')}</dt><dd className="break-all">{name}</dd></div>
          <div className={row}><dt className="text-content-secondary">{t('saleLedger.orig.view.size')}</dt><dd className="tabular-nums">{fileSizeLabel(o.byteSize)}</dd></div>
          <div className={row}><dt className="text-content-secondary">{t('saleLedger.orig.view.added')}</dt><dd className="tabular-nums">{originalWhen(o.createdAt)}<br />{o.createdBy ?? '—'}</dd></div>
          <div className={row}><dt className="text-content-secondary">SHA-256</dt><dd className="break-all font-mono text-xs" data-testid="ledger-original-sha">{o.sha256}</dd></div>
          <div className={row}><dt className="text-content-secondary">{t('saleLedger.orig.view.state')}</dt>
            <dd data-testid="ledger-original-state">{retired
              ? <><span className="font-semibold accent-amber">{t('saleLedger.orig.view.retired')}</span><br /><span className="tabular-nums">{originalWhen(o.retiredAt)}</span>{' '}{o.retiredBy ?? '—'}<br />{t('saleLedger.orig.view.reason', { reason: o.retireReason ?? '—' })}</>
              : <span className="font-semibold accent-green">{t('saleLedger.orig.view.active')}</span>}</dd></div>
        </dl>
        {/* 差し替えの前後へ移る釦。無いときも席は取っておく（111） */}
        <div className="flex h-8 gap-1">
          {newer && <button type="button" onClick={() => onPick(newer.id)} className={`${btn} border-line text-content`}>{t('saleLedger.orig.view.newer')}</button>}
          {older && <button type="button" onClick={() => onPick(older.id)} className={`${btn} border-line text-content`}>{t('saleLedger.orig.view.older')}</button>}
        </div>
        <p className="text-xs text-content-secondary">{t('saleLedger.orig.view.locked')}</p>
        {/* 取り下げ・差し替えの席（高さ固定）。釦 2 つと、理由を打つ欄をその場で入れ替える（111） */}
        <div className="mt-auto h-[11.5rem] shrink-0" data-testid="ledger-original-actions">
          {retired ? <p className="text-xs text-content-tertiary">{t('saleLedger.orig.view.retiredNote')}</p>
            : mode === 'none' ? <div className="flex gap-2">
              <button type="button" onClick={() => { setMode('replace'); setNote(''); }} className={`${btn} flex-1 border-blue-600 text-blue-700 dark:text-blue-400`}>{t('saleLedger.orig.replace')}</button>
              <button type="button" onClick={() => { setMode('retire'); setNote(''); }} className={`${btn} flex-1 border-line text-content`}>{t('saleLedger.orig.retire')}</button>
            </div>
            : <form className="flex h-full flex-col gap-1.5" onSubmit={e => { e.preventDefault(); void submit(); }}>
              <label className="flex flex-col gap-1 text-xs text-content-secondary">{t(mode === 'replace' ? 'saleLedger.orig.reasonReplace' : 'saleLedger.orig.reasonRetire')}
                <input type="text" value={reason} maxLength={ORIGINAL_REASON_MAX} autoFocus onChange={e => { setReason(e.target.value); setNote(''); }}
                  placeholder={t('saleLedger.orig.reasonPlaceholder')} data-testid="ledger-original-reason"
                  className="h-9 rounded border border-line bg-surface-input px-2 text-sm text-content" />
              </label>
              {/* 新しいファイルの席。取り下げだけのときは空けておく（111） */}
              <div className="flex h-8 items-center gap-2">
                {mode === 'replace' && <>
                  <input ref={fileRef} type="file" accept={ORIGINAL_ACCEPT} hidden data-testid="ledger-original-replace-input"
                    onChange={e => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; setNote(''); }} />
                  <button type="button" onClick={() => fileRef.current?.click()} className={`${btn} shrink-0 border-line text-content`}>{t('saleLedger.orig.pickFile')}</button>
                  <span className="min-w-0 flex-1 truncate text-xs text-content-secondary" title={file?.name}>{file?.name ?? t('saleLedger.orig.noFileYet')}</span>
                </>}
              </div>
              <p className="h-8 overflow-hidden text-xs accent-red" role="status">{note}</p>
              <div className="mt-auto flex gap-2">
                <button type="button" disabled={sending} onClick={() => { setMode('none'); setNote(''); }} className={`${btn} flex-1 border-line text-content`}>{t('saleLedger.orig.cancel')}</button>
                <button type="submit" disabled={sending} className={`${btn} flex-1 border-blue-600 bg-blue-600 text-white`}>{t(mode === 'replace' ? 'saleLedger.orig.replace' : 'saleLedger.orig.retire')}</button>
              </div>
            </form>}
        </div>
      </aside>
    </div>
  </Modal>;
}
