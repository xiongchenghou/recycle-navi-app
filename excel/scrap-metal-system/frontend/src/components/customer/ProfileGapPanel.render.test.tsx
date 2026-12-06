// @vitest-environment jsdom
//
// 「顧客資料 未完成」の待办（ダッシュボード）＝ **4 つ目の入口**。
//
// 🔴 ここで守りたいのは <b>ゼロに到達できること</b>。人が確認しても減らない数を出すと、
// 大王がいちばん嫌う「鳴りっぱなしの警報」になり、慣れた瞬間に本当に判断が要る 1 件が埋もれる。
//
// ⚠️ 既定ロケールは中文なので、日本語で断言する前に切り替える。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor, within } from '@testing-library/react';

const gapApi = { list: vi.fn() };
const idDoc = { getStatus: vi.fn(), getOcr: vi.fn(), applyOcr: vi.fn(), markOcrReviewed: vi.fn() };
const navigate = vi.fn();

vi.mock('../../api/customerProfileGaps', () => ({
  customerProfileGapApi: { list: (...a: unknown[]) => gapApi.list(...a) },
}));
vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: new Proxy({}, {
    get: (_t, k: string) => (...a: unknown[]) =>
      (idDoc as Record<string, (...x: unknown[]) => unknown>)[k]?.(...a),
  }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  }),
}));

import ProfileGapPanel from './ProfileGapPanel';
import { useLayoutStore } from '../../stores/useLayoutStore';

const DAY = 86_400_000;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString().slice(0, 19);

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  gapApi.list.mockReset();
  for (const fn of Object.values(idDoc)) fn.mockReset();
  navigate.mockReset();
  idDoc.getStatus.mockResolvedValue({ data: { copied: true } });
  idDoc.markOcrReviewed.mockResolvedValue({ data: undefined });
});
afterEach(() => cleanup());

async function mount(view: unknown) {
  gapApi.list.mockResolvedValue({ data: view });
  render(<ProfileGapPanel />);
  await act(async () => { await Promise.resolve(); });
}

async function click(el: HTMLElement) {
  await act(async () => { fireEvent.click(el); });
}

const UNREVIEWED_ITEM = {
  kind: 'ID_DOCUMENT_UNREVIEWED',
  customerId: 7,
  customerName: '架空 太郎',
  plateNo: '1234',
  side: 'BACK',
  since: iso(3 * DAY),
};

describe('待办の出し方', () => {
  it('1 件も無い日は何も描かない（毎日「0 件」を見せない）', async () => {
    await mount({ unreviewedCount: 0, addressMissingCount: 0, items: [] });
    expect(screen.queryByTestId('profile-gap-panel')).toBeNull();
  });

  /**
   * 🔴 §5.3「件数だけだと慣れる」。3 人が<b>3 か月置き去り</b>なのか
   * <b>今日の 3 人</b>なのかで意味が正反対。
   */
  it('件数だけでなく「いちばん古いものが何日前か」を出す', async () => {
    await mount({
      unreviewedCount: 3,
      addressMissingCount: 0,
      oldestUnreviewedAt: iso(9 * DAY),
      items: [UNREVIEWED_ITEM],
    });
    const line = await screen.findByTestId('profile-gap-unreviewed');
    expect(line.textContent).toContain('3');
    expect(line.textContent).toContain('9');
  });

  /**
   * 🔴 住所が空を警報に混ぜない —— 旧顧客 9,300 人は「紙のみ済」で住所を持たないので、
   * 混ぜた瞬間に<b>永久にゼロにならない</b>（§2.11）。
   */
  it('住所が空は別の区分（確認待ちの数に混ぜない）', async () => {
    await mount({ unreviewedCount: 0, addressMissingCount: 9300, items: [] });

    expect(screen.getByTestId('profile-gap-address').textContent).toContain('9,300');
    expect(screen.queryByTestId('profile-gap-unreviewed')).toBeNull();
  });

  it('住所の区分は最近365日と全期間の処理入口を区別する', async () => {
    await mount({ unreviewedCount: 0, addressMissingCount: 12, items: [] });
    await click(screen.getByRole('button', { name: '過去365日の顧客を確認' }));
    expect(navigate).toHaveBeenLastCalledWith('/customers?addressMissing=1&addressMissingRecent=1');
    await click(screen.getByText('住所未入力の顧客を確認'));
    expect(navigate).toHaveBeenLastCalledWith('/customers?addressMissing=1');
  });
});

