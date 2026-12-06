import { describe, expect, it } from 'vitest';
import type { DiscoverReport } from '../discover/mdns';
import { explainSearch } from './explain';

function report(over: Partial<DiscoverReport> = {}): DiscoverReport {
  return {
    machines: [],
    waitedMs: 3000,
    queriesSent: 3,
    boundPort: 5353,
    usedUnicastFallback: false,
    packetsReceived: 4,
    recordsDecoded: 31,
    decodeFailures: 0,
    ...over,
  };
}

/**
 * 🔴 0 件の見せ方。**「0 件でした」だけを見せると、現場は次の一手を選べない。**
 * 0 件には少なくとも 4 通りの意味があり、件数では区別が付かない
 * （網に無い / firewall / 口を掴めない / 1 通も投げていない）。
 */
describe('explaining what the search actually did', () => {
  it('always says how long, how many queries, and from which port', () => {
    const lines = explainSearch(report()).join('\n');
    expect(lines).toContain('3 秒間');
    expect(lines).toContain('3 回問い合わせ');
    expect(lines).toContain('ポート 5353');
  });

  it('stays short when machines were found (no troubleshooting noise)', () => {
    const found = explainSearch(report({ machines: [{ key: 'k', label: 'L', services: [] }] }));
    expect(found).toHaveLength(2);
  });

  /** 口を 1 つも開けていない ＝ 探索は事実上「動いていない」。0 件は無意味。 */
  it('says the search did not actually run when no port could be opened', () => {
    const lines = explainSearch(report({ machines: [], packetsReceived: 0, queriesSent: 0 })).join('\n');
    // boundPort を消した版
    const dead = { ...report(), machines: [], packetsReceived: 0, queriesSent: 0 } as DiscoverReport;
    delete (dead as { boundPort?: number }).boundPort;
    const deadLines = explainSearch(dead).join('\n');

    expect(deadLines).toContain('動いていません');
    expect(deadLines).toContain('管理者として実行');
    expect(deadLines).toContain('0 件は「複合機が無い」という意味ではありません');
    expect(lines).not.toBe(deadLines); // 口が開けた場合とは別の案内になる
  });

  it('says the search did not actually run when no query went out', () => {
    const lines = explainSearch(report({ queriesSent: 0, packetsReceived: 0 })).join('\n');
    expect(lines).toContain('1 通も送れませんでした');
  });

  /** 投げたのに誰も答えない ＝ 別ネットワーク / firewall / 非対応 の 3 択。 */
  it('offers the three real causes and an escape hatch when nothing answered', () => {
    const lines = explainSearch(report({ packetsReceived: 0, recordsDecoded: 0 })).join('\n');
    expect(lines).toContain('別のネットワーク');
    expect(lines).toContain('UDP 5353');
    // 🔴 出口を必ず示す: IP が分かれば探索を飛ばせる
    expect(lines).toContain('npm run probe -- --scanner');
  });

  /** 応答は在るのに機器が無い ＝ 網は生きている。案内が変わらないと誤診させる。 */
  it('distinguishes "the network answered but no scanner" from silence', () => {
    const lines = explainSearch(report({ packetsReceived: 6 })).join('\n');
    expect(lines).toContain('応答はありました');
    expect(lines).toContain('AirPrint / eSCL');
    expect(lines).not.toContain('UDP 5353'); // 沈黙のときの案内を出さない
  });

  it('names the fallback path so a stuck 5353 is visible', () => {
    const lines = explainSearch(report({ usedUnicastFallback: true, boundPort: 52564 })).join('\n');
    expect(lines).toContain('5353 は他のソフトが使用中');
  });

  it('surfaces unreadable responses instead of hiding them', () => {
    const lines = explainSearch(report({ decodeFailures: 2 })).join('\n');
    expect(lines).toContain('読めなかった応答 2 件');
  });
});
