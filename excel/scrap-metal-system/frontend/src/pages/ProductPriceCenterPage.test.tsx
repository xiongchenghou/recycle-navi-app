// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import ProductPriceCenterPage from './ProductPriceCenterPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import '../components/ui/selectFieldTesting';

const api = vi.hoisted(() => ({
  getProductItems: vi.fn(),
  patchProductItem: vi.fn(),
  patchProductItems: vi.fn(),
  previewProductImport: vi.fn(),
  saveProductImport: vi.fn(),
  downloadProductImportTemplateXlsx: vi.fn(),
  previewProductImportXlsx: vi.fn(),
  saveProductImportXlsx: vi.fn(),
  getProductHistory: vi.fn(),
  getProductHistoryGlobal: vi.fn(),
  getProductPriceRelations: vi.fn(),
  saveProductPriceRelation: vi.fn(),
  deleteProductPriceRelation: vi.fn(),
  sync: vi.fn(),
  getProductImage: vi.fn(),
  saveProductImage: vi.fn(),
  deleteProductImage: vi.fn(),
}));
const notifications = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock('../api/priceCenter', () => ({
  priceCenterApi: api,
}));

// jsdom には canvas が無いので、圧縮は固定の data URL に差し替える
vi.mock('../utils/imageCompress', () => ({
  compressImage: vi.fn().mockResolvedValue('data:image/jpeg;base64,QUJD'),
}));

vi.mock('sonner', () => ({
  toast: notifications,
}));

const view = {
  syncStatus: 'CONFIRMED',
  lastErrorCode: null,
  lastErrorSummary: null,
  cutover: {
    mappingVersion: 'confirmed-v9',
    mappingReady: true,
    readyForApproval: false,
    legacyCount: 18,
    newPublicCount: 18,
    matchedCount: 17,
    addedCount: 1,
    removedCount: 1,
    invalidCount: 0,
    rows: [{
      publicItemId: 'legacy-iron',
      legacyNameJa: '鉄スクラップ',
      productId: 1,
      canonicalCode: 'prod-00001',
      productName: '鉄くず',
      result: 'REMOVED',
      mappingReason: 'READY',
    }, {
      publicItemId: null,
      legacyNameJa: null,
      productId: 2,
      canonicalCode: 'prod-00002',
      productName: '銅A',
      result: 'ADDED',
      mappingReason: null,
    }],
  },
  items: [{
    productId: 1,
    canonicalCode: 'prod-00001',
    name: '鉄くず',
    price: 43,
    unit: 'kg',
    category: '鉄',
    internalActive: true,
    rowVersion: 4,
    websitePublicActive: true,
    displayNameJa: null,
    websiteCategory: null,
    websiteSortOrder: 10,
    websiteItemId: 'iron-scrap',
    websitePriceLow: 43,
    websitePriceHigh: 43,
    websiteActive: true,
    websiteOrderRequestedActive: true,
    websiteReasonCode: 'active',
    image: null,
    imageStatus: 'missing',
    adminUrl: '/admin?tab=public&item=iron-scrap',
    syncedAt: '2026-08-26T12:00:00',
  }, {
    productId: 2,
    canonicalCode: 'prod-00002',
    name: '銅A',
    price: 900,
    unit: 'kg',
    category: '銅',
    internalActive: true,
    rowVersion: 8,
    websitePublicActive: true,
    displayNameJa: null,
    websiteCategory: null,
    websiteSortOrder: 20,
    websiteItemId: 'copper-a',
    websitePriceLow: 900,
    websitePriceHigh: 900,
    websiteActive: true,
    websiteOrderRequestedActive: true,
    websiteReasonCode: 'active',
    image: null,
    imageStatus: 'missing',
    adminUrl: '/admin?tab=public&item=copper-a',
    syncedAt: '2026-08-26T12:00:00',
  }],
};

