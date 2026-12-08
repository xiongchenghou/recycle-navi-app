/**
 * 車牌詳細（地域・分類番号・かな）。選ぶ窓は Web の PlateQuickEntry そのもの（picker/main.tsx の iframe）。
 * ここは大窓の側の決まり: 客を選んだときに何を入れるか・主档へ何を書くか・釦に何を出すか（Web SlipForm と同じ口径）。
 */
import type { CandHit } from './candRow';

export type PlateParts = { plateRegion?: string; plateClass?: string; plateKana?: string };
/** この伝票の車号で前に切った「档案の車ではない車」（Web chosenHistoryCar）。完了は主档へ書かず、この伝票だけ（裁定 204） */
export type HistoryCar = { customerId: number; plateNo: string };

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFKC').replace(/\D/g, '');

/** 客を選んだときの車牌: 档案の車ならその値、この車号で切った別の車ならその時の値＋historyCar */
export function plateFromHit(c: CandHit, typedPlate: string): PlateParts & { historyCar: HistoryCar | undefined } {
  const typed = norm(typedPlate);
  if (c.slipPlateLastUsedAt && typed && norm(c.slipPlateNo) === typed && norm(c.plateNo) !== typed) {
    return { plateRegion: c.slipPlateRegion ?? '', plateClass: c.slipPlateClass ?? '', plateKana: c.slipPlateKana ?? '', historyCar: { customerId: c.id, plateNo: typed } };
  }
  return { plateRegion: c.plateRegion ?? '', plateClass: c.plateClass ?? '', plateKana: c.plateKana ?? '', historyCar: undefined };
}

/** 主档へ書く欄: 変えた欄だけ・空は書かない（後端は空文字を「消す」と読む・Web diffFrom・A #622 P1） */
export function plateWrite(base: { region: string; plateClass: string; kana: string }, next: { region: string; plateClass: string; kana: string }) {
  return {
    ...(next.region && next.region !== base.region ? { plateRegion: next.region } : {}),
    ...(next.plateClass && next.plateClass !== base.plateClass ? { plateClass: next.plateClass } : {}),
    ...(next.kana && next.kana !== base.kana ? { plateKana: next.kana } : {}),
  };
}

export function plateButtonText(p: PlateParts): string {
  const t = [p.plateRegion, p.plateClass, p.plateKana].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
  return t || '車牌詳細';
}
