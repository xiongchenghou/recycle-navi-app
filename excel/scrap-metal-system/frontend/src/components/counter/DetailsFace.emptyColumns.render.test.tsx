// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

const noop = () => {};
/** 列の並び: No・品名＋内訳・正味・単価・金額 */
const cells = () => Array.from(document.querySelectorAll('tr[data-details-row]'))
  .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent));

/**
 * 裁定 232〔仮番〕⑥: 重量の内訳は品名の下へ。値のある項目は名前も数字も全部出す（裁定 90）。
 * 空の項目は書かない —— 紙の空欄と同じで、架空の 0 や「—」を作らない。
 */
describe('DetailsFace: 品名の下の重量の内訳', () => {
  it('🔴 総重量だけの行は「総重量 100 kg」だけ。空の項目の名前も「—」も出さない', () => {
    render(<DetailsFace total="¥79,000" onConfirm={noop} onBack={noop} items={[
      { productName: '上銅', grossWeight: '100.0kg', netWeight: '100.0kg', unitPrice: '¥580', amount: '¥58,000' },
    ]} />);
    const row = cells()[0];
    expect(row).toHaveLength(5);
    expect(row[1]).toBe('上銅総重量 100.0 kg');
    expect(document.body.textContent).not.toContain('—');
    expect(document.body.textContent).not.toContain('空車重量');
  });

  it('🔴 値のある項目だけを紙の順で「−」でつなぐ（行ごとに違ってよい）', () => {
    render(<DetailsFace total="¥79,000" onConfirm={noop} onBack={noop} items={[
      { productName: '上銅', grossWeight: '120.0kg', emptyWeight: '20.0kg', netWeight: '100.0kg', unitPrice: '¥580', amount: '¥58,000' },
      { productName: '真鍮', grossWeight: '52.0kg', dustDeduction: '2.0kg', weightDeduction: '1.0kg', netWeight: '49.0kg', unitPrice: '¥420', amount: '¥20,580' },
    ]} />);
    const b = screen.getAllByTestId('counter-details-breakdown').map((e) => e.textContent);
    expect(b).toEqual(['総重量 120.0\u2009−\u2009空車重量 20.0 kg', '総重量 52.0\u2009−\u2009ダスト引 2.0\u2009−\u2009重量引 1.0 kg']);
  });

  it('🔴 見出しは 5 列で、値の列と同じ順（正味の見出しが消えると数字の意味が判らない）', () => {
    render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[
      { productName: '上銅', grossWeight: '100.0kg', netWeight: '100.0kg', unitPrice: '¥580', amount: '¥58,000' },
    ]} />);
    const heads = Array.from(document.querySelectorAll('thead th'));
    expect(heads).toHaveLength(5);
    expect(document.querySelectorAll('colgroup col')).toHaveLength(5);
    expect(heads[2]).toBe(screen.getByTestId('counter-details-head-netWeight'));
    expect(heads[3].textContent).toContain('税込');
    expect(heads[4].contains(screen.getByTestId('counter-details-tax-note'))).toBe(true);
  });

  it('内訳の値が 1 つも無い行（金額だけの調整行）は内訳を出さない', () => {
    render(<DetailsFace total="¥-500" onConfirm={noop} onBack={noop} items={[
      { productName: '運賃', amount: '¥-500' },
    ]} />);
    expect(screen.queryByTestId('counter-details-breakdown')).toBeNull();
    expect(cells()[0][1]).toBe('運賃');
  });
});
