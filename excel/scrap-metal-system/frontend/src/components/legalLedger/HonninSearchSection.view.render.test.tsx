// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import HonninSearchSection from './HonninSearchSection';
import { honninSearchApi } from '../../api/honninSearch';
import { honninKakuninApi } from '../../api/honninKakunin';
import type { SearchResult } from '../../utils/honninSearch';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('../../api/honninSearch', () => ({ honninSearchApi: { search: vi.fn(), file: vi.fn() } }));
vi.mock('../../api/honninKakunin', () => ({ honninKakuninApi: { pdf: vi.fn() } }));

const FOUND: SearchResult = {
  rows: [{ rowId: 1, slipId: 11, slipNo: 90001, transactedAt: '2026-10-20T09:07:00', name: '架空 太郎', kind: 'INDIVIDUAL',
    amount: 1000, hasImage: true, personKey: 'p1' }],
  total: 1, eligible: 1, truncated: false,
  excluded: { voided: 0, sale: 0, unprinted: 0, test: 0, deleted: 0 },
  people: [], peopleOmitted: false, fields: ['NAME'],
} as unknown as SearchResult;

function openedWindow() {
  const doc = document.implementation.createHTMLDocument('');
  return { document: doc, closed: false, close: vi.fn(), location: { href: '' } };
}

async function pressView() {
  render(<HonninSearchSection />);
  fireEvent.change(screen.getByTestId('honnin-search-query'), { target: { value: '架空' } });
  fireEvent.click(screen.getByTestId('honnin-search-run'));
  const row = await screen.findByTestId('honnin-search-row-90001');
  fireEvent.click(row.querySelector('button') as HTMLButtonElement);
}

describe('本人確認書「見る」', () => {
  beforeEach(() => {
    vi.mocked(honninSearchApi.search).mockResolvedValue({ data: FOUND } as never);
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.mocked(toast.error).mockClear(); });

  it('🔴 失敗したら開いた窓を黙って閉じず、伝票番号と理由をその窓と浮き通知に出す', async () => {
    const w = openedWindow();
    vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    let fail: (e: unknown) => void = () => {};
    vi.mocked(honninKakuninApi.pdf).mockReturnValue(new Promise((_, reject) => { fail = reject; }) as never);

    await pressView();
    expect(w.document.body.textContent).toContain('90001');   // 待つ間も真っ白にしない
    const waiting = w.document.body.textContent;

    fail(new Error('x'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toContain('90001');
    expect(w.document.body.textContent).toContain('90001');
    expect(w.document.body.textContent).not.toBe(waiting);
    expect(w.close).not.toHaveBeenCalled();
  });

  it('🔴 同姓は左の一覧で車牌つきに分かれ、人を選んでも一覧は残り、右だけがその人になる', async () => {
    const p = (key: string, name: string, more: object) => ({ key, name, count: 1, matched: 1, slipIds: [Number(key)], otherPlates: 0, corporate: false, ...more });
    const people = [p('11', '架空 太郎', { birth: '1970-03-02', plate: '横浜 300 あ 1111' }),
      p('12', '架空', { plate: '横浜 300 あ 2222', lastOn: '2026-12-01' }), p('13', '架空', { plate: '横浜 300 あ 3333' })];
    vi.mocked(honninSearchApi.search).mockImplementation(c => Promise.resolve(
      { data: c.slipIds ? { ...FOUND, people: [people[1]] } : { ...FOUND, people } }) as never);
    render(<HonninSearchSection />);
    fireEvent.change(screen.getByTestId('honnin-search-query'), { target: { value: '架空' } });
    fireEvent.click(screen.getByTestId('honnin-search-run'));
    const list = screen.getByTestId('honnin-search-people');
    await waitFor(() => expect(list.querySelectorAll('button')).toHaveLength(4));   // 全部 + 3 人
    const second = [...list.querySelectorAll('button')].find(b => b.textContent?.includes('2222')) as HTMLButtonElement;
    expect(second.textContent).toContain('2026/12/01');
    fireEvent.click(second);
    await waitFor(() => expect(honninSearchApi.search).toHaveBeenLastCalledWith({ slipIds: [12] }));
    await screen.findByTestId('honnin-search-row-90001');
    expect(list.querySelectorAll('button')).toHaveLength(4);
    expect(second.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(list.querySelectorAll('button')[0]);   // 全部へ戻る
    await waitFor(() => expect(vi.mocked(honninSearchApi.search).mock.lastCall?.[0]).not.toHaveProperty('slipIds'));
    expect(list.querySelectorAll('button')).toHaveLength(4);
  });

  it('🔴 届くまで、開いた窓に何 % まで来たかを出し続ける', async () => {
    const w = openedWindow();
    vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    vi.mocked(honninKakuninApi.pdf).mockReturnValue(new Promise(() => {}) as never);

    await pressView();
    const progress = vi.mocked(honninKakuninApi.pdf).mock.lastCall?.[1] as (e: { loaded: number; total: number }) => void;
    progress({ loaded: 300_000, total: 1_000_000 });
    expect(w.document.body.textContent).toContain('90001');
    expect(w.document.body.textContent).toContain('30%');
  });

  it('作れたら、その窓に PDF を出す', async () => {
    const w = openedWindow();
    vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    URL.createObjectURL = vi.fn(() => 'blob:test');
    vi.mocked(honninKakuninApi.pdf).mockResolvedValue({ data: new Blob(['%PDF']) } as never);

    await pressView();
    await waitFor(() => expect(w.location.href).toBe('blob:test'));
    expect(toast.error).not.toHaveBeenCalled();
  });
});
