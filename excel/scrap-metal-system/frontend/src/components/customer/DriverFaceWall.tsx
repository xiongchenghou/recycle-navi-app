import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CustomerContact } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useDriverFaceThumb } from '../../hooks/useDriverFaceThumb';
import { driverScanned } from '../../utils/corporateDriverPick';
import { visitLabel } from '../../utils/driverManage';
import { driverWall, wallKey, wallNumber } from '../../utils/driverFaceWall';
import Modal from '../ui/Modal';
import DriverFaceCrop from './DriverFaceCrop';
import DriverManager from './DriverManager';

/**
 * 「今回のドライバーを選ぶ」—— 顔の格子から点で選ぶ窓（大王 2026-11-24 問答卡「看脸选人（推荐）」・「照稿全改」・
 * 草稿 https://claude.ai/artifact/4Zs2gmEbcsN3jcSwiKrPfx ）。
 *
 * <ul>
 *   <li>🔴 <b>顔を押す＝今回のドライバーに決める</b>（大王 11-24「点一下就选定」）。窓を閉じ、その人が署名へ（従来の札と同じ道）</li>
 *   <li>鼠標を乗せる／矢印で動かした人は、右の欄に証件の全体・名前・来場日（顔と証件を見比べる場所）</li>
 *   <li>キー: 1〜9＝その番号の人・矢印・Enter・Esc。日本語入力の変換中は取らない。開くキーは ☰ の快捷键で各自が決める（裁定 234）</li>
 *   <li>180 日以上来ていない人は一番下の畳んだ段（11-24「收到最下面」）。文字で絞るときは全員から探す</li>
 *   <li>直す・まとめる・しまう・削除は「名簿を管理」（裁定 168 の窓をこの窓の中で開き「← 顔で選ぶに戻る」）</li>
 *   <li>🔴 裁定 111: 右の欄は幅を固定し、誰を乗せても格子は動かない。番号・★は札の角の決まった席</li>
 * </ul>
 * 判断は `utils/driverFaceWall.ts`。ここは並べて親へ伝えるだけ。
 */
