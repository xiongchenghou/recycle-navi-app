import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { Customer, CustomerContact } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useDriverFaceThumb } from '../../hooks/useDriverFaceThumb';
import {
  type CandidateDriverFilter, type CandidateDriverMenuPlacement, type CandidateDriverStatus, candidateDriverMenuPlacement, candidateDriverOrder, candidateDriverPanel, candidateDriverStatus,
  candidateDriverStrip, candidateRenameTarget,
} from '../../utils/candidateDrivers';
import { visitLabel } from '../../utils/driverManage';
import CandidateHoverPreview from './CandidateHoverPreview';
import DriverFaceZoom from './DriverFaceZoom';
import { DriverManagerModal } from './DriverManager';

/** 押しても車号欄の焦点を奪わない（奪うと候補一覧ごと畳まれる・REQ03 F1）。行の「会社を選ぶ」へも届かせない */
const keepFocus = (event: ReactMouseEvent) => { event.preventDefault(); event.stopPropagation(); };

const STATUS_KEY: Record<CandidateDriverStatus, string> = {
  ready: 'ui.customerSearch.drivers.status.ready',
  scan: 'ui.customerSearch.drivers.status.scan',
  nameDiffers: 'ui.customerSearch.drivers.status.nameDiffers',
  birthDiffers: 'ui.customerSearch.drivers.status.birthDiffers',
  noCopy: 'ui.customerSearch.drivers.status.noCopy',
};

/** カードの顔（証件の小図）。鼠標を乗せた間だけ拡大（押す働きはカードが持つ） */
function DriverCardFace({ customerId, contact }: { customerId: number; contact: CustomerContact }) {
  const { t } = useI18n();
  const image = useDriverFaceThumb(customerId, contact);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  /** 壊れた画像は「写しなし」と同じ顔へ（名前で選べる・拡大も消す） */
  const [broken, setBroken] = useState<string | null>(null);
  if (!image || broken === image) return <span className="candidate-driver-face candidate-driver-face--none" data-testid={`driver-face-none-${contact.id}`}>
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="7" r="3.5" stroke="currentColor" /><path d="M3.5 17a6.5 6.5 0 0 1 13 0" stroke="currentColor" /></svg>
  </span>;
  // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- hover は見せるだけ。押す働きはカードの釦が持つ
  return <span className="candidate-driver-face" data-testid={`driver-face-${contact.id}`}
    onMouseEnter={event => setAnchor(event.currentTarget.getBoundingClientRect())} onMouseLeave={() => setAnchor(null)}
    onErrorCapture={() => { setAnchor(null); setBroken(image); }}>
    <img src={image} alt={t('driverFace.imageAlt', { name: contact.name })} draggable={false} />
    {anchor && <CandidateHoverPreview anchor={anchor} src={image} />}
  </span>;
}

/**
 * 開単の車号候補・法人行の下段「今回はどなた？」の帯（裁定 175〔仮番〕・D 草稿 8e2Ck84CM73aEasSFS2f4L）。
 *
 * <ul>
 *   <li>🔴 <b>カードを押す＝この会社を選び、今回のドライバーに決める</b>（1 回）。行の他の所は従来どおり会社だけ</li>
 *   <li>🔴 前回この車号で来た人は先頭＋「★」の印<b>だけ</b>。自動では選ばない（別人が来た日に前回の人で署名させないため）</li>
 *   <li>🔴 帯の高さは 64px で固定（読込中・読めない・0 人も同じ高さ・裁定 111）。「全部 N 位」を押したときだけ下に開く</li>
 *   <li>直す・しまう・まとめる・削除は 168 の名簿窓（`DriverManagerModal`）を通す。候補行から直接は消さない</li>
 * </ul>
 * 並び順・状態の札の判断は `utils/candidateDrivers.ts`。ここは並べて呼ぶだけ。
 */
