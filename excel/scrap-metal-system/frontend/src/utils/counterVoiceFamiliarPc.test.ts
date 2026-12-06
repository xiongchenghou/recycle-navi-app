import { describe, expect, it } from 'vitest';
import type { VoicePeopleItem } from '../api/counterVoiceFamiliar';
import { countPills, filterPeople, onceMutedView, pillOf, speakerChipTone, speakerContactId, speakerView, speakerNextMuted, tabVoiceOnceMuted, voiceOnceContextOf, voiceOnceContextUnchanged } from './counterVoiceFamiliarPc';

describe('法人の喇叭の司機', () => {
  it('🔴 選んだ担当者が無くても（PC 再読込後）受付の displayJson.contact から取る', () => {
    expect(speakerContactId(null, JSON.stringify({ company: { name: '見本金属' }, contact: { id: 42, name: '運転 一郎' } }))).toBe(42);
    expect(speakerContactId(7, JSON.stringify({ contact: { id: 42 } }))).toBe(7);
    expect(speakerContactId(null, JSON.stringify({ company: { name: '見本金属' } }))).toBeNull();
    expect(speakerContactId(null, '{壊れた')).toBeNull();
    expect(speakerContactId(undefined, null)).toBeNull();
  });
});

const item = (over: Partial<VoicePeopleItem>): VoicePeopleItem => ({
  personKind: 'CUSTOMER', personId: 1, name: '見本 太郎', visits: 3, mode: 'AUTO', muted: false, ...over,
});

describe('開単の喇叭（大王 10-28 v10）', () => {
  it('🔴 図は 2 つだけ: 熟練＝灰の消音・それ以外＝青の放声。特定できない人・読み込み中は放声で押せない', () => {
    expect(speakerView(null)).toEqual({ icon: 'MUTED', pressable: false, titleKey: 'counterVoiceSpeaker.unknownTitle', labelKey: 'counterVoiceSpeaker.chipLoading', status: 'LOADING' });
    expect(speakerView(null, undefined, true)).toEqual({ icon: 'MUTED', pressable: false, titleKey: 'counterVoiceSpeaker.failedTitle', labelKey: 'counterVoiceSpeaker.chipFailed', status: 'FAILED' });
    expect(speakerView({ recognized: false, muted: false, mode: 'AUTO' }).pressable).toBe(false);
    expect(speakerView({ recognized: true, muted: true, mode: 'AUTO' })).toEqual({ icon: 'MUTED', pressable: true, titleKey: 'counterVoiceSpeaker.mutedTitle', labelKey: 'counterVoiceSpeaker.chipMuted' });
    expect(speakerView({ recognized: true, muted: false, mode: 'ALWAYS_PLAY' }).icon).toBe('PLAYING');
  });

  it('🔴 灰は 2 つの意味: 自動＝案内だけ省く／固定＝完全に無音。札の字は同じ「音声なし」（大王 11-08「不分」）・違いは title だけ', () => {
    expect(speakerView({ recognized: true, muted: true, mode: 'ALWAYS_MUTE' })).toEqual({ icon: 'MUTED', pressable: true, titleKey: 'counterVoiceSpeaker.silentTitle', labelKey: 'counterVoiceSpeaker.chipMuted' });
  });

  it('🔴 押した先（大王 2026-11-08 問答卡・225 の一部を覆す）: 一押しで今の逆。灰（自動の熟客・固定の無音）→放声、青（新客・自動の通常・固定の放声）→固定の無音', () => {
    expect(speakerNextMuted({ mode: 'AUTO', muted: true })).toBe(false);
    expect(speakerNextMuted({ mode: 'ALWAYS_MUTE', muted: true })).toBe(false);
    expect(speakerNextMuted({ mode: 'AUTO', muted: false })).toBe(true);
    expect(speakerNextMuted({ mode: 'ALWAYS_PLAY', muted: false })).toBe(true);
  });
});

