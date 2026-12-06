/**
 * 🔴 <b>PC の「取消」が iPad に届く配線を固定する</b>（裁定 4-3 / 62-5a・2026-09-16）。
 *
 * <h2>何が起きていたか</h2>
 *
 * <p>2026-09-16 まで、PC が「取消」を押しても iPad は<b>どの段でも一切反応しなかった</b>。
 * 後端は {@code status='CANCELLED'} を正しく書き、PC の受付条も正しく変わる。
 * だが iPad 側には<b>その語を読む消費者が 1 人も居なかった</b> ——
 * {@code CounterTabletPage} は {@code session.status} を一度も参照せず、
 * {@code CANCELLED} という語が画面側のどのファイルにも無かった。
 * 「作った層の隣へ渡す 1 ホップが落ちる」型で、例外もテスト失敗も出ない。</p>
 *
 * <p>しかも、その穴を隠していたのは<b>嘘の但し書き</b>だった:</p>
 *
 * <pre>if (!fresh) return;   // 取消・期限切れは長ポーリング側が拾う</pre>
 *
 * <p>同じ関数の 15 行上に「長ポーリングは受付を引き取った時点で止まる」と書いてあり、
 * <b>自分で自分を否定していた</b>。読む人は但し書きを信じるので誰も気づかない。</p>
 *
 * <h2>なぜ描画テストではなくソースを読むのか</h2>
 *
 * <p>この頁には描画テストが無く（{@code CounterTabletPage} は資格・長ポーリング・
 * canvas を抱えている）、壊れ方が「呼んでいない」なので<b>状態の断言では見えない</b>。
 * 同じ理由で {@code idDocumentAppliedFields.guard.test.ts} もソースを読んでいる。</p>
 *
 * <p>⚠️ この試験を消さないこと。消すと、次に誰かが「署名中は再描画したくない」と考えて
 * 効果ごと止め、取消がまた永久に届かなくなる。</p>
 */
import { describe, expect, it } from 'vitest';

const files = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

function source(suffix: string): string {
  const key = Object.keys(files).find((k) => k.endsWith(suffix));
  if (!key) throw new Error(`ソースが見つからない: ${suffix}（走査 ${Object.keys(files).length} 件）`);
  return files[key]!;
}

/** ⚠️ コメントを外してから見る。この repo は注意書きに禁止形そのものを書く */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('PC の取消が iPad へ届く（裁定 4-3）', () => {
  it('⚠️ 走査対象が実在している（恒真テストにしない）', () => {
    expect(Object.keys(files).length).toBeGreaterThan(100);
    expect(code(source('pages/CounterTabletPage.tsx')).length).toBeGreaterThan(5000);
    expect(code(source('api/counterAgent.ts')).length).toBeGreaterThan(1000);
  });

  it('🔴 読み直しは「いま持っている受付の id」を渡す（渡さないと後端は答えようがない）', () => {
    const body = code(source('pages/CounterTabletPage.tsx'));
    expect(body).toContain('fetchCurrentCounterSession(');           // 陽性対照
    /* 便3 後半（2026-09-20）で呼び方が変わった: 巡回 → 長ポーリングになり、
       第 2 引数に版を渡すようになった。**守っている中身は同じ** ——
       「いま持っている受付の id を必ず渡す」。 */
    expect(body).toMatch(/fetchCurrentCounterSession\(\s*sessionId\s*,/);
    expect(body).toMatch(/const sessionId = session\.id;/);   // その id の出どころ
    // 引数なしで呼ぶ形が復活したら赤にする
    expect(body).not.toMatch(/fetchCurrentCounterSession\(\s*\)/);
  });

  it('🔴 終わっていたら画面を片付ける —— CANCELLED は名乗る、それ以外は黙って待機へ', () => {
    const body = code(source('pages/CounterTabletPage.tsx'));
    expect(body).toContain('if (ended)');
    expect(body).toMatch(/ended === 'CANCELLED'/);
    expect(body).toContain('setJustCancelled(true)');
    expect(body).toContain('setSession(null)');
  });

  it('🔴 署名の頁でもポーリングを止めない（止めると署名中の取消が永久に届かない）', () => {
    const body = code(source('pages/CounterTabletPage.tsx'));
    // 効果そのものを step で早退させる形を名指しで禁じる
    expect(body).not.toMatch(/if\s*\(\s*!session\s*\|\|\s*step === 'SIGNATURE'\s*\)\s*return;/);
    /* 🔴 便3 後半で長ポーリングになったので、署名中に<b>ループごと降りる</b>形も禁じる ——
       降りると署名の間に来た取消を拾えず、裁定 4-3 がまた死ぬ。 */
    expect(body).not.toMatch(/stepRef\.current === 'SIGNATURE'\s*\)\s*return;/);
    // 代わりに「内容の当て込みだけ」を飛ばしていること（待ちは続ける）
    // 明示的な顧客訂正は署名を無効化して PROFILE に戻す。それ以外の署名中は内容を当てない。
    expect(body).toMatch(/if \(safeFresh\.displayJson !== lastDisplayJson \|\| safeFresh\.testMode !== lastTestMode\) \{\s*if \(!displayHeldRef\.current \|\| newChoice\) \{/);
    /* 🔴 当てなかった写しは捨てずに預ける（大王 2026-10-10「25秒左右等待」）。版はもう進んでいるので、
       捨てると署名を終えても次の長ポーリングが期限まで返らない。預けた写しは署名の頁を離れた瞬間に当てる */
    expect(body).toMatch(/\} else \{\s*heldDisplayRef\.current = \{ sessionId: fresh\.id, displayJson: safeFresh\.displayJson, testMode: safeFresh\.testMode \};/);
  });

  it('🔴 API は ended を返す形のまま（session だけに戻したら赤）', () => {
    const body = code(source('api/counterAgent.ts'));
    expect(body).toContain('ended');
    expect(body).toMatch(/knownSessionId/);
    /* 便3 後半で本文の組み立てが「三項演算子で 1 個」から
       「必要な鍵だけ足す」へ変わった。守る中身は同じ —— 受付の id が
       `sessionId` という鍵で載ること。 */
    expect(body).toMatch(/body\.sessionId = knownSessionId/);
  });

  it('取消の面が三語とも在る（客の前で鍵名が出ない）', () => {
    for (const loc of ['i18n/locales/ja-JP.ts', 'i18n/locales/zh-CN.ts', 'i18n/locales/en-US.ts']) {
      const body = source(loc);
      expect(body, `${loc} に counter.cancelled.title が無い`).toContain('counter.cancelled.title');
      expect(body, `${loc} に counter.cancelled.body が無い`).toContain('counter.cancelled.body');
    }
    // 裁定 4-3 の文言そのもの
    expect(source('i18n/locales/ja-JP.ts')).toContain('係員が取り消しました');
  });

  it('陰性対照: 実在しない語は拾わない（grep が効いている証拠）', () => {
    const body = code(source('pages/CounterTabletPage.tsx'));
    expect(body).not.toContain('zzz_never_exists_v99');
  });
});
