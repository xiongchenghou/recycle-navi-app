import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getApiErrorMessage } from '../../api/client';
import { salesInspectionApi, type SaleDocumentAudience, type SaleDocumentList, type SaleDocumentMeta } from '../../api/salesRecords';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { formatYen } from '../../utils/money';
import { documentFileName, documentOutlook, documentWhen, orderDocuments, printedVersion } from '../../utils/saleLedgerDocuments';
import Modal from '../ui/Modal';

/**
 * 売鉄記録の抽屉「売上明細書」（第 3 便 A・裁定 261）。
 *
 * 買主へ渡す紙（買主用）と綴じる紙（社内用）を作る窓。<b>開いただけでは何も作らない</b> —— 釦を押した時に初めて紙ができる
 * （確定した数字で初めて作った時に版が 1 つ付き、経緯に残る。覗いただけで「出力」と記録しない）。
 * 確定前でも作れる（紙の角に「未確定」・版も記録も残らない）。請求書ではなく、作っても伝票は錠されない。
 *
 * 席は固定（111）: 左の紙の台・右の説明・釦・版の一覧は、読み込み中／失敗／0 件／何件でも同じ場所・同じ大きさ。
 * 読めなかったときは「版は無い」「未確定」と言わず、読めなかったと言って読み直す釦を出す。
 */
const btn = 'inline-flex min-h-[32px] items-center justify-center whitespace-nowrap rounded-md border px-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40';
/** 明細書の窓の層（抽屉の上。Escape はこの窓だけを閉じる） */
export const DOCUMENT_LAYER = 'sales-ledger-document';

type Shown = { url: string; name: string; version: number | null; audience: SaleDocumentAudience };
type Busy = SaleDocumentAudience | number | null;