describe('🔴 4 つ目の入口 — 同じ確認面をここでも開く', () => {
  it('確認を押すと、その場で確認面が開く（画面を移らない）', async () => {
    idDoc.getOcr.mockResolvedValue({
      data: { ocrStatus: 'DONE', fields: { name: '架空 花子' } },
    });
    await mount({
      unreviewedCount: 1,
      addressMissingCount: 0,
      oldestUnreviewedAt: iso(DAY),
      items: [UNREVIEWED_ITEM],
    });

    await click(screen.getByText('読み取った内容を確認'));

    await waitFor(() => expect(screen.getByTestId('ocr-apply-panel')).toBeTruthy());
    expect(navigate).not.toHaveBeenCalled();
  });

  /**
   * 🔴 面を「表」に固定すると、<b>裏だけ未確認のとき空の面が開いて琥珀が降りない</b>。
   * どちらが待っているかは後端が返す。
   */
  /** Q-20261009-05 F9: 法人の司機は 1 人 1 行。確認はその司機の写しを名指しする（会社の写しを探して 404 にしない） */
  it('司機の行は司機の名前を出し、確認面はその司機の写しを開く', async () => {
    idDoc.getOcr.mockResolvedValue({ data: { ocrStatus: 'DONE', fields: { name: '架空 一郎' } } });
    const company = { ...UNREVIEWED_ITEM, customerName: '架空運送（株）', side: 'FRONT' };
    await mount({ unreviewedCount: 2, addressMissingCount: 0, items: [
      { ...company, contactId: 41, contactName: '架空 一郎' },
      { ...company, contactId: 42, contactName: '架空 二郎' },
    ] });
    expect(screen.getAllByTestId('gap-contact').map(e => e.textContent)).toEqual(['架空 一郎', '架空 二郎']);

    await click(screen.getAllByText('読み取った内容を確認')[1]);

    await waitFor(() => expect(idDoc.getOcr).toHaveBeenCalled());
    expect(idDoc.getStatus).toHaveBeenCalledWith(7, 42);
    expect(idDoc.getOcr.mock.calls[0]).toEqual([7, 'FRONT', 42]);
    expect(screen.getAllByTestId('ocr-apply-panel')).toHaveLength(1);
  });

  it('後端が返した面を見に行く（表に固定しない）', async () => {
    idDoc.getOcr.mockResolvedValue({ data: { ocrStatus: 'DONE', fields: { name: '架空 花子' } } });
    await mount({ unreviewedCount: 1, addressMissingCount: 0, items: [UNREVIEWED_ITEM] });

    await click(screen.getByText('読み取った内容を確認'));

    await waitFor(() => expect(idDoc.getOcr).toHaveBeenCalled());
    expect(idDoc.getOcr.mock.calls[0][1]).toBe('BACK');
  });

  /**
   * 🔴 <b>片付けたら数が減ること。</b>引き直さないと「確認したのに減らない」＝
   * ゼロに到達できない警報になる（この機能が防ごうとしている当のもの）。
   */
  it('確認が終わったら数を引き直す', async () => {
    idDoc.getOcr.mockResolvedValue({ data: { ocrStatus: 'DONE', fields: { name: '架空 花子' } } });
    await mount({ unreviewedCount: 1, addressMissingCount: 0, items: [UNREVIEWED_ITEM] });
    expect(gapApi.list).toHaveBeenCalledTimes(1);

    await click(screen.getByText('読み取った内容を確認'));
    await waitFor(() => expect(screen.getByTestId('ocr-apply-panel')).toBeTruthy());

    // 「残さない」＝ 1 件も送らないが確認の印は押す
    gapApi.list.mockResolvedValue({ data: { unreviewedCount: 0, addressMissingCount: 0, items: [] } });
    await click(screen.getByRole('button', { name: '確認済み・変更不要' }));

    await waitFor(() => expect(idDoc.markOcrReviewed).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(gapApi.list).toHaveBeenCalledTimes(2));
    // 片付いたので待办そのものが消える
    await waitFor(() => expect(screen.queryByTestId('profile-gap-panel')).toBeNull());
  });

  it('現在値が引けなくても面は開く（突き合わせが「現在値なし」になるだけ）', async () => {
    idDoc.getStatus.mockRejectedValue(new Error('boom'));
    idDoc.getOcr.mockResolvedValue({ data: { ocrStatus: 'DONE', fields: { name: '架空 花子' } } });
    await mount({ unreviewedCount: 1, addressMissingCount: 0, items: [UNREVIEWED_ITEM] });

    await click(screen.getByText('読み取った内容を確認'));
    await waitFor(() => expect(screen.getByTestId('ocr-apply-panel')).toBeTruthy());
  });
});

