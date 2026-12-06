// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CounterCandidatePicker from './CounterCandidatePicker';

vi.mock('../../api/customers', () => ({
  customerApi: { getById: vi.fn(async (id: number) => ({ data: id === 1
    ? { id: 1, name: '星', plateNo: '9999' } : { id: 2, name: '星 直輝', plateNo: '9999' } })) },
}));
afterEach(cleanup);

/* Q-20261008-11: 選び終えたら候補は 1 行「認定済み：○○ No.xxxx（選び直す）」へ畳む。押すと元の候補が戻る */
it('選択済みの候補があれば 1 行に畳み、「選び直す」で候補を開き直せる', async () => {
  render(<CounterCandidatePicker candidateIds={[1, 2]} selectedCustomerId={2} onPick={vi.fn()} />);
  const line = await screen.findByTestId('counter-strip-candidates-collapsed');
  expect(line.textContent).toContain('星 直輝');
  expect(line.textContent).toContain('No.2');
  expect(screen.queryAllByTestId('counter-strip-candidate')).toHaveLength(0);
  fireEvent.click(screen.getByTestId('counter-strip-candidates-change'));
  await waitFor(() => expect(screen.getAllByTestId('counter-strip-candidate')).toHaveLength(2));
});

it('まだ誰も選んでいなければ畳まず、候補を全部出す', async () => {
  render(<CounterCandidatePicker candidateIds={[1, 2]} selectedCustomerId={null} onPick={vi.fn()} />);
  await waitFor(() => expect(screen.getAllByTestId('counter-strip-candidate')).toHaveLength(2));
  expect(screen.queryByTestId('counter-strip-candidates-collapsed')).toBeNull();
});
