import type { VoicePeopleItem, VoicePerson } from '../api/counterVoiceFamiliar';

/**
 * 熟練モード（大王 2026-10-28 草稿 v10）の PC 側の判断。開単の喇叭と、会社設定の熟客一覧。
 * 判定（熟練か）はサーバが持つ。ここは「何を見せるか」だけ（JSX に条件を書かない）。
 */

/**
 * 開単の喇叭の札（大王 2026-11-08 D 草稿 8pRHr4vWZxMRrhqi6oEmpV・裁定 245）: 幅 82px 固定の字つきの札。
 * 色は「鳴るか」だけ（灰＝鳴らさない／青＝案内する）。自動の熟客と固定の無音は札では分けない（大王問答卡「不分，都写音声なし」・違いは title だけ）。
 * 証明書で認めない人・客なしは「今回だけ」＝点線の枠、黙らせた時だけ「今回」の小字。
 * 読み込み中・読めなかったは押せない（読めなくても開単は止めない）。
 */
export interface SpeakerView {
  icon: 'MUTED' | 'PLAYING';
  pressable: boolean;
  /** title の鍵 */
  titleKey: 'counterVoiceSpeaker.mutedTitle' | 'counterVoiceSpeaker.silentTitle' | 'counterVoiceSpeaker.playingTitle' | 'counterVoiceSpeaker.unknownTitle'
    | 'counterVoiceSpeaker.failedTitle' | 'counterVoiceSpeaker.onceSilentTitle' | 'counterVoiceSpeaker.oncePlayingTitle';
  /** 札の字の鍵（主字） */
  labelKey: 'counterVoiceSpeaker.chipMuted' | 'counterVoiceSpeaker.chipPlaying' | 'counterVoiceSpeaker.chipOff'
    | 'counterVoiceSpeaker.chipLoading' | 'counterVoiceSpeaker.chipFailed';
  /** 右の小字（今回だけ黙らせた時だけ） */
  subKey?: 'counterVoiceSpeaker.chipOnce';
  /** ONCE＝人に残さず今回の受付だけ（証明書で認めない人・大王 2026-11-08） */
  scope?: 'ONCE';
  /** 押せない理由（読み込み中／読めなかった） */
  status?: 'LOADING' | 'FAILED';
}

/** 認めない人の「今回だけ」を画面に出す材料。無ければ今までどおり押せない */
export interface SpeakerOnce {
  onceMuted: boolean;
  /** 客がまだ決まっていない（客なしでも今回だけは切り替えられる） */
  noCustomer?: boolean;
}

export function speakerView(person: VoicePerson | null, once?: SpeakerOnce, failed = false): SpeakerView {
  // 客なし・証明書で認めない人は「今回だけ」で切り替える（大王 2026-11-08 問答卡「能切，只管这一次」）
  if (once && (once.noCustomer || person?.recognized === false)) {
    return once.onceMuted
      ? { icon: 'MUTED', pressable: true, titleKey: 'counterVoiceSpeaker.onceSilentTitle', labelKey: 'counterVoiceSpeaker.chipOff', subKey: 'counterVoiceSpeaker.chipOnce', scope: 'ONCE' }
      : { icon: 'PLAYING', pressable: true, titleKey: 'counterVoiceSpeaker.oncePlayingTitle', labelKey: 'counterVoiceSpeaker.chipPlaying', scope: 'ONCE' };
  }
  // 読めなかった・読み込み中（向きが分からない）は押せない。iPad 側の振る舞いは今のまま
  if (!person) {
    return failed
      ? { icon: 'MUTED', pressable: false, titleKey: 'counterVoiceSpeaker.failedTitle', labelKey: 'counterVoiceSpeaker.chipFailed', status: 'FAILED' }
      : { icon: 'MUTED', pressable: false, titleKey: 'counterVoiceSpeaker.unknownTitle', labelKey: 'counterVoiceSpeaker.chipLoading', status: 'LOADING' };
  }
  // 「今回だけ」を渡されない呼び出し（旧い使い方）で認めない人は押せない
  if (!person.recognized) return { icon: 'PLAYING', pressable: false, titleKey: 'counterVoiceSpeaker.unknownTitle', labelKey: 'counterVoiceSpeaker.chipPlaying' };
  return person.muted
    ? { icon: 'MUTED', pressable: true, titleKey: person.mode === 'ALWAYS_MUTE' ? 'counterVoiceSpeaker.silentTitle' : 'counterVoiceSpeaker.mutedTitle', labelKey: 'counterVoiceSpeaker.chipMuted' }
    : { icon: 'PLAYING', pressable: true, titleKey: 'counterVoiceSpeaker.playingTitle', labelKey: 'counterVoiceSpeaker.chipPlaying' };
}

