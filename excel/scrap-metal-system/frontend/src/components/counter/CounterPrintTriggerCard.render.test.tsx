// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translate, type TranslateParams, type TranslationKey } from '../../i18n';

const t = (k: TranslationKey, p?: TranslateParams) => translate('ja-JP', k, p);
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../../api/counter', () => ({ getCounterPrintSettings: api.get, updateCounterPrintSettings: api.put }));

import CounterPrintTriggerCard from './CounterPrintTriggerCard';

/** 受付端末の画面の「刷るタイミング」（大王 2026-11-24: 2 档・全店で 1 つ・管理者が変える・記録を残す） */
describe('CounterPrintTriggerCard', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it('既定（署名したら）が押された状態で出て、まだ変更が無いと言う', async () => {
    api.get.mockResolvedValue({ printTrigger: 'SIGNED', history: [] });
    render(<CounterPrintTriggerCard />);
    await waitFor(() => expect(screen.getByTestId('print-timing-SIGNED').getAttribute('aria-pressed')).toBe('true'));
    expect(screen.getByTestId('print-timing-CONFIRMED').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('print-timing-last').textContent).toBe(t('counterPrintTrigger.neverChanged'));
  });

  it('🔴 別の档を押すとすぐ保存し、最後の変更（誰が・いつ・何から何へ）を出す', async () => {
    api.get.mockResolvedValue({ printTrigger: 'SIGNED', history: [] });
    api.put.mockResolvedValue({ printTrigger: 'CONFIRMED', history: [{ from: 'SIGNED', to: 'CONFIRMED', at: '2026-11-24T12:34:56', by: 'admin' }] });
    render(<CounterPrintTriggerCard />);
    await waitFor(() => expect(screen.getByTestId('print-timing-SIGNED').getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(screen.getByTestId('print-timing-CONFIRMED'));
    await waitFor(() => expect(screen.getByTestId('print-timing-CONFIRMED').getAttribute('aria-pressed')).toBe('true'));
    expect(api.put).toHaveBeenCalledWith('CONFIRMED');
    expect(screen.getByTestId('print-timing-last').textContent)
      .toBe('2026-11-24 12:34 admin：署名したら（推奨） → 明細を確認したら');
  });

  it('今と同じ档を押しても送らない', async () => {
    api.get.mockResolvedValue({ printTrigger: 'SIGNED', history: [] });
    render(<CounterPrintTriggerCard />);
    await waitFor(() => expect(screen.getByTestId('print-timing-SIGNED').getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(screen.getByTestId('print-timing-SIGNED'));
    expect(api.put).not.toHaveBeenCalled();
  });

  it('🔴 111: 読み込み中も最後の変更の行と記録の欄は席を取る（後から差し込まない）', () => {
    api.get.mockReturnValue(new Promise(() => {}));
    render(<CounterPrintTriggerCard />);
    expect(screen.getByTestId('print-timing-last')).toBeTruthy();
    expect(screen.getByTestId('print-timing-history')).toBeTruthy();
    expect(screen.getByTestId('print-timing-SIGNED').hasAttribute('disabled')).toBe(true);
  });
});