const importRows = [
  { canonicalCode: 'prod-00001', name: '鉄くず', unit: 'kg', internalActive: true, price: 44, websitePublicActive: false, rowVersion: 4 },
  { canonicalCode: 'prod-00002', name: '銅A', unit: 'kg', internalActive: true, price: 900, websitePublicActive: true, rowVersion: 8 },
];

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  api.getProductItems.mockResolvedValue({ data: view });
  api.patchProductItem.mockResolvedValue({ data: {} });
  api.patchProductItems.mockResolvedValue({ data: { saved: [], conflicts: [], syncStatus: 'SYNCING' } });
  api.previewProductImport.mockResolvedValue({
    data: {
      expectedItemCount: 2,
      changes: [{ productId: 1, canonicalCode: 'prod-00001', name: '鉄くず', oldPrice: 43, newPrice: 44, oldWebsitePublicActive: true, newWebsitePublicActive: false }],
      rows: importRows,
    },
  });
  api.saveProductImport.mockResolvedValue({ data: { save: { saved: [], conflicts: [], syncStatus: 'SYNCING' } } });
  api.previewProductImportXlsx.mockResolvedValue({
    data: {
      expectedItemCount: 2,
      changes: [{ productId: 1, canonicalCode: 'prod-00001', name: '鉄くず', oldPrice: 43, newPrice: 44, oldWebsitePublicActive: true, newWebsitePublicActive: false }],
      rows: importRows,
    },
  });
  api.saveProductImportXlsx.mockResolvedValue({ data: { save: { saved: [], conflicts: [], syncStatus: 'SYNCING' } } });
  api.getProductHistory.mockResolvedValue({
    data: [{ changedAt: '2026-08-26T12:00:00', action: 'PRODUCT_SAVE', oldPrice: 40, newPrice: 43,
      oldWebsitePublicActive: false, newWebsitePublicActive: true, actorName: '田中', outcome: 'SAVED' }],
  });
  api.getProductHistoryGlobal.mockResolvedValue({ data: [] });
  api.getProductPriceRelations.mockResolvedValue({ data: [] });
  api.saveProductPriceRelation.mockResolvedValue({ data: {} });
  api.deleteProductPriceRelation.mockResolvedValue({ data: {} });
  api.sync.mockResolvedValue({ data: { syncStatus: 'SYNCING', trigger: 'MANUAL' } });
  // 実物写真は既定「未登録」（404 相当）— 各テストの主題を邪魔しない
  api.getProductImage.mockRejectedValue({ response: { status: 404 } });
  api.saveProductImage.mockResolvedValue({ data: { productId: 1, sha256: 'a'.repeat(64), pushState: 'PENDING' } });
  api.deleteProductImage.mockResolvedValue({ data: undefined });
});

afterEach(cleanup);

