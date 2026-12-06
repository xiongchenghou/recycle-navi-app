import { useI18n } from '../../i18n/useI18n';
import { slotPcNotice, type SlotPrizePending } from '../../utils/counterSlot';

/**
 * PC 右上の「スロットの当たり」（規則 二・10-28「要递的都弹、渡した才消」）。
 * 浮き層なので開単の画面を 1px も押さない（裁定 111）。「渡した」を押した行だけが消える。
 *
 * <p>〔未接続〕一覧はサーバの pending（OCR配音の後端）から来る。後端が入るまでは呼び出し側が無い。</p>
 */
export function SlotPrizeNotice({ items, onHanded }: {
  items: readonly SlotPrizePending[];
  onHanded: (id: SlotPrizePending['id']) => void;
}) {
  const { t } = useI18n();
  const rows = items.flatMap((p) => {
    const n = slotPcNotice(p);
    return n ? [{ p, n }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <div role="status" aria-label={t('counterSlot.pc.title')}
      className="pointer-events-none fixed right-4 top-4 z-[60] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {rows.map(({ p, n }) => (
        <div key={p.id} data-testid="slot-prize-row" data-gold={n.gold ? 'yes' : undefined}
          className={`pointer-events-auto flex items-center gap-3 rounded-xl bg-surface-card px-4 py-3 text-content shadow-lg ${n.gold ? 'border-2 border-[#d4a017]' : 'border border-line'}`}>
          <span className="min-w-0 flex-1 text-base font-bold">{t(n.key, { name: p.name })}</span>
          <button type="button" onClick={() => onHanded(p.id)}
            className="shrink-0 rounded-lg bg-[#0071e3] px-4 py-2 text-sm font-bold text-white hover:bg-[#0062c4]">
            {t('counterSlot.pc.handed')}
          </button>
        </div>
      ))}
    </div>
  );
}
