import {
  DndContext, closestCenter, PointerSensor, TouchSensor, KeyboardSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext, arrayMove, useSortable, verticalListSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CTA_ENTRY, NAV_ENTRIES, type NavEntry } from '../../navConfig';
import { useI18n } from '../../i18n/useI18n';

/**
 * ナビの並びを指でつまんで変える。
 *
 * <p>大王の③「有的每天几十上百次的使用…让我自定义的更方便点击」。
 * <b>いちばん押される項目が、いちばん変えられない場所だった</b>ので、ここで解く。</p>
 *
 * <p>⚠️ <b>つまみは `<button>` にする。</b> `<div onClick>` は React が属性として
 * 書き出さないので、押下寸法の走査に<b>一度も現れない</b>
 * （他窓の実測: 開単の「新規顧客として登録」が 16px のまま最後まで残っていた）。</p>
 *
 * <p>⚠️ <b>`TouchSensor` を必ず入れる。</b> 大王は 40% を手機で使う。
 * `PointerSensor` の距離条件だけだと、指では**スクロールと取り合いになる**。
 * 遅延を付けた `TouchSensor` なら「長押ししてから動かす」になり、縦スクロールと両立する。</p>
 */
export default function NavOrderEditor({
  value, onChange, userRole, cutoff, cutoffNote,
}: {
  /** 並び（`to` の配列）。全項目入り */
  value: string[];
  onChange: (next: string[]) => void;
  userRole: string | null;
  /** ここまでが「表に出る」ぶん。区切り線を引く位置 */
  cutoff: number;
  cutoffNote: string;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    // 指: 200ms 長押ししてから。これが無いと縦スクロールが奪われる
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const byTo = new Map<string, NavEntry>([CTA_ENTRY, ...NAV_ENTRIES].map(e => [e.to, e]));
  const visible = new Set(
    [CTA_ENTRY, ...NAV_ENTRIES.filter(e => !e.requiresFeature && (!e.roles || (!!userRole && e.roles.includes(userRole))))].map(e => e.to),
  );
  // このロールで見えるものだけを並べ替えの対象にする（見えないものを触らせない）
  const items = value.filter(to => visible.has(to) && byTo.has(to));

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = items.indexOf(String(active.id));
    const to = items.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const moved = arrayMove(items, from, to);
    // ⚠️ **見えない項目を落とさない。** 並べ替えの対象は可視分だけだが、
    //    保存する並びには非可視分も残す（ロールが変わった/戻ったときに消えないように）。
    const hidden = value.filter(to2 => !items.includes(to2));
    onChange([...moved, ...hidden]);
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={items} strategy={verticalListSortingStrategy}>
        <ul className="space-y-1">
          {items.map((to, i) => (
            <li key={to}>
              {i === cutoff && (
                <div className="flex items-center gap-2 py-2 text-[11px] text-content-tertiary">
                  <span className="whitespace-nowrap">{cutoffNote}</span>
                  <span className="flex-1 h-px bg-line" />
                </div>
              )}
              <Row entry={byTo.get(to)!} index={i} inBar={i < cutoff} />
            </li>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function Row({ entry, index, inBar }: { entry: NavEntry; index: number; inBar: boolean }) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: entry.to });
  // ⚠️ 呼び名の正本は `navConfig.ts` の日本語 label。画面に出す字面だけここで訳す。
  const name = t(entry.labelKey);
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-3 rounded-xl border px-3 min-h-[48px] bg-surface-alt ${
        isDragging ? 'border-indigo-500 shadow-lg opacity-90' : 'border-line'
      }`}
    >
      {/* つまみ。⚠️ div ではなく button（走査に出るように・キーボードでも動かせるように） */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t('nav.order.reorderAria', { name })}
        className="min-w-[48px] min-h-[48px] -ml-3 flex items-center justify-center text-content-tertiary cursor-grab active:cursor-grabbing touch-none"
      >
        <svg className="w-5 h-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <circle cx="7" cy="5" r="1.5" /><circle cx="13" cy="5" r="1.5" />
          <circle cx="7" cy="10" r="1.5" /><circle cx="13" cy="10" r="1.5" />
          <circle cx="7" cy="15" r="1.5" /><circle cx="13" cy="15" r="1.5" />
        </svg>
      </button>
      <span className={`text-[14px] ${inBar ? 'text-content font-medium' : 'text-content-secondary'}`}>
        {name}
      </span>
      {inBar && (
        <span className="ml-auto text-[11px] tabular-nums text-content-tertiary">{index + 1}</span>
      )}
    </div>
  );
}
