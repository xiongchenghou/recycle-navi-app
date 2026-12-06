// @vitest-environment jsdom
//
// 開単で車号を打ったときの候補一覧。**見分けの材料が出ているか**だけを見る。
//
// 大王（2026-08-16）の現場の手順:
//   車号を打つ → 候補が出る → **名前しか分からない** → 相手に姓を聞く → やっと確定。
//   一日 60〜100 単、客は 1 万人超。同じ車号に同姓が並ぶことがある（8 に佐藤が 3 人など）。
//
// 画面に在る名前・金額・回数・最終取引日は、どれも**目の前のトラックを見ても確かめられない**。
// 「いつも銅を持ってくる」だけは荷台を見れば合う。だからここに出す。

import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { idDocumentApi } from '../api/idDocuments';
import { useAuthStore } from '../stores/useAuthStore';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { Customer } from '../types';

/**
 * この部品は本物のブラウザ API をいくつか前提にしている（大きさの復元・寸法監視）。
 * vitest の jsdom にはそれらが無いので最小限を用意する。
 * **どれも「何も起きない」実装** — 保存済みの大きさが無いときと同じ道を通らせるだけで、
 * 見分けの材料が出るかどうかという、このテストが見たい部分には触らない。
 */
// この部品はドロップダウンの大きさを localStorage から復元する（描画中に読む）。
// vitest の jsdom 環境では localStorage が生えていないので、最小限を用意する。
// **本物の挙動は変えない** — 保存済みの大きさが無いときと同じ道を通らせるだけ。
beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
      },
    });
  }
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  // この部品は手機かどうかを matchMedia で購読する（車牌タップの意味を切り替えるため）。
  // jsdom には matchMedia が無い。**PC 相当（matches:false）** を返して、
  // 下の断言が見ている「PC での見え方」をそのまま通す。
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

// 表示言語を日本語に固定する。既定は中文（大王の指示 2026-09-01）なので、明示しないと
// このファイルの日本語の断言が全部落ちる。文言の断言を消さずに残すための一行で、
// ついでに「日本語を選べば三言語化の前とまったく同じ画面が出る」ことの実測にもなっている。
// 手本: components/cash/LedgerStatsPanel.render.test.tsx
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: null, operatorId: null });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function customer(over: Partial<Customer> = {}): Customer {
  return {
    id: 1, region: '', plateNo: '8', name: '佐藤', features: '',
    totalTransactions: 38, totalAmount: 1240300, lastTransactionAt: '2026-08-02T09:00:00',
    ...over,
  } as Customer;
}

function show(results: Customer[]) {
  return render(
    <CustomerSearchDropdown results={results} onSelect={vi.fn()} visible loading={false} />
  );
}

describe('候補の車牌四項目の登録状態', () => {
  const full = { plateRegion: '横浜', plateClass: '30A', plateKana: 'あ', plateNo: '8801' };

  it('正式な四項目がある時だけ詳細登録済と表示する', () => {
    show([customer({ ...full, region: '旧地名' })]);
    expect(screen.getByText('車牌詳細：登録済')).toBeTruthy();
    expect(screen.getByText('横浜')).toBeTruthy();
    expect(screen.getByText('30A')).toBeTruthy();
    expect(screen.getByText('あ')).toBeTruthy();
    expect(screen.getByText('88-01')).toBeTruthy();
    expect(screen.queryByText(/旧地名/)).toBeNull();
  });

  it.each([
    ['plateRegion', '地名：未登録'], ['plateClass', '分類番号：未登録'],
    ['plateKana', 'かな：未登録'], ['plateNo', '車号：未登録'],
  ] as const)('空の%sを空白で隠さず、欠けた項目を選択前に表示する', (field, message) => {
    show([customer({ ...full, [field]: '' })]);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText('車牌詳細：登録済')).toBeNull();
  });

  it('番号だけの候補は地名・分類番号・かなの空欄をすべて示す', () => {
    show([customer({ plateRegion: '', plateClass: '', plateKana: '' })]);
    expect(screen.getByText('地名：未登録')).toBeTruthy();
    expect(screen.getByText('分類番号：未登録')).toBeTruthy();
    expect(screen.getByText('かな：未登録')).toBeTruthy();
  });

  it('取得していない正式項目は未登録と断定せず、確認待ちにする', () => {
    show([customer({ plateRegion: undefined, plateClass: undefined, plateKana: undefined })]);
    expect(screen.getByText('地名：要確認')).toBeTruthy();
    expect(screen.getByText('分類番号：要確認')).toBeTruthy();
    expect(screen.getByText('かな：要確認')).toBeTruthy();
  });

  it.each([
    ['全部そろう', {}, '詳細 登録済'],
    ['空（登録していない）が 1 つでもあれば未登録', { plateClass: '', plateKana: undefined }, '詳細 未登録'],
    ['取得していない（null）だけなら要確認（未登録と断定しない）', { plateRegion: undefined, plateKana: undefined }, '詳細 要確認'],
    ['旧地名だけの空は未登録に数えない', { plateRegion: '', region: '湘南' }, '詳細 要確認'],
  ] as const)('車牌の下の短い札（大王 10-11）: %s', (_name, patch, label) => {
    show([customer({ ...full, ...patch })]);
    expect(screen.getByTestId('candidate-plate-state').childNodes[0]?.textContent).toBe(label);
  });

  it('旧regionだけを正式地名とみなさず、参考値と確認待ちを明示する', () => {
    show([customer({ ...full, plateRegion: '', region: '湘南' })]);
    expect(screen.getByText('地名：要確認（旧記録：湘南）')).toBeTruthy();
    expect(screen.queryByText('車牌詳細：登録済')).toBeNull();
    expect(screen.queryByText('湘南', { exact: true })).toBeNull();
  });

  it('車号0を詳細欠落や完全車牌として再解釈しない', () => {
    show([customer({ plateNo: '0', plateRegion: '', plateClass: '', plateKana: '' })]);
    expect(screen.getByText('・・-・0')).toBeTruthy();
    expect(screen.queryByText('地名：未登録')).toBeNull();
    expect(screen.queryByText('車牌詳細：登録済')).toBeNull();
  });
});

