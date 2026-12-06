import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { CustomerContact } from '../../types';
import { customerApi } from '../../api/customers';
import { useI18n } from '../../i18n/useI18n';
import { driverScanned, quickSubKey } from '../../utils/corporateDriverPick';
import { candidateDriverOrder, candidateDriverStrip } from '../../utils/candidateDrivers';
import { filterCounts, visitLabel } from '../../utils/driverManage';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';
import DriverFaceCrop from './DriverFaceCrop';
import DriverFaceWall from './DriverFaceWall';

type Sent = { kind: 'sign' | 'scan'; id: number } | { kind: 'new' } | null;
type WallOpen = { query: string; manage: boolean } | null;

/**
 * 法人の「本次司机」—— 点谁，谁去签字（Q-20261008-16・草稿 v2・大王承認）。
 * 2026-11-24 から<b>顔で選ぶ</b>（大王 問答卡「看脸选人（推荐）」「照稿全改」・草稿 https://claude.ai/artifact/4Zs2gmEbcsN3jcSwiKrPfx ）。
 *
 * <ul>
 *   <li>常来の数人は顔の札で一押し（≤4 人は全員、それ以上は最近の 3 人＋「名前で探す」）。押した後に確認は挟まない</li>
 *   <li>★前回この車の人が先頭（印だけ・自動では選ばない＝裁定 175）</li>
 *   <li>「名前で探す」に 1 字打つと顔の一覧（{@link DriverFaceWall}）がその字で絞って開く。人数の行・「全部 N 人 / 顔で選ぶ」・☰ の快捷键も同じ窓</li>
 *   <li>直す・しまう・まとめる・削除は顔の一覧の「名簿を管理」（裁定 168 の窓）。札の「⋯」は無くした（11-24 草稿）</li>
 *   <li>「＋ 新司机（扫描证件登记）」「以公司名签」（法人快速）は従来どおり並べる</li>
 * </ul>
 *
 * <p>🔴 高さは一屏の契約（1920×945・明細 7 行で打印釦が画面内）: 札も釦も 48px の 1 段。</p>
 * <p>判断（並べ方・已扫描・快速の可否・顔の一覧）は `utils/corporateDriverPick.ts`・`candidateDrivers.ts`・`driverFaceWall.ts`。</p>
 */
