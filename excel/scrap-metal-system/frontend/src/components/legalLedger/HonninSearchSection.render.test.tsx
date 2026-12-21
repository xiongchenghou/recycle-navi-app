// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import HonninSearchSection from './HonninSearchSection';
import { honninSearchApi } from '../../api/honninSearch';
import { honninKakuninApi } from '../../api/honninKakunin';
import { downloadBlob } from '../../utils/downloadBlob';
import { printReconHtml } from '../../utils/saleLedgerReconPrint';
import type { HonninTotals } from '../../utils/honninTotals';
import type { SearchCriteria, SearchPerson, SearchResult, SearchRow } from '../../utils/honninSearch';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('../../api/honninSearch', () => ({ honninSearchApi: { search: vi.fn(), file: vi.fn(), totals: vi.fn(), totalsFile: vi.fn() } }));
vi.mock('../../utils/saleLedgerReconPrint', async o => ({ ...(await o<object>()), printReconHtml: vi.fn(async () => undefined) }));
vi.mock('../../api/honninKakunin', () => ({ honninKakuninApi: { pdf: vi.fn() } }));
vi.mock('../../utils/downloadBlob', () => ({ downloadBlob: vi.fn() }));

const row = (id: number, key: string, more: Partial<SearchRow> = {}): SearchRow => ({
  rowId: id, slipId: id, slipNo: 900000 + id, transactedAt: `2026-11-0${id}T10:00:00`, name: '架空', kind: 'INDIVIDUAL', phone: '080-0000-0001',
  amount: 1000, hasImage: true, personKey: key, ...more } as SearchRow);
const person = (key: string, slipIds: number[], more: Partial<SearchPerson> = {}): SearchPerson =>
  ({ key, name: '架空', count: slipIds.length, matched: slipIds.length, slipIds, otherPlates: 0, corporate: false, ...more });
const result = (rows: SearchRow[], people: SearchPerson[]): SearchResult => ({
  rows, people, total: rows.length, eligible: rows.length, truncated: false, peopleOmitted: false, fields: [],
  excluded: { voided: 0, sale: 0, unprinted: 0, test: 0, deleted: 0 } } as SearchResult);

/** 同姓の 2 人。A は 1・2・3 の 3 枚（3 は探した条件に当たらなかった分）、B は 4 の 1 枚 */
const A = person('P1', [1, 2, 3], { plate: '横浜 300 あ 1111', lastOn: '2026-11-03' });
const B = person('P4', [4], { plate: '横浜 300 あ 2222' });
const ROWS = [row(1, 'P1'), row(2, 'P1'), row(4, 'P4')];

const answer = (f: (c: SearchCriteria) => SearchResult | Promise<SearchResult>) =>
  vi.mocked(honninSearchApi.search).mockImplementation(async c => ({ data: await f(c) }) as never);
const show = (entry?: { slipNo: number }) => render(<MemoryRouter><HonninSearchSection entry={entry} /></MemoryRouter>);
const search = (text: string) => {
  fireEvent.change(screen.getByTestId('honnin-search-query'), { target: { value: text } });
  fireEvent.click(screen.getByTestId('honnin-search-run'));
};
const people = () => [...screen.getByTestId('honnin-search-people').querySelectorAll('button')];
const shown = () => [...screen.getByTestId('honnin-search-list').querySelectorAll('li')].map(li => Number(li.dataset.testid?.slice(-6)) - 900000);
const checked = () => [...screen.getByTestId('honnin-search-list').querySelectorAll('li')]
  .filter(li => li.querySelector('input')?.checked).map(li => Number(li.dataset.testid?.slice(-6)) - 900000);

