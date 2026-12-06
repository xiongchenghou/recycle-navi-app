import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import badgeSrc from '../components/customer/InvoiceRegistrationBadge.tsx?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 伝票入力画面への「インボイス登録番号の小札」の<b>結線</b>の守衛。
 *
 * <p>読み取り失敗・再試行・別顧客の遅い応答は実描画テストで守る。
 * ここでは<b>結線の境界</b>を補助的に固定する。見るのは 4 つ:</p>
 * <ol>
 *   <li>札は <b>`&lt;label&gt;` の外</b>。中へ戻すと、この label は `htmlFor` を持たないので
 *       HTML 仕様が「最初の labelable な子孫」を拾い、<b>見出しの文字を押しただけで
 *       国税庁の画面が開く</b></li>
 *   <li>判断は純関数 `resolveInvoiceBadge` が持ち、JSX に条件を書き戻していない
 *       （`reg || '登録なし'` の 1 本潰しが今回直した欠陥そのもの）</li>
 *   <li>取得中かどうかを実際に渡している（渡し忘れると `undefined` が全部
 *       「未取得」に落ち、顧客を選ぶたび一瞬そう見える）</li>
 *   <li>保存・印刷の経路には 1 文字も混ぜない（金と紙の道を太らせない）</li>
 * </ol>
 *
 * <p>⚠️ この手の守衛は「材料が空」「コメント除去がコードを食う」で静かに空転する。
 * `sourceMaterialProblems` を先に通し、肯定の断言も置く。</p>
 */

const code = codeOnly(slipFormSrc);

/**
 * 2 つの標識に挟まれた区間だけを切り出す。⚠️ 標識にコメントを使わない（`codeOnly` 後を見るため）
 *
 * <p>🔴 終わりを省くと「この component の階層に在る useCallback の閉じ」で止まる（2026-09-16）。
 * 依存配列の中身を一字一句の標識にしていたので、依存を 1 つ足しただけで
 * <b>「守った」でも「破られた」でもなく「終了の標識が見つからない」で落ちて</b>いた。
 * 直す人は中身ではなく標識を直すことになり、守りの意味が毎回薄れる。
 * 兄弟の `idDocumentSlipWiring.guard.test.ts` も同じ形にしてある。</p>
 */
function slice(start: string, end?: string): string {
  const i = code.indexOf(start);
  if (i < 0) throw new Error(`開始の標識が見つからない： ${start}`);
  if (end) {
    const j = code.indexOf(end, i);
    if (j < 0) throw new Error(`終了の標識が見つからない： ${end}`);
    return code.slice(i, j + end.length);
  }
  const from = code.indexOf('\n', i);
  const m = /\n {2}\}, \[[^\]]*\]\);/.exec(code.slice(from));
  if (!m) throw new Error(`useCallback の閉じが見つからない（開始： ${start}）`);
  return code.slice(i, from + m.index + m[0].length);
}

/** 顧客名のラベル行の `<label>` の中だけ */
const labelSlice = () => slice('<label className="flex shrink-0 items-center gap-1.5">', '</label>');
const registrationEffectSlice = () => slice('const [invoiceRegAttempt, setInvoiceRegAttempt]', 'const [invoicePickerOpen, setInvoicePickerOpen]');

describe('前提: 材料と切り出しが壊れていない', () => {
  it.each([
    ['SlipForm.tsx', slipFormSrc],
    ['InvoiceRegistrationBadge.tsx', badgeSrc],
  ])('%s が読めていて、除去でコードが消えていない', (name, src) => {
    expect(sourceMaterialProblems(name, src)).toEqual([]);
  });

  it('肯定の断言: 結線そのものが実在する（否定断言が空転していない）', () => {
    expect(code).toContain('InvoiceRegistrationBadge');
    expect(code).toContain('resolveInvoiceBadge');
    expect(code).toContain('InvoiceRegistrationPicker');
  });

  it('切り出しが本当に狙いの区間を掴んでいる', () => {
    // 中身に固有の目印が入っていることまで見る。空の区間に否定断言を当てないため
    expect(labelSlice()).toContain("t('slip.customer.name')");
  });
});

