// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/counterPerks', () => ({ perkAdminApi: { photo: vi.fn().mockResolvedValue(null) } }));

import { perkAdminApi } from '../../api/counterPerks';
import PerkCueCard from './PerkCueCard';

afterEach(cleanup);

const cue = { sessionId: 's1', plateNo: '1234', choice: 'DECLINED', perkId: null, nameJa: null };

describe('🔴 PC の特典札の ×（A 審査 #57 N1）', () => {
  it('旧版の札は × で閉じられる', () => {
    render(<PerkCueCard cue={{ ...cue, statusOnly: false }} onClose={async () => 'ok'} />);
    expect(screen.queryByTestId('perk-cue-close')).not.toBeNull();
  });

  it('新版の札は状態を出すだけで × が無い（iPad の受付が終わると後端が下ろす）', () => {
    render(<PerkCueCard cue={{ ...cue, statusOnly: true }} onClose={async () => 'ok'} />);
    expect(screen.queryByTestId('perk-cue-close')).toBeNull();
    expect(screen.getByTestId('perk-cue-card').getAttribute('data-perk-kind')).toBe('declined');
  });

  it('2 分の無操作で閉じた札は「未選択」', () => {
    render(<PerkCueCard cue={{ ...cue, choice: 'UNCHOSEN', statusOnly: true }} onClose={async () => 'ok'} />);
    expect(screen.getByTestId('perk-cue-card').getAttribute('data-perk-kind')).toBe('unchosen');
  });
});

describe('🔴 品の写真（PC の小卡で飲み物の上下が切れていた）', () => {
  const photo = async (statusOnly: boolean) => {
    vi.mocked(perkAdminApi.photo).mockResolvedValueOnce(new Blob(['x']));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    render(<PerkCueCard cue={{ ...cue, choice: 'PERK', perkId: 1, nameJa: '見本', statusOnly }} onClose={async () => 'ok'} />);
    return (await waitFor(() => screen.getByTestId('perk-cue-photo').querySelector('img') ?? Promise.reject(new Error('写真がまだ')))).className;
  };
  it('新版は全体を見せる', async () => { expect(await photo(true)).toContain('object-contain'); });
  it('旧版の見え方は変えない', async () => { expect(await photo(false)).toContain('object-cover'); });
});
