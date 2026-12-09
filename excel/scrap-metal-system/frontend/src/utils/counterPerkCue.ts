import type { CounterPerkChoiceCue } from '../api/counter';

/**
 * PC 右上の「特典」札の判断（大王 2026-10-25・D 草稿 MreiqSQC51Cz1jxUbPMuZZ）。並べるのは `IpadArrivalCards`。
 *
 * <ul>
 *   <li>品を選んだ → 大きい品名＋声「お客様が、○○をお選びです。」</li>
 *   <li>おまかせ・結構です・時間切れ → 灰色の札・声なし</li>
 *   <li>札は出納帳へ記入するか × で閉じるまで（後端が出さなくなる）。選び直したら同じ受付の札が中身ごと替わり、品ならもう一度言う</li>
 * </ul>
 */
export type PerkCueKind = 'item' | 'omakase' | 'declined' | 'timeout' | 'choosing' | 'unchosen';

export function perkCueKind(cue: Pick<CounterPerkChoiceCue, 'choice' | 'perkId' | 'nameJa' | 'statusOnly'>): PerkCueKind {
  if (cue.choice === 'OMAKASE') return 'omakase';
  if (cue.choice === 'DECLINED') return 'declined';
  // 新版の全面に 2 分だれも触らず閉じた（大王 2026-12-10 卡答 N2）。「結構です」と同じ扱い・PC は「未選択」
  if (cue.choice === 'UNCHOSEN') return 'unchosen';
  // 品は名前まで取れたときだけ（閉じられた品の id だけ残った等は「まだ」と同じ扱い —— 名前の無い品を言わない）
  if (cue.perkId != null && cue.nameJa?.trim()) return 'item';
  // 新版は時間切れが無い: 平板が全面を出した時に送る NONE は「まだ選んでいます」（大王 2026-12-09 ⑦）
  return cue.statusOnly ? 'choosing' : 'timeout';
}

/**
 * 受付ごと・選びごとの鍵（選び直すと鍵が変わる＝新着として扱う）。
 * ⚠️ 品は後端がどれも choice＝PERK で返す（品の id は perkId）ので、choice だけでは品を替えても同じ鍵になる。
 * 品の id と選んだ時刻（後端が選び直しのたびに書き直す at）まで入れる
 */
export function perkCueKey(cue: Pick<CounterPerkChoiceCue, 'sessionId' | 'choice' | 'perkId' | 'at'>): string {
  return `${cue.sessionId}:${cue.choice ?? 'NONE'}:${cue.perkId ?? ''}:${cue.at ?? ''}`;
}

/**
 * 手元で閉じた札（次の輪詢まで）を外し、届いた順に並べる。隠すのは閉じた<b>その選び</b>だけ
 * （客が「変更」で選び直した札はまた出す —— 受付で隠すと新しい選びが PC に出ず、前の品を持って行ってしまう）
 */
export function perkCueCards(cues: readonly CounterPerkChoiceCue[] | null | undefined, hidden: ReadonlySet<string>): CounterPerkChoiceCue[] {
  return (cues ?? []).filter((c) => !hidden.has(perkCueKey(c)));
}

/**
 * 声を出す札。<b>まだ言っていない品の選びだけ</b>（灰色の札は黙る）。
 * 返した鍵は呼ぶ側が既読へ足す。最初の輪詢（PC を開いた直後）で既に在った札も 1 回言う —— 客が選んだのを係員がまだ知らないので。
 */
export function newPerkVoiceCues(cues: readonly CounterPerkChoiceCue[] | null | undefined, seen: ReadonlySet<string>): CounterPerkChoiceCue[] {
  return (cues ?? []).filter((c) => perkCueKind(c) === 'item' && !seen.has(perkCueKey(c)));
}

/** 品の表示名（英語の画面で英名があれば英名） */
export function perkCueName(cue: Pick<CounterPerkChoiceCue, 'nameJa' | 'nameEn'>, locale: string | null | undefined): string {
  const en = cue.nameEn?.trim();
  return locale?.startsWith('en') && en ? en : (cue.nameJa ?? '').trim();
}