export default function CandidateDriverStrip({ customer, testMode, contacts, failed, holdKey, onHold, onRelease, onReload,
  onPickDriver, onNewDriver, onRename }: {
  customer: Customer;
  testMode?: boolean | null;
  /** undefined＝読込中 */
  contacts: CustomerContact[] | undefined;
  failed: boolean;
  /** 候補一覧を畳ませない「保持」の鍵の頭（焦点が帯の入力欄・窓へ移る間だけ使う） */
  holdKey: string;
  onHold: (key: string) => void;
  onRelease: (key: string, options?: { closeIfFocusLeft?: boolean }) => void;
  onReload: () => void;
  /** 無い所（続行の無い呼び出し）では押しても会社だけを選ぶ */
  onPickDriver: (contact: CustomerContact) => void;
  /** 無ければ新司機の入口を出さない */
  onNewDriver?: () => void;
  onRename: (contact: CustomerContact) => void;
}) {
  const { t } = useI18n();
  const ordered = contacts ? candidateDriverOrder(contacts, customer.id, customer.slipPlateLastContactId) : [];
  const strip = candidateDriverStrip(ordered);
  const lastId = customer.slipPlateLastContactId ?? null;
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<CandidateDriverFilter>('all');
  const [query, setQuery] = useState('');
  /** 開いている「⋯」（帯と「全部」の中で同じ人が 2 回出るので、どちらの札かも持つ） */
  const [menuId, setMenuId] = useState<string | null>(null);
  /** 「⋯」の置き場（画面座標）。「全部」の格子は縦に滾るので、絶対配置だとその枠で切れる（11-01 実測）→ fixed で枠の外へ */
  const [menuAt, setMenuAt] = useState<CandidateDriverMenuPlacement | null>(null);
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  const [manager, setManager] = useState<{ focusId: number | null } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const modalKey = `${holdKey}:driver-modal`;
  const searchKey = `${holdKey}:driver-search`;

  useEffect(() => {
    if (menuId == null) return;
    const close = (event: MouseEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenuId(null); };
    // fixed の札は滾ると釦から離れるので、どこかが滾ったら畳む（押し直せば今の位置に出る）
    const drop = (event: Event) => { if (!menuRef.current?.contains(event.target as Node)) setMenuId(null); };
    // Escape は札だけ畳む。候補の一覧は document の捕獲相で Escape を取るが、`[data-candidate-driver-menu]` が
    // 在る間は子の層として譲る（#1264 Codex P2）。札の onKeyDown では一覧の捕獲相に先を越される
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      setMenuId(null);
    };
    document.addEventListener('keydown', escape, true);
    document.addEventListener('mousedown', close, true);
    document.addEventListener('scroll', drop, true);
    window.addEventListener('resize', drop);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('mousedown', close, true);
      document.removeEventListener('scroll', drop, true);
      window.removeEventListener('resize', drop);
    };
  }, [menuId]);

  const openZoom = (c: CustomerContact) => { setMenuId(null); onHold(modalKey); setZoomAt(Math.max(0, ordered.findIndex(x => x.id === c.id))); };
  const openManager = (focusId: number | null) => { setMenuId(null); onHold(modalKey); setManager({ focusId }); };
  const closeModal = () => { setZoomAt(null); setManager(null); onRelease(modalKey, { closeIfFocusLeft: true }); };
  const pick = (c: CustomerContact) => { setMenuId(null); setZoomAt(null); setManager(null); onRelease(modalKey); onPickDriver(c); };

  const card = (c: CustomerContact, where: 'strip' | 'panel') => {
    const menuKey = `${where}:${c.id}`;
    const tid = (name: string) => where === 'strip' ? `candidate-driver-${name}${c.id}` : `candidate-driver-panel-${name}${c.id}`;
    const status = candidateDriverStatus(c, testMode);
    const last = c.id === lastId;
    const visit = visitLabel(c.manage?.lastVisitDate);
    const rename = candidateRenameTarget(c);
    return <div key={c.id} className={`candidate-driver-card ${last ? 'candidate-driver-card--last' : ''}`}
      data-testid={tid('')} data-last={last ? 'true' : 'false'}>
      <button type="button" className="candidate-driver-card-main" data-testid={tid('pick-')}
        title={c.name} aria-label={t('ui.customerSearch.drivers.pickAria', { company: customer.name, name: c.name })}
        onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); pick(c); }}>
        <DriverCardFace customerId={customer.id} contact={c} />
        <span className="candidate-driver-card-text">
          <b className="candidate-driver-card-name">{c.name}</b>
          {/* 前回の人は印を優先（日付は hover）。幅が足りず「★」の文が切れるのを避ける */}
          <span className={`candidate-driver-card-visit ${last ? 'candidate-driver-card-visit--last' : ''}`}
            title={visit ? t('ui.customerSearch.drivers.visited', { date: visit }) : undefined}>
            {last ? t('ui.customerSearch.drivers.lastOnPlate')
              : visit ? t('ui.customerSearch.drivers.visited', { date: visit }) : t('ui.customerSearch.drivers.neverVisited')}
          </span>
          <span className={`candidate-driver-card-status candidate-driver-card-status--${status}`} data-testid={tid('status-')}
            title={status === 'nameDiffers' || status === 'birthDiffers' ? c.idDocumentName ?? undefined : undefined}>
            {t(STATUS_KEY[status] as never)}
          </span>
        </span>
      </button>
      <button type="button" className="candidate-driver-card-more" data-testid={tid('menu-')}
        aria-haspopup="menu" aria-expanded={menuId === menuKey} aria-label={t('ui.customerSearch.drivers.menuAria', { name: c.name })}
        onMouseDown={keepFocus} onClick={event => {
          event.stopPropagation();
          setMenuAt(candidateDriverMenuPlacement(event.currentTarget.getBoundingClientRect(), window.innerWidth, window.innerHeight));
          setMenuId(id => id === menuKey ? null : menuKey);
        }}>⋯</button>
      {menuId === menuKey && <div ref={menuRef} role="menu" tabIndex={-1} className="candidate-driver-menu" style={menuAt ?? undefined} data-testid={tid('menu-list-')}
        data-candidate-driver-menu="">
        <button type="button" role="menuitem" onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); pick(c); }}>
          {t('ui.customerSearch.drivers.menu.pick')}</button>
        {status !== 'noCopy' && <button type="button" role="menuitem" data-testid={tid('view-')}
          onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); openZoom(c); }}>{t('ui.customerSearch.drivers.menu.view')}</button>}
        {rename && <button type="button" role="menuitem" data-testid={tid('rename-')}
          onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); setMenuId(null); onRename(c); }}>
          {t('ui.customerSearch.drivers.menu.rename', { name: rename })}</button>}
        <button type="button" role="menuitem" data-testid={tid('manage-')}
          onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); openManager(c.id); }}>{t('ui.customerSearch.drivers.menu.manage')}</button>
      </div>}
    </div>;
  };

  const panel = open && strip.more ? candidateDriverPanel(ordered, filter, query) : null;
  const body = failed ? <div className="candidate-driver-empty" role="status" data-testid="candidate-driver-failed">
      <span>{t('ui.customerSearch.drivers.failed')}</span>
      <button type="button" className="candidate-driver-link" onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); onReload(); }}>
        {t('ui.customerSearch.drivers.retry')}</button>
    </div>
    : contacts === undefined ? <div className="candidate-driver-cards" aria-busy="true" data-testid="candidate-driver-loading">
      {[0, 1, 2].map(i => <span key={i} className="candidate-driver-card candidate-driver-card--skeleton" />)}
    </div>
    : strip.total === 0 ? <div className="candidate-driver-empty" data-testid="candidate-driver-zero">
      <span>{t('ui.customerSearch.drivers.zero')}</span>
      {onNewDriver && <button type="button" className="candidate-driver-new candidate-driver-new--solid" data-testid="candidate-driver-new"
        onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); onNewDriver(); }}>{t('ui.customerSearch.drivers.newDriverLong')}</button>}
    </div>
    : <div className="candidate-driver-cards">
      {strip.shown.map(c => card(c, 'strip'))}
      {strip.more
        ? <button type="button" className={`candidate-driver-all ${open ? 'candidate-driver-all--open' : ''}`} data-testid="candidate-driver-all"
            aria-expanded={open} onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); setOpen(v => !v); }}>
            <b>{open ? t('ui.customerSearch.drivers.collapse') : t('ui.customerSearch.drivers.more', { n: strip.total })}</b>
            <small>{t('ui.customerSearch.drivers.moreSub')}</small>
          </button>
        : <div className="candidate-driver-side">
            {onNewDriver && <button type="button" className="candidate-driver-new" data-testid="candidate-driver-new"
              onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); onNewDriver(); }}>{t('ui.customerSearch.drivers.newDriver')}</button>}
            <button type="button" className="candidate-driver-link" data-testid="candidate-driver-roster"
              onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); openManager(null); }}>{t('ui.customerSearch.drivers.roster')}</button>
          </div>}
    </div>;

  return <>
    <div className="customer-candidate-drivers" data-testid="candidate-driver-strip">
      <div className="candidate-driver-label">
        <b>{t('ui.customerSearch.drivers.stripTitle')}</b>
        <small>{t('ui.customerSearch.drivers.stripHint')}</small>
      </div>
      {body}
    </div>
    {/* 「全部 N 位」を押したときだけ開く（利用者が押す展开なので下を押し下げてよい・111 の例外） */}
    {panel && <div className="customer-candidate-driver-panel" data-testid="candidate-driver-panel" data-candidate-no-select="">
      <div className="candidate-driver-panel-bar">
        <label className="candidate-driver-search">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.6" /><path d="m13.5 13.5 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          <input type="search" value={query} data-testid="candidate-driver-search"
            aria-label={t('ui.customerSearch.drivers.searchPlaceholder')} placeholder={t('ui.customerSearch.drivers.searchPlaceholder')}
            onFocus={() => onHold(searchKey)} onBlur={() => onRelease(searchKey, { closeIfFocusLeft: true })}
            onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="candidate-driver-filters" role="radiogroup">
          {(['all', 'visited', 'missing'] as const).map(f => <button key={f} type="button" role="radio" aria-checked={filter === f}
            data-testid={`candidate-driver-filter-${f}`} className={filter === f ? 'is-on' : ''}
            onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); setFilter(f); }}>
            {t(`ui.customerSearch.drivers.filter.${f}` as never, { n: panel.counts[f] })}</button>)}
        </div>
      </div>
      <div className="candidate-driver-panel-grid">
        {panel.items.map(c => card(c, 'panel'))}
        {panel.items.length === 0 && <span className="candidate-driver-nomatch">{t('ui.customerSearch.drivers.noMatch')}</span>}
      </div>
      <div className="candidate-driver-panel-foot">
        {onNewDriver && <button type="button" className="candidate-driver-new candidate-driver-new--solid" data-testid="candidate-driver-new"
          onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); onNewDriver(); }}>{t('ui.customerSearch.drivers.newDriverLong')}</button>}
        <button type="button" className="candidate-driver-link" data-testid="candidate-driver-roster"
          onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); openManager(null); }}>{t('ui.customerSearch.drivers.rosterLong')}</button>
        <small>{t('ui.customerSearch.drivers.hiddenNote')}</small>
      </div>
    </div>}
    {zoomAt != null && ordered.length > 0 && <DriverFaceZoom customerId={customer.id} companyName={customer.name} drivers={ordered}
      index={zoomAt} onIndex={setZoomAt} onClose={closeModal} onPick={pick} />}
    {manager && <DriverManagerModal customerId={customer.id} companyName={customer.name} focusId={manager.focusId}
      onChanged={onReload} onPick={pick} onClose={closeModal} />}
  </>;
}
