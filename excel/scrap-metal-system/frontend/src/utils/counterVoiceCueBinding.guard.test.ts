import { describe, expect, it } from 'vitest';
import { CUES, type CounterPageCue, type CounterVoiceLang } from './counterPageVoice';
import { TAKE_BACK_CUES } from './counterTakeBackVoice';
import { PC_PERK_GENERIC } from './counterPerkPcVoice';
import { COUNTER_VOICE_FILE_DIR } from './counterVoiceFiles';
import { perkKanbanCueJaUrl } from './counterPerkFlow';

/**
 * 🔴 どの句も<b>自分の録音</b>を鳴らす（A 審査 #1587 の指摘・OCR配音 2026-11-13）。
 *
 * 録音の URL は 97 本の定数を表へ手で並べている。定数を 1 つ取り違えても（p10_phone の欄に p10_address の録音）
 * 試験も型も通り、客には違う案内が聞こえる。ここでは「句の名前 → ファイル名」の決まりで 1 本ずつ突き合わせる。
 *
 * 決まり: 頁の声は `ocr-voice-<句の名前の _ を - に>-<ja|en>.mp3`。外れは下の 2 表だけ（足すときは理由を書く）。
 */

/** 同じ文言なので録音を共用する句（共用先の句と phrase が一字一句同じでなければ赤） */
const SHARED_RECORDING: Partial<Record<CounterPageCue, CounterPageCue>> = {
  // 証明書を読んだ直後の確認は p10_check と同じ一文・同じ録音（大王 2026-10-27・counterPageVoice.ts の注記）
  p09: 'p10_check',
};

/** ファイル名が決まりから外れている句（歴史的な名前。録り直すときに直してよい） */
const FILE_STEM_EXCEPTION: Partial<Record<CounterPageCue, string>> = {
  p_press_here: 'p_press_here',
};

const LANGS: CounterVoiceLang[] = ['ja', 'en'];

function expectedPageFile(cue: CounterPageCue, lang: CounterVoiceLang): string {
  const owner = SHARED_RECORDING[cue] ?? cue;
  const stem = FILE_STEM_EXCEPTION[owner] ?? owner.replace(/_/g, '-');
  return `ocr-voice-${stem}-${lang}.mp3`;
}

const guideFiles = Object.keys(import.meta.glob('../../public/voice/guide/*.mp3')).map((p) => p.split('/').pop() as string);
const pageCues = Object.keys(CUES) as CounterPageCue[];

type Use = { who: string; url: string; phrase: string };
const uses: Use[] = [
  ...pageCues.flatMap((cue) => LANGS.map((lang) => ({ who: `${cue}.${lang}`, url: CUES[cue][lang].url, phrase: CUES[cue][lang].phrase }))),
  ...Object.entries(TAKE_BACK_CUES).flatMap(([cue, e]) => LANGS.map((lang) => ({ who: `takeBack:${cue}.${lang}`, url: e[lang].url, phrase: e[lang].phrase }))),
  { who: 'pcPerk:generic.ja', url: PC_PERK_GENERIC.url, phrase: PC_PERK_GENERIC.phrase },
  // 特典の看板娘（V225）: 同じ句 p17_special_* を看板娘本人の声で言う日本語の録音（開場 1 本・選んだ後 1 本）
  { who: 'kanban:open.ja', url: perkKanbanCueJaUrl(true, 'p17_special_open') ?? '', phrase: 'kanban-open' },
  { who: 'kanban:ok.ja', url: perkKanbanCueJaUrl(true, 'p17_special_ok_cash') ?? '', phrase: 'kanban-ok' },
];

describe('受付の声: どの句も自分の録音を鳴らす', () => {
  it('頁の声は 1 句ずつ、句の名前から決まるファイルを鳴らす', () => {
    // 母数（0 件だと下が空転する）
    expect(pageCues.length).toBeGreaterThanOrEqual(45);
    for (const cue of pageCues) {
      for (const lang of LANGS) {
        expect(CUES[cue][lang].url, `${cue}.${lang}`).toBe(COUNTER_VOICE_FILE_DIR + expectedPageFile(cue, lang));
      }
    }
  });

  it('取り忘れの声と PC の特典の声も、自分の名前のファイル', () => {
    const stem: Record<string, string> = { takeBack: 'takeback', forget: 'forget' };
    expect(Object.keys(TAKE_BACK_CUES).sort()).toEqual(Object.keys(stem).sort());
    for (const [cue, e] of Object.entries(TAKE_BACK_CUES)) {
      for (const lang of LANGS) {
        expect(e[lang].url, `${cue}.${lang}`).toBe(`${COUNTER_VOICE_FILE_DIR}ocr-voice-${stem[cue]}-${lang}.mp3`);
      }
    }
    expect(PC_PERK_GENERIC.url).toBe(`${COUNTER_VOICE_FILE_DIR}pc-voice-perk-generic-ja.mp3`);
  });

  it('看板娘の録音: 開場の 2 句は開場の録音・選んだ後の 6 句は「かしこまりました」の録音・看板娘でなければ今までの録音', () => {
    const dir = COUNTER_VOICE_FILE_DIR;
    for (const cue of ['p17_special_open', 'p17_special_open_item'] as const) {
      expect(perkKanbanCueJaUrl(true, cue), cue).toBe(`${dir}ocr-voice-p17-kanban-open-ja.mp3`);
    }
    for (const cue of ['p17_special_ok_cash', 'p17_special_ok_slip', 'p17_special_ok_item_cash', 'p17_special_ok_item_slip', 'p17_special_no_cash', 'p17_special_no_slip'] as const) {
      expect(perkKanbanCueJaUrl(true, cue), cue).toBe(`${dir}ocr-voice-p17-kanban-ok-ja.mp3`);
      expect(perkKanbanCueJaUrl(false, cue), cue).toBeNull();
    }
    expect(perkKanbanCueJaUrl(true, null)).toBeNull();
  });

  it('2 つの句が 1 本の録音を共用するのは、文言が同じで共用の表に在るときだけ', () => {
    const byUrl = new Map<string, Use[]>();
    for (const u of uses) byUrl.set(u.url, [...(byUrl.get(u.url) ?? []), u]);
    const shared = [...byUrl.values()].filter((list) => list.length > 1);
    // 共用の表と同じ組だけ（陽性対照: p09 と p10_check の日英 2 組は必ず在る）
    expect(shared.map((list) => list.map((u) => u.who).sort().join(' = ')).sort()).toEqual(
      Object.entries(SHARED_RECORDING).flatMap(([a, b]) => LANGS.map((lang) => [`${a}.${lang}`, `${b}.${lang}`].sort().join(' = '))).sort(),
    );
    for (const list of shared) {
      expect(new Set(list.map((u) => u.phrase)).size, list.map((u) => u.who).join(' = ')).toBe(1);
    }
  });

  it('置き場の録音はどれも、どれかの句が鳴らす（使われない録音を残さない）', () => {
    expect(guideFiles.length).toBeGreaterThanOrEqual(90);
    const used = new Set(uses.map((u) => u.url.slice(COUNTER_VOICE_FILE_DIR.length)));
    expect(guideFiles.filter((f) => !used.has(f)).sort()).toEqual([]);
    // 逆向き（句が指すのに置き場に無い）は counterVoiceFiles.guard.test.ts が見る
  });
});
