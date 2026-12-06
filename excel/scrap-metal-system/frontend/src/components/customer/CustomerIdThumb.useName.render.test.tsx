// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto, createHash } from 'node:crypto';
import { useLayoutStore } from '../../stores/useLayoutStore';
const api = vi.hoisted(() => ({ get: vi.fn(), retry: vi.fn() }));
vi.mock('../../api/idDocuments', async original => ({ ...await original<object>(), idDocumentIntakeApi: { getOcr: api.get, retryOcr: api.retry } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,${btoa(`SYNTHETIC${id}`)}` }));
import CustomerIdThumb from './CustomerIdThumb';
const result = { intakeId: 7, sha256: createHash('sha256').update('SYNTHETIC7').digest('hex'), ocrStatus: 'DONE', fields: { name: '田村 弘己', address: '合成住所' } };
beforeEach(() => { vi.stubGlobal('crypto', webcrypto); useLayoutStore.setState({ locale: 'ja-JP' }); api.get.mockReset(); api.retry.mockReset(); api.get.mockResolvedValue({ data: result }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('証明書の読み取りの氏名を、操作員が伝票の氏名欄へ入れる（Q-20261008-01）', () => {
  it('onUseName があるとき、氏名の行にだけ「姓名欄へ入れる」が出て、押すと氏名がそのまま渡る', async () => {
    const onUseName = vi.fn();
    render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} sessionId="s" onUseName={onUseName} />);
    fireEvent.click(screen.getByTestId('customer-id-thumb'));
    await screen.findByDisplayValue('田村 弘己');
    expect(screen.getAllByTestId('intake-ocr-use-name')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('intake-ocr-use-name'));
    expect(onUseName).toHaveBeenCalledExactlyOnceWith('田村 弘己');
  });
  it('onUseName が無い呼び出しには釦を出さない（読むだけ・コピーだけの従来形）', async () => {
    render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} sessionId="s" />);
    fireEvent.click(screen.getByTestId('customer-id-thumb'));
    await screen.findByDisplayValue('田村 弘己');
    expect(screen.queryByTestId('intake-ocr-use-name')).toBeNull();
    expect(screen.getByTestId('intake-ocr-copy-name')).toBeTruthy();
  });
});