describe('候補の本人証明書メタデータと受付方針', () => {
  const ready = { hasFrontImage: true, hasBackImage: false, phonePresent: true,
    reusableFrontLive: true, reusableFrontTest: true, requiresContact: false };
  type Response = Awaited<ReturnType<typeof idDocumentApi.getSideImage>>;
  const response = (bytes = 'AQ==') => ({ data: { mime: 'image/png', imageBase64: bytes } }) as Response;

  it('証明書と電話の後端メタデータを残し、画像閲覧不可なら免掃可能と断定しない', () => {
    show([customer({ counterEvidence: ready, plateRegion: '横浜', plateClass: '30A', plateKana: 'あ' })]);
    expect(screen.getByText('本人証明書：表面あり')).toBeTruthy();
    expect(screen.getByText('電話：登録あり')).toBeTruthy();
    expect(screen.queryByText('そのまま確認できます')).toBeNull();
    expect(screen.getByText('資料を確認')).toBeTruthy();
  });

  it('一般写真や紙コピーだけでは免掃にせず、後端が不可なら読み取りへ', () => {
    show([customer({ idDocumentCopied: true, hasRelatedImages: true,
      counterEvidence: { ...ready, hasFrontImage: false, reusableFrontLive: false,
        reusableFrontTest: false, phonePresent: false } })]);
    expect(screen.getByText('本人証明書：画像なし')).toBeTruthy();
    expect(screen.getByText('電話：顧客台帳に未登録')).toBeTruthy();
    expect(screen.getByText('証明書を読み取り')).toBeTruthy();
    expect(screen.queryByText('そのまま確認できます')).toBeNull();
  });

  it('補助情報を取得できないときは未登録・免掃可能と断定しない', () => {
    show([customer()]);
    expect(screen.getAllByText('本人証明書：未確認').length).toBeGreaterThan(0);
    expect(screen.getByText('電話：未確認')).toBeTruthy();
    expect(screen.getByText('資料を確認')).toBeTruthy();
    expect(screen.queryByText('証明書未保存')).toBeNull();
  });

  it('電話空欄は確認時の確認とし、歴史回填を排除した入力必須を断定しない', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(response());
    show([customer({ counterEvidence: { ...ready, phonePresent: false } })]);
    fireEvent.load(await screen.findByAltText('佐藤の本人証明書'));
    expect(screen.getByText('確認時に電話を確認')).toBeTruthy();
    expect(screen.queryByText('電話：入力が必要')).toBeNull();
  });

  it('写しの営業/テスト区分を混ぜず、端末不明時は資格を断定しない', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(response());
    const props = { results: [customer({ phone: '0000000000', counterEvidence: { ...ready,
      reusableFrontLive: false, reusableFrontTest: true } })], onSelect: vi.fn(), visible: true, loading: false };
    const ui = render(<CustomerSearchDropdown {...props} counterTestMode={false} />);
    expect(screen.getByText('証明書を読み取り')).toBeTruthy();
    ui.rerender(<CustomerSearchDropdown {...props} counterTestMode={true} />);
    fireEvent.load(await screen.findByAltText('佐藤の本人証明書'));
    expect(screen.getByText('そのまま確認できます')).toBeTruthy();
    ui.rerender(<CustomerSearchDropdown {...props} counterTestMode={null} />);
    expect(screen.queryByText('そのまま確認できます')).toBeNull();
  });

  it('販売に仕入の本人証明書スキャン判定を出さない', () => {
    render(<CustomerSearchDropdown results={[customer({ counterEvidence: { ...ready,
      reusableFrontLive: false, reusableFrontTest: false } })]} onSelect={vi.fn()} visible loading={false} salesMode />);
    expect(screen.queryByText('証明書を読み取り')).toBeNull();
    expect(screen.getByText('佐藤')).toBeTruthy();
  });

  it('会社の主要担当者を本次来店者やその証明書とみなさない', () => {
    show([customer({ corporate: true, primaryContactName: '別の担当者', primaryContactPhone: '0000000000',
      counterEvidence: { ...ready, requiresContact: true } })]);
    expect(screen.getAllByText('選んでから来店者を確認').length).toBeGreaterThan(0);
    expect(screen.queryByText('そのまま確認できます')).toBeNull();
  });

  // 🔴 大王 2026-10-24 問答卡「点哪里都选客」: 7445 の行で写しを押すと拡大が開いて選べなかった。
  //    小図は押せば行と同じく客を選び、拡大は鼠標を乗せた間だけ（押せない・原図は取らない）
  it('🔴 証件の小図を押すと客を選ぶ。拡大は hover の間だけ出て、原図は取りに行かない', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(response());
    const onSelect = vi.fn();
    render(<CustomerSearchDropdown results={[customer({ counterEvidence: ready })]} onSelect={onSelect} visible loading={false} />);
    const image = await screen.findByAltText('佐藤の本人証明書');
    expect(image.closest('button')).toBeNull();
    fireEvent.mouseEnter(screen.getByTestId('candidate-id-thumb'));
    const preview = screen.getByTestId('candidate-hover-preview');
    expect(preview.className).toContain('pointer-events-none');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.mouseLeave(screen.getByTestId('candidate-id-thumb'));
    expect(screen.queryByTestId('candidate-hover-preview')).toBeNull();
    fireEvent.mouseDown(image);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(get.mock.calls.every(call => call[4] === true)).toBe(true);
  });

  // 診断 11-14 UX-019: 打ち直し（searchKey）ごとに同じ客の小図を取り消して取り直していた（取消 380 回・小図が出ない）。
  // 写しの差し替えは customers.updated_at を進めないことがあるので、読み直しは「一覧を閉じて開き直したとき」（行が外れる）に任せる
  it('新検索では前の拡大を閉じるが、同じ顧客の小図は取り直さない。一覧を閉じて開き直せば読み直す', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValueOnce(response()).mockResolvedValue(response('Ag=='));
    const props = { results: [customer({ counterEvidence: ready })], onSelect: vi.fn(), visible: true, loading: false };
    const ui = render(<CustomerSearchDropdown {...props} searchKey={1} />);
    await screen.findByAltText('佐藤の本人証明書');
    fireEvent.mouseEnter(screen.getByTestId('candidate-id-thumb'));
    expect(screen.getByTestId('candidate-hover-preview')).toBeTruthy();
    ui.rerender(<CustomerSearchDropdown {...props} searchKey={2} />);
    expect(screen.queryByTestId('candidate-hover-preview')).toBeNull();
    expect(screen.getByAltText('佐藤の本人証明書'), '打ち直しで小図を消さない').toBeTruthy();
    expect(get.mock.calls.filter(call => call[4] === true)).toHaveLength(1);
    ui.rerender(<CustomerSearchDropdown {...props} searchKey={3} visible={false} />);
    ui.rerender(<CustomerSearchDropdown {...props} searchKey={4} />);
    await waitFor(() => expect(get.mock.calls.filter(call => call[4] === true)).toHaveLength(2));
    expect((await screen.findByAltText('佐藤の本人証明書')).getAttribute('src')).toContain('Ag==');
  });

  it('前の顧客の遅い画像は破棄し、別の顧客へ出さない', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    let finishOld!: (value: Response) => void;
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockImplementationOnce(() => new Promise<Response>(resolve => { finishOld = resolve; }))
      .mockResolvedValue(response('Ag=='));
    const props = { onSelect: vi.fn(), visible: true, loading: false };
    const ui = render(<CustomerSearchDropdown {...props} results={[customer({ name: '合成甲', counterEvidence: ready })]} />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    const signal = get.mock.calls[0][3];
    ui.rerender(<CustomerSearchDropdown {...props} results={[customer({ id: 2, name: '合成乙', counterEvidence: ready })]} />);
    await screen.findByAltText('合成乙の本人証明書');
    await act(async () => finishOld(response()));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByAltText('合成甲の本人証明書')).toBeNull();
    expect(screen.getByAltText('合成乙の本人証明書').getAttribute('src')).toContain('Ag==');
  });

  it('ログアウト時に画像と拡大を消し、別操作員は再取得する', async () => {
    useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValueOnce(response()).mockResolvedValue(response('Ag=='));
    show([customer({ counterEvidence: ready })]);
    await screen.findByAltText('佐藤の本人証明書');
    fireEvent.mouseEnter(screen.getByTestId('candidate-id-thumb'));
    act(() => useAuthStore.setState({ role: null, operatorId: null }));
    expect(screen.queryByAltText('佐藤の本人証明書')).toBeNull();
    expect(screen.queryByTestId('candidate-hover-preview')).toBeNull();
    act(() => useAuthStore.setState({ role: 'OPERATOR', operatorId: 2 }));
    expect(screen.queryByAltText('佐藤の本人証明書')).toBeNull();
    await waitFor(() => expect(get.mock.calls.filter(call => call[4] === true)).toHaveLength(2));
    expect((await screen.findByAltText('佐藤の本人証明書')).getAttribute('src')).toContain('Ag==');
  });

  // 変異検査 11-18: 小図の鍵から役割を外しても緑だった（上の 1 本は操作員の番号も変わる形だけ）
  it('🔴 同じ操作員でも役割が変われば、前の役割で取った小図を使い回さず取り直す', async () => {
    useAuthStore.setState({ role: 'ADMIN', operatorId: 1 });
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValueOnce(response()).mockResolvedValue(response('Ag=='));
    show([customer({ counterEvidence: ready })]);
    await screen.findByAltText('佐藤の本人証明書');
    act(() => useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 }));
    await waitFor(() => expect(get.mock.calls.filter(call => call[4] === true)).toHaveLength(2));
    await waitFor(() => expect(screen.getByAltText('佐藤の本人証明書').getAttribute('src')).toContain('Ag=='));
  });
});