describe('小札の結線', () => {
  it('札は `<label>` の外に居る（見出しを押しても国税庁の画面が開かない）', () => {
    expect(labelSlice()).not.toContain('InvoiceRegistrationBadge');
    // 免許証の札も同じ理由で外。片方だけ中へ戻る事故を防ぐため一緒に見る
    expect(labelSlice()).not.toContain('IdDocumentBadge');
  });

  it('判断は純関数に預けてある（JSX へ条件を書き戻していない）', () => {
    // 今回直した欠陥の形そのもの。`||` 1 本で「未取得」と「なし」を潰していた
    expect(code).not.toContain("customerInvoiceRegistration || t(");
    expect(code).not.toContain('customerInvoiceRegistration ||');
    // `resolveInvoiceBadge` に渡すのが唯一の読み口
    expect(code).toContain('registration: tab.customerInvoiceRegistration,');
  });

  it('取得中かどうかを実際に渡している（渡し忘れの空振りを防ぐ）', () => {
    expect(code).toContain('setInvoiceRegLoading(true);');
    expect(code).toContain('setInvoiceRegLoading(false)');
    expect(code).toContain('loading: invoiceRegLoading,');
  });

  it('現在の取得は finally で降ろし、古い顧客の終了では新しい取得を降ろさない', () => {
    const effect = registrationEffectSlice();
    expect(effect).toContain('customerApi.getById(tabCustomerId)');
    expect(effect).toMatch(/\.finally\(\(\)\s*=>\s*\{\s*if\s*\(alive\)\s*setInvoiceRegLoading\(false\)/);
    expect(effect).toContain('return () => { alive = false; }');
  });

  /**
   * 「未取得」は行き止まりにしない。失敗すると控えは undefined のままで効果の依存が
   * 動かず二度と走らないので、押されたときに引き直す道を残しておく。
   */
  it('未取得のまま行き止まりにしない（押したら引き直す）', () => {
    expect(code).toContain('setInvoiceRegAttempt(n => n + 1);');
    // 数えが効果の依存に入っていないと、進めても引き直されない（黙って空振りする形）
    const effect = registrationEffectSlice();
    const deps = effect.match(/\},\s*\[([^\]]+)\]\);/);
    expect(deps, '登録番号取得 effect の依存配列が実在する').not.toBeNull();
    expect(deps![1].split(',').map(name => name.trim())).toContain('invoiceRegAttempt');
    // 引けている顧客で無駄に引き直さない（条件つきであること）
    expect(code).toContain('if (tab.customerInvoiceRegistration === undefined) setInvoiceRegAttempt');
  });

  it('保存・印刷の経路には混ぜていない', () => {
    const performSave = slice('const performSave = useCallback((): Promise<boolean> => {');
    const handlePrint = slice('const handlePrint = useCallback(async () => {');
    for (const s of [performSave, handlePrint]) {
      expect(s).not.toContain('InvoiceRegistrationBadge');
      expect(s).not.toContain('resolveInvoiceBadge');
      expect(s).not.toContain('invoiceRegLoading');
    }
  });
});

describe('行の高さを増やさない（PC の「1画面に収まる」契約）', () => {
  it('小札は `max-md:` でだけ的を広げる（PC に宣言を出さない）', () => {
    const badge = codeOnly(badgeSrc);
    expect(badge).toContain('max-md:min-h-touch');
    expect(badge).not.toContain('md:min-h-0');
    expect(badge).not.toContain('md:min-w-0');
  });

  it('ラベル行は折り返さない（2 段になれば契約が壊れる）', () => {
    const row = slice('<div className="entry-form__identity-actions flex items-center gap-1.5 mb-1.5">', '</div>');
    expect(row).not.toContain('flex-wrap');
  });

  it('請求書番号のチップ罗列は客名の行から撤去済み（大王 2026-10-08 ②）', () => {
    expect(labelSlice()).not.toContain('customerInvoices');
    expect(labelSlice()).not.toContain('min-w-0 truncate');
  });

  /**
   * ⚠️ 実測で捕まえた落とし穴。`<label>` に `min-w-0` を足すと、縮めてよい物が
   * チップだけでなく<b>見出しの「顧客名」まで</b>になり、幅 14.8px・3 行の縦書きに
   * 潰れて行が 18 → 45px へ育つ（1280px の実ブラウザで計測）。
   * `shrink-0` で見出しとアイコンを固定して初めて、チップだけが溢れを吸う。
   */
  it('見出しとアイコンは絶対に縮まない（縦書きに潰れて行が育つのを防ぐ）', () => {
    const label = labelSlice();
    expect(label).toContain('slip-field-label shrink-0 whitespace-nowrap');
    expect(label).toContain('slip-icon-badge slip-icon-badge-purple shrink-0');
    // 🔴 2026-10-14〜 label 自身も縮めない（shrink-0）。販売の確認小札（#834）が後ろに並ぶと、1366 幅で label が 0 幅へ潰れ
    //    「顧客名」が消えた（A 実測）。縮んでよいのは行の後ろの確認小札の文字だけ（CounterIpadConfirmBar の min-w-0 truncate）
    expect(label).not.toMatch(/min-w-0/);
  });

  it('🔴 発票の小札は右端へ寄せない（ml-auto 無し）—— 顧客名の見出しのすぐ後ろ、入力欄の右端より内側（大王 2026-10-10）', () => {
    const row = slice('<div className="entry-form__identity-actions flex items-center gap-1.5 mb-1.5">', '</div>');
    const badge = row.slice(row.indexOf('<InvoiceRegistrationBadge'));
    expect(badge.length).toBeGreaterThan(0);
    const closeAt = badge.indexOf('/>');
    expect(closeAt).toBeGreaterThan(0);
    expect(badge.slice(0, closeAt)).not.toMatch(/className="[^"]*\bml-auto\b/);
  });
});
