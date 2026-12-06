import { create } from 'zustand';
import type { FieldHandoverTarget } from '../utils/fieldHandover';

/**
 * 「外場へ回す」の回す先（いま開いている本番の外場班次と、この PC の外場端末鍵）。
 * useFieldOrderTabs が周ごとに書く。null＝外場が開いていない・この PC がまだ登録できていない（釦は「外場が開いていません」）
 */
interface FieldHandoverStoreState {
  target: FieldHandoverTarget | null;
  setTarget: (target: FieldHandoverTarget | null) => void;
}

export const useFieldHandoverStore = create<FieldHandoverStoreState>((set, get) => ({
  target: null,
  setTarget: (target) => {
    const cur = get().target;
    if (cur?.shiftId === target?.shiftId && cur?.deviceKey === target?.deviceKey) return;
    set({ target });
  },
}));