export default function DriverFaceWall({ customerId, companyName, rows, failed, testMode, lastContactId, initialQuery = '',
  busy = false, startInManager = false, onPick, onNewDriver, onReload, onChanged, onClose }: {
  customerId: number;
  companyName: string;
  /** 表示順に並べ済みの名簿（しまった人・他社の人は除く）。undefined＝読込中 */
  rows: CustomerContact[] | undefined;
  failed: boolean;
  testMode?: boolean | null;
  lastContactId?: number | null;
  /** 開単の行の検索欄に打った字（その字で絞った状態で開く） */
  initialQuery?: string;
  busy?: boolean;
  /** true＝名簿の管理から開く（開単の行の「全部 N 人」の副題「重複 N 組」から来たとき） */
  startInManager?: boolean;
  onPick: (contact: CustomerContact) => void;
  onNewDriver: () => void;
  onReload: () => void;
  /** 名簿で直した・しまった・まとめた後（呼んだ側が読み直す） */
  onChanged: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [showAbsent, setShowAbsent] = useState(false);
  const [active, setActive] = useState(-1);
  const [manage, setManage] = useState(startInManager);
  /** 平板で押し続けた人（指を離すまで右の欄の代わりに大きく出す） */
  const [peek, setPeek] = useState<CustomerContact | null>(null);
  const holdTimer = useRef<number | null>(null);
  const held = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const today = useMemo(() => new Date(), []);
  const wall = driverWall(rows ?? [], query, today, { showAbsent, lastContactId });
  const current = active >= 0 ? wall.visible[active] ?? null : null;

  useEffect(() => { if (!manage) inputRef.current?.focus({ preventScroll: true }); }, [manage]);
  useEffect(() => () => { if (holdTimer.current != null) window.clearTimeout(holdTimer.current); }, []);

  const pick = (c: CustomerContact) => { if (!busy) onPick(c); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (manage) return;
    const from = (e.target as HTMLElement).dataset?.wallKey;
    const action = wallKey({ key: e.key, from: from === 'search' || from === 'card' ? from : 'other', isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode,
      ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey }, active, wall.visible.length);
    if (!action) return;
    e.preventDefault();
    if (action.kind === 'move') {
      setActive(action.to);
      // 札の上で矢印を押したら焦点も移す（光っている札と焦点の札を揃える・A2 #1866）
      const to = wall.visible[action.to];
      if (from === 'card' && to) e.currentTarget.querySelector<HTMLElement>(`[data-wall-card="${to.id}"]`)?.focus({ preventScroll: false });
    } else { const c = wall.visible[action.index]; if (c) pick(c); }
  };
  const startHold = (c: CustomerContact) => {
    held.current = false;
    if (holdTimer.current != null) window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => { held.current = true; setPeek(c); }, 450);
  };
  const endHold = () => {
    if (holdTimer.current != null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
    setPeek(null);
  };

  const card = (c: CustomerContact, index: number) => {
    const n = wallNumber(wall.visible, c.id);
    const last = c.id === lastContactId;
    const visit = visitLabel(c.manage?.lastVisitDate);
    const on = index === active;
    return <button key={c.id} type="button" disabled={busy} data-testid={`driver-wall-card-${c.id}`} data-wall-key="card" data-wall-card={c.id} data-active={on ? 'true' : 'false'}
      aria-label={t('driverWall.cardAria', { name: c.name })}
      onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)}
      onPointerDown={e => { if (e.pointerType !== 'mouse') startHold(c); }}
      onPointerUp={endHold} onPointerCancel={endHold} onPointerLeave={endHold}
      onContextMenu={e => { if (held.current) e.preventDefault(); }}
      onClick={() => { if (held.current) { held.current = false; return; } pick(c); }}
      className={`relative flex h-[186px] min-w-0 flex-col items-center gap-1.5 rounded-2xl border bg-surface-card px-2 pt-3 text-center transition-shadow disabled:opacity-50 ${
        on ? 'border-[#0071e3] ring-2 ring-[#0071e3]' : 'border-line hover:border-[#0071e3]'}`}>
      <DriverFaceCrop customerId={customerId} contact={c} className="h-[120px] w-[120px] rounded-xl text-4xl" testId={`driver-wall-face-${c.id}`} />
      <b className="w-full truncate text-[18px] leading-tight text-content">{c.name}</b>
      <span className="w-full truncate text-[13px] leading-tight text-content-tertiary">
        {c.counterEvidence?.hasFrontImage || c.hasIdDocument ? (visit ? t('driverWall.visited', { date: visit }) : t('driverWall.neverVisited'))
          : t('driverWall.noDocument')}
      </span>
      {/* 番号と★は角の決まった席（無い札も席は空けたまま・111） */}
      {n != null && <span className="absolute left-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-md bg-surface-hover px-1 text-[13px] font-bold text-content-secondary"
        data-testid={`driver-wall-number-${c.id}`}>{n}</span>}
      {last && <span className="absolute right-2 top-2 rounded-md bg-orange-500/15 px-1.5 text-[12px] font-bold leading-6 text-orange-700 dark:text-orange-300"
        data-testid={`driver-wall-last-${c.id}`}>{t('driverWall.lastOnPlate')}</span>}
    </button>;
  };

  const newButton = (big: boolean) => <button type="button" disabled={busy} data-testid={big ? 'driver-wall-new-big' : 'driver-wall-new'}
    onClick={onNewDriver}
    className={big ? 'h-14 rounded-xl bg-[#0071e3] px-6 text-base font-bold text-white disabled:opacity-50'
      : 'h-11 rounded-lg border border-dashed border-[#0071e3] bg-surface-card px-4 text-sm font-semibold text-blue-700 disabled:opacity-50 dark:text-blue-300'}>
    {t(big ? 'driverWall.newDriverLong' : 'driverPick.newDriver')}</button>;

  const grid = failed ? <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center" role="alert" data-testid="driver-wall-failed">
      <b className="text-lg text-content">{t('driverWall.failedTitle')}</b>
      <span className="text-sm text-content-secondary">{t('driverWall.failedBody')}</span>
      <button type="button" onClick={onReload} className="h-11 rounded-lg border border-line bg-surface-card px-5 text-sm font-semibold text-content">{t('driverWall.retry')}</button>
    </div>
    : rows === undefined ? <div className="grid grid-cols-6 gap-3 max-md:grid-cols-3" aria-busy="true" data-testid="driver-wall-loading">
      {[0, 1, 2, 3, 4, 5].map(i => <span key={i} className="h-[186px] animate-pulse rounded-2xl bg-surface-alt" />)}
    </div>
    : rows.length === 0 ? <div className="flex flex-1 flex-col items-center justify-center gap-4" data-testid="driver-wall-zero">
      <b className="text-lg text-content">{t('driverWall.zero')}</b>
      {newButton(true)}
    </div>
    : wall.noMatch ? <div className="flex flex-1 flex-col items-center justify-center gap-4" data-testid="driver-wall-nomatch">
      <b className="text-lg text-content">{t('driverWall.noMatch', { q: query.trim() })}</b>
      {newButton(true)}
    </div>
    : <div className="grid grid-cols-6 content-start gap-3 max-md:grid-cols-3" data-testid="driver-wall-grid">
      {wall.recent.map((c, i) => card(c, i))}
      {wall.absent.length > 0 && <button type="button" data-testid="driver-wall-absent-toggle" aria-expanded={showAbsent}
        onClick={() => { setShowAbsent(v => !v); setActive(-1); }}
        className="col-span-6 flex h-11 items-center justify-between rounded-xl border border-line bg-surface-alt px-4 text-sm text-content-secondary max-md:col-span-3">
        <span>{t('driverWall.absent', { n: wall.absent.length })}</span>
        <span className="font-semibold text-blue-700 dark:text-blue-300">{t(showAbsent ? 'driverWall.absentClose' : 'driverWall.absentOpen')}</span>
      </button>}
      {showAbsent && wall.absent.map((c, i) => card(c, wall.recent.length + i))}
    </div>;

  const title = <span className="flex items-baseline gap-3">
    <span>{t(manage ? 'driverWall.manageTitle' : 'driverWall.title')}</span>
    <small className="text-sm font-normal text-content-tertiary" data-testid="driver-wall-company">
      {t('driverWall.company', { company: companyName, n: rows?.length ?? 0 })}</small>
  </span>;

  return createPortal(<Modal title={title} ariaLabel={t('driverWall.title')} onClose={onClose} maxWidth="max-w-[1200px]" mobileFull>
    {manage ? <DriverManager customerId={customerId} companyName={companyName} onChanged={onChanged}
        onPick={busy ? undefined : contact => pick(contact)} onBack={() => setManage(false)} />
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- 窓の中のキー（数字・矢印・Enter）をまとめて受ける。押す働きは札の釦が持つ
    : <div className="flex h-[min(780px,82vh)] flex-col max-md:h-full" onKeyDown={onKeyDown} data-testid="driver-wall">
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-3">
        <input ref={inputRef} type="search" value={query} data-testid="driver-wall-search" data-wall-key="search"
          aria-label={t('driverWall.searchPlaceholder')} placeholder={t('driverWall.searchPlaceholder')}
          onChange={e => { setQuery(e.target.value); setActive(-1); }}
          className="h-12 min-w-0 flex-1 rounded-xl border border-line bg-surface-card px-4 text-base text-content" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-5">{grid}</div>
        {/* 右の欄（幅固定 300px・誰を乗せても格子は動かない） */}
        <aside className="flex w-[300px] shrink-0 flex-col gap-3 border-l border-line bg-surface-alt p-4 max-md:hidden" data-testid="driver-wall-side">
          {current ? <SidePanel customerId={customerId} contact={current} testMode={testMode} last={current.id === lastContactId}
            busy={busy} onPick={() => pick(current)} />
            : <p className="pt-10 text-center text-sm leading-relaxed text-content-tertiary">{t('driverWall.sideHint')}</p>}
        </aside>
      </div>
      <div className="flex h-16 shrink-0 items-center gap-3 border-t border-line px-5">
        <span className="min-w-0 flex-1 truncate text-xs text-content-tertiary" data-testid="driver-wall-keys">{t('driverWall.keys')}</span>
        {newButton(false)}
        <button type="button" data-testid="driver-wall-manage" onClick={() => setManage(true)}
          className="flex h-11 flex-col justify-center rounded-lg border border-line bg-surface-card px-4 text-left">
          <b className="text-sm leading-tight text-content">{t('driverWall.manage')}</b>
          <small className="text-[11px] leading-tight text-content-tertiary">{t('driverWall.manageSub')}</small>
        </button>
      </div>
    </div>}
    {peek && <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-6" data-testid="driver-wall-peek">
      <div className="w-full max-w-md rounded-2xl bg-surface-card p-4"><PeekImage customerId={customerId} contact={peek} /></div>
    </div>}
  </Modal>, document.body);
}