describe('候補一覧に「いつも○○」が出る', () => {
  it('いつもの品目がある客は、それが行に出る', () => {
    show([customer({ usualProduct: '銅B' })]);
    expect(screen.getByText('銅B')).toBeTruthy();
    expect(screen.getByText(/いつも/)).toBeTruthy();
  });

  it('同じ車号に同姓が並んでも、いつもの品目で区別が付く', () => {
    // これが実際に困っている形。名前だけでは 3 人とも「佐藤」
    show([
      customer({ id: 1, name: '佐藤', usualProduct: '銅B' }),
      customer({ id: 2, name: '佐藤', usualProduct: '鉄くず' }),
      customer({ id: 3, name: '佐藤' }), // いつもが無い客（1回きり等）
    ]);
    expect(screen.getAllByText('佐藤').length).toBe(3);
    expect(screen.getByText('銅B')).toBeTruthy();
    expect(screen.getByText('鉄くず')).toBeTruthy();
    // 材料が無い客に「いつも」を出さない — 出すと誤認の材料になる
    expect(screen.getAllByText(/いつも/).length).toBe(2);
  });

  it('いつもの品目が無い客には何も出さない', () => {
    show([customer({ usualProduct: undefined })]);
    expect(screen.queryByText(/いつも/)).toBeNull();
  });

  it('特徴メモと併記できる（片方が他方を消さない）', () => {
    show([customer({ usualProduct: '給湯器', features: '年配・白い軽トラ' })]);
    expect(screen.getByText('給湯器')).toBeTruthy();
    expect(screen.getByText('年配・白い軽トラ')).toBeTruthy();
  });

  it('主担当と関連画像の有無を候補のまま確認できる', () => {
    show([customer({ primaryContactName: '架空 担当', primaryContactPhone: '000-1111', hasRelatedImages: true })]);
    expect(screen.getByText('架空 担当')).toBeTruthy();
    expect(screen.getByText(/000-1111/)).toBeTruthy();
    expect(screen.getByText('参考画像あり')).toBeTruthy();
  });
});

describe('従来の材料も消えていない', () => {
  it('名前・取引回数・最終取引日はそのまま出る', () => {
    show([customer({ usualProduct: '銅B' })]);
    expect(screen.getByText('佐藤')).toBeTruthy();
    expect(screen.getByText(/38回/)).toBeTruthy();
    expect(screen.getByText(/最終/)).toBeTruthy();
  });
});
