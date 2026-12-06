import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COUNTER_VOICE_STALL_MS, CUES, COUNTER_PAGE_CUE_HUSH_ON_LEAVE, COUNTER_PAGE_CUE_REPEATS, cancelCounterPageCueRecovery, claimCounterPageCue, hushCounterVoiceForSigning, hushCounterVoiceNow, playCounterPressHereCue, hushCounterPageCueOnLeave, resetCounterSignInk, counterVoiceLang, playCounterPageCue, resetCounterPageVoiceForTest, subscribeCounterPageCueStarted, unlockCounterPageVoice, type CounterPageCue } from './counterPageVoice';
import { counterPageCue, counterProfileCue, type CounterPageCueInput, type CounterProfileCueInput } from './counterPageCue';
import { translate, type TranslationKey } from '../i18n';
import { jaJP } from '../i18n/locales/ja-JP';
import { enUS } from '../i18n/locales/en-US';
import { COUNTER_FORGET_VOICE, COUNTER_TAKE_BACK_VOICE } from './counterTakeBack';
import { takeCounterVoice } from './counterVoiceBus';
import { COUNTER_FORGET_PHRASE_EN, COUNTER_TAKE_BACK_PHRASE_EN } from './counterTakeBackVoice';

class FakeUtterance {
  lang = '';
  rate = 1;
  voice: unknown = null;
  constructor(public text: string) {}
}

function fakeSynth(voices: { lang: string; name: string }[] = [{ lang: 'ja-JP', name: 'Kyoko' }, { lang: 'en-US', name: 'Samantha' }]) {
  return { speak: vi.fn(), cancel: vi.fn(), getVoices: () => voices } as unknown as SpeechSynthesis & { speak: ReturnType<typeof vi.fn> };
}

function fakeAudio(play: () => Promise<void> | void) {
  const el = { src: '', volume: 0.5, currentTime: 3, play: vi.fn(play), pause: vi.fn(),
    getAttribute(name: string) { return name === 'src' ? this.src : null; } };
  return el as unknown as HTMLAudioElement & { play: ReturnType<typeof vi.fn> };
}

