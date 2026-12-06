import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { HANDOFF_CHIP_LABEL, reuseChipForReason, reuseChipIsReread } from '../../utils/counterHandoffRoute';
import type { Customer, CustomerContact } from '../../types';
import { customerApi } from '../../api/customers';
import { getApiErrorMessage } from '../../api/client';
import { toast } from 'sonner';
import { CANDIDATE_THUMB_SETTLE_MS, CandidateThumbStore } from './candidateThumbCache';
import { useAuthStore } from '../../stores/useAuthStore';
import { useI18n } from '../../i18n/useI18n';
import { customerCounterEvidence } from '../../utils/customerCounterEvidence';
import { customerIsSellTarget } from '../../utils/slipTypeGuard';
import CandidateHoverPreview from './CandidateHoverPreview';
import CandidateDriverStrip from './CandidateDriverStrip';
import { candidateDriverOrder } from '../../utils/candidateDrivers';

export interface CandidateRowFacts { actionKey: 'select' | 'selectScan' | 'selectConfirm'; corporate: boolean; salesMode: boolean; }

/** Protected historical FRONT only. Generic customer photos are a separate slot. */
export default function CustomerCandidateRow({ customer, testMode, context, salesMode, highlighted,
  identity, details, plate, history, actions, photo, onSelect, onContinue, onHover, onPreviewChange, thumbStore,
}: {
  customer: Customer; testMode?: boolean | null; context: string; salesMode?: boolean;
  highlighted: boolean; identity: ReactNode; details: ReactNode; plate: ReactNode | ((row: CandidateRowFacts) => ReactNode);
  history: ReactNode; actions: ReactNode; photo?: ReactNode;
  onSelect: () => void; onContinue?: (contact?: CustomerContact) => void; onHover: () => void;
  onPreviewChange?: (owner: string, open: boolean, options?: { closeIfFocusLeft?: boolean }) => void;
  /** 一覧が持つ小図の置き場（「検索中」で行が外れても要求を取り消さない・UX-019）。無ければ行が自分で持ち、外れたら取り消す */
  thumbStore?: CandidateThumbStore;
}) {
  const { t } = useI18n();
  const [ownThumbs] = useState(() => new CandidateThumbStore());
  useEffect(() => () => ownThumbs.clear(), [ownThumbs]);
  const thumbs = thumbStore ?? ownThumbs;
  const role = useAuthStore(s => s.role);
  const viewerId = useAuthStore(s => s.operatorId);
  const facts = customer.counterEvidence;
  const corporate = customer.corporate === true || facts?.requiresContact === true;
  const allowed = role === 'ADMIN' || role === 'OPERATOR';
  const ownerScope = `${context}:${customer.id}:${customer.updatedAt ?? ''}:${role}:${viewerId}:${testMode ?? 'unknown'}`;
  const [contactsEntry, setContactsEntry] = useState<{ scope: string; rows?: CustomerContact[]; failed?: boolean }>({ scope: '' });
  /** 名簿窓で直した・もう一度読む を押した後に読み直す */
  const [contactsReload, setContactsReload] = useState(0);
  const contacts = contactsEntry.scope === ownerScope ? contactsEntry.rows : undefined;
  const contactsFailed = contactsEntry.scope === ownerScope && contactsEntry.failed === true;
  /** 運転手の名前を証件の氏名へ（PUT は名前だけ変え、電話・主担当はそのまま送る）。10 秒は「元に戻す」 */
  const replaceContact = (next: CustomerContact) => setContactsEntry(prev => prev.scope === ownerScope && prev.rows
    ? { ...prev, rows: prev.rows.map(row => row.id === next.id ? { ...row, ...next } : row) } : prev);
  const putDriverName = (row: CustomerContact, name: string) => customerApi.updateContact(customer.id, row.id,
    { name, phone: row.phone ?? undefined, primary: row.primary });
  const renameDriver = async (row: CustomerContact) => {
    const next = (row.idDocumentName ?? '').trim();
    if (!next || next === row.name) return;
    try {
      const res = await putDriverName(row, next);
      replaceContact({ ...row, ...(res?.data ?? {}), name: res?.data?.name || next, idDocumentName: row.idDocumentName, idNameRelation: 'SAME' });
      toast.success(t('ui.customerSearch.idName.renamed', { before: row.name, after: next }), {
        duration: 10000,
        action: { label: t('ui.customerSearch.idName.undo'), onClick: () => {
          void putDriverName({ ...row, name: next }, row.name)
            .then(() => replaceContact(row))
            .catch(err => toast.error(getApiErrorMessage(err, t('ui.customerSearch.idName.failed'))));
        } },
      });
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('ui.customerSearch.idName.failed')));
    }
  };
  // 法人は会社の段に写しを出さない（誰の写しかは下段の司機カードが持つ・裁定 175）
  const hasFront = !salesMode && !corporate && facts?.hasFrontImage === true;
  const scope = `${ownerScope}:${corporate ? 'corporate' : 'individual'}:${hasFront}`;
  // 小図の読み込みは検索の打ち直し（context の searchKey）・受付の試験状態では変わらない画像なので、それらを含まない鍵で持つ。
  // scope で持つと 1 文字打つごとに読み込み中の要求を取り消して同じ画像を取り直し、小図が消えたまま閲覧監査だけが増えていた
  // （診断 11-14 UX-019: 取消 380 回・本番の VIEW 674 行）。鍵が変わるのは客・档案の更新・閲覧者・写しの有無が変わったときだけ。
  const imageScope = `${customer.id}:${customer.updatedAt ?? ''}:${role}:${viewerId}:${corporate ? 'corporate' : 'individual'}:${hasFront}`;
  const subjectName = customer.name;
  const thumbRef = useRef<HTMLDivElement>(null);
  const [nearbyScope, setNearbyScope] = useState<string | null>(null);
  const nearby = nearbyScope === ownerScope;
  /** 一度でも見える所へ来た小図の鍵（検索の打ち直しで外さない） */
  const [imageNearScope, setImageNearScope] = useState<string | null>(null);
  const imageNearby = imageNearScope === imageScope;
  // 「検索中」で行が外れて付き直っても、読めた小図は最初の描画から出す（UX-019 再発・candidateThumbCache）
  const [loaded, setLoaded] = useState<{ scope: string; image?: string; failed?: boolean; decoded?: boolean }>(
    () => { const cached = thumbs.peek(imageScope); return cached ? { scope: imageScope, ...cached } : { scope: '' }; });
  /** 証件の小図に鼠標が乗っている間の位置（押す働きは持たない・押せば行と同じく選ぶ） */
  const [thumbHover, setThumbHover] = useState<{ scope: string; rect: DOMRect } | null>(null);
  const image = allowed && hasFront && loaded.scope === imageScope ? loaded.image : undefined;
  const failed = allowed && hasFront && loaded.scope === imageScope && loaded.failed === true;
  const decoded = !!image && loaded.decoded === true;
  const previewChangeRef = useRef(onPreviewChange);
  useLayoutEffect(() => { previewChangeRef.current = onPreviewChange; });
  // 司機の帯の入力欄・窓へ焦点が移る間だけ親へ伝える「保持」の鍵（REQ06）。解放は<b>登記した鍵</b>でだけ行う ——
  // 探す欄から窓へ移ると窓の鍵が先に立つので、探す欄の blur が窓の保持を外してはいけない（1.3 HOLD と同じ作法）
  const holdRef = useRef<string | null>(null);
  const hold = (key: string) => {
    if (holdRef.current && holdRef.current !== key) previewChangeRef.current?.(holdRef.current, false);
    holdRef.current = key;
    previewChangeRef.current?.(key, true);
  };
  const release = (key: string, options?: { closeIfFocusLeft?: boolean }) => {
    if (holdRef.current !== key) return;
    holdRef.current = null;
    previewChangeRef.current?.(key, false, options);
  };
  // 帯が消える（販売へ切り替わる・表示資格を失う）／行の帰属（ownerScope）が変わる／行ごと消えるときも保持を解く
  const driverStripShown = corporate && !salesMode && allowed;
  useEffect(() => () => {
    const key = holdRef.current;
    holdRef.current = null;
    if (key) previewChangeRef.current?.(key, false);
  }, [driverStripShown, ownerScope]);

  // Read only visible/nearby rows. Abort and ignore late responses when identity or viewer changes.
  useEffect(() => {
    const element = thumbRef.current;
    if (!element || !allowed || salesMode || (!hasFront && !corporate)) return;
    if (typeof IntersectionObserver === 'undefined') { setNearbyScope(ownerScope); setImageNearScope(imageScope); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setNearbyScope(ownerScope); setImageNearScope(imageScope); observer.disconnect(); }
    }, { root: element.closest('.customer-dropdown-scroll'), rootMargin: '40px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [allowed, hasFront, corporate, salesMode, ownerScope, imageScope]);

  useEffect(() => {
    if (!nearby || !allowed || !corporate || salesMode) return;
    const controller = new AbortController(); let current = true;
    void customerApi.listContacts(customer.id, controller.signal).then(({ data }) => {
      if (current) setContactsEntry({ scope: ownerScope, rows: Array.isArray(data)
        ? data.filter(row => row.customerId === customer.id) : [] });
    }).catch(() => { if (current) setContactsEntry({ scope: ownerScope, failed: true }); });
    return () => { current = false; controller.abort(); };
  }, [nearby, allowed, corporate, salesMode, customer.id, ownerScope, contactsReload]);

  // 要求は行ではなく candidateThumbCache が持つ。待つ間（CANDIDATE_THUMB_SETTLE_MS）に行が外れれば取らない。行が外れても abort しない（外すと打つたびに取消・取り直しになる）。
  // 行の後始末は「遅れて戻った結果を、もう別の鍵になった行へ書かない」ことだけ
  useEffect(() => {
    if (!imageNearby || !allowed || !hasFront) return;
    let current = true;
    const run = () => {
      timer = null;
      void thumbs.load(customer.id, imageScope).then(result => {
        if (current) setLoaded(previous => previous.scope === imageScope && previous.image === result.image && !result.failed
          ? previous : { scope: imageScope, ...result });
      });
    };
    // 候補が落ち着くまで待ってから取る（一瞬だけ出た客は要求も閲覧監査も残さない・大王 2026-11-20）。既に在る要求には待たずに乗る
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (thumbs.has(imageScope)) run();
    else timer = setTimeout(run, CANDIDATE_THUMB_SETTLE_MS);
    return () => { current = false; if (timer !== null) clearTimeout(timer); };
  }, [imageNearby, allowed, hasFront, customer.id, imageScope, thumbs]);

  const evidence = customerCounterEvidence(customer, testMode);
  const reusable = testMode === true ? facts?.reusableFrontTest
    : testMode === false ? facts?.reusableFrontLive
    : facts?.reusableFrontLive === facts?.reusableFrontTest ? facts?.reusableFrontLive : undefined;
  // 使えない理由は釦の予告と同じ判断（後端 preview）。理由が来たときだけ「期限切れ・要再読取」等に替える（卡答 ②）
  const reuseReason = testMode === true ? facts?.reuseReasonTest
    : testMode === false ? facts?.reuseReasonLive
    : facts?.reuseReasonLive === facts?.reuseReasonTest ? facts?.reuseReasonLive : undefined;
  const reuseChip = reusable === false ? reuseChipForReason(reuseReason) : undefined;
  const phone = corporate ? undefined : customer.phone?.trim();
  const tone = failed ? 'failed'
    : reusable === false ? 'scan' : reusable === true && decoded
      ? facts?.phonePresent === false && !phone ? 'phone'
        : facts?.phonePresent === true && phone ? 'confirm' : 'unknown'
      : 'unknown';
  const stateKey = tone === 'confirm' ? 'ui.customerSearch.candidate.ready'
    : tone === 'phone' ? 'ui.customerSearch.candidate.phone'
    : tone === 'scan' ? 'ui.customerSearch.candidate.scan'
    : failed ? 'ui.customerSearch.candidate.failed'
    : corporate ? 'ui.customerSearch.candidate.contact' : 'ui.customerSearch.candidate.unknown';
  // 売り先（フラグまたは販売実績）に買取の証件案内を出さない（大王 2026-11-06・裁定 46）。写しがあれば小図は見せる
  const sellTarget = customerIsSellTarget(customer);
  const placeholderKey = salesMode || (sellTarget && !hasFront) ? 'ui.customerSearch.candidate.customer'
    : corporate ? 'ui.customerSearch.candidate.contact'
    : !allowed && hasFront ? 'ui.customerSearch.candidate.restricted'
    : failed ? 'ui.customerSearch.evidence.imageFailed'
    : hasFront ? 'ui.customerSearch.evidence.imageLoading'
    : facts?.hasFrontImage === false && facts?.hasBackImage === false ? 'ui.customerSearch.candidate.noImage'
    : facts?.hasBackImage === true ? 'ui.customerSearch.evidence.backOnly'
    : 'ui.customerSearch.evidence.documentUnknown';
  const actionKey = !onContinue || salesMode || sellTarget || corporate || tone === 'failed' || tone === 'unknown'
    ? 'ui.customerSearch.candidate.select'
    : tone === 'scan' ? 'ui.customerSearch.candidate.selectScan' : 'ui.customerSearch.candidate.selectConfirm';

  // 🔴 大王 2026-10-12「点击或双击无法选中这个客户…点击了没反应」: 説明・状態の文言も行の一部として押せば客を選ぶ
  //    （REQ-20261005-03 の「説明文言は選ばない」を撤回）。選ばないのは自分の働きを持つ物（司機カード・確認／スキャン・操作釦）だけ。
  // 🔴 裁定 175: 司機カードを押す＝会社＋今回の司機を一緒に選ぶ。行の他の所は従来どおり会社だけ。
  // 🔴 大王 2026-10-24 問答卡「点哪里都选客」: 証件の小図・司機の小図も押せば選ぶ（拡大は hover だけ）。7445 の法人行で
  //    司機の小図を押すと拡大が開いて選べず、客を待たせた（本番の軌跡 14:18:30〜44）
  return <div role="button" tabIndex={0}
    data-trace-name="candidate-row"
    aria-label={t('ui.customerSearch.selectCustomerAria', { name: subjectName })}
    onMouseDown={event => {
      // 自分の働きを持つ物（釦・入力欄・窓）は任せる。入力欄は焦点を取れないと打てないので既定動作を止めない
      if ((event.target as Element).closest('button, a, input, select, [role="dialog"]')) return;
      // 司機の「全部」の枠（data-candidate-no-select）の余白は選ばない。ただし既定動作（焦点移動）は止める —— 止めないと
      // 車号欄が blur して親（SlipForm keepFieldOpen）が 250ms 後に候補一覧ごと畳んでしまう（REQ03 F1・実ブラウザ）。
      if ((event.target as Element).closest('[data-candidate-no-select]')) { event.preventDefault(); return; }
      event.preventDefault(); onSelect();
    }}
    onKeyDown={event => {
      if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault(); onSelect();
    }}
    onMouseEnter={onHover}
    className={`group cursor-pointer customer-candidate-row ${highlighted ? 'customer-candidate-row--highlighted bg-blue-500/10' : ''}`}>
    <div ref={thumbRef} className="customer-candidate-thumb">
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- hover は見せるだけ。押す働きは行が持つ */}
      {image ? <span className="customer-candidate-thumb-image" data-testid="candidate-id-thumb"
        onMouseEnter={event => setThumbHover({ scope, rect: event.currentTarget.getBoundingClientRect() })}
        onMouseLeave={() => setThumbHover(null)}
        onLoadCapture={() => setLoaded(previous => previous.scope === imageScope ? { ...previous, decoded: true } : previous)}
        onErrorCapture={() => setLoaded(previous => previous.scope === imageScope ? { scope: imageScope, failed: true } : previous)}>
        <img src={image} alt={t('ui.customerSearch.evidence.imageAlt', { name: subjectName })} draggable={false} />
        {thumbHover?.scope === scope && <CandidateHoverPreview anchor={thumbHover.rect} src={image} />}
      </span> : driverStripShown ? <div className="customer-candidate-corp" data-testid="candidate-corp-badge">
        <svg width="26" height="22" viewBox="0 0 26 22" fill="none" aria-hidden="true">
          <path d="M3 21V5l8-4v20M11 21V8l12 4v9M1 21h24M6 8h2M6 12h2M6 16h2M15 14h2M19 14h1M15 18h2M19 18h1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
        <b>{t('ui.customerSearch.drivers.corpBadge')}</b>
        <span>{contacts ? t('ui.customerSearch.drivers.corpCount', { n: candidateDriverOrder(contacts, customer.id).length })
          : t('ui.customerSearch.drivers.corpCountLoading')}</span>
      </div> : <div className="customer-candidate-placeholder">
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none" aria-hidden="true">
          <rect x="1" y="1" width="26" height="20" rx="3" stroke="currentColor" />
          <circle cx="8" cy="8" r="3" stroke="currentColor" /><path d="M4 17v-2a4 4 0 0 1 8 0v2M16 7h7M16 11h7M16 15h5" stroke="currentColor" />
        </svg><span role="status">{t(placeholderKey)}</span>
      </div>}
    </div>
    <div className="customer-candidate-identity">
      <div className="customer-candidate-name">{identity}</div>
      {phone && <div className="customer-candidate-phone" data-candidate-phone>{phone}</div>}
      {details}{photo}
    </div>
    <div className="customer-candidate-plate">{typeof plate === 'function' ? plate({ actionKey: actionKey.replace('ui.customerSearch.candidate.', '') as CandidateRowFacts['actionKey'], corporate, salesMode: !!salesMode }) : plate}</div>
    <div className="customer-candidate-status">
      {/* 法人は状態牌を出さない（誰が来たかで変わるので、下段の司機カードが 1 人ずつ言う・裁定 175） */}
      {!salesMode && !sellTarget && !driverStripShown && <><span className={`customer-candidate-state customer-candidate-state--${tone}`} data-testid="candidate-state">{tone === 'scan' && reuseChip
        ? t(reuseChipIsReread(reuseReason) ? 'ui.customerSearch.candidate.scanReason' : 'ui.customerSearch.candidate.scanReasonFirst',
          { reason: t(HANDOFF_CHIP_LABEL[reuseChip]) })
        : t(stateKey)}</span>
        {!corporate && <><span className="sr-only">{t(evidence.documentKey)}</span><span className="sr-only">{t(evidence.phoneKey)}</span></>}</>}
      {history}
    </div>
    <div className="customer-candidate-actions">
      {/* 行のどこを押しても選べるので、素の「選択」釦は置かない（Q-20261008-05）。
          iPad へ渡す「確認／スキャン」釦は別の働きなので残す */}
      {actionKey !== 'ui.customerSearch.candidate.select' && <button type="button" className={`customer-candidate-select ${actionKey === 'ui.customerSearch.candidate.selectScan' ? 'customer-candidate-select--scan' : ''}`}
        onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}
        onClick={event => { event.stopPropagation(); onContinue?.(); }}>
        {t(actionKey)}
      </button>}{actions}
    </div>
    {driverStripShown && <CandidateDriverStrip customer={customer} testMode={testMode} contacts={contacts} failed={contactsFailed}
      holdKey={scope} onHold={hold} onRelease={release}
      onReload={() => { setContactsEntry({ scope: '' }); setContactsReload(n => n + 1); }}
      onPickDriver={contact => { if (onContinue) onContinue(contact); else onSelect(); }}
      onNewDriver={onContinue ? () => onContinue() : undefined}
      onRename={contact => { void renameDriver(contact); }} />}
  </div>;
}