export function LedgerDocumentDialog({ slipIds, date, buyerName, beforePrint, onPrinted, onClose }: {
  slipIds: number[];
  /** 仕切の日（yyyy-MM-dd） */
  date: string;
  buyerName: string;
  /** 作る前に、打ちかけの明細を保存し切る。false＝保存できていない明細がある（宿主が理由を言う）ので作らない */
  beforePrint: () => Promise<boolean>;
  /** 作った（経緯を読み直す） */
  onPrinted: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  useLayer(DOCUMENT_LAYER, true);
  const ids = slipIds.join(',');
  const [list, setList] = useState<SaleDocumentList | null>(null);
  const [listFailed, setListFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const [paperFailed, setPaperFailed] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const urlRef = useRef('');
  const beforeRef = useRef(beforePrint);
  const printedRef = useRef(onPrinted);
  useEffect(() => { beforeRef.current = beforePrint; printedRef.current = onPrinted; });
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; if (urlRef.current) URL.revokeObjectURL(urlRef.current); };
  }, []);

  const read = useCallback(async (forIds: string) => {
    try {
      const r = await salesInspectionApi.documents(forIds.split(',').map(Number));
      if (!alive.current) return;
      setList(r.data); setListFailed('');
    } catch (err) {
      // 作った後の読み直しに失敗したら、前の一覧（旧い版の数）を出したままにしない
      if (alive.current) { setList(null); setListFailed(getApiErrorMessage(err, t('saleLedger.doc.listFailed'))); }
    }
  }, [t]);
  useEffect(() => { void read(ids); }, [ids, attempt, read]);

  const outlook = useMemo(() => documentOutlook(list), [list]);
  const versions = useMemo(() => orderDocuments(list?.documents ?? []), [list]);

  const show = (data: Blob, headers: Record<string, unknown>, audience: SaleDocumentAudience, version: number | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    urlRef.current = url;
    setShown({ url, name: documentFileName(headers, date), version, audience });
    setPaperFailed('');
  };

  const run = async (what: Busy, job: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(what); setPaperFailed('');
    try {
      await job();
    } catch (err) {
      if (alive.current) setPaperFailed(getApiErrorMessage(err, t('saleLedger.doc.paperFailed')));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  };

  const make = (audience: SaleDocumentAudience) => run(audience, async () => {
    if (!(await beforeRef.current())) return;
    const r = await salesInspectionApi.printDocument({ slipIds: ids.split(',').map(Number), audience });
    if (!alive.current) return;
    const headers = r.headers as Record<string, unknown>;
    show(r.data, headers, audience, printedVersion(headers));
    printedRef.current();
    await read(ids);
  });

  const view = (d: SaleDocumentMeta) => run(d.id, async () => {
    const r = await salesInspectionApi.documentPdf(d.id);
    if (!alive.current) return;
    show(r.data, r.headers as Record<string, unknown>, 'BUYER', d.version);
  });

  const title = t('saleLedger.doc.title', { date, name: buyerName });
  const outlookText = listFailed ? ''
    : list == null ? t('saleLedger.doc.outlook.loading')
    : outlook.kind === 'draft' ? t('saleLedger.doc.outlook.draft')
    : outlook.kind === 'current' ? t('saleLedger.doc.outlook.current', { version: outlook.version })
    : outlook.kind === 'next' ? t(outlook.version > 1 ? 'saleLedger.doc.outlook.nextRevised' : 'saleLedger.doc.outlook.next', { version: outlook.version })
    : t('saleLedger.doc.outlook.unknown');
  const makeButton = (audience: SaleDocumentAudience, primary: boolean) => <div>
    <button type="button" disabled={busy != null} onClick={() => { void make(audience); }} data-testid={`ledger-document-make-${audience}`}
      className={`${btn} w-full ${primary ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content'}`}>
      {busy === audience ? t('saleLedger.doc.making') : t(`saleLedger.doc.make.${audience}`)}</button>
    <p className="mt-0.5 text-xs text-content-secondary">{t(`saleLedger.doc.help.${audience}`)}</p>
  </div>;

  return <Modal title={title} ariaLabel={title} onClose={onClose} maxWidth="max-w-6xl" mobileFull>
    <div className="grid md:h-[min(78vh,860px)] md:grid-cols-[minmax(0,1fr)_320px]" data-testid="ledger-document-dialog">
      <div className="flex h-[52vh] min-h-0 items-center justify-center overflow-auto bg-surface-alt md:h-auto" data-testid="ledger-document-paper">
        {/* 4 つの状態は同じ台で入れ替える（111） */}
        {paperFailed ? <p className="max-w-md px-4 text-center text-sm accent-red" role="alert">{paperFailed}</p>
          : busy != null ? <p className="text-sm text-content-secondary">{t('saleLedger.doc.making')}</p>
          : shown ? <iframe src={shown.url} title={shown.name} className="h-full w-full border-0 bg-white" data-testid="ledger-document-pdf" />
          : <p className="px-4 text-center text-sm text-content-secondary">{t('saleLedger.doc.empty')}</p>}
      </div>
      <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-t border-line p-3 text-sm md:border-l md:border-t-0">
        {/* いま作ると何が出るか。高さ固定（文が変わっても下を動かさない・111） */}
        <div className="h-[4.75rem] shrink-0 overflow-hidden" data-testid="ledger-document-outlook" data-outlook={listFailed ? 'failed' : list == null ? 'loading' : outlook.kind}>
          {listFailed ? <p className="flex items-start gap-2 accent-red" role="alert">
            <span className="min-w-0 flex-1">{listFailed}</span>
            <button type="button" className={`${btn} shrink-0 border-line text-content`} onClick={() => setAttempt(a => a + 1)}>{t('saleLedger.orig.retry')}</button>
          </p> : <p role="status" className={outlook.kind === 'draft' ? 'accent-amber' : 'text-content'}>{outlookText}</p>}
        </div>
        {makeButton('BUYER', true)}
        {makeButton('INTERNAL', false)}
        {/* 表示している紙。無いときも席と釦の形は置く（111） */}
        <div className="shrink-0">
          <p className="h-5 truncate text-xs text-content-secondary" data-testid="ledger-document-showing">
            {shown ? t(shown.version == null ? 'saleLedger.doc.showing.draft' : 'saleLedger.doc.showing.version',
              { version: shown.version ?? 0, audience: t(`saleLedger.doc.audience.${shown.audience}`) }) : ''}
          </p>
          <div className="mt-1 flex gap-2">
            {shown ? <>
              <a href={shown.url} target="_blank" rel="noopener noreferrer" className={`${btn} flex-1 border-line text-content`}>{t('saleLedger.orig.view.openTab')}</a>
              <a href={shown.url} download={shown.name} className={`${btn} flex-1 border-line text-content`} data-testid="ledger-document-save">{t('saleLedger.doc.save')}</a>
            </> : <>
              <span aria-hidden="true" className={`${btn} flex-1 border-line text-content opacity-40`}>{t('saleLedger.orig.view.openTab')}</span>
              <span aria-hidden="true" className={`${btn} flex-1 border-line text-content opacity-40`}>{t('saleLedger.doc.save')}</span>
            </>}
          </div>
        </div>
        <section aria-labelledby="ledger-document-versions" className="flex min-h-0 shrink-0 flex-col">
          <h3 id="ledger-document-versions" className="font-semibold text-content-heading">{t('saleLedger.doc.versions')}</h3>
          {/* 高さ固定の箱。何件でも下を動かさず、中で流す（111） */}
          <div className="mt-1 h-[11rem] overflow-y-auto rounded border border-line" data-testid="ledger-document-versions">
            {listFailed ? <p className="p-2 text-xs text-content-secondary">{t('saleLedger.doc.versionsUnknown')}</p>
              : list == null ? <p className="p-2 text-xs text-content-secondary">{t('saleLedger.doc.outlook.loading')}</p>
              : versions.length === 0 ? <p className="p-2 text-xs text-content-secondary">{t('saleLedger.doc.noVersions')}</p>
              : <ul className="divide-y divide-line">{versions.map(d => <li key={d.id}>
                <button type="button" disabled={busy != null} onClick={() => { void view(d); }} data-testid="ledger-document-version"
                  title={t('saleLedger.doc.viewVersion', { version: d.version })}
                  className="grid w-full grid-cols-[4.5rem_1fr] gap-x-2 px-2 py-1.5 text-left hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40">
                  <span className="font-semibold text-content-heading">{t('saleLedger.doc.versionRow', { version: d.version })}</span>
                  <span className="truncate text-right tabular-nums">{formatYen(Number(d.totalAmount))}</span>
                  <span className="col-span-2 truncate text-xs tabular-nums text-content-secondary">{documentWhen(d.createdAt)}{' '}{d.createdBy ?? '—'}</span>
                </button>
              </li>)}</ul>}
          </div>
        </section>
        <p className="mt-auto text-xs text-content-secondary">{t('saleLedger.doc.note')}</p>
      </aside>
    </div>
  </Modal>;
}