function PeekImage({ customerId, contact }: { customerId: number; contact: CustomerContact }) {
  const { t } = useI18n();
  const image = useDriverFaceThumb(customerId, contact);
  return <div className="flex flex-col gap-2">
    <div className="flex aspect-[1.58] w-full items-center justify-center overflow-hidden rounded-lg bg-surface-alt">
      {image ? <img src={image} alt={t('driverFace.imageAlt', { name: contact.name })} className="h-full w-full object-contain" />
        : <span className="text-sm text-content-tertiary">{t('driverWall.noDocument')}</span>}
    </div>
    <b className="text-xl text-content">{contact.name}</b>
  </div>;
}

/** 右の欄: 証件の全体（拡大は監査が増えるので小図のまま）・名前・ふりがな・来場日・この人にする */
function SidePanel({ customerId, contact, testMode, last, busy, onPick }: {
  customerId: number; contact: CustomerContact; testMode?: boolean | null; last: boolean; busy: boolean; onPick: () => void;
}) {
  const { t } = useI18n();
  const image = useDriverFaceThumb(customerId, contact);
  const visit = visitLabel(contact.manage?.lastVisitDate);
  const scanned = driverScanned(contact, testMode);
  return <div className="flex flex-1 flex-col gap-2" data-testid="driver-wall-side-person">
    <div className="flex aspect-[1.58] w-full items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-card">
      {image ? <img src={image} alt={t('driverFace.imageAlt', { name: contact.name })} draggable={false} className="h-full w-full object-contain" />
        : <span className="text-sm text-content-tertiary">{t('driverWall.noDocument')}</span>}
    </div>
    <b className="truncate text-2xl text-content" data-testid="driver-wall-side-name">{contact.name}</b>
    <span className="h-5 truncate text-sm text-content-tertiary">{contact.furigana ?? ''}</span>
    <span className="h-5 text-sm text-content-secondary">{visit ? t('driverWall.visited', { date: visit }) : t('driverWall.neverVisited')}</span>
    <span className="h-5 text-sm font-semibold text-orange-700 dark:text-orange-300">{last ? t('driverWall.lastOnPlateLong') : ''}</span>
    <span className={`h-5 text-sm ${scanned ? 'font-semibold text-emerald-700 dark:text-emerald-300' : 'text-content-tertiary'}`}>
      {t(scanned ? 'driverPick.scanned' : 'driverPick.notScanned')}</span>
    <span className="flex-1" />
    <button type="button" disabled={busy} onClick={onPick} data-testid="driver-wall-side-pick"
      className="h-12 rounded-xl bg-[#0071e3] text-base font-bold text-white disabled:opacity-50">{t('driverWall.pickThis')}</button>
  </div>;
}
