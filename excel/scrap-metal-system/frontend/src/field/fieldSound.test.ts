// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FIELD_SOUND_PREFS,
  FIELD_SOUND_KINDS,
  FIELD_SOUND_PREFS_KEY,
  FIELD_SOUND_TONES,
  __resetFieldSoundForTest,
  armFieldSoundOnFirstGesture,
  fieldSoundSwitchable,
  parseFieldSoundPrefs,
  playFieldSound,
  readFieldSoundPrefs,
  saveFieldSoundPrefs,
} from './fieldSound';

/** 偽の AudioContext：起こした回数と作った発振器の数を数える */
class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state: 'suspended' | 'running' = 'suspended';
  currentTime = 0;
  destination = {};
  oscillators = 0;
  constructor() { FakeAudioContext.instances.push(this); }
  resume() { this.state = 'running'; return Promise.resolve(); }
  createOscillator() {
    this.oscillators++;
    const node = { type: '', frequency: { value: 0 }, connect: (g: unknown) => g, start: vi.fn(), stop: vi.fn() };
    return node;
  }
  createGain() {
    const g = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (d: unknown) => d };
    return g;
  }
}

const w = window as unknown as { AudioContext?: unknown; webkitAudioContext?: unknown };
let disarm: () => void = () => {};

function wakeUp(): FakeAudioContext {
  disarm = armFieldSoundOnFirstGesture();
  window.dispatchEvent(new Event('pointerdown'));
  return FakeAudioContext.instances[FakeAudioContext.instances.length - 1];
}

beforeEach(() => {
  __resetFieldSoundForTest();
  FakeAudioContext.instances = [];
  w.AudioContext = FakeAudioContext;
  window.localStorage.clear();
});

afterEach(() => {
  disarm();
  disarm = () => {};
  delete w.AudioContext;
  delete w.webkitAudioContext;
  vi.restoreAllMocks();
});

describe('設定の読み書き', () => {
  it('空・壊れた JSON・型違いは既定（全部鳴らす）', () => {
    expect(parseFieldSoundPrefs(null)).toEqual({ key: true, save: true });
    expect(parseFieldSoundPrefs('{')).toEqual({ key: true, save: true });
    expect(parseFieldSoundPrefs('null')).toEqual({ key: true, save: true });
    expect(parseFieldSoundPrefs('{"key":"no","save":0}')).toEqual({ key: true, save: true });
  });

  it('片方だけ消した設定はその片方だけ効く', () => {
    expect(parseFieldSoundPrefs('{"key":false}')).toEqual({ key: false, save: true });
    expect(parseFieldSoundPrefs('{"save":false}')).toEqual({ key: true, save: false });
  });

  it('保存→読み直しで同じ値・既定の物は書き換わらない', () => {
    saveFieldSoundPrefs({ key: false, save: true });
    expect(window.localStorage.getItem(FIELD_SOUND_PREFS_KEY)).toBe('{"key":false,"save":true}');
    expect(readFieldSoundPrefs()).toEqual({ key: false, save: true });
    const got = readFieldSoundPrefs();
    got.key = true;
    expect(DEFAULT_FIELD_SOUND_PREFS).toEqual({ key: true, save: true });
  });

  it('localStorage が投げても落ちない（読むは既定・書くは黙る）', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readFieldSoundPrefs()).toEqual({ key: true, save: true });
    expect(() => saveFieldSoundPrefs({ key: false, save: false })).not.toThrow();
  });
});

describe('消せる音・消せない音（11-10 Q4）', () => {
  it('押した音と保存の音だけ消せる', () => {
    expect(FIELD_SOUND_KINDS.filter(fieldSoundSwitchable)).toEqual(['key', 'save']);
  });

  it('どの種類も音の並びを持つ', () => {
    for (const k of FIELD_SOUND_KINDS) expect(FIELD_SOUND_TONES[k].length).toBeGreaterThan(0);
  });
});

describe('playFieldSound', () => {
  it('WebAudio が無い端末は unsupported', () => {
    delete w.AudioContext;
    expect(playFieldSound('warn')).toBe('unsupported');
  });

  it('まだ一度も押されていなければ locked（黙って鳴ったことにしない）', () => {
    expect(playFieldSound('save')).toBe('locked');
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('押下はあったがブラウザが起こしてくれない（suspended のまま）なら locked', () => {
    vi.spyOn(FakeAudioContext.prototype, 'resume').mockImplementation(() => Promise.resolve());
    const ctx = wakeUp();
    expect(ctx.state).toBe('suspended');
    expect(playFieldSound('warn')).toBe('locked');
    expect(ctx.oscillators).toBe(0);
  });

  it('最初の押下で起きた後は鳴る・発振器は音の並びの数だけ', () => {
    const ctx = wakeUp();
    expect(ctx.state).toBe('running');
    expect(playFieldSound('save')).toBe('played');
    expect(ctx.oscillators).toBe(FIELD_SOUND_TONES.save.length);
  });

  it('消した押した音・保存の音は off で鳴らない', () => {
    const ctx = wakeUp();
    saveFieldSoundPrefs({ key: false, save: false });
    expect(playFieldSound('key')).toBe('off');
    expect(playFieldSound('save')).toBe('off');
    expect(ctx.oscillators).toBe(0);
  });

  it('全部消してあっても警告と内場の変更は鳴る', () => {
    const ctx = wakeUp();
    saveFieldSoundPrefs({ key: false, save: false });
    expect(playFieldSound('warn')).toBe('played');
    expect(playFieldSound('officeChanged')).toBe('played');
    expect(ctx.oscillators).toBe(FIELD_SOUND_TONES.warn.length + FIELD_SOUND_TONES.officeChanged.length);
  });

  it('設定を変えた直後から効く（毎回読む）', () => {
    const ctx = wakeUp();
    expect(playFieldSound('save')).toBe('played');
    saveFieldSoundPrefs({ key: true, save: false });
    expect(playFieldSound('save')).toBe('off');
    expect(ctx.oscillators).toBe(FIELD_SOUND_TONES.save.length);
  });

  it('押した音は 30ms 以内の連打で 1 回だけ鳴る・間が空けばまた鳴る', () => {
    const ctx = wakeUp();
    let t = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    expect(playFieldSound('key')).toBe('played');
    t = 1020;
    expect(playFieldSound('key')).toBe('played');
    expect(ctx.oscillators).toBe(1);
    t = 1031;
    expect(playFieldSound('key')).toBe('played');
    expect(ctx.oscillators).toBe(2);
  });

  it('発振器の作成で落ちたら locked を返す（投げない）', () => {
    const ctx = wakeUp();
    ctx.createOscillator = () => { throw new Error('boom'); };
    expect(playFieldSound('warn')).toBe('locked');
  });

  it('二度 arm しても受け手は 1 組・外すと押下で起きない', () => {
    const add = vi.spyOn(window, 'addEventListener');
    disarm = armFieldSoundOnFirstGesture();
    const again = armFieldSoundOnFirstGesture();
    again();
    expect(add.mock.calls.filter(c => c[0] === 'pointerdown')).toHaveLength(1);
    disarm();
    disarm = () => {};
    window.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudioContext.instances).toHaveLength(0);
  });
});
