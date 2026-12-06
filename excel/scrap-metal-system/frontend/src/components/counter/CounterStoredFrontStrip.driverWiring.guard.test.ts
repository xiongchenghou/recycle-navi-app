import { describe, expect, it } from 'vitest';
import SlipFormSource from '../SlipForm.tsx?raw';

const code = SlipFormSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('法人の司機直接署名: PC の接線（Q-21 (d)）', () => {
  it('母数: SlipForm の本文を読めている（空振りで以下が空転しない）', () => {
    expect(code.length).toBeGreaterThan(100_000);
    expect(code).toContain('setStoredFront(');
  });
  it('法人で司機を選んで渡したときだけ、司機の contactId つきで旧写しの帯を開く', () => {
    expect(code).toMatch(/customer\.corporate&&contact\?\.id\)\s*\{[^}]*setStoredFront\(\{context:\{[^}]*contactId:contact\.id/);
  });
  it('個人の枝は法人を開かない（従来どおり）', () => {
    expect(code).toContain("tab.slipType!=='SALE'&&!customer.corporate){");
  });
});
