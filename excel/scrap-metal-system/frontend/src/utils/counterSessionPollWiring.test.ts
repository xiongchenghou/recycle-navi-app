import { describe, it, expect } from 'vitest';

/**
 * 便3 後半の接線を<b>原文で</b>固定する。
 *
 * <p>間合いの判断は純関数に在って試験もある。だが「そのループをどう書いたか」——
 * 依存配列と、待ちを飛ばす抜け道——は<b>この画面に描画テストが無いので誰も守れない</b>。
 * しかも壊れても例外は出ず、<b>後端を全速力で叩く</b>か<b>画面が古いまま止まる</b>だけ。</p>
 */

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

/**
 * 便3 後半のループ本体。
 *
 * ⚠️ このファイルには `const loop = async` が**2 つ**ある（もう 1 つは
 * 受付を引き取る `/poll` 側）。素朴に最初の 1 つを掴むと**別のループを検査して**
 * 全部緑にも全部赤にもなり得る —— 最初にこれを踏んだ。
 * だから便3 に固有の 1 行（`fetchCurrentCounterSession(sessionId, version)`）から
 * 後ろへ遡って掴む。
 */
const loopBody = (): string => {
  const marker = PAGE.indexOf('fetchCurrentCounterSession(sessionId, version)');
  expect(marker, '便3 の長ポーリングが見つからない').toBeGreaterThan(-1);
  const start = PAGE.lastIndexOf('const loop = async () => {', marker);
  expect(start, 'その要求を包むループが見つからない').toBeGreaterThan(-1);
  const end = PAGE.indexOf('}, [session?.id]);', marker);
  expect(end, 'ループを抱える効果の依存配列が見つからない').toBeGreaterThan(start);
  return PAGE.slice(start, end + 18);
};

/** 陰性対照: 掴んだのが便3 のループであって `/poll` のほうではないこと */
const NOT_THE_POLL_LOOP = 'pollCounterSession';

describe('便3 後半: 長ポーリングの接線', () => {
  it('陽性対照: 便3 のループを掴んでいる（/poll のほうではない）', () => {
    expect(PAGE).toContain('decideCounterSessionPoll');
    expect(PAGE).toContain('fetchCurrentCounterSession(sessionId, version)');
    const body = loopBody();
    expect(body.length).toBeGreaterThan(500);
    // 陰性対照: 受付を引き取る側のループを掴んでいたらこれが出る
    expect(body).not.toContain(NOT_THE_POLL_LOOP);
  });

  /**
   * 🔴 長ポーリングが返る＝内容が変わる＝`displayJson` が動く。
   * それを依存に入れると効果が張り直され、**版を忘れた新しいループが即座に走る** ——
   * 長ポーリングが毎回不成立になり、後端を叩き続ける形にもなる。
   */
  it('🔴 効果の依存は session?.id だけ（displayJson も step も入れない）', () => {
    const body = loopBody();
    const deps = body.slice(body.lastIndexOf('}, ['));
    expect(deps).toContain('session?.id');
    expect(deps).not.toContain('displayJson');
    expect(deps).not.toMatch(/[[,]\s*step\s*[,\]]/);
  });

  /** 段は ref から読む（依存に入れると待っている要求を毎回捨てることになる） */
  it('段は ref から読む', () => {
    expect(loopBody()).toContain('displayHeldRef.current');
    expect(PAGE).toContain('const displayHeldRef = useRef(false);');
  });

  /**
   * 🔴 ループの中で `continue` すると<b>下の待ちを飛ばす</b>。
   * 版を返さない後端（＝前端だけ先に配った便）に当たったとき、
   * 「まだ引き取り前」を全速力で叩き続けることになる。
   */
  it('🔴 ループの中に continue が無い（待ちを飛ばす抜け道を作らない）', () => {
    expect(loopBody()).not.toContain('continue;');
  });

  /** 毎周、必ず間合いの判断を通す */
  it('毎周 decideCounterSessionPoll を通る', () => {
    const body = loopBody();
    expect(body).toContain('decideCounterSessionPoll({ version, failed })');
    // 判断は try/catch の<b>外</b>（失敗した周も待たせる）
    const idx = body.indexOf('decideCounterSessionPoll');
    // 捕捉は引数つき（資格の拒否を見分ける・BOARD #66）でも無しでもよい
    const catchIdx = body.search(/\} catch (\(\w+\) )?\{/);
    expect(catchIdx, '捕捉が見つからない').toBeGreaterThan(-1);
    expect(idx).toBeGreaterThan(catchIdx);
  });

  /** 失敗を数えていること（数えないと `failed` が常に false になる） */
  it('失敗したら failed を立てる', () => {
    expect(loopBody()).toContain('failed = true;');
  });

  /** 巡回の定数は消えている（長ポーリングに置き換わった） */
  it('古い 2 秒巡回の定数は残っていない', () => {
    expect(PAGE).not.toContain('const SERVING_REFRESH_MS');
  });
});
