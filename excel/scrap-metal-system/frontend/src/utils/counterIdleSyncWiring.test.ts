import { describe, it, expect } from 'vitest';

/**
 * 便3 の接線（`CounterTabletPage.tsx` 側）を<b>原文で</b>固定する。
 *
 * <p>いつ送るかの判断は純関数 {@code counterIdleSync.ts} が持ち、そこには試験が在る。
 * だが「その純関数をどう呼んでいるか」——効果の依存配列と、送信中を何で持つか——は
 * <b>この画面に描画テストが無いので誰も守れない</b>。そして壊れても
 * 例外もテスト失敗も出ず、<b>申告が一度も上がらなくなるだけ</b>で気づけない。
 * だから原文で釘を刺す（`slipFormHookOrder.test.ts` と同じ作法）。</p>
 */

// node:fs を使わず Vite の glob で読む（@types/node が無い構成でも typecheck が通る）
const SOURCES = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const src = (rel: string): string => {
  const hit = Object.entries(SOURCES).find(([path]) => path.endsWith(`/${rel}`));
  if (!hit) throw new Error(`原文が見つからない: ${rel}（移動・改名したらこのテストも直す）`);
  return hit[1];
};

const PAGE = src('pages/CounterTabletPage.tsx');

/** 停筆送信の効果の本体（`decideCounterIdleSync` を含む useEffect の `}, [...]);` まで） */
const idleSyncEffect = (): string => {
  const start = PAGE.indexOf('const decision = decideCounterIdleSync({');
  expect(start, '停筆送信の効果が見つからない').toBeGreaterThan(-1);
  const end = PAGE.indexOf(']);', start);
  expect(end, '効果の依存配列が閉じていない').toBeGreaterThan(start);
  return PAGE.slice(start, end + 3);
};

const idleSyncDeps = (): string => {
  const body = idleSyncEffect();
  const i = body.lastIndexOf('}, [');
  return body.slice(i + 3);
};

describe('便3 停筆同期の接線', () => {
  /** 陽性対照 —— 原文が読めていること自体を先に示す（読めていなければ以下は全部無意味） */
  it('原文が読めている', () => {
    expect(PAGE).toContain('saveCounterDeclared');
    expect(PAGE).toContain('decideCounterIdleSync');
    expect(PAGE).toContain('nextLastSent');
    expect(PAGE.length).toBeGreaterThan(10_000);
  });

  /**
   * 🔴 PC が明細を送るたび `setSession((prev) => ({ ...prev, displayJson }))` が
   * <b>新しい物</b>を作る。依存に `session` そのものを置くと効果が 2 秒ごとに走り直し、
   * 1 秒の待ちが<b>永久に満了しない</b>＝申告は一度も上がらない。
   */
  it('依存は session そのものではなく sessionId', () => {
    const deps = idleSyncDeps();
    expect(deps).toContain('sessionId');
    expect(deps).not.toMatch(/(^|[[,\s])session([,\]\s]|$)/);
  });

  /** 内容が変われば送り直す —— 申告の本体を依存に持っていること */
  it('依存に申告の本体が入っている', () => {
    expect(idleSyncDeps()).toContain('declaredJsonNow');
  });

  /**
   * 🔴 送信中かどうかを ref で持つと、値が変わっても効果が走り直さない。
   * ＝「送信中に客がもう一文字打った」分が<b>誰にも送られないまま</b>残る。
   * state なら飛行が終わった瞬間に効果が走り直して送れる。
   */
  it('送信中は state で持ち、効果の依存にも入っている', () => {
    expect(PAGE).toContain('const [declaredInFlight, setDeclaredInFlight] = useState(false)');
    expect(PAGE).not.toContain('declaredInFlightRef');
    expect(idleSyncDeps()).toContain('declaredInFlight');
  });

  /** 受付が変われば控えを捨てる（次の客の 1 文字目から送り直す） */
  it('受付または申告來源が変わったら控えと飛行状態を捨てる', () => {
    expect(PAGE).toContain("const manualRestoreContext = `${session?.id ?? ''}:${display.manualSourceSessionId ?? ''}`");
    expect(PAGE).toMatch(
      /lastSentDeclaredRef\.current = null;\s*setDeclaredInFlight\(false\);\s*setCompanyBlockedDeclared\(null\);\s*setRejectedDeclared\(null\);\s*\}, \[manualRestoreContext\]\)/,
    );
  });

  /** 🔴 会社待ちの 400 で止めた申告の控え（2026-10-10 P0）: 判断へ渡し、成否で更新し、会社が届いたら消す */
  it('会社待ちで止めた申告は判断へ渡し、成否で更新し、PC の会社が届いたら消す', () => {
    const effect = idleSyncEffect();
    expect(effect).toContain('companyBlocked: companyBlockedDeclared');
    expect(effect).toContain('nextCompanyBlockedDeclared(previous, payload, null)');
    expect(effect).toContain('nextCompanyBlockedDeclared(previous, payload, error)');
    expect(idleSyncDeps()).toContain('companyBlockedDeclared');
    expect(PAGE).toMatch(/useEffect\(\(\) => \{ setCompanyBlockedDeclared\(null\); \}, \[pcCompanyId\]\);/);
  });

  /** 🔴 サーバが断った申告の控え（生産 38 分 1,184 回の 404）: 判断へ渡し、成否で更新する。消すのは上の受付変更の試験 */
  it('サーバが断った申告は判断へ渡し、成否で更新する', () => {
    const effect = idleSyncEffect();
    expect(effect).toContain('rejected: rejectedDeclared');
    expect(effect).toContain('nextRejectedDeclared(previous, payload, null)');
    expect(effect).toContain('nextRejectedDeclared(previous, payload, error)');
    expect(idleSyncDeps()).toContain('rejectedDeclared');
  });

  /**
   * 失敗を「送った」と控えると、同じ内容のまま停筆しても `unchanged` で降り、
   * <b>二度と送られない</b>。成否は必ず `nextLastSent` に通す。
   */
  it('成功と失敗の両方を nextLastSent に通す', () => {
    const effect = idleSyncEffect();
    expect(effect).toContain('nextLastSent(lastSentDeclaredRef.current, payload, true)');
    expect(effect).toContain('nextLastSent(lastSentDeclaredRef.current, payload, false)');
  });

  /** 待ち時間は純関数の定数から取る（画面に数字を直書きしない） */
  it('待ち時間は COUNTER_IDLE_SYNC_MS', () => {
    expect(idleSyncEffect()).toContain('COUNTER_IDLE_SYNC_MS');
  });
});