beforeEach(() => { resetCounterPageVoiceForTest(); vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('counterVoiceLang — 声は画面の言語に従う（2026-10-16）', () => {
  it('日本語なら ja、中文・English は en（中国語の録音は無い）', () => {
    expect(counterVoiceLang('ja-JP')).toBe('ja');
    expect(counterVoiceLang('zh-CN')).toBe('en');
    expect(counterVoiceLang('en-US')).toBe('en');
  });
});

describe('CUES — 録音と文言の対', () => {
  it('裁定で声を付けた 47 句がそろっている（11-11 読み取り 3 回目から・ためしてもカメラが使えない 2 句 ＋ 11-04 拆单 B2 の 4 句 ＋ 10-17 v2 ＋ 10-18 確認頁から始まる客の P10_CHECK ＋ 10-19 会社名の確認 ＋ 10-25 明細確定後の飲み物のご案内 2 句 ＋ 5 万円以上の特典 8 句 ＋ 10-26 確定直後のお礼 2 句 ＋ 10-28 押す案内）', () => {
    expect(Object.keys(CUES).sort()).toEqual([
      'p03', 'p04', 'p05', 'p05_third', 'p06', 'p07', 'p07_again', 'p08', 'p09',
      'p10_address', 'p10_age', 'p10_check', 'p10_done', 'p10_name', 'p10_name_mismatch', 'p10_noid', 'p10_phone',
      'p11_address', 'p11_age', 'p11_name', 'p11_phone',
      'p13', 'p14', 'p15', 'p15_company', 'p16', 'p17', 'p17_drink_cash', 'p17_drink_slip',
      'p17_special_no_cash', 'p17_special_no_slip', 'p17_special_ok_cash', 'p17_special_ok_item_cash', 'p17_special_ok_item_slip',
      'p17_special_ok_slip', 'p17_special_open', 'p17_special_open_item', 'p17_thanks_cash', 'p17_thanks_slip', 'p17_wait', 'p18', 'p_press_here', 's1', 's2',
      'split_first', 'split_mine', 'split_next', 'split_same',
    ]);
  });
  it('🔴 声が名指す釦・欄の字（「…」）は、どれも画面に実在する（日本語・英語とも）', () => {
    // 受付 iPad の字だけ（他の画面に同じ字の釦があっても、客の画面に在る証拠にはならない）
    const tablet = (dict: Record<string, string>) =>
      new Set(Object.entries(dict).filter(([k]) => k.startsWith('counterTablet.')).map(([, v]) => v));
    const jaWords = tablet(jaJP as Record<string, string>);
    const enWords = tablet(enUS as Record<string, string>);
    const quoted = (text: string, open: string, close: string) =>
      [...text.matchAll(new RegExp(`${open}([^${close}]+)${close}`, 'g'))].map((m) => m[1]);
    const ja = [...Object.values(CUES).map((e) => e.ja.phrase), COUNTER_TAKE_BACK_VOICE, COUNTER_FORGET_VOICE];
    const en = [...Object.values(CUES).map((e) => e.en.phrase), COUNTER_TAKE_BACK_PHRASE_EN, COUNTER_FORGET_PHRASE_EN];
    const jaLabels = ja.flatMap((t) => quoted(t, '「', '」'));
    const enLabels = en.flatMap((t) => quoted(t, '"', '"'));
    // 母数: 名指しが 0 件なら下の断言は空転する
    expect(jaLabels.length).toBeGreaterThanOrEqual(15);
    expect(enLabels.length).toBeGreaterThanOrEqual(15);
    for (const w of jaLabels) expect(jaWords.has(w), w).toBe(true);
    for (const w of enLabels) expect(enWords.has(w), w).toBe(true);
    // 陰性対照: 画面に無い字は通らない
    expect(jaWords.has('この内容でOK')).toBe(false);
  });
  it('どの頁も日英両方の録音を持つ（到着の挨拶を廃止したので p03 の日本語も頁の声が持つ・2026-10-18）', () => {
    for (const [cue, e] of Object.entries(CUES)) {
      expect(e.en.url, cue).toMatch(/\.mp3/);
      expect(e.ja.url, cue).toMatch(/ocr-voice-.*-ja\.mp3/);
    }
  });
  // 2026-10-25: 見出しは「証明書を左の台に置いてください」（D 草稿 B）。2026-10-26 の声は一文で「置いて、…押してください」
  // と続くので、部分一致ではなく見出しの語を声も言うことを守る（見出しが別の物・別の場所を指したら落ちる）
  it('p03 の日本語は画面の見出し（証明書を置く頁）と同じ語を含む', () => {
    const onScreen = translate('ja-JP', 'counterTablet.scan.title');
    expect(onScreen).toBeTruthy();
    for (const w of ['証明書', '置いて']) {
      expect(onScreen, w).toContain(w);
      expect(CUES.p03.ja.phrase, w).toContain(w);
    }
    for (const word of ['左', '台']) {
      if (onScreen.includes(word)) expect(CUES.p03.ja.phrase).toContain(word);
    }
  });
  it('🔴 P13 の声は画面の見出しと同じ語（「証件」ではなく「証明書」）で、押す釦を名指す', () => {
    expect(translate('ja-JP', 'counterTablet.rescan.title')).toContain('証明書');
    expect(CUES.p13.ja.phrase).toContain('証明書');
    expect(CUES.p13.ja.phrase).toContain(`「${translate('ja-JP', 'counterTablet.rescan.yes')}」`);
  });
});

describe('playCounterPageCue — 録音 → 端末の声 → 黙る', () => {
  it('錠が外れる前（客がまだ触っていない）は何もしない', () => {
    const el = fakeAudio(() => Promise.resolve());
    expect(playCounterPageCue('p04', 'ja', fakeSynth(), () => el)).toBe('silent');
    expect(el.play).not.toHaveBeenCalled();
  });

  it('🔴 錠を外した要素 1 つを使い回し、言語に合った録音へ差し替えて鳴らす', () => {
    const make = vi.fn(() => fakeAudio(() => Promise.resolve()));
    unlockCounterPageVoice(make);
    expect(playCounterPageCue('p16', 'en', fakeSynth(), make)).toBe('recording');
    expect(playCounterPageCue('p17', 'ja', fakeSynth(), make)).toBe('recording');
    expect(make).toHaveBeenCalledTimes(1);
    const el = make.mock.results[0].value as ReturnType<typeof fakeAudio>;
    expect(el.src).toBe(CUES.p17.ja.url);
    expect([el.volume, el.currentTime]).toEqual([1, 0]);
  });

  it('🔴 再生を拒まれたら同じ一文をその言語の端末の声で読む（黙って無音にしない）', async () => {
    const synth = fakeSynth();
    const make = () => fakeAudio(() => Promise.reject(new Error('NotAllowedError')));
    unlockCounterPageVoice(make);
    playCounterPageCue('p18', 'en', synth, make);
    await Promise.resolve(); await Promise.resolve();
    const u = synth.speak.mock.calls.at(-1)?.[0] as FakeUtterance;
    expect([u.text, u.lang]).toEqual([CUES.p18.en.phrase, 'en-US']);
  });

  it('🔴 日本語の p03 も頁の声が録音で鳴らす（到着の挨拶は廃止・2026-10-18）', () => {
    unlockCounterPageVoice(() => fakeAudio(() => Promise.resolve()));
    expect(playCounterPageCue('p03', 'ja', fakeSynth())).toBe('recording');
  });
});

/** 鳴り始め（playing）を手で起こせる偽の要素 */
function listeningAudio(play: () => Promise<void> | void) {
  const handlers: Record<string, (() => void)[]> = {};
  const el = Object.assign(fakeAudio(play), {
    muted: false,
    load: vi.fn(),
    addEventListener(type: string, fn: () => void) { (handlers[type] ??= []).push(fn); },
    fire(type: string) { for (const fn of handlers[type] ?? []) fn(); },
  });
  return el as typeof el & { load: ReturnType<typeof vi.fn> };
}

describe('🔴 play() が鳴らないまま止まった声を拾い直す（本番 10-27 P03 無声）', () => {
  // 本番 10-27 15:44・15:47: P03 の play() は拒否も鳴り始めもせず 8〜14 秒ぶら下がり、客は無音のまま「読み取る」を押した。
  // 拒否だけを見ていた退路（端末の声）も動かなかった
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const hang = () => new Promise<void>(() => {});

  it('🔴 鳴り始めないまま待ち時間を過ぎたら、読み込み直して 1 回だけ鳴らし直す', () => {
    const el = listeningAudio(hang);
    unlockCounterPageVoice(() => el);
    el.play.mockClear();
    playCounterPageCue('p03', 'ja', fakeSynth(), () => el);
    expect(el.play).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS);
    expect(el.load).toHaveBeenCalledTimes(1);
    expect(el.play).toHaveBeenCalledTimes(2);
    expect(el.src).toBe(CUES.p03.ja.url);
  });

  it('🔴 鳴らし直しても鳴らなければ、同じ一文を端末の声で読む（黙ったままにしない）', () => {
    const el = listeningAudio(hang);
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS * 2);
    expect(el.pause).toHaveBeenCalled();
    expect((synth.speak.mock.calls.at(-1)?.[0] as FakeUtterance).text).toBe(CUES.p03.ja.phrase);
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS * 4);
    expect(synth.speak).toHaveBeenCalledTimes(1);
  });

  it('鳴り始めた声には触らない（読み込み直さない・端末の声を重ねない）', () => {
    const el = listeningAudio(() => { setTimeout(() => el.fire('playing'), 300); return new Promise<void>(() => {}); });
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS * 3);
    expect(el.load).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('次の頁の声へ移った後は、古い頁の見張りは何もしない', () => {
    let n = 0;
    const el = listeningAudio(() => (n++ === 2 ? Promise.resolve() : hang()));
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    playCounterPageCue('p04', 'ja', synth, () => el);
    el.fire('playing');
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS * 3);
    expect(el.load).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('取り忘れの合図など別の声が鳴り始めたら、止まっていた頁の声を鳴らし直さない', () => {
    const el = listeningAudio(hang);
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    takeCounterVoice(el, synth);
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS * 3);
    expect(el.load).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('🔴 読み込み直しで最初の play() が AbortError で拒まれても、すぐ端末の声へ落とさず鳴らし直しに待ち時間を渡す（Codex 査読 #1166）', async () => {
    // HTML 標準: load() は待っている play() を AbortError で拒む
    const pending: ((e: unknown) => void)[] = [];
    const el = listeningAudio(() => new Promise<void>((_, reject) => { pending.push(reject); }));
    el.load.mockImplementation(() => { for (const r of pending.splice(0)) r(new DOMException('aborted', 'AbortError')); });
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    (el.pause as unknown as ReturnType<typeof vi.fn>).mockClear();
    playCounterPageCue('p03', 'ja', synth, () => el);
    await vi.advanceTimersByTimeAsync(COUNTER_VOICE_STALL_MS);
    expect(el.load).toHaveBeenCalledTimes(1);
    expect(synth.speak).not.toHaveBeenCalled();
    expect(el.pause).not.toHaveBeenCalled();
    el.fire('playing');
    await vi.advanceTimersByTimeAsync(COUNTER_VOICE_STALL_MS * 3);
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('🔴 声の無い頁へ移ったら（取消・離席など cue が null）古い頁の拾い直しを取り消す（Codex 査読 #1166）', () => {
    const el = listeningAudio(hang);
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    cancelCounterPageCueRecovery();
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS * 3);
    expect(el.load).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
  });
});

describe('p09 は「証明書をお取りください」を言わない（大王 10-27・取る案内は別の動画頁）', () => {
  it('🔴 p09 は p10_check と同じ一文・同じ録音（日英とも）', () => {
    expect(CUES.p09).toEqual(CUES.p10_check);
    expect(CUES.p09.ja.phrase).not.toContain('お取りください');
    expect(CUES.p09.en.phrase).not.toMatch(/take your ID/i);
  });
});

const base: CounterPageCueInput = {
  face: 'serving', sale: false, saleSigning: false, quick: false, step: 'PROFILE', profilePage: 'scan',
  idFace: 'SCAN', scanPhase: 'IDLE', camera: 'READY', noIdSent: false, takeBackApplies: false,
};
const pc = (o: Partial<CounterPageCueInput>) => counterPageCue({ ...base, ...o });

describe('counterPageCue — 受付頁の持ち場', () => {
  it('声を出さない頁: 待機・取消・オフライン・未登録', () => {
    for (const face of ['idle', 'cancelled', 'offline', 'unregistered'] as const) expect(pc({ face })).toBeNull();
  });
  it('🔴 置くのを待つ頁は P03（受付の最初の声・到着の挨拶は廃止 2026-10-18）', () => {
    expect(pc({})).toBe('p03');
  });
  it('読み取りの段', () => {
    expect(pc({ scanPhase: 'READING' })).toBe('p04');
    expect(pc({ scanPhase: 'RETRY' })).toBe('p05');
    expect(pc({ noIdSent: true })).toBe('p06');
    expect(pc({ camera: 'UNAVAILABLE' })).toBe('p07');
    expect(pc({ camera: 'DENIED', scanPhase: 'RETRY' })).toBe('p07');
    expect(pc({ idFace: 'WAIT' })).toBe('p08');
    expect(pc({ scanPhase: 'WAITING_STAFF' })).toBeNull();
  });
  it('確認頁は ProfileFace の持ち場なので受付頁は黙る', () => {
    expect(pc({ profilePage: 'confirm' })).toBeNull();
    expect(pc({ profilePage: 'contact' })).toBeNull();
  });
  it('署名・明細・完了・販売', () => {
    expect(pc({ step: 'SIGNATURE' })).toBe('p16');
    expect(pc({ step: 'DETAILS' })).toBe('p17');
    expect(pc({ face: 'done' })).toBe('p18');
    // 🔴 飲み物のご案内は 10-25 から明細頁の「確定する」直後へ移った。完了頁はいつもの p18 だけ
    expect(pc({ face: 'done', drinkCue: 'p17_drink_cash' })).toBe('p18');
    expect(pc({ face: 'done', drinkCue: 'p17_drink_slip' })).toBe('p18');
    expect(pc({ sale: true, saleItemsReady: true })).toBe('s1');
    // 明細が未着の間は画面が「お待ちください」—— 空の画面で「ご確認ください」と言わない
    // 10-17: 黙らずに「お店の人が入力しています」と待ってもらう
    expect(pc({ sale: true })).toBeNull();
    expect(pc({ sale: true, saleItemsReady: false })).toBeNull();
    expect(pc({ step: 'DETAILS', detailsReady: false })).toBe('p17_wait');
    expect(pc({ step: 'DETAILS', detailsReady: false, takeBackApplies: true })).toBe('p17_wait');
    expect(pc({ step: 'DETAILS', awaitingPc: true })).toBeNull();
    // 🔴 「確定する」の直後: 飲み物の便だけ案内の声（現金／伝票だけ）。確定前は言わない（大王 2026-10-25 方案 A）
    expect(pc({ step: 'DETAILS', awaitingPc: true, drinkCue: 'p17_drink_cash' })).toBe('p17_drink_cash');
    expect(pc({ step: 'DETAILS', awaitingPc: true, drinkCue: 'p17_drink_slip', takeBackApplies: true })).toBe('p17_drink_slip');
    expect(pc({ step: 'DETAILS', awaitingPc: true, drinkCue: null })).toBeNull();
    expect(pc({ step: 'DETAILS', drinkCue: 'p17_drink_cash' })).toBe('p17');
    // 5 万以上の特典の声は飲み物の声より先（特典が帯を持つ間は drinkCue が null になるが、念のため順も固定）
    expect(pc({ step: 'DETAILS', awaitingPc: true, perkCue: 'p17_special_open', drinkCue: 'p17_drink_cash' })).toBe('p17_special_open');
    expect(pc({ step: 'DETAILS', awaitingPc: true, perkCue: 'p17_special_no_slip' })).toBe('p17_special_no_slip');
    expect(pc({ step: 'DETAILS', perkCue: 'p17_special_open' })).toBe('p17');
    expect(pc({ sale: true, saleSigning: true })).toBe('s2');
    expect(pc({ quick: true, step: 'SIGNATURE' })).toBe('p16');
  });
  it('🔴 確定直後のお礼（大王 2026-10-26）: 飲み物の便でない買取は「確定する」直後・販売は署名して確定した後・飲み物の声とは重ねない', () => {
    expect(pc({ step: 'DETAILS', awaitingPc: true, thanksCue: 'p17_thanks_cash' })).toBe('p17_thanks_cash');
    expect(pc({ step: 'DETAILS', awaitingPc: true, thanksCue: 'p17_thanks_slip', takeBackApplies: true })).toBe('p17_thanks_slip');
    // 5,000 円以上は飲み物の声だけ
    expect(pc({ step: 'DETAILS', awaitingPc: true, drinkCue: 'p17_drink_cash', thanksCue: 'p17_thanks_cash' })).toBe('p17_drink_cash');
    // 特典 → 飲み物 → お礼（#1110 と #1121 の合流・重ねて言わない）
    expect(pc({ step: 'DETAILS', awaitingPc: true, perkCue: 'p17_special_open', drinkCue: 'p17_drink_cash', thanksCue: 'p17_thanks_cash' })).toBe('p17_special_open');
    expect(pc({ step: 'DETAILS', awaitingPc: true, perkCue: 'p17_special_open', thanksCue: 'p17_thanks_cash' })).toBe('p17_special_open');
    // 確定前は言わない
    expect(pc({ step: 'DETAILS', thanksCue: 'p17_thanks_cash' })).toBe('p17');
    expect(pc({ step: 'DETAILS', detailsReady: false, thanksCue: 'p17_thanks_cash' })).toBe('p17_wait');
    // 販売: 確定後はお礼・s1 を言い直さない。署名中は s2・確定前は s1
    expect(pc({ sale: true, saleItemsReady: true, saleConfirmed: true, thanksCue: 'p17_thanks_slip' })).toBe('p17_thanks_slip');
    expect(pc({ sale: true, saleItemsReady: true, saleConfirmed: true })).toBeNull();
    expect(pc({ sale: true, saleItemsReady: true, thanksCue: 'p17_thanks_slip' })).toBe('s1');
    expect(pc({ sale: true, saleSigning: true, thanksCue: 'p17_thanks_slip' })).toBe('s2');
    // 完了頁は p18 のまま（会社設定で切れる）
    expect(pc({ face: 'done', thanksCue: 'p17_thanks_cash' })).toBe('p18');
  });
  it('🔴 お礼の文: 現金だけ「お金」・他は伝票だけ（販売の客は払う側）', () => {
    expect(CUES.p17_thanks_cash.ja.phrase).toBe(`${translate('ja-JP', 'counterTablet.details.awaitingCash')}。`);
    expect(CUES.p17_thanks_slip.ja.phrase).toBe(`${translate('ja-JP', 'counterTablet.details.awaitingSlip')}。`);
    expect(CUES.p17_thanks_cash.en.phrase).toMatch(/payment/);
    expect(CUES.p17_thanks_slip.ja.phrase).not.toMatch(/お金|代金/);
    expect(CUES.p17_thanks_slip.en.phrase).not.toMatch(/payment|money/i);
  });
  it('🔴 会社名の確認: ① だけ「会社名をご確認ください。」・①′（もう一度）と係員待ちは黙る（10-19 草稿 v2）', () => {
    expect(pc({ companyFace: 'confirm' })).toBe('p15_company');
    expect(pc({ companyFace: 'confirm', step: 'SIGNATURE', quick: true })).toBe('p15_company');
    expect(pc({ companyFace: 'again' })).toBeNull();
    expect(pc({ companyFace: 'waiting' })).toBeNull();
    expect(CUES.p15_company.ja.phrase).toBe('会社名をご確認ください。');
    expect(CUES.p15_company.en.phrase).toBe('Please check the company name.');
  });
  it('🔴 取り忘れの合図が鳴る便では署名・明細の声を重ねない', () => {
    expect(pc({ step: 'SIGNATURE', takeBackApplies: true })).toBeNull();
    expect(pc({ step: 'DETAILS', takeBackApplies: true })).toBeNull();
  });
});

const prof: CounterProfileCueInput = {
  notMeAsk: false, rescanAsk: false, editing: null, phonePadOpen: false,
  corporate: false, name: '山田', canGo: true, fromIdDoc: true, scannedHere: true, confirmReady: true,
};
const pf = (o: Partial<CounterProfileCueInput>) => counterProfileCue({ ...prof, ...o });

describe('counterProfileCue — 確認頁の内側', () => {
  it.each<[Partial<CounterProfileCueInput>, CounterPageCue | null]>([
    [{}, 'p09'],
    [{ fromIdDoc: false }, 'p10_check'],
    // 🔴 旧い写しを使い回した客（証明書は手元に出ていない）に「証明書をお取りください」を言わない
    [{ scannedHere: false }, 'p10_check'],
    [{ fromIdDoc: false, scannedHere: false }, 'p10_check'],
    // 10-17: 赤い枠のいちばん上の欄を名指す
    [{ canGo: false, fix: ['phone', 'address'] }, 'p10_phone'],
    [{ canGo: false, fix: ['address'] }, 'p10_address'],
    [{ canGo: false, fix: ['name', 'phone'] }, 'p10_name'],
    [{ canGo: false, fix: ['name'], nameMismatch: true }, 'p10_name_mismatch'],
    [{ canGo: false, fix: ['name'], nameMismatch: true, name: '' }, 'p10_name'],
    [{ canGo: false, fix: ['age'] }, 'p10_age'],
    [{ canGo: false, fix: ['plate'] }, null],
    [{ canGo: false, fix: [] }, null],
    // 赤い枠を全部直した瞬間は「この内容で進む」を促す（p09 の繰り返しより先）
    [{ hadMissing: true }, 'p10_done'],
    [{ hadMissing: true, scannedHere: false }, 'p10_done'],
    // 11-27: 前回の写しを使う老客は「今回は証明書のご提示は不要です」。申告の道は p10_check のまま。赤い枠を直した瞬間は p10_done が先
    [{ scannedHere: false, noIdNeeded: 'reused' }, 'p10_noid'],
    [{ fromIdDoc: false, scannedHere: false, noIdNeeded: 'declaration' }, 'p10_check'],
    [{ hadMissing: true, noIdNeeded: 'reused' }, 'p10_done'],
    [{ canGo: false, fix: ['phone'], noIdNeeded: 'reused' }, 'p10_phone'],
    [{ editing: 'name' }, 'p11_name'],
    [{ editing: 'address' }, 'p11_address'],
    [{ editing: 'age' }, 'p11_age'],
    [{ phonePadOpen: true }, 'p11_phone'],
    [{ rescanAsk: true, editing: 'name' }, 'p13'],
    [{ notMeAsk: true }, 'p14'],
    [{ corporate: true, name: ' ', canGo: false }, 'p15'],
  ])('%o → %s', (input, cue) => {
    expect(pf(input)).toBe(cue);
  });
});

describe('古い頁の失敗で、新しい頁の声に重ねて読まない（Codex 査読 #872）', () => {
  it('🔴 A の play() が B へ移った後に拒否されても、A の文を端末の声で読まない', async () => {
    let rejectA: (e: Error) => void = () => {};
    const plays = [
      () => Promise.resolve(),                                  // 錠
      () => new Promise<void>((_, rej) => { rejectA = rej; }),  // A（未確定）
      () => Promise.resolve(),                                  // B
    ];
    let n = 0;
    const el = fakeAudio(() => plays[n++]());
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p09', 'ja', synth, () => el);
    playCounterPageCue('p10_phone', 'ja', synth, () => el);
    rejectA(new Error('AbortError'));
    await Promise.resolve(); await Promise.resolve();
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('最新の頁の失敗なら従来どおり端末の声で読む', async () => {
    const el = fakeAudio(() => Promise.reject(new Error('NotAllowedError')));
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p10_phone', 'ja', synth, () => el);
    await Promise.resolve(); await Promise.resolve();
    expect((synth.speak.mock.calls[0][0] as FakeUtterance).text).toBe(CUES.p10_phone.ja.phrase);
  });
});

describe('claimCounterPageCue — 同じ客に同じ声は 1 回（大王 2026-10-17）', () => {
  it('🔴 確認頁へ何度戻っても p09 は 1 回だけ。次の客ではまた言う', () => {
    expect(claimCounterPageCue('p09', 'ja', 's1')).toBe(true);
    expect(claimCounterPageCue('p09', 'ja', 's1')).toBe(false);
    expect(claimCounterPageCue('p09', 'ja', 's2')).toBe(true);
  });
  it('言語を切り替えたら新しい言語で言い直す', () => {
    expect(claimCounterPageCue('p07', 'ja', 's1')).toBe(true);
    expect(claimCounterPageCue('p07', 'en', 's1')).toBe(true);
    expect(claimCounterPageCue('p07', 'en', 's1')).toBe(false);
  });
  it('読み取り中・読み取れないは置き直すたびに言う', () => {
    for (let i = 0; i < 3; i++) expect(claimCounterPageCue('p04', 'ja', 's1')).toBe(true);
    for (let i = 0; i < 3; i++) expect(claimCounterPageCue('p05', 'ja', 's1')).toBe(true);
  });
  it('便の分からない呼び手（空）は覚えない', () => {
    expect(claimCounterPageCue('p13', 'ja', '')).toBe(true);
    expect(claimCounterPageCue('p13', 'ja', '')).toBe(true);
  });
});

describe('証明書は画面の枠ではなく左の読取台へ（大王 2026-10-25 問答卡・D 草稿 6oCjHKx2sJiLAu77bds1tT）', () => {
  // 「枠」と聞いた客が証明書を画面の枠の上に置いた。置く場所は iPad の左の実物の台
  it.each(['p03', 'p05'] as CounterPageCue[])('%s は左の台を言い、「枠」を言わない', (cue) => {
    expect(CUES[cue].ja.phrase).toMatch(/左/);
    expect(CUES[cue].ja.phrase).toMatch(/台/);
    expect(CUES[cue].ja.phrase).not.toMatch(/枠/);
    expect(CUES[cue].en.phrase).toMatch(/left stand|stand to the left/);
    expect(CUES[cue].en.phrase).not.toMatch(/frame/i);
  });
  it('p05 は「読み取る」を押すよう言う', () => {
    expect(CUES.p05.ja.phrase).toMatch(/「読み取る」を押してください/);
    expect(CUES.p05.en.phrase).toMatch(/tap "Read"/);
  });
});

describe('P03 は開場の動画と同じ一文（大王 2026-10-26 問答卡・D 草稿 6idoqy6WZZ5ZcWPg4za5kJ）', () => {
  // 動画は 3.5 秒で 取り出す→左の台の赤い矢印→下の青い釦 を回す。声は段ごとではなく一文で、動画の目印と同じ語を言う
  it('日本語は赤い矢印と下の青いボタンを言う', () => {
    expect(CUES.p03.ja.phrase).toBe('証明書を、左の台の赤い矢印のところに置いて、下の青いボタンを押してください。');
  });
  it('英語も同じ目印を言う（中国語の画面はこの英語を流す・裁定 93）', () => {
    expect(CUES.p03.en.phrase).toMatch(/red arrows/);
    expect(CUES.p03.en.phrase).toMatch(/left stand/);
    expect(CUES.p03.en.phrase).toMatch(/blue button below/);
  });
  it('一頁一度のまま（15 秒の言い直しは足さない・大王 2026-10-26）', () => {
    expect(COUNTER_PAGE_CUE_REPEATS.has('p03')).toBe(false);
  });
});

describe('最初の声に挨拶を戻さない（大王 2026-10-18）', () => {
  it('P03 は「証明書を、左の台の…」から始まり、いらっしゃいませ／Welcome を含まない', () => {
    expect(CUES.p03.ja.phrase.startsWith('証明書を、左の台の')).toBe(true);
    expect(CUES.p03.en.phrase.startsWith('Please place your ID at the red arrows on the left stand')).toBe(true);
  });
  it.each(Object.keys(CUES) as CounterPageCue[])('%s の台詞に到着の挨拶が無い', (cue) => {
    expect(CUES[cue].ja.phrase).not.toMatch(/いらっしゃいませ/);
    expect(CUES[cue].en.phrase).not.toMatch(/welcome/i);
  });
});

describe('明細確定後の飲み物のご案内（大王 2026-10-25・完了頁の p18_drink を退役）', () => {
  const cash = CUES.p17_drink_cash;
  const slip = CUES.p17_drink_slip;
  it('🔴 お礼から入らず、最初の一言で飲み物を勧める・その間に伝票を用意すると言う', () => {
    for (const c of [cash, slip]) {
      expect(c.ja.phrase).toMatch(/^うしろのお飲み物を、どうぞ。/);
      expect(c.ja.phrase).toMatch(/その間に伝票/);
      expect(c.ja.phrase).not.toMatch(/ありがとう/);
      expect(c.en.phrase).toMatch(/^Please grab a drink from behind you\./);
      expect(c.en.phrase).toMatch(/your slip/);
      expect(c.en.phrase).not.toMatch(/thank/i);
    }
  });
  it('🔴 お金（現金）を言うのは現金の句だけ —— 振込・月結・後払いの客に「お金をご用意します」と言わない', () => {
    expect(cash.ja.phrase).toMatch(/お金/);
    expect(cash.en.phrase).toMatch(/payment/);
    expect(slip.ja.phrase).not.toMatch(/代金|お金|現金/);
    expect(slip.en.phrase).not.toMatch(/payment|cash|money/i);
  });
  it('人数・本数は言わない（1 本を自分で取る案内だけ・多人数は係員が口頭で）', () => {
    for (const c of [cash, slip]) {
      expect(c.ja.phrase).not.toMatch(/お連れ|同行|皆様|人数|分も|本ずつ/);
      expect(c.en.phrase).not.toMatch(/everyone|came with|drinks\b|some for/i);
    }
  });
  it('録音は句ごとに別の mp3', () => {
    expect(cash.ja.url).toMatch(/ocr-voice-p17-drink-cash-ja\.mp3/);
    expect(cash.en.url).toMatch(/ocr-voice-p17-drink-cash-en\.mp3/);
    expect(slip.ja.url).toMatch(/ocr-voice-p17-drink-slip-ja\.mp3/);
    expect(slip.en.url).toMatch(/ocr-voice-p17-drink-slip-en\.mp3/);
  });
});

describe('hushCounterPageCueOnLeave — 用済みの声だけ止める（大王 2026-10-26・P03 動画）', () => {
  it('黙らせるのは P03 と、渡す相手を言う 2 句（押したら用済み）だけ', () => {
    expect([...COUNTER_PAGE_CUE_HUSH_ON_LEAVE]).toEqual(['p03', 'split_next', 'split_first']);
  });

  it('🔴 P03 がまだ鳴っていれば録音を止め、端末の声も取り消す', () => {
    const el = fakeAudio(() => Promise.resolve());
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    const before = (el.pause as ReturnType<typeof vi.fn>).mock.calls.length;
    const cancels = (synth.cancel as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(hushCounterPageCueOnLeave('p03', synth)).toBe(true);
    expect((el.pause as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(before);
    expect((synth.cancel as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(cancels);
    // 2 度目は何もしない
    expect(hushCounterPageCueOnLeave('p03', synth)).toBe(false);
  });

  it('🔴 録音を拒まれて端末の声で読んでいる P03 も止める', async () => {
    const el = fakeAudio(() => Promise.reject(new Error('NotAllowedError')));
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    await Promise.resolve(); await Promise.resolve();
    expect((synth.speak.mock.calls.at(-1)?.[0] as FakeUtterance).text).toBe(CUES.p03.ja.phrase);
    const cancels = (synth.cancel as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(hushCounterPageCueOnLeave('p03', synth)).toBe(true);
    expect((synth.cancel as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(cancels);
  });

  it('後から別の声が鳴っていれば触らない（新しい頁の声を止めない）', () => {
    const el = fakeAudio(() => Promise.resolve());
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    playCounterPageCue('p04', 'ja', synth, () => el);
    const before = (el.pause as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(hushCounterPageCueOnLeave('p03', synth)).toBe(false);
    expect((el.pause as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
  });

  it('🔴 録音の要素が無い端末（端末の声だけ）で読んでいる P03 も止める', () => {
    const synth = fakeSynth();
    unlockCounterPageVoice();
    expect(playCounterPageCue('p03', 'ja', synth)).toBe('voice');
    const cancels = (synth.cancel as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(hushCounterPageCueOnLeave('p03', synth)).toBe(true);
    expect((synth.cancel as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(cancels);
  });

  it('🔴 P03 の後に頁以外の声（取り忘れの合図）が鳴っていれば触らない', () => {
    const el = fakeAudio(() => Promise.resolve());
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p03', 'ja', synth, () => el);
    takeCounterVoice(el, synth);   // 取り忘れの合図が同じ要素で鳴り始めた
    const before = (el.pause as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(hushCounterPageCueOnLeave('p03', synth)).toBe(false);
    expect((el.pause as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
  });

  it('P03 以外の頁を出ても止めない', () => {
    const el = fakeAudio(() => Promise.resolve());
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p09', 'ja', fakeSynth(), () => el);
    expect(hushCounterPageCueOnLeave('p09')).toBe(false);
  });
});

/** 青い釦の 16 秒の一言（大王 2026-10-28 草稿 v10・録音 p_press_here は #1205） */
describe('playCounterPressHereCue — 釦 1 つに 1 回', () => {
  it('🔴 錠が外れる前は鳴らさず「言った」とも記さない（後で錠が外れれば言える）', () => {
    expect(playCounterPressHereCue('ja', 's1:ok')).toBe('silent');
    unlockCounterPageVoice(() => fakeAudio(() => Promise.resolve()));
    expect(playCounterPressHereCue('ja', 's1:ok')).toBe('recording');
  });
  it('同じ釦では 2 度言わない・別の釦・次の客ではまた言う', () => {
    const make = vi.fn(() => fakeAudio(() => Promise.resolve()));
    unlockCounterPageVoice(make);
    expect(playCounterPressHereCue('ja', 's1:ok')).toBe('recording');
    expect(playCounterPressHereCue('ja', 's1:ok')).toBe('silent');
    expect(playCounterPressHereCue('ja', 's1:next')).toBe('recording');
    expect(playCounterPressHereCue('en', 's2:ok')).toBe('recording');
    const el = make.mock.results[0].value as ReturnType<typeof fakeAudio>;
    expect(el.src).toBe(CUES.p_press_here.en.url);
  });
});

describe('🔴 落笔即停（大王 2026-11-06「开始签名了，签名配音就要立刻停掉」・新客も熟客も）', () => {
  it('流れている声を止め、遅れて届いた署名の句も始めない。残りの復旧も消える', () => {
    const synth = fakeSynth();
    hushCounterVoiceForSigning(synth);
    expect(synth.cancel).toHaveBeenCalled();
    expect(claimCounterPageCue('p16', 'ja', 's-ink')).toBe(false);
    expect(claimCounterPageCue('s2', 'ja', 's-ink')).toBe(false);
  });

  it('止めるのは署名の句だけ（次の頁の案内は言う）・次の受付は元に戻る', () => {
    hushCounterVoiceForSigning(fakeSynth());
    expect(claimCounterPageCue('p10_phone', 'ja', 's-ink2')).toBe(true); // 陽性対照
    resetCounterSignInk();
    expect(claimCounterPageCue('p16', 'ja', 's-ink3')).toBe(true);
  });

  it('刻意の静音へ切り替えた瞬間も今の声を止める（署名の句を塞ぐ印は立てない）', () => {
    const synth = fakeSynth();
    hushCounterVoiceNow(synth);
    expect(synth.cancel).toHaveBeenCalled();
    expect(claimCounterPageCue('p16', 'ja', 's-now')).toBe(true);
  });
});

describe('3 回目からの読み取り失敗・ためしてもカメラが使えない（大王 11-11 問答卡「要配音」）', () => {
  // 声は画面の字と同じ（画面の『』は声の「」に読み替える・末尾に句点）
  const same = (key: TranslationKey) => `${translate('ja-JP', key).replace(/『/g, '「').replace(/』/g, '」')}。`;
  it('日本語は画面の字そのまま', () => {
    expect(CUES.p05.ja.phrase).toBe(same('counterTablet.scan.retry'));
    expect(CUES.p05_third.ja.phrase).toBe(same('counterTablet.scan.retryThird'));
    expect(CUES.p07.ja.phrase).toBe(`${same('counterTablet.scan.cameraUnavailable')}${same('counterTablet.scan.cameraTapRetry')}`);
    expect(CUES.p07_again.ja.phrase).toBe(same('counterTablet.scan.cameraBlockedAgain'));
  });
  it('英語も画面の字そのまま', () => {
    // 英語の画面は「left」を落としているが、声は 10-25 の裁定（左の台）を守る
    expect(CUES.p05.en.phrase).toBe(translate('en-US', 'counterTablet.scan.retry').replace('on the stand', 'on the left stand'));
    expect(CUES.p05_third.en.phrase).toBe(translate('en-US', 'counterTablet.scan.retryThird'));
    expect(CUES.p07.en.phrase).toBe(`${translate('en-US', 'counterTablet.scan.cameraUnavailable')} ${translate('en-US', 'counterTablet.scan.cameraTapRetry')}`);
    expect(CUES.p07_again.en.phrase).toBe(translate('en-US', 'counterTablet.scan.cameraBlockedAgain'));
  });
  it('3 回目からの句も毎回言う（p05 と同じく繰り返す）', () => {
    expect(COUNTER_PAGE_CUE_REPEATS.has('p05_third')).toBe(true);
  });
});

describe('特典の看板娘（V225）: 同じ句を別の録音で言う・鳴り始めを動画へ知らせる', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const hang = () => new Promise<void>(() => {});
  const kanbanUrl = '/voice/guide/ocr-voice-p17-kanban-open-ja.mp3';

  it('録音を差し替えても句は同じ（開関・統計は今までの句）・差し替えが無ければ今までの録音', () => {
    const el = listeningAudio(hang);
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p17_special_open', 'ja', fakeSynth(), () => el, kanbanUrl);
    expect(el.src).toBe(kanbanUrl);
    playCounterPageCue('p17_special_open', 'ja', fakeSynth(), () => el);
    expect(el.src).toBe(CUES.p17_special_open.ja.url);
  });

  it('差し替えた録音が鳴らなければ、句の一文を端末の声で読む（黙らない）', () => {
    const el = listeningAudio(hang);
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p17_special_open', 'ja', synth, () => el, kanbanUrl);
    vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS * 2);
    expect((synth.speak.mock.calls.at(-1)?.[0] as FakeUtterance).text).toBe(CUES.p17_special_open.ja.phrase);
  });

  it('鳴り始めた瞬間に 1 回だけ知らせる（錠外しの空鳴らしと、止まった後の鳴り直しは数えない）', () => {
    const el = listeningAudio(hang);
    unlockCounterPageVoice(() => el);
    const heard: CounterPageCue[] = [];
    const off = subscribeCounterPageCueStarted((cue) => heard.push(cue));
    el.muted = true;
    el.fire('playing');
    expect(heard).toEqual([]);
    el.muted = false;
    playCounterPageCue('p17_special_open', 'ja', fakeSynth(), () => el, kanbanUrl);
    expect(heard).toEqual([]);
    el.fire('playing');
    el.fire('playing');
    expect(heard).toEqual(['p17_special_open']);
    playCounterPageCue('p17_special_ok_cash', 'ja', fakeSynth(), () => el);
    vi.advanceTimersByTime(1_000); // 鳴っている声の後は開口前の間を置く
    el.fire('playing');
    expect(heard).toEqual(['p17_special_open', 'p17_special_ok_cash']);
    off();
    playCounterPageCue('p17_special_open', 'ja', fakeSynth(), () => el);
    vi.advanceTimersByTime(1_000);
    el.fire('playing');
    expect(heard).toHaveLength(2);
  });

  it('止めた後の声（番が進んだ）は知らせない', () => {
    const el = listeningAudio(hang);
    unlockCounterPageVoice(() => el);
    const heard: CounterPageCue[] = [];
    subscribeCounterPageCueStarted((cue) => heard.push(cue));
    playCounterPageCue('p17_special_open', 'ja', fakeSynth(), () => el, kanbanUrl);
    hushCounterVoiceNow(fakeSynth());
    el.fire('playing');
    expect(heard).toEqual([]);
  });
});
