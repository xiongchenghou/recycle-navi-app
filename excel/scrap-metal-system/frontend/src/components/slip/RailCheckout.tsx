import type { ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { RailCheckoutView } from '../../utils/railCheckout';
import '../../styles/rail-checkout.css';

/**
 * 新しい配置（287〔仮番〕・1813px 以上の右栏 416px）の結算区（D 稿 9iSXHsUDSgJD2oqnoauFCe・大王 11-19 問答卡「方案一」）。
 * 5 段の骨架は<b>どの状態でも同じ高さ・同じ位置</b>（111）: 状態行 36 → 金額卡 262 以上（余りを吸う） → 提示 24 → 主の釦 68 → 道具 54。
 * 戻り道の行（44）は 2026-11-25 に畳んだ（大王 問答卡「放状态行最右边」・D 稿 E6weKA5bzbSwq5dSsWSo1V）: 編集に戻す／署名なしで強制印刷は
 * 状態行の右端の席、この取引を取消は「更多 ▾」の一番下（SlipForm の ZoneMoreMenu）。
 * 何を出すかの判断は `utils/railCheckout.resolveRailCheckout` だけが持つ（ここは並べるだけ・JSX に条件を書き足さない）。
 * 釦の働きは今までと同じ物を差し込むだけ（印刷・保存・記入・作廃の処理はここに書かない）。
 */
export interface RailLockedTool {
  key: string;
  label: string;
  /** 何回やったか（0 回は灰の字）。本人確認書は数えないので、この一覧ではなく `honnin` に差す */
  count: number;
  onClick: () => void;
}

export default function RailCheckout({
  view, executeSlot, onMain, mainBusy, editTools, lockedTools, honnin, onEditReturn, forceSlot,
  onRateToggle, printCue, children,
}: {
  view: RailCheckoutView;
  /** 編集中の主の釦（今の「保存して印刷 ▾」の塊そのもの。CSS で通栏 68px にする） */
  executeSlot: ReactNode;
  /** 鎖定後の主の釦（記入／支払う／売鉄記録へ記入／新規伝票・空きタブ） */
  onMain: () => void;
  mainBusy?: boolean;
  /** 編集中の道具（保存・外場へ回す・第2回待ち・仮計量票。出ない部品は null を返し、残りが等幅に並ぶ） */
  editTools: ReactNode;
  lockedTools: RailLockedTool[];
  /** 本人確認書（出すかは部品が決める） */
  honnin: ReactNode;
  onEditReturn: () => void;
  /** 状態行の右端: 署名なしで強制印刷（view.action が 'force' のときだけ載せる） */
  forceSlot: ReactNode;
  onRateToggle: () => void;
  printCue?: string;
  /** 画面に出さないが載せておく物（仮条の単価の参考など・今の配置と同じ部品） */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const { money } = view;
  return (
    <div className="rail-co" data-testid="rail-checkout" data-kind={view.kind} data-trace-region="rail-checkout">
      <div className="rail-co__status" data-testid="rail-status">
        <span className="rail-co__kind" data-kind={view.kind}>{t(view.kind === 'sale' ? 'slip.rail.kind.sale' : 'slip.rail.kind.buy')}</span>
        <span className="rail-co__pay">{view.payLabel}</span>
        {/* 縮むのは状態の札だけ（字が切れても title で読める） */}
        <span className="rail-co__state" data-tone={view.status.tone} title={view.status.label}>{view.status.label}</span>
        <span className="rail-co__action" data-testid="rail-action">
          {view.action === 'editReturn' && (
            <button type="button" className="rail-co__action-edit" title={t('slip.action.backToEdit')} onClick={onEditReturn}>{t('slip.rail.action.edit')}</button>
          )}
          {view.action === 'force' && forceSlot}
        </span>
      </div>

      <div className="rail-co__money" data-tone={money.tone} data-prep={money.prep ?? undefined} data-testid="rail-money" data-tour="total-amount">
        <div className="rail-co__money-label">
          <span>{money.label}</span>
          {money.em && <em>{money.em}</em>}
        </div>
        {money.big != null ? (
          <div className="rail-co__big" data-tier={money.tier}
            data-testid={view.kind === 'sale' ? 'slip-total-big' : 'slip-handover-amount'}>{money.big}</div>
        ) : (
          <div className="rail-co__big rail-co__big--text" data-over={money.tone === 'over' ? '' : undefined}>
            <span>{money.bigText}</span>
            {money.bigSub && <small>{money.bigSub}</small>}
          </div>
        )}
        <table className="rail-co__rows">
          <tbody>
            {money.rows.map((r, i) => (
              <tr key={i} data-testid={r.testId}>
                <td>{r.label}</td>
                <td data-minus={r.minus ? '' : undefined}>
                  {r.same && <span className="rail-co__same">{t('slip.rail.money.same')}</span>}
                  {r.struck && <s>{r.struck}</s>}
                  {r.rateToggle && (
                    <button type="button" className="rail-co__rate" disabled={!r.rateToggle.enabled} onClick={onRateToggle}
                      title={t('slip.footer.taxRateToggleTooltip', { rate: r.rateToggle.next })}>
                      {r.rateToggle.rate}%{r.rateToggle.enabled && ' ⇄'}
                    </button>
                  )}
                  {r.value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rail-co__hint" data-tone={view.hint.tone} data-testid="rail-hint" aria-live="polite" data-print-cue={printCue}
        title={view.hint.text}>
        {view.hint.text}
      </div>

      <div className="rail-co__main" data-testid="rail-main" data-action={view.main.action}>
        {view.main.action === 'execute' ? executeSlot : (
          <button type="button" className="rail-co__main-btn" data-ghost={view.main.ghost ? '' : undefined}
            aria-busy={mainBusy || undefined} disabled={mainBusy} onClick={onMain}>
            {view.main.label}
          </button>
        )}
      </div>

      <div className="rail-co__tools" data-testid="rail-tools" data-mode={view.tools}>
        {view.tools === 'edit' && editTools}
        {view.tools === 'locked' && (
          <>
            {lockedTools.map((x) => (
              <button key={x.key} type="button" className="rail-co__tool" onClick={x.onClick} data-testid={`rail-tool-${x.key}`}>
                <span>{x.label}</span>
                <small data-zero={x.count === 0 ? '' : undefined}>{t('slip.rail.tools.count', { n: x.count })}</small>
              </button>
            ))}
            {honnin}
          </>
        )}
        {view.tools === 'voidNote' && <div className="rail-co__tools-note">{t('slip.rail.tools.voidNote')}</div>}
      </div>
      {children}
    </div>
  );
}
