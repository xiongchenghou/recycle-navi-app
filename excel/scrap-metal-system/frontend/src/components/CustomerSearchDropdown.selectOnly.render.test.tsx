// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { toast } from 'sonner';
import { translate } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

/**
 * 「選ぶだけ」の宿主（Excel 加載項・B4）: maintenance={false} のとき、候補行は自分で API や Web 専用パネルを叩く入口を一つも出さない。
 * 既定（未指定）は今の Web のまま —— 同じ材料で全部出ることを陽性対照で確かめる。
 */
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  (Element.prototype as { scrollTo?: unknown }).scrollTo = vi.fn();
});

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  // 管理員なら「まとめる」まで出る —— 一番多く出る条件で消えることを見る
  useAuthStore.setState({ role: 'ADMIN', operatorId: 1 });
  vi.mocked(toast).mockClear();
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
  vi.spyOn(customerApi, 'getDetail').mockReturnValue(new Promise(() => {}) as never);
  vi.spyOn(customerApi, 'getTransactions').mockReturnValue(new Promise(() => {}) as never);
  vi.spyOn(customerApi, 'update').mockResolvedValue({ data: {} } as never);
  vi.spyOn(customerApi, 'delete').mockResolvedValue({ data: {} } as never);
  vi.spyOn(customerApi, 'batchAction').mockResolvedValue({ data: { action: 'DELETE', dryRun: true, results: [], counts: {} } } as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ja = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('ja-JP', key, vars);
// 同じ車号の 姓だけ／全名（まとめる が付く）・証件の氏名で直せる客・来店実績あり（履歴が付く）
const surnameOnly = { id: 1, name: '合成', plateNo: '13', region: '', visitCount12m: 81,
  idDocumentName: '合成 海斗', idNameRelation: 'EXPANDS' } as Customer;
const fullName = { id: 2, name: '合成 海斗', plateNo: '13', region: '', visitCount12m: 3 } as Customer;

function show(extra: { maintenance?: boolean; typedPlateNo?: string } = {}) {
  const onSelect = vi.fn();
  render(<MemoryRouter><CustomerSearchDropdown results={[surnameOnly, fullName]} onSelect={onSelect}
    visible loading={false} counterTestMode={false} {...extra} /></MemoryRouter>);
  return { onSelect };
}
function maintenanceEntries() {
  return {
    history: screen.queryAllByTestId('candidate-open-history').length,
    edit: screen.queryAllByTitle(ja('ui.customerSearch.editFeaturesTitle')).length,
    detail: screen.queryAllByTestId('candidate-open-detail').length,
    merge: screen.queryAllByTestId('candidate-merge').length,
    delete: screen.queryAllByTitle(ja('ui.customerSearch.deleteCustomerTitle')).length,
    idNameApply: screen.queryAllByTestId('candidate-id-name-apply').length,
  };
}
const row = (name: string) => screen.getByRole('button', { name: ja('ui.customerSearch.selectCustomerAria', { name }) });

describe('CustomerSearchDropdown maintenance={false}（選ぶだけ）', () => {
  it('陽性対照: 既定では維護の入口が全部出る（材料が本当に出す条件を満たしている）', () => {
    show();
    expect(maintenanceEntries()).toEqual({ history: 2, edit: 2, detail: 2, merge: 2, delete: 2, idNameApply: 1 });
  });

  it('🔴 false では維護の入口が一つも出ない', () => {
    show({ maintenance: false });
    expect(maintenanceEntries()).toEqual({ history: 0, edit: 0, detail: 0, merge: 0, delete: 0, idNameApply: 0 });
  });

  it('🔴 false でも行を押せば客を選べる（選ぶ働きは残す）・API は一度も叩かない', () => {
    const { onSelect } = show({ maintenance: false });
    fireEvent.mouseDown(row('合成 海斗'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe(2);
    expect(customerApi.update).not.toHaveBeenCalled();
    expect(customerApi.delete).not.toHaveBeenCalled();
    expect(customerApi.batchAction).not.toHaveBeenCalled();
    expect(customerApi.getDetail).not.toHaveBeenCalled();
  });

  it('🔴 false で別の車号を打って選ぶと、「今回だけ」の知らせは出すが「登録を変える」は付けない', () => {
    const { onSelect } = show({ maintenance: false, typedPlateNo: '15' });
    fireEvent.mouseDown(row('合成 海斗'));
    expect(onSelect.mock.calls[0][0].plateNo).toBe('15');
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);
    const options = vi.mocked(toast).mock.calls[0][1] as { action?: unknown };
    expect(options.action).toBeUndefined();
  });

  it('陽性対照: 既定では同じ知らせに「登録を変える」が付く', () => {
    show({ typedPlateNo: '15' });
    fireEvent.mouseDown(row('合成 海斗'));
    const options = vi.mocked(toast).mock.calls[0][1] as { action?: { label: string } };
    expect(options.action?.label).toBe(ja('ui.customerSearch.plateMismatch.update', { typed: '15' }));
  });
});
