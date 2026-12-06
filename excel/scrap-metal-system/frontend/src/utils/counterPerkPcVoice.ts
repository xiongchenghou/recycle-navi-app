import { perkAdminApi } from '../api/counterPerks';
import { readChimeEnabled } from './arrivalChime';
import { counterVoiceFileUrl } from './counterVoiceFiles';

const pcPerkGenericJa = counterVoiceFileUrl('pc-voice-perk-generic-ja.mp3');

/**
 * 特典を客が選んだとき PC で言う声（大王 2026-10-25）。日本語だけ・店員が聞く。
 *
 * <ul>
 *   <li>1 つ選んだ: その特典の名前の声（後端が特典を足したときに作る「お客様が、○○をお選びです。」）。
 *       名前の声がまだ無い・作れなかった特典は {@link PC_PERK_GENERIC} で言い、名前は画面の字で見せる</li>
 *   <li>おまかせ・結構です・時間切れ: 声は出さない（画面に出すだけ）</li>
 * </ul>
 *
 * <p>名前の声は {@code GET /counter-perks/{id}/name-voice}（JWT）で取る。{@code <audio>} は Bearer を付けられないので、
 * 呼び手が API で blob を取り object URL にして鳴らす —— ここは「どの声を言うか」だけを決める。</p>
 */
export const PC_PERK_GENERIC = { url: pcPerkGenericJa, phrase: 'お客様が、特典をお選びです。' } as const;

/** 名前の声の状態（後端 name_voice_status） */
export type PerkNameVoiceStatus = 'NONE' | 'PENDING' | 'READY' | 'FAILED';

export type PcPerkAnnounce =
  | { kind: 'name'; perkId: number }
  | { kind: 'generic'; url: string; phrase: string };

export interface PcPerkPick {
  choice: 'PICK' | 'OMAKASE' | 'DECLINED' | null;
  perkId?: number | null;
  nameVoiceStatus?: PerkNameVoiceStatus | null;
}

/** PC で言う声。言わないときは null */
export function pcPerkAnnounce(p: PcPerkPick): PcPerkAnnounce | null {
  if (p.choice !== 'PICK') return null;
  if (p.perkId != null && p.nameVoiceStatus === 'READY') return { kind: 'name', perkId: p.perkId };
  return { kind: 'generic', ...PC_PERK_GENERIC };
}

async function playUrl(url: string): Promise<void> {
  const audio = new Audio(url);
  await audio.play();
}

/**
 * 開単頁の札が出たときに鳴らす（{@link pcPerkAnnounce} が決めた声）。PC の「チン」を切った PC では言わない。
 * 名前の声が取れない・鳴らせないときは汎用の声へ落ちる。
 *
 * @returns 'name'｜'generic'｜'silent'（言わない／鳴らせなかった。札は出ている）
 */
export async function sayPerkChoiceOnPc(p: PcPerkPick): Promise<'name' | 'generic' | 'silent'> {
  const plan = pcPerkAnnounce(p);
  if (!plan || !readChimeEnabled() || typeof Audio === 'undefined') return 'silent';
  if (plan.kind === 'name') {
    try {
      const blob = await perkAdminApi.nameVoice(plan.perkId);
      if (blob) {
        const url = URL.createObjectURL(blob);
        try {
          await playUrl(url);
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 15_000);
        }
        return 'name';
      }
    } catch {
      // 汎用の声へ落ちる
    }
  }
  try {
    await playUrl(PC_PERK_GENERIC.url);
    return 'generic';
  } catch {
    return 'silent';
  }
}