describe('🔴 札の色（大王 2026-11-08 D 草稿・裁定 245）', () => {
  it('灰＝鳴らさない／青＝案内する／点線＝今回だけ／読み込み中・読めない＝押せない淡い枠', () => {
    const p = (muted: boolean, mode: 'AUTO' | 'ALWAYS_MUTE' | 'ALWAYS_PLAY' = 'AUTO') => ({ recognized: true, muted, mode });
    expect(speakerChipTone(speakerView(p(true)))).toBe('QUIET');
    expect(speakerChipTone(speakerView(p(true, 'ALWAYS_MUTE')))).toBe('QUIET');
    expect(speakerChipTone(speakerView(p(false, 'ALWAYS_PLAY')))).toBe('PLAY');
    expect(speakerChipTone(speakerView(null, { onceMuted: true, noCustomer: true }))).toBe('ONCE_QUIET');
    expect(speakerChipTone(speakerView(null, { onceMuted: false, noCustomer: true }))).toBe('ONCE_PLAY');
    expect(speakerChipTone(speakerView(null))).toBe('OFF');
    expect(speakerChipTone(speakerView(null, undefined, true))).toBe('OFF');
  });
});

describe('熟客一覧の札と検索', () => {
  const rows = [
    item({ personId: 1, mode: 'AUTO', muted: true }),
    item({ personId: 2, mode: 'AUTO', muted: false, name: '見本 花子' }),
    item({ personId: 3, mode: 'ALWAYS_MUTE', muted: true }),
    item({ personKind: 'CONTACT', personId: 4, mode: 'ALWAYS_PLAY', muted: false, name: '運転 一郎', companyName: '見本金属株式会社' }),
  ];
  it('🔴 自動は今の判定で 熟練／通常 に分け、固定は固定の札。件数は全部足すと「すべて」', () => {
    expect(rows.map(pillOf)).toEqual(['AUTO_QUIET', 'AUTO_NORMAL', 'ALWAYS_MUTE', 'ALWAYS_PLAY']);
    expect(countPills(rows)).toEqual({ ALL: 4, AUTO_QUIET: 1, AUTO_NORMAL: 1, ALWAYS_MUTE: 1, ALWAYS_PLAY: 1 });
  });
  it('検索は氏名と会社名（空白・大小を問わない）・札と重ねる', () => {
    expect(filterPeople(rows, 'ALL', '花子').map(r => r.personId)).toEqual([2]);
    expect(filterPeople(rows, 'ALL', '見本金属').map(r => r.personId)).toEqual([4]);
    expect(filterPeople(rows, 'ALL', '見本太郎').map(r => r.personId)).toEqual([1, 3]);
    expect(filterPeople(rows, 'ALWAYS_MUTE', '見本').map(r => r.personId)).toEqual([3]);
    expect(filterPeople(rows, 'AUTO_QUIET', '').map(r => r.personId)).toEqual([1]);
  });
  it('🔴 車号でも探せる: 期間内に使った車号の前方一致・全角数字も同じ（後端 matches と同じ口径）', () => {
    const withPlates = [
      item({ personId: 1, plates: ['1234', '88'] }),
      item({ personId: 2, name: '見本 花子', plates: ['5123'] }),
      item({ personId: 3, name: '見本 次郎' }),
    ];
    expect(filterPeople(withPlates, 'ALL', '12').map(r => r.personId)).toEqual([1]);
    expect(filterPeople(withPlates, 'ALL', '１２３').map(r => r.personId)).toEqual([1]);
    expect(filterPeople(withPlates, 'ALL', '88').map(r => r.personId)).toEqual([1]);
    expect(filterPeople(withPlates, 'ALL', '23').map(r => r.personId)).toEqual([]);
    expect(filterPeople(withPlates, 'ALL', '12345').map(r => r.personId)).toEqual([]);
  });
});

