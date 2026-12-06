import { useI18n } from '../../i18n/useI18n';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useSignedArrivalStore } from '../../stores/useSignedArrivalStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { IPAD_PHASE_KEY, resolveIpadStatus, type IpadStatusFace } from '../../utils/ipadTabJump';
import { ENTRY_PATH, jumpToIpadTab } from '../../utils/ipadJumpNavigate';
import { useIpadKeyLabel } from '../../hooks/useIpadKeyLabel';

/**
 * 「iPad へ渡す」の隣に出す状態条（大王 2026-09-26）。<b>既存の行の中</b>に置き、行を増やさない
 * （一屏の契約）。判断は `resolveIpadStatus`。
 *
 * <ul>
 *   <li>🔵 別タブが使用中 →「iPad：車番 54・証件を読み取り中」＋「このタブへ F8」</li>
 *   <li>🟢 別タブの署名が届いた → 緑で 2 回点滅＋「受け取りへ F8」</li>
 *   <li>⚪ 別の PC が使用中 → 灰色・<b>釦なし</b>（押しても何も起きない釦は出口にならない）</li>
 *   <li>このタブ自身が使用中 →「この伝票が iPad を使っています」</li>
 * </ul>
 */
function useIpadStatusFace(tabId: string): IpadStatusFace {
  const state = useCounterDeviceStore((s) => s.state);
  // タブ id の並びだけを購読する（名前や明細の打鍵で描き直さない）
  const openTabIds = useSlipTabStore((s) => s.tabs.map((x) => x.id).join('\n'));
  return resolveIpadStatus({
    state, openTabIds: openTabIds ? openTabIds.split('\n') : [], currentTabId: tabId,
  });
}

/**
 * PC の「客人確認」区には状態の文字枠を置かない（大王 2026-10-08 最終指示）。別のタブ／別の PC が iPad を使っている
 * ときは、<b>主釦そのもの</b>が対応する動作になる:
 * 別タブが使用中 → 「そのタブへ（F8）」／別タブの署名が届いた → 「受け取りへ（F8）」／別の PC が使用中 → 灰色の押せない釦
 * （車号は hover の説明）。このタブ自身が使用中・誰も使っていないときは何も出さない（普通の「iPad へ渡す」）。
 */
export function IpadJumpMainButton({ tabId, label: handoffLabel }: { tabId: string; label: string }) {
  const { t } = useI18n();
  const ipadKey = useIpadKeyLabel();
  const face = useIpadStatusFace(tabId);
  if (face.kind === 'NONE' || face.kind === 'SELF') return null;
  if (face.kind === 'ELSEWHERE') {
    const why = face.plateNo ? t('ipadJump.bar.elsewhere', { plate: face.plateNo }) : t('ipadJump.bar.elsewhereNoPlate');
    return (
      <button type="button" disabled title={why} aria-label={why}
        className="entry-zone-c__primary-btn entry-zone-c__primary-btn--busy" data-testid="ipad-status-bar" data-kind="ELSEWHERE">
        {handoffLabel}
      </button>
    );
  }
  const signed = face.kind === 'SIGNED';
  const label = signed
    ? (face.plateNo ? t('ipadJump.bar.signed', { plate: face.plateNo }) : t('ipadJump.bar.signedNoPlate'))
    : (face.plateNo
      ? t('ipadJump.bar.otherTab', { plate: face.plateNo, phase: t(IPAD_PHASE_KEY[face.phase]) })
      : t('ipadJump.bar.otherTabNoPlate', { phase: t(IPAD_PHASE_KEY[face.phase]) }));
  const go = () => {
    if (signed) {
      const card = useSignedArrivalStore.getState().cards.find((c) => c.tabKey === face.tabKey);
      if (card) useSignedArrivalStore.getState().dismiss(card.sessionId);
    }
    jumpToIpadTab({ tabKey: face.tabKey, focusCollect: signed }, () => {}, ENTRY_PATH);
  };
  return (
    <button type="button" onClick={go} title={label} aria-label={label}
      className={`entry-zone-c__primary-btn ${signed ? 'entry-zone-c__primary-btn--collect' : ''}`}
      data-testid="ipad-status-bar" data-kind={face.kind}>
      {signed ? t('ipadJump.goCollect') : t('ipadJump.goTab')}
      {ipadKey && <kbd className="ml-1 rounded border border-white/40 px-1 text-[10px] font-normal">{ipadKey}</kbd>}
    </button>
  );
}

export default function IpadStatusBar({ tabId }: { tabId: string }) {
  const { t } = useI18n();
  const ipadKey = useIpadKeyLabel();
  const face = useIpadStatusFace(tabId);

  if (face.kind === 'NONE') return null;

  const base = 'ipad-status-bar flex min-w-0 max-w-[22rem] items-center gap-2 self-end rounded-lg border px-2.5 text-[13px] leading-tight md:h-[var(--slip-cust-input-h)] max-md:w-full max-md:min-h-touch';

  if (face.kind === 'SELF') {
    return (
      <div className={`${base} border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100`}
        data-testid="ipad-status-bar" data-kind="SELF">
        <span className="truncate">{t('ipadJump.bar.self')}</span>
      </div>
    );
  }

  if (face.kind === 'ELSEWHERE') {
    return (
      <div className={`${base} border-line bg-surface-alt text-content-secondary`}
        data-testid="ipad-status-bar" data-kind="ELSEWHERE">
        <span className="truncate">
          {face.plateNo
            ? t('ipadJump.bar.elsewhere', { plate: face.plateNo })
            : t('ipadJump.bar.elsewhereNoPlate')}
        </span>
      </div>
    );
  }

  const signed = face.kind === 'SIGNED';
  const label = signed
    ? (face.plateNo ? t('ipadJump.bar.signed', { plate: face.plateNo }) : t('ipadJump.bar.signedNoPlate'))
    : (face.plateNo
      ? t('ipadJump.bar.otherTab', { plate: face.plateNo, phase: t(IPAD_PHASE_KEY[face.phase]) })
      : t('ipadJump.bar.otherTabNoPlate', { phase: t(IPAD_PHASE_KEY[face.phase]) }));

  const go = () => {
    if (signed) {
      const card = useSignedArrivalStore.getState().cards.find((c) => c.tabKey === face.tabKey);
      if (card) useSignedArrivalStore.getState().dismiss(card.sessionId);
    }
    // この条は開単頁の中にしか居ないので、頁は移らない（ルーターに頼らない —— 描画テストは Router を張らない）
    jumpToIpadTab({ tabKey: face.tabKey, focusCollect: signed }, () => {}, ENTRY_PATH);
  };

  return (
    <div
      key={signed ? `signed-${face.tabKey}` : `live-${face.tabKey}`}
      className={`${base} ${signed
        ? 'border-emerald-300 bg-emerald-50 text-emerald-900 animate-[pulse_0.6s_ease-in-out_2] dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-100'
        : 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100'}`}
      data-testid="ipad-status-bar"
      data-kind={face.kind}
    >
      <span className="min-w-0 truncate" title={label}>{label}</span>
      <button
        type="button"
        onClick={go}
        className={`shrink-0 rounded-md px-2 py-1 text-[12px] font-bold text-white max-md:min-h-touch ${signed ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'}`}
        data-testid="ipad-status-go"
      >
        {signed ? t('ipadJump.goCollect') : t('ipadJump.goTab')}
        {ipadKey && <kbd className="ml-1 rounded border border-white/40 px-1 text-[10px] font-normal">{ipadKey}</kbd>}
      </button>
    </div>
  );
}
