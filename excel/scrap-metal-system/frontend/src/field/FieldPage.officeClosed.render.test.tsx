// @vitest-environment jsdom
//
// 内場の「この来場を終わらせる」（#1078）と管理者の削除は、平板で別の言葉を出す（A 査読 issuecomment-6387623336）。
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FieldPortEvent } from './fieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

function mount() {
  const port = createFakeFieldPort('input');
  let fire: ((e: FieldPortEvent) => void) | null = null;
  const sub = port.subscribe;
  port.subscribe = (l, o) => { fire = l; return sub(l, o); };
  render(<FieldPage port={port} initialLang="ja" />);
  return (e: FieldPortEvent) => act(() => { fire!(e); });
}

describe('内場から消えた来場の知らせ', () => {
  it('🔴 office:true（内場が終わらせた）は「内場で 56 を閉じました」で、削除とは言わない', async () => {
    const fire = mount();
    await screen.findByTestId('field-status-line');
    fire({ kind: 'deleted', workId: 'w56', vehicleNo: '56', office: true });
    expect(document.body.textContent).toContain('内場で 56 を閉じました');
    expect(document.body.textContent).not.toContain('内場で削除されました');
  });

  it('office が無ければ管理者の削除として「内場で削除されました」', async () => {
    const fire = mount();
    await screen.findByTestId('field-status-line');
    fire({ kind: 'deleted', workId: 'w56', vehicleNo: '56' });
    expect(document.body.textContent).toContain('内場で削除されました');
    expect(document.body.textContent).not.toContain('を閉じました');
  });
});