describe('商品级官网价格中心', () => {
  it('主画面跟随英语设置，日文商品主数据保持原值', async () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Product Price Center' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Linked prices' })).toBeTruthy();
    expect(screen.getAllByText('鉄くず').length).toBeGreaterThan(0);
  });

  it('主画面跟随中文设置，日文商品主数据保持原值', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: '商品价格中心' })).toBeTruthy();
    expect(screen.getByLabelText('官网显示名称（留空则使用内部商品名）')).toBeTruthy();
    expect(screen.getAllByText('鉄くず').length).toBeGreaterThan(0);
  });

  it('首次切换核对明确阻止不一致清单，并逐项显示旧品目移除与新商品加入', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    expect(screen.getByText('初回切替の一覧が一致しないため、公開承認へ進めません')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '初回切替を確認' }));

    expect(await screen.findByRole('dialog', { name: '初回切替の確認' })).toBeTruthy();
    expect(screen.getByText('旧サイト：鉄スクラップ')).toBeTruthy();
    expect(screen.getByText('新システムでは非公開')).toBeTruthy();
    expect(screen.getByText('新規公開')).toBeTruthy();
  });

  it('公开商品价格为0时明确说明必须输入正整数且不调用保存接口', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.change(screen.getByRole('textbox', { name: '鉄くずの価格' }), { target: { value: '0' } });
    expect(screen.getByText('価格は1円以上の正整数で入力してください。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    expect(notifications.error).toHaveBeenCalledWith('「鉄くず」の価格は1円以上の正整数で入力してください');
    expect(api.patchProductItems).not.toHaveBeenCalled();
  });

  it('一次确认把所有待保存修改作为一个带行版本的批量请求提交', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.change(screen.getByRole('textbox', { name: '鉄くずの価格' }), { target: { value: '44' } });
    expect(screen.getByText('1 件の変更が未保存')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    await waitFor(() => expect(api.patchProductItems).toHaveBeenCalledWith({
      items: [{
        productId: 1,
        expectedRowVersion: 4,
        patch: {
          price: 44,
          websitePublicActive: true,
          displayNameJa: null,
          websiteCategory: null,
          websiteSortOrder: 10,
          // V67: 新画面は常に三点セットを明示送信（reference は区間 null）
          displayMode: 'reference',
          priceLow: null,
          priceHigh: null,
        },
      }],
    }));
    expect(api.patchProductItem).not.toHaveBeenCalled();
  });

  it('下移时自动用一个批量请求交换相邻商品的全站顺序', async () => {
    const hiddenBetween = {
      ...view.items[0],
      productId: 3,
      canonicalCode: 'prod-00003',
      name: '未公開商品',
      rowVersion: 2,
      websitePublicActive: false,
      websiteSortOrder: 15,
      websiteItemId: null,
      websiteActive: false,
      websiteOrderRequestedActive: false,
      websiteReasonCode: 'requested_inactive',
    };
    api.getProductItems.mockResolvedValue({
      data: { ...view, items: [view.items[0], hiddenBetween, view.items[1]] },
    });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.click(screen.getByRole('button', { name: '鉄くずを下へ' }));

    await waitFor(() => expect(api.patchProductItems).toHaveBeenCalledWith({
      items: expect.arrayContaining([
        expect.objectContaining({ productId: 1, expectedRowVersion: 4, patch: expect.objectContaining({ websiteSortOrder: 20 }) }),
        expect.objectContaining({ productId: 2, expectedRowVersion: 8, patch: expect.objectContaining({ websiteSortOrder: 10 }) }),
      ]),
    }));
    expect(api.patchProductItems.mock.calls[0][0].items)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ productId: 3 })]));
  });

  it('可勾选多项统一加减价格，并仍通过同一次保存确认提交', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.click(screen.getByRole('checkbox', { name: '鉄くずを選択' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '銅Aを選択' }));
    fireEvent.change(screen.getByRole('textbox', { name: '選択商品の一括増減額' }), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: '選択に加算' }));
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    await waitFor(() => expect(api.patchProductItems).toHaveBeenCalledWith({
      items: expect.arrayContaining([
        expect.objectContaining({ productId: 1, patch: expect.objectContaining({ price: 53 }) }),
        expect.objectContaining({ productId: 2, patch: expect.objectContaining({ price: 910 }) }),
      ]),
    }));
  });

  it('基准价变更时，关联价格仅作为可取消的确认建议加入批量保存', async () => {
    api.getProductPriceRelations.mockResolvedValue({
      data: [{ dependentProductId: 2, baseProductId: 1, fixedDelta: 20, updatedByName: '田中', updatedAt: null }],
    });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.change(screen.getByRole('textbox', { name: '鉄くずの価格' }), { target: { value: '44' } });
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    expect(await screen.findByText(/基準商品 ID 1 \+ 20円/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    await waitFor(() => expect(api.patchProductItems).toHaveBeenCalledWith({
      items: expect.arrayContaining([
        expect.objectContaining({ productId: 1, patch: expect.objectContaining({ price: 44 }) }),
        expect.objectContaining({ productId: 2, patch: expect.objectContaining({ price: 64 }) }),
      ]),
    }));
  });

  it('右侧详情显示该商品最近的价格中心操作记录与操作者', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    expect(await screen.findByText('最近10件の変更')).toBeTruthy();
    // 🔴 見出しと中身は**別の非同期源**（見出しは描画時から在り、操作者名は
    //    `getProductHistory` の応答が来てから）。ここを同期 `getBy` で取ると、
    //    機械が混んだ日だけ「まだ来ていない」を掴んで赤くなる（2026-09-18 に CI で実際に発生）。
    //    ⚠️ 取得源が 2 つあるなら**2 つとも待つ** —— 片方を待てば揃う、ではない。
    expect(await screen.findByText(/田中/)).toBeTruthy();
    await waitFor(() => expect(api.getProductHistory).toHaveBeenCalledWith(1));
  });

  it('【V67 隔離】全局 RETRYING でも行級は各商品の回执を表示し、全行「待重试」に巻き込まない', async () => {
    // 旧挙動（〜V66）: RETRYING を見た瞬間に全行「待重试」— 1 商品の失敗で全体が
    // 覆い隠れる 2026-08-30 超硬事故の画面側。意図的な仕様変更で断言を書き換えた。
    api.getProductItems.mockResolvedValue({
      data: {
        ...view,
        syncStatus: 'RETRYING',
        lastErrorCode: 'TRANSPORT_ERROR',
        lastErrorSummary: '官网连接暂时失败，系统会自动重试',
        items: [
          { ...view.items[0], projectionState: 'MATCHED', mismatchCode: null },
          { ...view.items[1], projectionState: 'MATCHED', mismatchCode: null },
        ],
      },
    });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    expect(screen.queryAllByText('待重试')).toHaveLength(0);
    expect(screen.getAllByText('同期済み')).toHaveLength(2);
    expect(screen.getAllByText('官网连接暂时失败，系统会自动重试').length).toBeGreaterThan(0);
    expect(screen.queryByText('active')).toBeNull();
  });

  it('【V67 隔離】1 商品失配のとき全局は「完成（N件要確認）」で、当該行だけが理由を語る', async () => {
    api.getProductItems.mockResolvedValue({
      data: {
        ...view,
        syncStatus: 'CONFIRMED',
        lastErrorCode: 'PRODUCT_PROJECTION_MISMATCH',
        lastErrorSummary: '1 件の商品が官网投影と不一致（各行の詳細を参照）',
        items: [
          { ...view.items[0], projectionState: 'MISMATCH', mismatchCode: 'PRICE_MISMATCH' },
          { ...view.items[1], projectionState: 'MATCHED', mismatchCode: null },
        ],
      },
    });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    expect(screen.getByText('公開サイト同期完了（1件要確認）')).toBeTruthy();
    expect(screen.getAllByText('価格が公開サイトと一致しません').length).toBeGreaterThan(0);
    expect(screen.getAllByText('同期済み')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '同期異常' }));
    expect(screen.getAllByText('鉄くず').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('銅A')).toHaveLength(0);
  });

  it('展示方式を区間にすると上下限が現れ、保存 patch に三点セットが載る', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.change(screen.getByLabelText('鉄くずの表示方式'), { target: { value: 'range' } });
    fireEvent.change(screen.getByLabelText('区間の下限（円）'), { target: { value: '400' } });
    fireEvent.change(screen.getByLabelText('区間の上限（円）'), { target: { value: '900' } });
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    await vi.waitFor(() => expect(api.patchProductItems).toHaveBeenCalled());
    const request = api.patchProductItems.mock.calls[0][0];
    expect(request.items).toHaveLength(1);
    expect(request.items[0].patch).toMatchObject({
      displayMode: 'range', priceLow: 400, priceHigh: 900,
    });
  });

  it('要相談を選ぶと官网非表示の注記が出るが、内部の取引価格欄は編集可能なまま', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.change(screen.getByLabelText('鉄くずの表示方式'), { target: { value: 'quote' } });

    expect(screen.getByText('要相談（価格は表示されません）')).toBeTruthy();
    expect(screen.getAllByText(/内部の取引価格（伝票用）はこれまでどおり/).length).toBeGreaterThan(0);
    const priceInput = screen.getByLabelText('鉄くずの価格') as HTMLInputElement;
    expect(priceInput.disabled).toBe(false);
  });

  it('可打开全局操作历史并按来源读取价格中心记录', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });
    fireEvent.click(screen.getByRole('button', { name: '操作履歴' }));

    expect(await screen.findByRole('dialog', { name: '操作履歴' })).toBeTruthy();
    await waitFor(() => expect(api.getProductHistoryGlobal).toHaveBeenCalledWith({}));
  });

  it('上传 CSV 后先进行只读预检并显示差异，不立即保存', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });
    const csv = '\ufeff商品コード,商品名（変更不可）,単位（変更不可）,内部状態（変更不可）,価格（円）,官网公开（公開/非公開）,行バージョン（変更不可）\r\n'
      + 'prod-00001,鉄くず,kg,有効,44,非公開,4\r\nprod-00002,銅A,kg,有効,900,公開,8\r\n';
    const file = { name: 'price.csv', text: vi.fn().mockResolvedValue(csv) } as unknown as File;

    fireEvent.change(screen.getByLabelText('改価 CSV または Excel をアップロード'), { target: { files: [file] } });

    await waitFor(() => expect(api.previewProductImport).toHaveBeenCalledWith({
      items: expect.arrayContaining([expect.objectContaining({ canonicalCode: 'prod-00001', price: 44, websitePublicActive: false })]),
    }));
    expect(await screen.findByText('取込前の確認')).toBeTruthy();
    expect(api.patchProductItems).not.toHaveBeenCalled();
  });

  it('只有在导入差异抽屉再次确认后才提交完整 CSV 名册', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });
    const csv = '\ufeff商品コード,商品名（変更不可）,単位（変更不可）,内部状態（変更不可）,価格（円）,官网公开（公開/非公開）,行バージョン（変更不可）\r\n'
      + 'prod-00001,鉄くず,kg,有効,44,非公開,4\r\nprod-00002,銅A,kg,有効,900,公開,8\r\n';
    const file = { name: 'price.csv', text: vi.fn().mockResolvedValue(csv) } as unknown as File;
    fireEvent.change(screen.getByLabelText('改価 CSV または Excel をアップロード'), { target: { files: [file] } });
    await screen.findByText('取込前の確認');

    fireEvent.click(await screen.findByRole('button', { name: '取込内容を保存' }));

    await waitFor(() => expect(api.saveProductImport).toHaveBeenCalledWith({
      items: expect.arrayContaining([expect.objectContaining({ canonicalCode: 'prod-00001', price: 44 })]),
    }));
  });

  it('CSV 导入的基准价格变更也把关联商品作为可确认建议保存', async () => {
    api.getProductPriceRelations.mockResolvedValue({
      data: [{ dependentProductId: 2, baseProductId: 1, fixedDelta: 20, updatedByName: '田中', updatedAt: null }],
    });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });
    const csv = '\ufeff商品コード,商品名（変更不可）,単位（変更不可）,内部状態（変更不可）,価格（円）,官网公开（公開/非公開）,行バージョン（変更不可）\r\n'
      + 'prod-00001,鉄くず,kg,有効,44,非公開,4\r\nprod-00002,銅A,kg,有効,900,公開,8\r\n';
    const file = { name: 'price.csv', text: vi.fn().mockResolvedValue(csv) } as unknown as File;

    fireEvent.change(screen.getByLabelText('改価 CSV または Excel をアップロード'), { target: { files: [file] } });
    expect(await screen.findByText('関連価格の提案')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '取込内容を保存' }));

    await waitFor(() => expect(api.saveProductImport).toHaveBeenCalledWith({
      items: expect.arrayContaining([
        expect.objectContaining({ canonicalCode: 'prod-00001', price: 44 }),
        expect.objectContaining({ canonicalCode: 'prod-00002', price: 64 }),
      ]),
    }));
  });

  it('Excel 导入也先预检，最终确认时只提交服务端已验证的完整名册', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });
    const file = { name: 'price.xlsx', size: 120 } as File;

    fireEvent.change(screen.getByLabelText('改価 CSV または Excel をアップロード'), { target: { files: [file] } });
    await waitFor(() => expect(api.previewProductImportXlsx).toHaveBeenCalledWith(file));
    fireEvent.click(await screen.findByRole('button', { name: '取込内容を保存' }));

    await waitFor(() => expect(api.saveProductImport).toHaveBeenCalledWith({ items: importRows }));
    expect(api.saveProductImportXlsx).not.toHaveBeenCalled();
  });

  it('【批4】実物写真のアップロードは圧縮後の mime と base64 を保存 API に渡す', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    const file = { name: 'photo.jpg', size: 500 } as File;
    fireEvent.change(screen.getByLabelText('鉄くずの実物写真をアップロード'), { target: { files: [file] } });

    await waitFor(() => expect(api.saveProductImage).toHaveBeenCalledWith(1, { mime: 'image/jpeg', imageBase64: 'QUJD' }));
    expect(notifications.success).toHaveBeenCalledWith(expect.stringContaining('自動送信'));
  });

  it('【批4】保存済み写真は送達状態を表示し、削除は官网側の取り下げも予告する', async () => {
    api.getProductImage.mockResolvedValue({ data: {
      mime: 'image/jpeg', imageBase64: 'QUJD', pushState: 'FAILED',
      lastPushError: '官网が受け付けませんでした (HTTP 500)', createdByName: '誠', createdAt: '2026-08-31T10:00:00',
    } });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    // FAILED だけが注意表示になり、エラー本文もそのまま読める
    expect(await screen.findByText(/公開サイトへの送信に失敗/)).toBeTruthy();
    expect(screen.getByText(/HTTP 500/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '削除' }));
    await waitFor(() => expect(api.deleteProductImage).toHaveBeenCalledWith(1));
    expect(notifications.success).toHaveBeenCalledWith(expect.stringContaining('取り下げ'));
  });
  /**
   * 2026-08-31 大王の指摘:「点了以后总要跟我反馈点什么消息或状态吧」。
   * 実測すると saveAll は競合と例外だけを鳴らし、成功時は<b>完全に無言</b>だった
   * （CSV 保存・並び替え・写真には success があるのに、本命の批量保存だけ抜けていた）。
   * しかも DB に入っただけでは「官网に出たか」は決まらないので、同期の結末も伝える。
   */
  it('保存が通ったことを必ず伝え、同期が確定したら完了も知らせる', async () => {
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    // 画面を開いただけ（既に CONFIRMED）では「同期完了」を鳴らさない
    expect(notifications.success).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: '鉄くずの価格' }), { target: { value: '44' } });
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    await waitFor(() => expect(notifications.success).toHaveBeenCalledWith('1 件を保存しました。公開サイトへ同期中です…'));
    await waitFor(() => expect(notifications.success).toHaveBeenCalledWith('公開サイトへの同期が完了しました。'));
  });

  it('同期がまだ終わっていない間は「完了」と言わない', async () => {
    api.getProductItems.mockResolvedValue({ data: { ...view, syncStatus: 'SYNCING' } });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.change(screen.getByRole('textbox', { name: '鉄くずの価格' }), { target: { value: '44' } });
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    await waitFor(() => expect(notifications.success).toHaveBeenCalledWith('1 件を保存しました。公開サイトへ同期中です…'));
    expect(notifications.success).not.toHaveBeenCalledWith('公開サイトへの同期が完了しました。');
  });

  it('競合で1件も保存できなかった時は「保存しました」と言わない', async () => {
    api.patchProductItems.mockResolvedValue({
      data: { saved: [], conflicts: [{ productId: 1 }], syncStatus: 'CONFIRMED' },
    });
    render(<MemoryRouter initialEntries={['/price-center']}><ProductPriceCenterPage /></MemoryRouter>);
    await screen.findByRole('heading', { name: '商品価格センター' });

    fireEvent.change(screen.getByRole('textbox', { name: '鉄くずの価格' }), { target: { value: '44' } });
    fireEvent.click(screen.getByRole('button', { name: '保存内容を確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存を確定' }));

    await waitFor(() => expect(notifications.error).toHaveBeenCalledWith(expect.stringContaining('競合')));
    expect(notifications.success).not.toHaveBeenCalledWith(expect.stringContaining('保存しました'));
    expect(notifications.success).not.toHaveBeenCalledWith('公開サイトへの同期が完了しました。');
  });
});
