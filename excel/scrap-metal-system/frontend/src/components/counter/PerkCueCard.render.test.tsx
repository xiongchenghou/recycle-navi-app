// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/counterPerks', () => ({ perkAdminApi: { photo: vi.fn().mockResolvedValue(null) } }));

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
