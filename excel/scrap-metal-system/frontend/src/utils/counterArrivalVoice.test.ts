import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COUNTER_ARRIVAL_LANG,
  isNoveltyVoiceName,
  pickJapaneseVoice,
  unlockCounterVoice,
} from './counterArrivalVoice';

/**
 * `SpeechSynthesisUtterance` は node にも jsdom にも無い。
 * 本体は「出せない端末では黙る」形なので、入れておかないと
 * <b>全部の断言が catch に吸われて緑になる</b>（＝何も検査していない）。
 */
class FakeUtterance {
  text: string;
  lang = '';
  rate = 1;
  volume = 1;
  voice: unknown = null;
  constructor(text: string) { this.text = text; }
}
beforeAll(() => {
  (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = FakeUtterance;
});

describe('合成音声の言語', () => {
  it('錠外しの空読みは日本語で名乗る', () => {
    expect(COUNTER_ARRIVAL_LANG).toBe('ja-JP');
  });
});

describe('端末の声を選ぶ', () => {
  const v = (lang: string, localService = false, name = lang) => ({ lang, localService, name });

  it('日本語の声を選ぶ', () => {
    expect(pickJapaneseVoice([v('en-US'), v('ja-JP')])?.lang).toBe('ja-JP');
  });

  it('ja / ja_JP と名乗る端末も拾う', () => {
    expect(pickJapaneseVoice([v('ja')])?.lang).toBe('ja');
    expect(pickJapaneseVoice([v('ja_JP')])?.lang).toBe('ja_JP');
  });

  it('端末内蔵を優先する（ネットワーク越しの声は圏外・遅延で出ないことがある）', () => {
    const picked = pickJapaneseVoice([v('ja-JP', false, 'remote'), v('ja-JP', true, 'local')]);
    expect(picked?.name).toBe('local');
  });

  it('🔴 日本語の声が無ければ null（英語の声で日本語を読ませない）', () => {
    expect(pickJapaneseVoice([v('en-US'), v('zh-CN')])).toBeNull();
    expect(pickJapaneseVoice([])).toBeNull();
    expect(pickJapaneseVoice(null)).toBeNull();
  });
});

const audio = { made: 0 };
/**
 * 🔴 <b>置いた物は必ず片付ける。</b>`globalThis` を書き換えたまま返すと、
 * 同じ worker を使う別のファイルが巻き添えを食い、
 * 「単独では緑・全量でだけ赤」という<b>いちばん調べにくい形</b>を新しく作る
 * （このリポジトリは今まさにその形のテストを 1 本抱えている）。
 */
const saved: Record<string, unknown> = {};
beforeEach(() => {
  audio.made = 0;
  const g = globalThis as unknown as Record<string, unknown>;
  saved.window = g.window;
  saved.AudioContext = g.AudioContext;
  // 「嗒」が鳴ったかを数える。本体は catch で握り潰す形なので、
  // 偽物を置かないと<b>鳴っていなくても緑</b>になる
  g.window = globalThis;
  g.AudioContext = class {
    currentTime = 0;
    destination = {};
    constructor() { audio.made += 1; }
    createOscillator() { return { frequency: { value: 0 }, connect: () => ({ connect: () => {} }), start() {}, stop() {} }; }
    createGain() { return { gain: { value: 0 }, connect: () => ({ connect: () => {} }) }; }
    close() {}
  };
});
afterEach(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = saved.window;
  g.AudioContext = saved.AudioContext;
});

/**
 * 🔴 大王の Mac で<b>実測した 10 個</b>（2026-09-20）。編み出した固定データではない。
 * 日本語の声が 10 個も在るのに、<b>8 個がおどけ声</b>という現実の並び ——
 * 「最初の内蔵音を採る」だと Eddy を引き当て、大王の感想は「声音很怪」。
 * ⚠️ 名前の後ろに言語名が付く形も、そのまま写してある（前方一致でしか当たらない）。
 */
const REAL_MAC_JA_VOICES = [
  { name: 'Eddy (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Flo (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Grandma (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Grandpa (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Kyoko', lang: 'ja-JP', localService: true },
  { name: 'Reed (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Rocko (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Sandy (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Shelley (日语（日本）)', lang: 'ja-JP', localService: true },
  { name: 'Google 日本語', lang: 'ja-JP', localService: false },
];

describe('おどけ声を客の前で使わない（大王 2026-09-20 実機「声音很怪」）', () => {
  it('🔴 大王の Mac の実際の並びで Kyoko を選ぶ（Eddy ではない）', () => {
    expect(pickJapaneseVoice(REAL_MAC_JA_VOICES)?.name).toBe('Kyoko');
  });

  it('母数: その並びには確かにおどけ声が 8 個在る（検査が空振りでない証明）', () => {
    expect(REAL_MAC_JA_VOICES.filter((v) => isNoveltyVoiceName(v.name))).toHaveLength(8);
  });

  it('名前の後ろに言語名が付いていても、おどけ声と判る（前方一致）', () => {
    expect(isNoveltyVoiceName('Eddy (日语（日本）)')).toBe(true);
    expect(isNoveltyVoiceName('Grandpa (Japanese (Japan))')).toBe(true);
    expect(isNoveltyVoiceName('Kyoko')).toBe(false);
  });

  it('Kyoko が無ければ Otoya（iPad に在る男声）', () => {
    const picked = pickJapaneseVoice([
      { name: 'Eddy (日语（日本）)', lang: 'ja-JP', localService: true },
      { name: 'Otoya', lang: 'ja-JP', localService: true },
    ]);
    expect(picked?.name).toBe('Otoya');
  });

  it('名簿に無い普通の声なら、それを使う（知らない端末でも黙らせない）', () => {
    const picked = pickJapaneseVoice([
      { name: 'Rocko (日语（日本）)', lang: 'ja-JP', localService: true },
      { name: 'にほんご さん', lang: 'ja-JP', localService: true },
    ]);
    expect(picked?.name).toBe('にほんご さん');
  });

  it('🔴 おどけ声<b>しか</b>無い端末では null（ふざけた声で客に喋りかけない → 「嗒」へ）', () => {
    expect(pickJapaneseVoice([
      { name: 'Eddy (日语（日本）)', lang: 'ja-JP', localService: true },
      { name: 'Shelley (日语（日本）)', lang: 'ja-JP', localService: true },
    ])).toBeNull();
  });

  it('端末内蔵を、名簿の同じ名前の中でも先にする', () => {
    const picked = pickJapaneseVoice([
      { name: 'Kyoko', lang: 'ja-JP', localService: false },
      { name: 'Kyoko', lang: 'ja-JP', localService: true },
    ]);
    expect(picked?.localService).toBe(true);
  });
});

describe('錠外し', () => {
  const synth = (voices: { lang: string; localService?: boolean }[]) => ({
    speak: vi.fn(),
    cancel: vi.fn(),
    getVoices: () => voices,
  }) as unknown as SpeechSynthesis & { speak: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };

  it('声を出せない端末でも投げない（合図が無いだけで接客は進む）', () => {
    expect(() => unlockCounterVoice(null)).not.toThrow();
  });

  it('🔴 錠外しは音量 0（触った瞬間に客へ音を出さない）', () => {
    const s = synth([{ lang: 'ja-JP' }]);
    unlockCounterVoice(s);
    expect((s.speak.mock.calls[0][0] as SpeechSynthesisUtterance).volume).toBe(0);
  });
});