export default function CorporateDriverPicker({ customerId, companyName, testMode, quick, busy = false, lastContactId = null, shortcutActive = false,
  onPickDriver, onNewDriver, onQuick, hideMore = false, reloadKey }: {
  customerId: number; companyName: string; testMode?: boolean | null;
  quick: { enabled: boolean; reasonKey: string | null };
  busy?: boolean;
  /** この車号で前回来た司機（★の印だけ・自動では選ばない）。分からなければ null */
  lastContactId?: number | null;
  /** 表に出ている伝票のときだけ true（☰ の快捷键「顔で選ぶを開く」を受ける。裏のタブは受けない） */
  shortcutActive?: boolean;
  onPickDriver: (contact: CustomerContact) => void;
  onNewDriver: () => void;
  onQuick: () => void;
  /** true＝右端の「全部 N 人」を出さない（人数の行・検索からは開ける） */
  hideMore?: boolean;
  /** 変わると司機の一覧を読み直す（外でドライバーを直した後に渡す） */
  reloadKey?: number | string;
}) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<{ customerId: number; rows?: CustomerContact[]; failed?: boolean }>({ customerId: -1 });
  const [query, setQuery] = useState('');
  const [sent, setSent] = useState<Sent>(null);
  const [wall, setWall] = useState<WallOpen>(null);
  const [changed, setChanged] = useState(0);

  useEffect(() => {
    const controller = new AbortController(); let live = true;
    setQuery(''); setSent(null);
    void customerApi.listContacts(customerId, controller.signal)
      .then(({ data }) => { if (live) setLoaded({ customerId, rows: Array.isArray(data) ? data.filter(r => r.customerId === customerId) : [] }); })
      .catch(() => { if (live) setLoaded({ customerId, failed: true }); });
    return () => { live = false; controller.abort(); };
  }, [customerId, changed, reloadKey]);   // 名簿で直した・しまった・まとめた後に読み直す

  const rows = useMemo(() => (loaded.customerId === customerId ? loaded.rows : undefined), [loaded, customerId]);
  const ordered = useMemo(() => (rows ? candidateDriverOrder(rows, customerId, lastContactId) : undefined), [rows, customerId, lastContactId]);
  const strip = candidateDriverStrip(ordered ?? []);
  const duplicateGroups = filterCounts(rows ?? []).duplicateGroups;
  const failed = loaded.customerId === customerId && !!loaded.failed;

  const openWall = (q = '', manage = false) => { setQuery(''); setWall({ query: q, manage }); };

  /* ☰ の快捷键（既定キーなし・裁定 234）。表に出ている伝票だけが受ける */
  useEffect(() => {
    if (!shortcutActive) return;
    const on = (e: Event) => { if ((e as CustomEvent).detail === 'driverWallOpen' && !busy) setWall(w => w ?? { query: '', manage: false }); };
    window.addEventListener(ORDER_SHORTCUT_EVENT, on);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, on);
  }, [shortcutActive, busy]);

  const pick = (contact: CustomerContact) => {
    if (busy) return;
    setSent({ kind: driverScanned(contact, testMode) ? 'sign' : 'scan', id: contact.id });
    setQuery('');
    onPickDriver(contact);
  };
  const pickFromWall = (contact: CustomerContact) => {
    if (busy) return;
    setWall(null);
    pick(contact);
    toast.success(t(driverScanned(contact, testMode) ? 'driverWall.toast.sign' : 'driverWall.toast.scan', { name: contact.name }));
  };
  const newDriver = () => { if (busy) return; setWall(null); setSent({ kind: 'new' }); onNewDriver(); };
  const chosen = (c: CustomerContact) => (sent?.kind === 'sign' || sent?.kind === 'scan') && sent.id === c.id ? sent.kind : null;
  const newSent = sent?.kind === 'new';
  /* 案内の行: 控えが読めない（赤）／誰も押していない（灰）だけ。押した後の進行は札と釦そのものが言う */
  const hint = failed ? { error: true, text: t('driverPick.status.loadFailed') }
    : !sent && ordered != null && strip.total > 0 ? { error: false, text: t('driverPick.hint') } : null;

  const chip = (c: CustomerContact) => {
    const scanned = driverScanned(c, testMode);
    const on = chosen(c);
    const last = c.id === lastContactId;
    const visit = visitLabel(c.manage?.lastVisitDate);
    /* 顔＋名前の札 1 枚（高さ 48px の 1 段のまま＝一屏の契約）。2 行目は ★前回この車／来場日／押した後の進行 */
    return <button key={c.id} type="button" disabled={busy} data-testid={`driver-pick-${c.id}`} data-scanned={scanned ? 'true' : 'false'}
      data-selected={on ? 'true' : 'false'} data-last={last ? 'true' : 'false'} aria-pressed={on != null}
      aria-label={t('driverWall.cardAria', { name: c.name })}
      onClick={() => pick(c)}
      className={`flex h-12 w-[164px] shrink-0 items-center gap-2 rounded-lg border px-[3px] text-left max-md:min-h-touch disabled:opacity-50 ${
        on ? 'border-blue-600 bg-blue-600 text-white' : `${scanned ? 'border-emerald-300' : 'border-line'} bg-surface-card hover:bg-surface-hover`}`}>
      <DriverFaceCrop customerId={customerId} contact={c} className="h-[42px] w-[42px] rounded-lg text-lg" showWholeMark={false}
        testId={`driver-pick-face-${c.id}`} />
      <span className="flex min-w-0 flex-1 flex-col">
        <b className={`truncate text-[15px] leading-tight ${on ? 'text-white' : 'text-content'}`}>{c.name}</b>
        <span className={`truncate text-[11px] ${on ? 'font-semibold text-blue-50'
          : last ? 'font-bold text-orange-700 dark:text-orange-300' : 'text-content-tertiary'}`} data-testid={`driver-pick-sub-${c.id}`}>
          {on === 'sign' ? t('driverPick.card.signing') : on === 'scan' ? t('driverPick.card.scanning')
            : last ? t('driverWall.lastOnPlate') : visit ? t('driverWall.visited', { date: visit }) : t('driverWall.neverVisited')}</span>
      </span>
    </button>;
  };
  const count = ordered == null ? '' : strip.total === 0 ? t('driverPick.count.none') : t('driverPick.count.faces', { total: strip.total });

  /* 🔴 高さは一屏の契約で決まる（1920×945・明細 7 行で打印釦が画面内）: 釦 48px の 1 段。見出しと人数は左の列（D 稿 A 案） */
  return <section className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-testid="corporate-driver-picker" aria-label={t('driverPick.title')}>
    <div className="flex w-36 shrink-0 flex-col justify-center leading-tight max-md:w-full max-md:flex-row max-md:items-baseline max-md:gap-2" data-testid="driver-pick-label">
      <b className="text-sm text-content">{t('driverPick.label')}</b>
      {/* 人数の行を押すと顔の一覧（行の幅は変えない＝一屏の契約） */}
      {strip.total > 0
        ? <button type="button" data-testid="driver-pick-count" onClick={() => openWall()}
            className="self-start text-left text-xs text-blue-700 underline-offset-2 hover:underline dark:text-blue-300">{count}</button>
        : <small className="text-xs text-content-tertiary" data-testid="driver-pick-count">{count}</small>}
    </div>
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 max-md:basis-full">
      {strip.shown.map(chip)}
      {strip.more && <input type="search" value={query} data-testid="driver-pick-search" aria-label={t('driverPick.searchLabel')}
        placeholder={t('driverPick.searchFaces')}
        onChange={e => {
          const v = e.target.value;
          setQuery(v);
          // 日本語入力の変換中は待つ（変換が終わった所で開く）。1 字確定したら顔の一覧をその字で開く
          if (!(e.nativeEvent as InputEvent).isComposing && v.trim()) openWall(v);
        }}
        onCompositionEnd={e => { const v = e.currentTarget.value; if (v.trim()) openWall(v); }}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === 'ArrowDown') && !e.nativeEvent.isComposing) { e.preventDefault(); openWall(query); } }}
        className="h-12 min-w-[10rem] flex-1 rounded-lg border border-line bg-surface-card px-3 text-base text-content" />}
      <button type="button" disabled={busy} data-testid="driver-pick-new" data-selected={newSent ? 'true' : 'false'} aria-pressed={newSent}
        onClick={newDriver}
        className={`h-12 shrink-0 rounded-lg border px-3 text-left text-sm font-semibold max-md:min-h-touch disabled:opacity-50 ${
          newSent || strip.total === 0 ? 'border-solid border-blue-600 bg-blue-600 text-white dark:text-white'
            : 'border-dashed border-blue-500 bg-surface-card text-blue-700 dark:text-blue-300'}`}>
        {t('driverPick.newDriver')}{(newSent || strip.total > 0) && <small className="block text-[11px] font-medium">
          {t(newSent ? 'driverPick.newSending' : 'driverPick.newDriverSub')}</small>}
      </button>
      {/* 押せない理由は副題そのもの（quickSubKey）。title は長い説明の予備 */}
      <button type="button" disabled={!quick.enabled || busy} data-testid="corporate-quick-entry" onClick={onQuick}
        title={quick.reasonKey ? t(quick.reasonKey as never) : undefined}
        className="flex h-12 shrink-0 flex-col justify-center rounded-lg border border-line bg-surface-card px-3 text-left text-sm font-semibold text-content max-md:min-h-touch disabled:opacity-45">
        {t('driverPick.quick')}<small className="text-[11px] font-medium text-content-tertiary" data-testid="corporate-quick-sub">{t(quickSubKey(quick) as never)}</small>
      </button>
      {hint && <span data-no-jump="reserved" role="status" data-testid="driver-pick-hint"
        className={`min-w-0 truncate text-[13px] ${hint.error ? 'font-semibold text-red-700 dark:text-red-300' : 'text-content-tertiary'}`}>{hint.text}</span>}
    </div>
    {/* 顔の一覧の入口。重複があれば副題で知らせ、押すと名簿の管理から開く */}
    {!hideMore && <button type="button" data-testid="driver-pick-manage-all" onClick={() => openWall('', duplicateGroups > 0)}
      className="ml-auto flex h-12 w-28 shrink-0 flex-col justify-center rounded-lg border border-[#0071e3] bg-surface-card px-2 text-left max-md:min-h-touch">
      <b className="truncate text-sm leading-tight text-blue-700 dark:text-blue-300">{t('driverPick.manage', { n: strip.total })}</b>
      <span className={`truncate text-[11px] ${duplicateGroups ? 'font-semibold text-amber-700 dark:text-amber-300' : 'text-content-tertiary'}`} data-testid="driver-pick-manage-sub">
        {duplicateGroups ? t('driverPick.manageDup', { n: duplicateGroups }) : t('driverPick.faceSub')}</span>
    </button>}
    {wall && <DriverFaceWall customerId={customerId} companyName={companyName} rows={ordered} failed={failed} testMode={testMode}
      lastContactId={lastContactId} initialQuery={wall.query} startInManager={wall.manage} busy={busy}
      onPick={pickFromWall} onNewDriver={newDriver}
      onReload={() => setChanged(n => n + 1)} onChanged={() => setChanged(n => n + 1)}
      onClose={() => setWall(null)} />}
  </section>;
}
