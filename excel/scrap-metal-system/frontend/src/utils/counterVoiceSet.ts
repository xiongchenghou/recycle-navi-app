/**
 * OCR の声の人（会社設定 →「OCR・受付」・大王 10-28 問答卡／10-29 既定 Poppy）の判断。
 *
 * <p>選ぶのは 3 つ: 案内（日本語だけ替わる・英語の案内は今の録音のまま・裁定 93）・スロット日本語・スロット英語。
 * 選べる声の一覧は後端 {@code CounterVoiceSetService.VOICES} だけが持つ（前端に名簿を書き写さない）。</p>
 */

import { SLOT_RECORDED_VOICES } from './counterSlotVoice';

export type VoiceLang = 'ja' | 'en';

export interface VoiceOption {
  key: string;
  lang: VoiceLang;
  labelJa: string;
  engine: 'BYTEPLUS' | 'VOICEVOX' | string;
  credit?: string | null;
}

export interface VoiceSetState {
  guideVoice: string;
  slotVoice: string;
  slotVoiceEn: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export type VoiceSetField = 'guideVoice' | 'slotVoice' | 'slotVoiceEn';

/** 画面の 3 行（並び順もこれ）。どの欄がどの言葉の声か */
export const VOICE_SET_FIELDS: readonly { field: VoiceSetField; lang: VoiceLang }[] = [
  { field: 'guideVoice', lang: 'ja' },
  { field: 'slotVoice', lang: 'ja' },
  { field: 'slotVoiceEn', lang: 'en' },
];

/** その欄の下拉に出す声（その言葉を話す声だけ・後端の並び順のまま） */
export function optionsFor(options: readonly VoiceOption[], lang: VoiceLang): VoiceOption[] {
  return options.filter((o) => o.lang === lang);
}

/** 案内の録音がある声（`public/voice/guide/ocr-voice-*`）。足すのは録音と同じ便で。スロットは `SLOT_RECORDED_VOICES` */
export const GUIDE_RECORDED_VOICES: ReadonlySet<string> = new Set(['bp_bonnie']);

/** その欄で実際に鳴らせる声か（大王 11-06「没录音的声显示録音準備中，不能选」） */
export function isVoiceRecorded(field: VoiceSetField, key: string): boolean {
  return (field === 'guideVoice' ? GUIDE_RECORDED_VOICES : SLOT_RECORDED_VOICES).has(key);
}

/** 保存で送る物: 変えた欄だけ（変えていなければ null＝保存の釦は押せない） */
export function changedFields(saved: VoiceSetState, draft: Pick<VoiceSetState, VoiceSetField>): Partial<Record<VoiceSetField, string>> | null {
  const out: Partial<Record<VoiceSetField, string>> = {};
  for (const { field } of VOICE_SET_FIELDS) {
    if (draft[field] && draft[field] !== saved[field]) out[field] = draft[field];
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 試聴の録音（OCR配音が `public/voice/{key}/` に置く样句） */
export function previewUrl(key: string, lang: VoiceLang): string {
  return `/voice/${encodeURIComponent(key)}/sample-${lang}.mp3`;
}

/**
 * 試聴の録音が在るか。🔴 状態だけで判断しない —— Vite も Vercel も、無いファイルに 200 で index.html を返す
 * （SPA の書き換え）。中身の種類が音で、はじめて在ると言える。
 */
export function isAudioResponse(status: number, contentType: string | null | undefined): boolean {
  return status >= 200 && status < 300 && /^audio\//i.test(String(contentType ?? '').trim());
}

/** 「最終更新」の時刻（後端は JST の LocalDateTime を秒以下つきで返す）→ 2026-10-31 14:05 */
export function formatUpdatedAt(at: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(at ?? ''));
  return m ? `${m[1]} ${m[2]}` : null;
}

/** 待機画面の右下（D v1）。VOICEVOX の声を選んでいなければ null —— 席は空けたまま字を出さない（裁定 111） */
export function idleCreditText(credits: readonly string[] | null | undefined): string | null {
  const list = (credits ?? []).map((c) => String(c ?? '').trim()).filter((c) => c.length > 0);
  return list.length > 0 ? Array.from(new Set(list)).join('・') : null;
}

/*
 * 受付端末が最後に拾った署名（`useCounterVoiceSwitchSync` が 30 秒ごとに書く・待機画面が読む）。
 * 取れなかったときは前の値のまま（声の設定で受付を止めない・最初から取れなければ署名なし）。
 */
let idleCredits: readonly string[] = [];
const listeners = new Set<() => void>();

export function setCounterVoiceCredits(credits: readonly string[] | null | undefined): void {
  // 旧い後端（credits を返さない）なら前の値のまま
  if (!Array.isArray(credits)) return;
  const next = credits.filter((c): c is string => typeof c === 'string');
  if (next.length === idleCredits.length && next.every((c, i) => c === idleCredits[i])) return;
  idleCredits = next;
  listeners.forEach((l) => l());
}

export function getCounterVoiceCredits(): readonly string[] {
  return idleCredits;
}

export function subscribeCounterVoiceCredits(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetCounterVoiceCreditsForTest(): void {
  idleCredits = [];
  listeners.clear();
}