/** 1 枚 = 10.1kg・¥100。2 の倍数の伝票にはタイヤ 1 本も付く */
const totalsOf = (ids: number[]): HonninTotals => ({
  count: ids.length, amount: ids.length * 100, from: '2026-10-01', to: '2026-11-05',
  qty: [{ unit: 'kg', qty: ids.length * 10.1 }, { unit: '本', qty: 3 }],
  products: [{ label: '架空の銅', slips: ids.length, qty: [{ unit: 'kg', qty: 5 }], amount: 70 }, { slips: 1, qty: [{ unit: '本', qty: 3 }], amount: 30 }],
  months: [{ label: '2026-11', slips: ids.length, qty: [{ unit: 'kg', qty: 5 }], amount: 100 }],
  restSlips: 0, restAmount: 0,
  slips: ids.map(slipId => ({ slipId, amount: 100, qty: [...(slipId % 2 ? [] : [{ unit: '本', qty: 1 }]), { unit: 'kg', qty: 10.1 }] })),
});
const bar = () => screen.getByTestId('honnin-search-totals').textContent ?? '';

beforeEach(() => {
  vi.mocked(honninSearchApi.totals).mockImplementation(async ids => ({ data: totalsOf(ids) }) as never);
  URL.createObjectURL = vi.fn((b: Blob) => `blob:${b.size}`) as never;
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('探して、人を選ぶ', () => {
  it('出す範囲（2026年9月26日以降）を、探す前から書いておく。探しても消えない', async () => {
    answer(() => result([], []));
    show();
    const scope = () => screen.getByTestId('honnin-search-scope').textContent;
    expect(scope()).toMatch(/2026年9月26日/);
    search('架空');
    await waitFor(() => expect(screen.getByTestId('honnin-search-list')).toBeTruthy());
    expect(scope()).toMatch(/2026年9月26日/);
  });

  it('最初は例だけ。例を押しても探さない（箱に例が出て、探した記録を残さない）', () => {
    show();
    const idle = screen.getByTestId('honnin-search-idle');
    expect(idle.querySelectorAll('button')).toHaveLength(6);
    fireEvent.click(idle.querySelectorAll('button')[1]);
    const box = screen.getByTestId('honnin-search-query') as HTMLInputElement;
    expect(document.activeElement).toBe(box);
    expect(box.placeholder).toContain('900398');
    expect(box.value).toBe('');
    expect(honninSearchApi.search).not.toHaveBeenCalled();
  });

  it('🔴 同姓の別人が居れば何も選ばずに待つ。選んだ人の伝票だけになり、左の一覧は残る', async () => {
    answer(c => (c.slipIds ? result([row(1, 'X'), row(2, 'X'), row(3, 'X')], [A]) : result(ROWS, [A, B])));
    show();
    search('架空');
    await waitFor(() => expect(shown()).toEqual([4, 2, 1]));
    expect(checked()).toEqual([]);
    expect(people()).toHaveLength(3);   // 2 人 + 全部
    const a = people().find(b => b.textContent?.includes('1111'))!;
    expect(a.textContent).toContain('2026/11/03');

    fireEvent.click(a);
    await waitFor(() => expect(shown()).toEqual([3, 2, 1]));   // 条件に当たらなかった 3 も取り寄せる
    expect(honninSearchApi.search).toHaveBeenLastCalledWith({ slipIds: [1, 2, 3] });
    expect(checked()).toEqual([3, 2, 1]);
    expect(people()).toHaveLength(3);
    expect(a.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(people().find(b => b.textContent?.includes('2222'))!);
    expect(shown()).toEqual([4]);      // 手元に全部在る人は待たせない
    expect(checked()).toEqual([4]);
    fireEvent.click(people()[2]);      // 全部へ戻る —— 探し直さない
    expect(shown()).toEqual([4, 2, 1]);
    expect(checked()).toEqual([]);
    expect(honninSearchApi.search).toHaveBeenCalledTimes(2);
  });

  it('🔴 伝票番号で 1 人に決まったら、その人の全部を出し、勾は探した 1 枚だけ', async () => {
    answer(c => (c.slipIds ? result([row(1, 'X'), row(2, 'X'), row(3, 'X')], [A]) : result([row(2, 'P1')], [A])));
    show();
    search('900002');
    await waitFor(() => expect(shown()).toEqual([3, 2, 1]));
    expect(checked()).toEqual([2]);
  });

  it('入口（取引履歴）から来たら、その人の全部に勾が入っている', async () => {
    answer(c => (c.slipIds ? result([row(1, 'X'), row(2, 'X'), row(3, 'X')], [A]) : result([row(2, 'P1')], [A])));
    show({ slipNo: 900002 });
    await waitFor(() => expect(checked()).toEqual([3, 2, 1]));
  });

  it('🔴 人の伝票を取り寄せられなければ、元の一覧へ戻して理由を言う（空の一覧を「無い」と見せない）', async () => {
    answer(c => { if (c.slipIds) throw new Error('x'); return result(ROWS, [A, B]); });
    show();
    search('架空');
    await waitFor(() => expect(people()).toHaveLength(3));
    fireEvent.click(screen.getByTestId('honnin-search-row-900004').querySelector('input')!);   // 先に 1 枚だけ勾を入れておく
    fireEvent.click(people()[0]);
    await screen.findByTestId('honnin-search-error');
    expect(shown()).toEqual([4, 2, 1]);
    expect(checked()).toEqual([4]);   // 入れてあった勾も戻る
    expect(people()[2].getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 会社名義の伝票は来た人の名前を添える。作廃は灰色で、勾も「見る」も無い', async () => {
    const company = row(5, 'P5', { name: '架空商事株式会社', kind: 'CORPORATE', visitor: '見本 花子', items: '銅A 63kg・真鍮A 30kg・鉄くず 21.37kg・雑線B 32kg' });
    const voided = row(6, 'P4', { reason: 'VOID' });
    answer(() => result([...ROWS, company, voided], [A, B]));
    show();
    search('見本');
    const li = await screen.findByTestId('honnin-search-row-900005');
    expect(screen.getByTestId('honnin-search-visitor-900005').textContent).toContain('見本 花子');
    expect(li.textContent).toContain('架空商事株式会社');
    expect(li.textContent).toContain('銅A 63kg・真鍮A 30kg・鉄くず 21.37kg・雑線B 32kg');   // 品目は切らない
    expect(screen.queryByTestId('honnin-search-visitor-900001')).toBeNull();
    const off = screen.getByTestId('honnin-search-row-900006');
    expect(off.querySelector('input')?.disabled).toBe(true);
    expect(off.querySelector('button')).toBeNull();
    fireEvent.click(off);
    expect(screen.queryByTestId('honnin-paper')).toBeNull();
  });

  it('🔴 落とした後は「落とした記録」の列だけが新しくなり、勾も選んだ人もそのまま', async () => {
    let printed = false;
    answer(() => result([row(4, printed ? 'Z' : 'P4', printed ? { lastPrintedAt: '2026-12-01T01:09:00', lastPrintedBy: '架空 操作員' } : {})], [B]));
    vi.mocked(honninSearchApi.file).mockImplementation(async () => { printed = true; return { data: new Blob(['x']), headers: { 'x-honnin-count': '1' } } as never; });
    show();
    search('架空');
    await waitFor(() => expect(checked()).toEqual([4]));
    fireEvent.click(screen.getByTestId('honnin-search-download'));
    await waitFor(() => expect(screen.getByTestId('honnin-search-row-900004').textContent).toContain('12/01 01:09'));
    expect(screen.getByTestId('honnin-search-row-900004').textContent).toContain('架空 操作員');
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(checked()).toEqual([4]);
    expect(people()[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('読めない条件は、開いたままの弾窗の中で理由を言う', async () => {
    show();
    fireEvent.click(screen.getByTestId('honnin-search-more'));
    fireEvent.click(screen.getByTestId('honnin-search-detail-run'));
    expect(screen.getByTestId('honnin-search-detail-note').textContent).not.toBe('');
    expect(honninSearchApi.search).not.toHaveBeenCalled();
    answer(() => result(ROWS, [A, B]));
    fireEvent.change(within(screen.getByTestId('honnin-search-detail')).getByPlaceholderText('S45.3.2'), { target: { value: 'S45.3.2' } });
    fireEvent.click(screen.getByTestId('honnin-search-detail-run'));
    await waitFor(() => expect(screen.queryByTestId('honnin-search-detail')).toBeNull());
    expect(honninSearchApi.search).toHaveBeenCalledWith({ birth: '1970-03-02' });
  });
});

describe('会社の種類だけの名前', () => {
  it('🔴 「株式会社」だけなら探しに行かず、画面の言葉で理由を言う', () => {
    show();
    search('株式会社');
    expect(honninSearchApi.search).not.toHaveBeenCalled();
    expect(screen.getByTestId('honnin-search').textContent).toContain('请再输入公司的名字');
  });
});

describe('追い越された古い応答は捨てる', () => {
  /** 答えを手で返す（どの順でも） */
  const byHand = () => {
    const waiting: { c: SearchCriteria; ok: (r: SearchResult) => void; ng: () => void }[] = [];
    vi.mocked(honninSearchApi.search).mockImplementation(c => new Promise((res, rej) => {
      waiting.push({ c, ok: r => res({ data: r } as never), ng: () => rej(new Error('x')) });
    }) as never);
    return waiting;
  };
  const C = person('P5', [5, 6], { plate: '横浜 300 あ 3333' });
  const LIST = result([...ROWS, row(5, 'P5')], [A, B, C]);
  const byPlate = (no: string) => people().find(b => b.textContent?.includes(no))!;
  const listed = async () => {
    const waiting = byHand();
    show();
    search('架空');
    await act(async () => waiting[0].ok(LIST));
    expect(shown()).toEqual([5, 4, 2, 1]);
    return waiting;
  };

  it('🔴 消した後に前の検索が届いても（失敗しても）、最初の画面のまま', async () => {
    for (const end of ['ok', 'ng'] as const) {
      const waiting = byHand();
      show();
      search('架空');
      fireEvent.click(screen.getByTestId('honnin-search-reset'));
      const before = screen.getByTestId('honnin-search').innerHTML;
      await act(async () => (end === 'ok' ? waiting[0].ok(LIST) : waiting[0].ng()));
      expect(screen.getByTestId('honnin-search-idle')).toBeTruthy();
      expect(screen.getByTestId('honnin-search').innerHTML).toBe(before);
      cleanup();
    }
  });

  it('🔴 前の人の分が先に届いても、まだ届いていない今の人の伝票を「これで全部」と出さない', async () => {
    const waiting = await listed();
    fireEvent.click(byPlate('1111'));
    fireEvent.click(byPlate('3333'));
    expect(waiting.map(w => w.c.slipIds)).toEqual([undefined, [1, 2, 3], [5, 6]]);
    await act(async () => waiting[1].ok(result([row(1, 'X'), row(2, 'X'), row(3, 'X')], [A])));
    expect(screen.queryByTestId('honnin-search-row-900005')).toBeNull();
    await act(async () => waiting[2].ok(result([row(5, 'X'), row(6, 'X')], [C])));
    expect(shown()).toEqual([6, 5]);
    expect(checked()).toEqual([6, 5]);
  });

  it('🔴 前の人の取り寄せが後から失敗しても、今の人から引き戻さず、誤りも出さない', async () => {
    const waiting = await listed();
    fireEvent.click(byPlate('1111'));
    fireEvent.click(byPlate('2222'));
    expect(shown()).toEqual([4]);
    await act(async () => undefined);   // 合計が届き終わるのを待つ
    const before = screen.getByTestId('honnin-search').innerHTML;
    await act(async () => waiting[1].ng());
    expect(byPlate('2222').getAttribute('aria-pressed')).toBe('true');
    expect(checked()).toEqual([4]);
    expect(screen.getByTestId('honnin-search').innerHTML).toBe(before);
  });
});

describe('紙を画面の中で見る', () => {
  beforeEach(() => { answer(() => result(ROWS, [A, B])); });
  const pressView = async (no = 900004) => {
    show();
    search('架空');
    fireEvent.click((await screen.findByTestId(`honnin-search-row-${no}`)).querySelector('button') as HTMLButtonElement);
  };

  it('🔴 待つ間は伝票番号と何 % まで来たかを出し、届いたらその紙を枠に出す', async () => {
    let done: (v: unknown) => void = () => {};
    vi.mocked(honninKakuninApi.pdf).mockReturnValue(new Promise(r => { done = r; }) as never);
    await pressView();
    const box = screen.getByTestId('honnin-paper');
    expect(box.textContent).toContain('900004');
    const progress = vi.mocked(honninKakuninApi.pdf).mock.lastCall?.[1] as (e: { loaded: number; total: number }) => void;
    progress({ loaded: 300_000, total: 1_000_000 });
    await waitFor(() => expect(box.textContent).toContain('30%'));
    done({ data: new Blob(['%PDF']) });
    const frame = await screen.findByTestId('honnin-paper-frame') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toContain('blob:');
    expect(frame.title).toContain('900004');
  });

  it('🔴 失敗したら黙って閉じず、伝票番号と理由を出して、もう一度開ける', async () => {
    vi.mocked(honninKakuninApi.pdf).mockRejectedValueOnce(new Error('x'));
    await pressView();
    const bad = await screen.findByTestId('honnin-paper-failed');
    expect(bad.textContent).toContain('900004');
    expect((screen.getByTestId('honnin-paper-print') as HTMLButtonElement).disabled).toBe(true);
    vi.mocked(honninKakuninApi.pdf).mockResolvedValueOnce({ data: new Blob(['%PDF']) } as never);
    fireEvent.click(bad.parentElement!.querySelector('button')!);
    await screen.findByTestId('honnin-paper-frame');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('🔴 次へ進んだ後に前の伝票の紙が届いても、今の伝票の所へ出さない', async () => {
    const done = new Map<number, (v: unknown) => void>();
    vi.mocked(honninKakuninApi.pdf).mockImplementation(((id: number) => new Promise(r => { done.set(id, r); })) as never);
    await pressView(900004);
    fireEvent.click(screen.getByTestId('honnin-paper-next'));   // 900002
    await waitFor(() => expect(done.has(2)).toBe(true));
    // 遅れて届いた前の人の紙。描き終わるまで待ってから見る（待たないと、出てしまう作りでも緑になる）
    await act(async () => { done.get(4)!({ data: new Blob(['1234']) }); await new Promise(r => setTimeout(r, 0)); });
    expect(screen.queryByTestId('honnin-paper-frame')).toBeNull();
    done.get(2)!({ data: new Blob(['1234567']) });
    const frame = await screen.findByTestId('honnin-paper-frame');
    expect(frame.getAttribute('src')).toContain('blob:7');
    fireEvent.click(screen.getByTestId('honnin-paper-download'));
    expect(vi.mocked(downloadBlob).mock.lastCall?.[2]).toContain('900002');
    expect((vi.mocked(downloadBlob).mock.lastCall?.[0] as Blob).size).toBe(7);
  });

  it('行のどこを押しても開くが、勾の欄は勾だけ', async () => {
    vi.mocked(honninKakuninApi.pdf).mockReturnValue(new Promise(() => {}) as never);
    show();
    search('架空');
    const li = await screen.findByTestId('honnin-search-row-900004');
    fireEvent.click(li.querySelector('input')!);
    expect(checked()).toEqual([4]);
    expect(screen.queryByTestId('honnin-paper')).toBeNull();
    fireEvent.click(li.querySelector('.hs-it')!);
    expect(screen.getByTestId('honnin-paper')).toBeTruthy();
  });
});

describe('選んだ人の合計', () => {
  const two = async () => {
    answer(c => (c.slipIds ? result([row(1, 'X'), row(2, 'X'), row(3, 'X')], [A]) : result([...ROWS, row(6, 'P1', { reason: 'VOID' }), row(7, 'P4', { reason: 'VOID' })], [A, B])));
    show();
    search('架空');
    await waitFor(() => expect(people()).toHaveLength(3));
  };

  it('🔴 人を選ぶとその人の伝票ぜんぶ（探した条件に当たらなかった分も）の合計になり、全部へ戻すと全員分になる', async () => {
    await two();
    // 作廃は頼まない。頼むのは画面が出た後の effect なので、名前が見えた時点ではまだのことがある（忙しい CI で赤くなった）
    await waitFor(() => expect(honninSearchApi.totals).toHaveBeenLastCalledWith([4, 2, 1]));
    await waitFor(() => expect(bar()).toContain('¥300'));
    expect(screen.queryByTestId('honnin-search-left-out')).toBeNull();    // 全部のときは見出しが言っている
    fireEvent.click(people()[0]);
    expect(bar()).not.toContain('¥300');                                  // 前の数字を次の人の下に残さない
    await waitFor(() => expect(bar()).toContain('30.3'));
    expect(honninSearchApi.totals).toHaveBeenLastCalledWith([1, 2, 3]);
    expect(bar()).toContain('2026/10/01 〜 2026/11/05');
    expect(bar()).toContain('3本');
    fireEvent.click(people()[1]);
    await waitFor(() => expect(bar()).toContain('¥100'));
    expect(screen.getByTestId('honnin-search-left-out').textContent).toContain('1');
  });

  it('🔴 次の人を選んだ後に前の人の合計が届いても、今の人の下へ出さない', async () => {
    let late: (v: unknown) => void = () => undefined;
    vi.mocked(honninSearchApi.totals).mockImplementation(ids => (ids.includes(3) ? new Promise(r => { late = r; }) : Promise.resolve({ data: totalsOf(ids) })) as never);
    await two();
    fireEvent.click(people()[0]);
    fireEvent.click(people()[1]);
    await waitFor(() => expect(bar()).toContain('¥100'));
    await act(async () => late({ data: totalsOf([1, 2, 3]) }));
    expect(bar()).toContain('¥100');
    expect(bar()).not.toContain('¥300');
  });

  it('🔴 出せる伝票が 1 枚も無い人（作廃だけなど）には合計の枠を出さず、入れない理由だけを言う（「…」のまま待たせない）', async () => {
    answer(() => result([row(7, 'P7', { reason: 'VOID' })], [person('P7', [])]));
    show();
    search('900007');
    await waitFor(() => expect(screen.getByTestId('honnin-search-left-out').textContent).toContain('1'));
    expect(screen.queryByTestId('honnin-search-totals')).toBeNull();
    expect(honninSearchApi.totals).not.toHaveBeenCalled();
  });

  it('勾を入れた分だけの小計。単位は混ぜない', async () => {
    await two();
    fireEvent.click(people()[0]);
    const sum = () => screen.getByTestId('honnin-search-selected-sum').textContent?.trim();
    await waitFor(() => expect(sum()).toBe('30.3 kg ＋ 1 本 ¥300'));
    fireEvent.click(screen.getByTestId('honnin-search-row-900002').querySelector('input')!);
    expect(sum()).toBe('20.2 kg ¥200');
    fireEvent.click(screen.getByTestId('honnin-search-row-900001').querySelector('input')!);
    fireEvent.click(screen.getByTestId('honnin-search-row-900003').querySelector('input')!);
    expect(sum()).toBe('');
  });

  it('🔴 出せなければ 0 と見せずに言い、その場でやり直せる', async () => {
    vi.mocked(honninSearchApi.totals).mockRejectedValueOnce(new Error('x'));
    await two();
    await waitFor(() => expect(screen.getByTestId('honnin-search-totals').querySelector('.text-red-600')).toBeTruthy());
    expect(bar()).not.toMatch(/[0¥]/);
    fireEvent.click(screen.getByTestId('honnin-search-totals-more'));
    await waitFor(() => expect(bar()).toContain('¥300'));
    expect(screen.queryByTestId('honnin-totals')).toBeNull();
  });

  it('明細は品目別と月別。紙と Excel は選んだ人の分で、落とせなければ理由を言う', async () => {
    await two();
    fireEvent.click(people()[0]);
    await waitFor(() => expect(bar()).toContain('30.3'));
    fireEvent.click(screen.getByTestId('honnin-search-totals-more'));
    const table = () => screen.getByTestId('honnin-totals-table').textContent ?? '';
    expect(table()).toContain('架空の銅');
    expect(table()).toMatch(/（(記録なし|没有记录)）/);
    expect(table()).toContain('¥300');
    expect(screen.queryByTestId('honnin-totals-rest')).toBeNull();
    fireEvent.click(screen.getByTestId('honnin-totals').querySelectorAll('.hs-seg button')[1]);
    expect(table()).toContain('2026-11');
    expect(table()).not.toContain('架空の銅');

    fireEvent.click(screen.getByTestId('honnin-totals-print'));
    await waitFor(() => expect(printReconHtml).toHaveBeenCalledTimes(1));
    expect(vi.mocked(printReconHtml).mock.calls[0][1]).toBe('取引の合計_架空');
    const excel = screen.getByTestId('honnin-totals-excel') as HTMLButtonElement;
    await waitFor(() => expect(excel.disabled).toBe(false));
    vi.mocked(honninSearchApi.totalsFile).mockResolvedValueOnce({ data: new Blob(['x']), headers: {} } as never);
    fireEvent.click(excel);
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(honninSearchApi.totalsFile).toHaveBeenCalledWith([1, 2, 3], '架空');
    await waitFor(() => expect(excel.disabled).toBe(false));
    vi.mocked(honninSearchApi.totalsFile).mockRejectedValueOnce(new Error('x'));
    fireEvent.click(excel);
    await waitFor(() => expect(screen.getByTestId('honnin-totals').querySelector('p.text-red-600')).toBeTruthy());
  });
});

describe('ブラウザの戻る', () => {
  const Back = () => {
    const navigate = useNavigate();
    return <button type="button" data-testid="browser-back" data-layers={JSON.stringify(useLocation().state?.__layers ?? [])} onClick={() => navigate(-1)} />;
  };
  const back = () => fireEvent.click(screen.getByTestId('browser-back'));
  const layers = () => screen.getByTestId('browser-back').dataset.layers;

  it.each([
    ['ほかの条件', 'legalLedger:honninMore', () => fireEvent.click(screen.getByTestId('honnin-search-more'))],
    ['合計の明細', 'legalLedger:honninTotals', () => fireEvent.click(screen.getByTestId('honnin-search-totals-more'))],
    ['紙', 'legalLedger:honninPaper', () => fireEvent.click(screen.getByTestId('honnin-search-row-900004'))],
  ])('🔴 %s の弾窗は、一度閉じて開き直した後も戻るで閉じる（空の一歩も残さない）', async (_n, token, open) => {
    answer(() => result(ROWS, [A, B]));
    vi.mocked(honninKakuninApi.pdf).mockResolvedValue({ data: new Blob(['x']) } as never);
    render(<MemoryRouter initialEntries={['/before', '/legal-ledger']}><HonninSearchSection /><Back /></MemoryRouter>);
    search('架空');
    await waitFor(() => expect(shown()).toEqual([4, 2, 1]));
    await waitFor(() => expect(bar()).toContain('¥'));
    open();
    await waitFor(() => expect(layers()).toBe(JSON.stringify([token])));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(layers()).toBe('[]'));
    open();
    await waitFor(() => expect(layers()).toBe(JSON.stringify([token])));
    back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('honnin-search-list')).toBeTruthy();
  });
});