/** 札の見た目の種類（クラスの出し分けを JSX に書かない）。OFF＝押せない灰の枠 */
export type SpeakerChipTone = 'QUIET' | 'PLAY' | 'ONCE_QUIET' | 'ONCE_PLAY' | 'OFF';
export function speakerChipTone(view: Pick<SpeakerView, 'icon' | 'pressable' | 'scope' | 'status'>): SpeakerChipTone {
  if (view.status) return 'OFF';
  if (view.scope === 'ONCE') return view.icon === 'MUTED' ? 'ONCE_QUIET' : 'ONCE_PLAY';
  if (!view.pressable) return 'OFF';
  return view.icon === 'MUTED' ? 'QUIET' : 'PLAY';
}

/**
 * 押した先（大王 2026-11-08 問答卡「一点就反过来」・11-06 の「灰の叉は固定の無音へ」を覆す）: 一押しで今の逆へ固定する。
 * 灰（自動の熟客・固定の無音）→ 固定の放声／青（新客・自動の通常・固定の放声）→ 固定の無音（声も効果音も全部黙る）。
 * 押し間違えても図がその場で変わるので、もう一押しで戻せる。
 */
export function speakerNextMuted(person: Pick<VoicePerson, 'muted' | 'mode'>): boolean {
  return !person.muted;
}

/** タブに持つ「今回だけ」の選択。選んだ時の客と reset を一緒に持ち、どちらかが変われば無効（次の客へ持ち越さない） */
export interface VoiceOnceChoice { muted: boolean; customerId: number | null; resetAt?: number }

interface VoiceOnceTab { voiceOnce?: VoiceOnceChoice; customerId?: number | null; counterResetAt?: number }

function validOnce(tab: VoiceOnceTab | null | undefined): VoiceOnceChoice | null {
  const c = tab?.voiceOnce;
  if (!c || c.customerId !== (tab?.customerId ?? null) || c.resetAt !== tab?.counterResetAt) return null;
  return c;
}

/** 押した時点の「今回だけ」の宛先（客・reset・渡した受付）。受付の印を書き換える要求を待つ間に変わっていないかを見る */
export interface VoiceOnceContext { customerId: number | null; resetAt?: number; sessionId: string | null }

export function voiceOnceContextOf(tab: VoiceOnceTab | null | undefined, sessionId: string | null): VoiceOnceContext {
  return { customerId: tab?.customerId ?? null, resetAt: tab?.counterResetAt, sessionId };
}

/** 要求の返事を待つ間に客を替えた・新しい受付を始めた・別の受付へ渡した —— どれか 1 つでも変われば、古い押下を今のタブへ書かない
    （書くと validOnce の隔離を素通りして次の客の交接まで黙る・#1469 Codex 意見） */
export function voiceOnceContextUnchanged(before: VoiceOnceContext, after: VoiceOnceContext): boolean {
  return before.customerId === after.customerId && before.resetAt === after.resetAt && before.sessionId === after.sessionId;
}

/** 交接で送る合図（voiceOnceMuted）を立てるか */
export function tabVoiceOnceMuted(tab: VoiceOnceTab | null | undefined): boolean {
  return validOnce(tab)?.muted === true;
}

