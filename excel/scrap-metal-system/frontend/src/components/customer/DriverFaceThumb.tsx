import type { CustomerContact } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useDriverFaceThumb } from '../../hooks/useDriverFaceThumb';

/**
 * 司機 1 人の証件写しの小図（押すと拡大）。写しが無い・取れない司機は灰色の「写しなし」—— 押せない（名前の釦で選ぶ）。
 * 大きさは呼ぶ側の class で決める（本次司機の札は 48px の 1 段に収める・候補行はさらに小さい）。
 * 免許証・マイナンバーカードとも顔写真は右側にあるので、小さな枠では右寄せで切り出す（＝顔が見える）。拡大では全体を出す。
 */
export default function DriverFaceThumb({ customerId, contact, className, onOpen }: {
  customerId: number;
  contact: CustomerContact;
  className: string;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const image = useDriverFaceThumb(customerId, contact);
  if (!image) {
    return <span className={`${className} flex items-center justify-center rounded border border-dashed border-line bg-surface-alt text-[10px] leading-tight text-content-tertiary`}
      data-testid={`driver-face-none-${contact.id}`}>{t('driverFace.noCopy')}</span>;
  }
  return <button type="button" data-testid={`driver-face-${contact.id}`} aria-label={t('driverFace.openAria', { name: contact.name })}
    onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}
    onClick={event => { event.stopPropagation(); onOpen(); }}
    className={`${className} relative shrink-0 cursor-zoom-in overflow-hidden rounded border border-line bg-surface-alt p-0`}>
    <img src={image} alt={t('driverFace.imageAlt', { name: contact.name })} draggable={false} className="h-full w-full object-contain" />
    <span aria-hidden="true" className="absolute bottom-0 right-0 rounded-tl bg-black/55 px-0.5 text-[10px] leading-none text-white">＋</span>
  </button>;
}
