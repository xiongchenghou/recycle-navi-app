import { useI18n } from '../../i18n/useI18n';
import { fieldReturnLabelCell, type FieldReturnFace, type FieldReturnFaceCell } from '../../utils/fieldLaunch';

/**
 * 外場へ戻してから外場が変えた欄の黄色の地と札「外場が変更」（D 草稿 v1 ⑤・大王 10-18 Q2）。
 * 札は行で最初に印した欄 1 つだけ・欄の下端に重ねる（行高を変えない＝一画面の契約を崩さない）。
 * 印す・印さないの判断は utils/fieldLaunch の fieldReturnFaceOf（ここは見た目だけ）。
 */
const YELLOW = 'relative bg-[#fff6c2] dark:bg-yellow-900/40 [&_.slip-cell-box]:!bg-[#fff6c2] dark:[&_.slip-cell-box]:!bg-yellow-900/40 [&>div]:!bg-transparent';

/** その欄の td に足す class（印さない欄は空） */
export function fieldReturnCellClass(face: FieldReturnFace | null, cell: FieldReturnFaceCell): string {
  return face?.cells.has(cell) ? YELLOW : '';
}

export default function FieldReturnTag({ face, cell }: { face: FieldReturnFace | null; cell: FieldReturnFaceCell }) {
  const { t } = useI18n();
  if (!face || fieldReturnLabelCell(face) !== cell) return null;
  const text = t(face.label === 'added' ? 'field.band.rowAdded' : face.label === 'removed' ? 'field.band.rowRemoved' : 'field.band.cellChanged');
  return (
    <span data-field-return-tag={face.label}
      className="pointer-events-none absolute bottom-0 left-1.5 z-[1] whitespace-nowrap text-[11px] font-bold leading-none text-[#b25000] dark:text-amber-300">
      {text}
    </span>
  );
}