describe('待办が読めない日', () => {
  it('取得失敗は対象ゼロと区別して再読込できる', async () => {
    gapApi.list.mockRejectedValue(new Error('boom'));
    render(<ProfileGapPanel />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('profile-gap-panel')).toBeNull();
    expect(screen.getByText('顧客資料の状況を取得できませんでした。')).toBeTruthy();
    gapApi.list.mockResolvedValue({ data: { addressMissingCount: 2, addressMissingTotal: 3, items: [] } });
    await click(screen.getByRole('button', { name: '再確認' }));
    expect(await screen.findByTestId('profile-gap-panel')).toBeTruthy();
  });
});

// ════════════════════════════════════════════════════════════════
// 🔴 読み取り失敗は別の区分（2026-09-05・7 本目の断線を塞ぐ）
//
// 本番の写し 3 枚のうち 2 枚が FAILED なのに、それを人に伝える経路がどこにも
// 無かった —— 例外もログも警告も出ず、その顧客の資料が永久に不完全なまま
// 誰にも気づかれない。人がやる作業は「確認」ではなく「撮り直すか手で入れる」。
// ════════════════════════════════════════════════════════════════

// 🔴 side は **BACK**。`'FRONT'` にすると `item.side ?? 'FRONT'` を `'FRONT'` へ
// 固定する変異が赤くならない（1.1 の複核 2026-09-05）—— 既定値と同じ値を
// 固定データに使うと、「使った」と「書いた」を区別できない。
const FAILED_ITEM = {
  kind: 'ID_DOCUMENT_FAILED',
  customerId: 9,
  customerName: '架空 次郎',
  plateNo: '5678',
  side: 'BACK',
  since: iso(2 * DAY),
};

describe('🔴 読み取り失敗は確認待ちと混ぜない', () => {
  it('同客の表裏は明示し、対応した面だけ消えて人数は最後に減る', async () => {
    const remaining = new Set(['FRONT', 'BACK']);
    gapApi.list.mockImplementation(async () => ({ data: { failedCount: remaining.size ? 1 : 0, items:
      [...remaining].map(side => ({ ...FAILED_ITEM, side })) } }));
    idDoc.markOcrReviewed.mockImplementation(async (_customerId, side) => { remaining.delete(side); });
    render(<ProfileGapPanel />);
    const list = await screen.findByTestId('profile-gap-failed-list');
    expect(screen.getByTestId('profile-gap-failed').textContent).toContain('1 人');
    expect(within(list).getByText('表面')).toBeTruthy();
    expect(within(list).getByText('裏面')).toBeTruthy();
    expect(within(list).getByText(/表示中 2 面/)).toBeTruthy();
    await click(within(list).getByRole('button', { name: /架空 次郎 表面/ }));
    expect(within(list).queryByText('表面')).toBeNull();
    expect(within(list).getByText('裏面')).toBeTruthy();
    expect(within(list).getByText(/表示中 1 面/)).toBeTruthy();
    expect(screen.getByTestId('profile-gap-failed').textContent).toContain('1 人');
    await click(within(list).getByRole('button', { name: /架空 次郎 裏面/ }));
    expect(screen.queryByTestId('profile-gap-panel')).toBeNull();
    expect(idDoc.markOcrReviewed.mock.calls).toEqual([[9, 'FRONT', false, undefined], [9, 'BACK', false, undefined]]);
  });
  it('同じ面の二重クリックを抑止し、面不明では表面へ勝手に書かない', async () => {
    let done!: (value: unknown) => void;
    idDoc.markOcrReviewed.mockReturnValue(new Promise(resolve => { done = resolve; }));
    await mount({ failedCount: 2, items: [FAILED_ITEM, { ...FAILED_ITEM, customerId: 10, side: undefined }] });
    const button = screen.getByRole('button', { name: /架空 次郎 裏面/ });
    fireEvent.click(button); fireEvent.click(button);
    expect(idDoc.markOcrReviewed).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: /面を確認できません/ }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { done({ data: undefined }); });
  });

  it('失敗の数を別に出す（作業が違うので混ぜると減らない数になる）', async () => {
    await mount({
      unreviewedCount: 1, failedCount: 2, addressMissingCount: 0,
      items: [UNREVIEWED_ITEM, FAILED_ITEM],
    });

    expect(screen.getByTestId('profile-gap-unreviewed').textContent).toContain('1');
    expect(screen.getByTestId('profile-gap-failed').textContent).toContain('2');
    // 陽性対照 —— 断言が空の要素に当たっていない
    expect(screen.getByTestId('profile-gap-failed-list')).toBeTruthy();
  });

  it('失敗の行には「対応済みにする」だけを置く（確認面は開かない）', async () => {
    await mount({ unreviewedCount: 0, failedCount: 1, addressMissingCount: 0, items: [FAILED_ITEM] });

    const list = screen.getByTestId('profile-gap-failed-list');
    expect(list.textContent).toContain('架空 次郎');
    expect(list.querySelectorAll('button')).toHaveLength(1);
    expect(list.querySelector('button')!.textContent).toContain('対応済み');
  });

  it('🔴 出口が本当に効く —— 押すと印が付き、数を引き直す', async () => {
    await mount({ unreviewedCount: 0, failedCount: 1, addressMissingCount: 0, items: [FAILED_ITEM] });
    expect(gapApi.list).toHaveBeenCalledTimes(1);

    await click(screen.getByTestId('profile-gap-failed-list').querySelector('button')!);

    await waitFor(() => expect(idDoc.markOcrReviewed).toHaveBeenCalledWith(9, 'BACK', false, undefined));
    // 引き直さないと「押したのに減らない」＝ゼロに到達できない数に戻る
    await waitFor(() => expect(gapApi.list).toHaveBeenCalledTimes(2));
  });

  it('印が付かなかった日は黙らない（黙ると「押したのに減らない」になる）', async () => {
    idDoc.markOcrReviewed.mockRejectedValue(new Error('boom'));
    await mount({ unreviewedCount: 0, failedCount: 1, addressMissingCount: 0, items: [FAILED_ITEM] });

    await click(screen.getByTestId('profile-gap-failed-list').querySelector('button')!);

    const { toast } = await import('sonner');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    // 失敗したのに引き直すと、消えていないのに消えたように見える
    expect(gapApi.list).toHaveBeenCalledTimes(1);
  });

  it('失敗だけの日もパネルは出る（0 件判定に混ぜ忘れない）', async () => {
    await mount({ unreviewedCount: 0, failedCount: 1, addressMissingCount: 0, items: [] });
    expect(screen.getByTestId('profile-gap-panel')).toBeTruthy();
  });
});

