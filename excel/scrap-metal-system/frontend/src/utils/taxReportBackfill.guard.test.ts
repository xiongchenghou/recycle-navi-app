import { describe, it, expect } from 'vitest';
import pageSrc from '../pages/TaxReportPage.tsx?raw';

/**
 * 補完ボタンは「月エポック契約」の外に居てはいけない。
 *
 * <p>このページの非同期は全部 monthEpochRef で守られている（旧月のレスポンスを捨てる）。
 * 補完だけがその外に居ると、7月の dryRun が飛んでいる間に6月へ切り替えたとき
 * 「2026年6月」の見出しで7月の5行が開き、実行は<b>今の年月</b>で飛ぶ —
 * 誰も一行も見ていない6月の眠っている売鉄がまとめて売掛金台帳に載る。
 * 本番には AR チェーン投入前の売鉄が 619 枚、各月に散らばっている。</p>
 *
 * <p>jsdom を持たないため描画して検証できない。契約がソースから消えていないことを固定する。</p>
 */

/** `const <name> = useCallback(` から、その useCallback を閉じる `}, [` までを切り出す */
function callbackBody(src: string, name: string): string {
  const start = src.indexOf(`const ${name} = useCallback(`);
  expect(start, `${name} が見つからない`).toBeGreaterThan(-1);
  const end = src.indexOf('\n  }, [', start);
  expect(end, `${name} の終端が見つからない`).toBeGreaterThan(start);
  return src.slice(start, end);
}

describe('派生出荷の補完は月エポック契約の内側に居る', () => {
  it('openBackfillPreview は await 前にエポックを捕まえ、陳腐化した応答を捨てる', () => {
    const body = callbackBody(pageSrc, 'openBackfillPreview');
    expect(body).toContain('monthEpochRef.current.current()');
    expect(body).toContain('monthEpochRef.current.isCurrent(');
  });

  it('executeBackfill も実行前後でエポックを確認する', () => {
    const body = callbackBody(pageSrc, 'executeBackfill');
    expect(body).toContain('monthEpochRef.current.isCurrent(');
  });

  it('executeBackfill は確認済み slipId 集合を後端へ渡す（集合が変わっていれば 409 で止まる）', () => {
    const body = callbackBody(pageSrc, 'executeBackfill');
    expect(body).toContain('confirmedSlipIds(');
  });

  it('年月切替の useEffect は開いている補完ダイアログも捨てる', () => {
    const start = pageSrc.indexOf('monthEpochRef.current.next()');
    expect(start).toBeGreaterThan(-1);
    const end = pageSrc.indexOf('\n  }, [refreshStatus, isAdmin]);', start);
    expect(end).toBeGreaterThan(start);
    expect(pageSrc.slice(start, end)).toContain('setBackfillPreview(null)');
  });
});

describe('補完の件数表示は後端の count を通す（作廃済みを成功に混ぜない）', () => {
  it('トースト文言はページに直書きせず backfillDoneMessage を使う', () => {
    const body = callbackBody(pageSrc, 'executeBackfill');
    expect(body).toContain('backfillDoneMessage(');
    expect(body).not.toContain('補完しました');
  });

  it('dryRun の出し分けも backfillPreviewOutcome を使う', () => {
    const body = callbackBody(pageSrc, 'openBackfillPreview');
    expect(body).toContain('backfillPreviewOutcome(');
  });

  it('補完直後の再検査は in-flight の預検に飲まれない（強制再実行）', () => {
    const body = callbackBody(pageSrc, 'executeBackfill');
    expect(body).toContain('runPreflight(true)');
  });
});

describe('金額は null 安全に描画する', () => {
  it('補完一覧の金額は toLocaleString 直呼びではなく formatYen を通す', () => {
    // slips.total_amount は NULL 可 — 直呼びは確認ダイアログを丸ごと落とす
    expect(pageSrc).not.toContain('r.totalAmount.toLocaleString()');
    expect(pageSrc).not.toContain('backfillPreview.totalAmount.toLocaleString()');
  });
});
