// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import AccountSelect from './AccountSelect';

/**
 * 科目ピッカーの開く向き。小口現金 V6 では入力条が画面の底に固定されるので、
 * トリガーが画面の下端にある。見積もりの高さが実寸（max-h-[70vh]）より小さいと、
 * 「上へ開く」計算の結果、面板の下が入力条に被って画面外へ出ていた（実ブラウザ 1920×945 で確認）。
 */
const accounts = [{ id: 1, code: 'V01', name: 'ガソリン代', majorCategory: '車両・交通' }];

function openAt(triggerTop: number, triggerBottom: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 945 });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  render(<AccountSelect accounts={accounts} value="" onChange={() => {}} ariaLabel="科目" />);
  const trigger = screen.getByRole('button', { name: '科目' });
  trigger.getBoundingClientRect = () => ({
    top: triggerTop, bottom: triggerBottom, left: 700, right: 1000, width: 300, height: triggerBottom - triggerTop,
    x: 700, y: triggerTop, toJSON: () => ({}),
  });
  fireEvent.click(trigger);
  return screen.getByRole('dialog', { name: '科目' });
}

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('AccountSelect — 開く向き', () => {
  it('画面の底にあるトリガーでは、面板の下端をトリガーの上辺へ貼って上へ開く（被らない・画面外へ出ない）', () => {
    const panel = openAt(870, 920);
    expect(panel.style.bottom).toBe(`${945 - 870 + 4}px`);
    expect(panel.style.top).toBe('');
  });

  it('上に余裕のないトリガー（画面の上のほう）は従来どおり下へ開く', () => {
    const panel = openAt(100, 150);
    expect(panel.style.top).toBe('154px');
    expect(panel.style.bottom).toBe('');
  });
});