describe('🔴 住所は窓で絞るが、窓の外を消さない', () => {
  it('窓の外の人数を「ほかに N 人」として小さく残す', async () => {
    await mount({
      unreviewedCount: 0, failedCount: 0,
      addressMissingCount: 197, addressMissingTotal: 9257, items: [],
    });

    expect(screen.getByTestId('profile-gap-address').textContent).toContain('197');
    // 🔴 消すと「見えない＝無い」に化けて、帳簿要件の欠落が画面から蒸発する
    expect(screen.getByTestId('profile-gap-address-more').textContent).toContain('9,060');
  });

  it('全体と窓が同じ日は「ほかに」を出さない（0 人と書かない）', async () => {
    await mount({
      unreviewedCount: 0, failedCount: 0,
      addressMissingCount: 12, addressMissingTotal: 12, items: [],
    });

    expect(screen.getByTestId('profile-gap-address')).toBeTruthy();
    expect(screen.queryByTestId('profile-gap-address-more')).toBeNull();
  });

  it('全体が返ってこなくても壊れない（窓の数だけで描く）', async () => {
    await mount({ unreviewedCount: 0, failedCount: 0, addressMissingCount: 5, items: [] });

    expect(screen.getByTestId('profile-gap-address').textContent).toContain('5');
    expect(screen.queryByTestId('profile-gap-address-more')).toBeNull();
  });
});


describe('住所の範囲と処理入口', () => {
  it('365日の人数、全体、最近5人のプレビューを区別する', async () => {
    await mount({
      addressMissingCount: 4985, addressMissingTotal: 9300,
      items: Array.from({ length: 100 }, (_, i) => ({ kind: 'ADDRESS_MISSING', customerId: i + 1, customerName: `対象${i + 1}さん` })),
    });
    expect(screen.getByTestId('profile-gap-address').textContent).toContain('4,985');
    expect(screen.getByText(/過去365日以内に取引した顧客/)).toBeTruthy();
    expect(screen.getByTestId('profile-gap-address-total').textContent).toContain('9,300');
    expect(screen.getByTestId('profile-gap-address-more').textContent).toContain('4,315');
    expect(screen.getByText('最近の取引順に 5 人を表示')).toBeTruthy();
    const preview = screen.getByTestId('profile-gap-address-preview');
    expect(preview.textContent).toContain('対象5さん');
    expect(preview.textContent).not.toContain('対象6さん');
    expect(screen.queryByTestId('profile-gap-unreviewed')).toBeNull();
  });
  it('365日以内が0でも全期間の未入力を消さず、一覧へ進める', async () => {
    await mount({ addressMissingCount: 0, addressMissingTotal: 1000, items: [] });
    expect(screen.getByTestId('profile-gap-address-total').textContent).toContain('1,000');
    expect(screen.queryByTestId('profile-gap-unreviewed')).toBeNull();
    await click(screen.getByRole('button', { name: '住所未入力の顧客を確認' }));
    expect(navigate).toHaveBeenCalledWith('/customers?addressMissing=1');
  });
});
