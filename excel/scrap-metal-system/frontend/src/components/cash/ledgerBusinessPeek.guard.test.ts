// 畳んだ一行要約の「新規」は通算はじめて（firstEverCount）でなければならない。
//
// 🔴 2026-09-06、Codex の第三者複核が本番で見つけた: 月表示で「227社・新規227社」と出るが、
// 同じデータの実体は初回 49 件・リピート 280 件だった。原因は firstInRangeCount
// （この期間内で初めて現れた顧客 ＝ 通算では古参かもしれない）を「新規」と名乗らせていたこと。
// 月表示ではほぼ全員がその月の中で初出になるので、総数とほぼ同じ数が出る。
//
// ⚠️ ソースを読んで固定する（描画テストではない）。この 1 行は
// LedgerStatsPanel の中で t() に組み立てて渡すだけなので、値の取り違えは
// 「画面に出た文字列」を見ないと分からず、しかも見ても<b>もっともらしい</b>。

import { describe, it, expect } from 'vitest';
import panelSrc from './LedgerStatsPanel.tsx?raw';
import { jaJP } from '../../i18n/locales/ja-JP';
import { zhCN } from '../../i18n/locales/zh-CN';
import { enUS } from '../../i18n/locales/en-US';
import { buildCustomerMix } from '../../utils/cashLedgerStats';

/** コメント（行コメントとブロックコメント）を落とした、実行されるコードだけ */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('🔴 折り畳み要約の「新規」は通算はじめて', () => {
  const code = codeOnly(panelSrc);
  const peek = code.slice(code.indexOf("t('ledger.stats.peekBusiness'"), code.indexOf("t('ledger.stats.peekBusiness'") + 260);

  it('fresh に firstEverCount を渡す', () => {
    expect(peek).toContain('fresh: customerMix.firstEverCount');
  });

  it('fresh に firstInRangeCount を渡さない（期間内初出は「新規」ではない）', () => {
    expect(peek).not.toContain('fresh: customerMix.firstInRangeCount');
    expect(peek.replace(/fresh: customerMix\.firstEverCount/, '')).not.toContain('firstInRangeCount');
  });
});

describe('🔴 単位を取り違えない — firstEverCount は件数であって社数ではない', () => {
  // 展開したときの内訳は元から正しい: firstEver は件、firstInRange は社。
  // 畳んだ一行もその区別に従う。
  it('日本語: {fresh} には件の単位が付く（社ではない）', () => {
    const s = jaJP['ledger.stats.peekBusiness'];
    expect(s).toMatch(/\{fresh\}件/);
    expect(s).not.toMatch(/\{fresh\}社/);
    expect(s).toMatch(/\{total\}社/);
  });

  it('中国語: {fresh} には笔の単位が付く（家ではない）', () => {
    const s = zhCN['ledger.stats.peekBusiness'];
    expect(s).toMatch(/\{fresh\} ?笔/);
    expect(s).not.toMatch(/\{fresh\} ?家/);
    expect(s).toMatch(/\{total\} ?家/);
  });

  it('英語は単位語を持たない（数字だけ）ので触らない', () => {
    expect(enUS['ledger.stats.peekBusiness']).toContain('{fresh}');
  });
});

describe('実データの形で「新規」と「期間内初出」が別物であることを示す', () => {
  // 本番で起きていた形を最小で再現: 3 人の顧客がこの期間に現れるが、
  // 通算はじめて（first_visit）は 1 人だけ。
  const entries = [
    { customerName: '古参A', customerSeq: 12, amount: 1000 },
    { customerName: '古参A', customerSeq: 13, amount: 1000 },
    { customerName: '古参B', customerSeq: 40, amount: 2000 },
    { customerName: '新顔C', customerSeq: 1, customerFirstVisit: true, amount: 500 },
  ];

  it('firstInRange は 3（この期間に初めて現れた顧客の数）', () => {
    expect(buildCustomerMix(entries).firstInRangeCount).toBe(3);
  });

  it('firstEver は 1（本当に初めて取引した件数）— ここを取り違えると 3 倍に見える', () => {
    const mix = buildCustomerMix(entries);
    expect(mix.firstEverCount).toBe(1);
    expect(mix.repeatCount).toBe(3);
  });
});