/** 開単に見せる「今回だけ」の向き: 有効なタブの選択が先、無ければ渡した受付の ONCE の印（PC を再読込した後など） */
export function onceMutedView(tab: VoiceOnceTab | null | undefined, liveDisplayJson: string | null | undefined): boolean {
  const c = validOnce(tab);
  if (c) return c.muted;
  if (!liveDisplayJson) return false;
  try {
    const v = (JSON.parse(liveDisplayJson) as { voiceFamiliar?: { muted?: unknown; source?: unknown } } | null)?.voiceFamiliar;
    return v?.source === 'ONCE' && v.muted === true;
  } catch {
    return false;
  }
}

/**
 * 法人の喇叭で切り替える司機。いま選んでいる担当者があればそれ、無ければ受付に載せた担当者（displayJson.contact）。
 * PC を再読込すると選んだ担当者（ref）は消えるが、受付の中身は受付条が読み直す —— それで喇叭が押せなくならない。
 */
export function speakerContactId(pickedContactId: number | null | undefined, sessionDisplayJson: string | null | undefined): number | null {
  if (pickedContactId != null) return pickedContactId;
  if (!sessionDisplayJson) return null;
  try {
    const id = (JSON.parse(sessionDisplayJson) as { contact?: { id?: unknown } } | null)?.contact?.id;
    return typeof id === 'number' && Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

/** 熟客一覧の札（草稿の 5 つ）。「自動・熟練」「自動・通常」は自動のうち今どちらに判じられているか */
export const FAMILIAR_PILLS = ['ALL', 'AUTO_QUIET', 'AUTO_NORMAL', 'ALWAYS_MUTE', 'ALWAYS_PLAY'] as const;
export type FamiliarPill = (typeof FAMILIAR_PILLS)[number];

export function pillOf(item: Pick<VoicePeopleItem, 'mode' | 'muted'>): Exclude<FamiliarPill, 'ALL'> {
  if (item.mode === 'ALWAYS_MUTE' || item.mode === 'ALWAYS_PLAY') return item.mode;
  return item.muted ? 'AUTO_QUIET' : 'AUTO_NORMAL';
}

export function countPills(items: readonly VoicePeopleItem[]): Record<FamiliarPill, number> {
  const out: Record<FamiliarPill, number> = { ALL: items.length, AUTO_QUIET: 0, AUTO_NORMAL: 0, ALWAYS_MUTE: 0, ALWAYS_PLAY: 0 };
  for (const it of items) out[pillOf(it)] += 1;
  return out;
}

/** 札と検索（氏名・会社名は大文字小文字と空白の有無を問わない部分一致／車号は全角数字も直して前方一致・後端 matches と同じ） */
export function filterPeople(items: readonly VoicePeopleItem[], pill: FamiliarPill, q: string): VoicePeopleItem[] {
  const needle = q.replace(/\s+/g, '').toLowerCase();
  const digits = needle.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const plateNeedle = /^\d{1,4}$/.test(digits) ? digits : null;
  return items.filter(it => {
    if (pill !== 'ALL' && pillOf(it) !== pill) return false;
    if (!needle) return true;
    if (`${it.name}${it.companyName ?? ''}`.replace(/\s+/g, '').toLowerCase().includes(needle)) return true;
    return plateNeedle != null && (it.plates ?? []).some(p => p.startsWith(plateNeedle));
  });
}

/** 一覧の車号の欄（無ければ —） */
export const platesLabel = (it: Pick<VoicePeopleItem, 'plates'>) => (it.plates?.length ? it.plates.join('・') : '—');

/** 「来店が N 日あいたら通常へ戻す」の既定（後端 DEFAULT_IDLE_DAYS と同じ） */
export const DEFAULT_IDLE_DAYS = 90;

export const personKey = (it: Pick<VoicePeopleItem, 'personKind' | 'personId'>) => `${it.personKind}:${it.personId}`;