describe('🔴 認めない人の「今回だけ」（大王 2026-11-08 問答卡「能切，只管这一次」）', () => {
  it('客なし・証明書で認めない人は押せる（今回だけの札）。読み込み中・読めない客は押せないまま。認める人は今まで通り', () => {
    expect(speakerView(null, { onceMuted: false, noCustomer: true })).toEqual({ icon: 'PLAYING', pressable: true, titleKey: 'counterVoiceSpeaker.oncePlayingTitle', labelKey: 'counterVoiceSpeaker.chipPlaying', scope: 'ONCE' });
    expect(speakerView({ recognized: false, muted: false, mode: 'AUTO' }, { onceMuted: true })).toEqual({ icon: 'MUTED', pressable: true, titleKey: 'counterVoiceSpeaker.onceSilentTitle', labelKey: 'counterVoiceSpeaker.chipOff', subKey: 'counterVoiceSpeaker.chipOnce', scope: 'ONCE' });
    expect(speakerView(null, { onceMuted: true }).pressable).toBe(false);
    expect(speakerView({ recognized: true, muted: false, mode: 'AUTO' }, { onceMuted: true })).toEqual({ icon: 'PLAYING', pressable: true, titleKey: 'counterVoiceSpeaker.playingTitle', labelKey: 'counterVoiceSpeaker.chipPlaying' });
  });

  it('タブの選択は選んだ時の客と reset が今と同じときだけ効く（次の客へ持ち越さない）', () => {
    const tab = { customerId: 5, counterResetAt: 100, voiceOnce: { muted: true, customerId: 5, resetAt: 100 } };
    expect(tabVoiceOnceMuted(tab)).toBe(true);
    expect(tabVoiceOnceMuted({ ...tab, customerId: 6 })).toBe(false);
    expect(tabVoiceOnceMuted({ ...tab, counterResetAt: 101 })).toBe(false);
    expect(tabVoiceOnceMuted({ customerId: null, counterResetAt: 1, voiceOnce: { muted: true, customerId: null, resetAt: 1 } })).toBe(true);
    expect(tabVoiceOnceMuted(undefined)).toBe(false);
  });

  it('画面の向き: 有効なタブの選択が先（戻した直後の受付が古くても）、無ければ渡した受付の ONCE の印', () => {
    const live = JSON.stringify({ voiceFamiliar: { muted: true, source: 'ONCE' } });
    expect(onceMutedView({ customerId: 5, counterResetAt: 1 }, live)).toBe(true);
    expect(onceMutedView({ customerId: 5, counterResetAt: 1, voiceOnce: { muted: false, customerId: 5, resetAt: 1 } }, live)).toBe(false);
    expect(onceMutedView({ customerId: 5, counterResetAt: 1 }, JSON.stringify({ voiceFamiliar: { muted: true, source: 'PC' } }))).toBe(false);
    expect(onceMutedView({ customerId: 5, counterResetAt: 1 }, '{壊れた')).toBe(false);
    expect(onceMutedView({ customerId: 5, counterResetAt: 1 }, null)).toBe(false);
  });
});

describe('「今回だけ」の押下は返事を待つ間に宛先が変われば書かない（#1469 Codex 意見）', () => {
  const before = voiceOnceContextOf({ customerId: 5, counterResetAt: 1 }, 'S1');
  it('客・reset・受付が同じなら書く', () => {
    expect(voiceOnceContextUnchanged(before, voiceOnceContextOf({ customerId: 5, counterResetAt: 1 }, 'S1'))).toBe(true);
  });
  it('客を替えた／客を外した', () => {
    expect(voiceOnceContextUnchanged(before, voiceOnceContextOf({ customerId: 6, counterResetAt: 1 }, 'S1'))).toBe(false);
    expect(voiceOnceContextUnchanged(before, voiceOnceContextOf({ customerId: null, counterResetAt: 1 }, 'S1'))).toBe(false);
  });
  it('クリアして次の受付を始めた（reset が進んだ）', () => {
    expect(voiceOnceContextUnchanged(before, voiceOnceContextOf({ customerId: 5, counterResetAt: 2 }, 'S1'))).toBe(false);
  });
  it('別の受付へ渡した・受付が外れた', () => {
    expect(voiceOnceContextUnchanged(before, voiceOnceContextOf({ customerId: 5, counterResetAt: 1 }, 'S2'))).toBe(false);
    expect(voiceOnceContextUnchanged(before, voiceOnceContextOf({ customerId: 5, counterResetAt: 1 }, null))).toBe(false);
  });
  it('客なし・渡す前（受付なし）でも同じなら書く', () => {
    const none = voiceOnceContextOf({ customerId: null }, null);
    expect(voiceOnceContextUnchanged(none, voiceOnceContextOf(undefined, null))).toBe(true);
  });
});
