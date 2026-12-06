// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('./fieldSound', async (orig) => {
  const real = await orig<typeof import('./fieldSound')>();
  return { ...real, playFieldSound: vi.fn(() => 'played') };
});

import { FieldSoundSettings } from './FieldSoundSettings';
import { FIELD_SOUND_PREFS_KEY, playFieldSound } from './fieldSound';
import { FIELD_SOUND_COPY } from './fieldSoundCopy';
import type { FieldLang } from './fieldCopy';

const play = vi.mocked(playFieldSound);

beforeEach(() => {
  window.localStorage.clear();
  play.mockClear();
});
afterEach(cleanup);

function buttonsOf(testId: string) {
  return within(screen.getByTestId(testId)).getAllByRole('button');
}

describe('FieldSoundSettings（⋯ → 音の設定）', () => {
  it('3 行（押した音・保存の音・警告の音）と閉じる', () => {
    render(<FieldSoundSettings lang="ja" onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: '音の設定' })).toBeTruthy();
    expect(screen.getByTestId('field-sound-key').textContent).toContain('押した音');
    expect(screen.getByTestId('field-sound-save').textContent).toContain('保存の音');
    expect(screen.getByTestId('field-sound-warn').textContent).toContain('消せません');
    expect(screen.getByTestId('field-sound-close')).toBeTruthy();
  });

  it('既定はどちらもオン', () => {
    render(<FieldSoundSettings lang="ja" onClose={() => {}} />);
    for (const id of ['field-sound-key', 'field-sound-save']) {
      const [on, off] = buttonsOf(id);
      expect(on.getAttribute('aria-pressed')).toBe('true');
      expect(off.getAttribute('aria-pressed')).toBe('false');
    }
  });

  it('保存してある設定で開く', () => {
    window.localStorage.setItem(FIELD_SOUND_PREFS_KEY, '{"key":false,"save":true}');
    render(<FieldSoundSettings lang="ja" onClose={() => {}} />);
    expect(buttonsOf('field-sound-key')[1].getAttribute('aria-pressed')).toBe('true');
    expect(buttonsOf('field-sound-save')[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('オフにすると端末へ保存・鳴らさない／オンに戻すとその音を 1 回聞かせる', () => {
    render(<FieldSoundSettings lang="ja" onClose={() => {}} />);
    fireEvent.click(buttonsOf('field-sound-key')[1]);
    expect(JSON.parse(window.localStorage.getItem(FIELD_SOUND_PREFS_KEY)!)).toEqual({ key: false, save: true });
    expect(buttonsOf('field-sound-key')[1].getAttribute('aria-pressed')).toBe('true');
    expect(play).not.toHaveBeenCalled();

    fireEvent.click(buttonsOf('field-sound-key')[0]);
    expect(JSON.parse(window.localStorage.getItem(FIELD_SOUND_PREFS_KEY)!)).toEqual({ key: true, save: true });
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith('key');
  });

  it('既にオンの釦をもう一度押しても保存も試聴もしない', () => {
    render(<FieldSoundSettings lang="ja" onClose={() => {}} />);
    fireEvent.click(buttonsOf('field-sound-save')[0]);
    expect(window.localStorage.getItem(FIELD_SOUND_PREFS_KEY)).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it('警告の音は押せない（Q4 消せない）', () => {
    render(<FieldSoundSettings lang="ja" onClose={() => {}} />);
    const btns = buttonsOf('field-sound-warn');
    expect(btns).toHaveLength(1);
    expect((btns[0] as HTMLButtonElement).disabled).toBe(true);
    expect(btns[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('閉じるで onClose', () => {
    const onClose = vi.fn();
    render(<FieldSoundSettings lang="ja" onClose={onClose} />);
    fireEvent.click(screen.getByTestId('field-sound-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('切り替えても釦の数・行の数は変わらない（裁定 111）', () => {
    render(<FieldSoundSettings lang="ja" onClose={() => {}} />);
    const count = () => screen.getAllByRole('button').length;
    const before = count();
    fireEvent.click(buttonsOf('field-sound-key')[1]);
    fireEvent.click(buttonsOf('field-sound-save')[1]);
    expect(count()).toBe(before);
    expect(before).toBe(6);
  });

  it.each(['ja', 'zh', 'en', 'vi'] as FieldLang[])('%s の文言で出る', (lang) => {
    const c = FIELD_SOUND_COPY[lang];
    render(<FieldSoundSettings lang={lang} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: c.title })).toBeTruthy();
    expect(screen.getByTestId('field-sound-key').textContent).toContain(c.key);
    expect(screen.getByTestId('field-sound-warn').textContent).toContain(c.warnNote);
    expect(screen.getByTestId('field-sound-close').textContent).toBe(c.close);
  });
});

describe('FIELD_SOUND_COPY', () => {
  it('4 言語とも全項目が空でない', () => {
    for (const lang of ['ja', 'zh', 'en', 'vi'] as FieldLang[]) {
      for (const v of Object.values(FIELD_SOUND_COPY[lang])) expect(v.trim().length).toBeGreaterThan(0);
    }
  });
});
