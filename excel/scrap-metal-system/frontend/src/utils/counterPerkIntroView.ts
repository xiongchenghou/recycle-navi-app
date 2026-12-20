import type { PerkDisplayMode } from '../api/counterPerks';
import { PERK_NEW_POSTER_SRC } from './counterPerkNew';

/**
 * 管理頁「特典」の「開場の動画」欄の出し方。並べるのは `pages/CounterPerksPage.tsx`。
 *
 * <p>新版（NEW）の客の iPad は {@code counterPerkNew.ts} の固定の 1 本（perk-new-1）しか流さず、
 * 旧版の 4 択（看板娘・A・B・C）は効かない。だから新版のときは「新版はいつもこの動画」を見せ、
 * 4 択は押せない形にする。旧版・関・未設定（古い後端）は今まで通り（頁の既定 CLASSIC と同じ口径）。</p>
 *
 * <p>欄の高さは両方で同じ（4 択の格子は残したまま上に重ねる・裁定 111）。</p>
 */
export interface PerkIntroVideoView {
  /** 新版の固定の 1 本を重ねて見せる */
  fixedNew: boolean;
  /** 重ねて見せる絵（新版だけ） */
  posterSrc: string | null;
  /** 旧版の 4 択を押せるか */
  choicesEnabled: boolean;
}

export function perkIntroVideoView(mode: PerkDisplayMode | null | undefined): PerkIntroVideoView {
  if (mode === 'NEW') return { fixedNew: true, posterSrc: PERK_NEW_POSTER_SRC, choicesEnabled: false };
  return { fixedNew: false, posterSrc: null, choicesEnabled: true };
}
