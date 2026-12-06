// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { companySettingsApi, type IdDocumentOcrProviderConfig } from '../../api/companySettings';
import { useLayoutStore } from '../../stores/useLayoutStore';
import IdDocumentOcrProviderPanel from './IdDocumentOcrProviderPanel';
import '../ui/selectFieldTesting';

vi.mock('../../api/companySettings', () => ({
  companySettingsApi: {
    getIdDocumentOcrProvider: vi.fn(),
    saveIdDocumentOcrProvider: vi.fn(),
  },
}));

const getProvider = vi.mocked(companySettingsApi.getIdDocumentOcrProvider);
const saveProvider = vi.mocked(companySettingsApi.saveIdDocumentOcrProvider);

function config(overrides: Partial<IdDocumentOcrProviderConfig> = {}): IdDocumentOcrProviderConfig {
  return {
    provider: 'anthropic',
    updatedAt: null,
    updatedBy: null,
    anthropicConfigured: true,
    googleConfigured: false,
    // V107: モデルの既定は「未選択」＝設定ファイルの既定を使う
    model: null,
    knownModels: ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001'],
    ...overrides,
  };
}

describe('IdDocumentOcrProviderPanel', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    useLayoutStore.setState({ locale: 'ja-JP' });
    getProvider.mockResolvedValue({ data: config() } as never);
    saveProvider.mockResolvedValue({
      data: config({ provider: 'google', updatedAt: '2026-09-15T14:30:00', updatedBy: 'makoto' }),
    } as never);
  });

  it('shows which engine is running now and that nobody has switched yet', async () => {
    render(<IdDocumentOcrProviderPanel />);
    expect((await screen.findByRole('status')).textContent).toContain('現在：Claude（Anthropic）');
    expect(screen.getByText('初期値のまま（まだ誰も切り替えていません）')).toBeTruthy();
  });

  it('marks an engine whose key is missing, and warns when it is selected', async () => {
    render(<IdDocumentOcrProviderPanel />);
    await screen.findByRole('status');

    const google = screen.getByRole('radio', { name: /Google Cloud Vision/ });
    expect(google.textContent).toContain('鍵が未設定');
    expect(screen.queryByRole('note')).toBeNull();

    fireEvent.click(google);
    expect(screen.getByRole('note').textContent).toContain('SKIPPED');
  });

  it('saves the chosen engine and then shows who switched it', async () => {
    render(<IdDocumentOcrProviderPanel />);
    await screen.findByRole('status');

    fireEvent.click(screen.getByRole('radio', { name: /Google Cloud Vision/ }));
    fireEvent.click(screen.getByRole('button', { name: '読み取りエンジンを保存' }));

    await waitFor(() => expect(saveProvider).toHaveBeenCalledWith({ provider: 'google', model: '' }));
    expect((await screen.findByRole('status')).textContent).toContain('現在：Google Cloud Vision');
    expect(screen.getByText('makoto が 2026-09-15 14:30 に切り替え')).toBeTruthy();
  });

  it('does not enable save until the choice actually changes', async () => {
    render(<IdDocumentOcrProviderPanel />);
    await screen.findByRole('status');
    const save = screen.getByRole('button', { name: '読み取りエンジンを保存' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /Claude/ }));
    expect(save.disabled).toBe(true);
  });

  it('keeps company settings usable when this independent panel cannot load', async () => {
    getProvider.mockRejectedValue(new Error('offline'));
    render(<IdDocumentOcrProviderPanel />);

    expect((await screen.findByRole('alert')).textContent).toContain('会社情報の編集は続けられます');
    expect(screen.getByRole('button', { name: '再読み込み' })).toBeTruthy();
  });

  it('モデルだけ変えても保存できる（V107・エンジンは据え置き）', async () => {
    getProvider.mockResolvedValue({ data: config({ provider: 'anthropic', model: null }) } as never);
    saveProvider.mockResolvedValue({
      data: config({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001' }),
    } as never);
    render(<IdDocumentOcrProviderPanel />);

    const select = await screen.findByLabelText(/モデル|模型|Model/);
    fireEvent.change(select, { target: { value: 'claude-haiku-4-5-20251001' } });

    const save = screen.getAllByRole('button').find((b) => !(b as HTMLButtonElement).disabled
      && /保存|Save/.test(b.textContent ?? ''));
    expect(save, 'モデルを変えただけで保存が押せるようになる').toBeTruthy();
    fireEvent.click(save!);

    await waitFor(() => expect(saveProvider).toHaveBeenCalledWith({
      provider: 'anthropic', model: 'claude-haiku-4-5-20251001',
    }));
  });

  it('Google を選んでいる間はモデル欄を出さない（API が 1 つで選ぶものが無い）', async () => {
    getProvider.mockResolvedValue({ data: config({ provider: 'google' }) } as never);
    render(<IdDocumentOcrProviderPanel />);

    // 見出しの「現在：〜」は 1 つだけ。本文にも同じ語が出るので役割で掴む
    const badge = await screen.findByRole('status');
    expect(badge.textContent).toMatch(/Google Cloud Vision/);
    expect(screen.queryByLabelText(/モデル|模型|Model/)).toBeNull();
  });
});
