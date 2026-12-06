import { describe, it, expect } from 'vitest';
import customerManagementSrc from './CustomerManagement.tsx?raw';
import { codeOnly, sourceMaterialProblems } from '../utils/testing/sourceGuards';

/**
 * 顧客管理ページの「登録番号（インボイス）」の入口を字面で固定する守衛。
 *
 * <p>この画面は 2,300 行あり jsdom で丸ごと描くのが重い。見たいのは
 * <b>フォームの往復（初期値・取り込み・payload の並び）と一覧の列定義</b>という
 * 純関数では踏めない形の話なので、`?raw` で原文を見る
 * （手本は `customerKanaWrite.guard.test.ts`）。</p>
 *
 * <p>⚠️ payload 内の位置に断言があるのは、`customerKanaWrite.guard.test.ts` が
 * 「`const payload = {` から 500 文字以内に `nameKana:` がある」を見ているため。
 * `invoiceRegistration:` を `nameKana:` より前に置くと、あちらが押し出されて落ちる。</p>
 */

const code = codeOnly(customerManagementSrc);

/**
 * 「編集モーダルの Escape が picker を見て黙るか」を原文から判定する。
 *
 * <p>本番の断言と陽性対照が<b>同じ関数</b>を通ることが要点。走査を対照側へ書き写すと、
 * 対照だけが正しくて本番の切り出しが空振りしている状態を見逃す。</p>
 */
function escapeGuardPresent(src: string): boolean {
  const at = src.indexOf('{showModal && (');
  if (at < 0) return false;
  const overlay = src.slice(at, at + 700);
  if (!overlay.includes('onKeyDown')) return false;
  const escAt = overlay.indexOf("e.key === 'Escape'");
  if (escAt < 0) return false;
  // ⚠️ 2026-09-03 に判定材料を変えた。以前は `!invoicePickerOpen` を直に探していたが、
  //     宿主へ層ごとの早退条件を並べる方式は**子部品が自分で足した層に届かない**ため
  //     禁じ手になった（layerStack の契約）。いまは帳簿の最前面だけを見る形が正。
  //     picker が帳簿へ載っていることは下の別の例で併せて確かめる（片方だけでは守れない）。
  return overlay.slice(escAt, escAt + 160).includes("topLayer() === 'customers:edit'");
}

describe('前提: 材料とコメント除去が壊れていない', () => {
  it('CustomerManagement.tsx が読めていて、除去でコードが消えていない', () => {
    expect(sourceMaterialProblems('CustomerManagement.tsx', customerManagementSrc)).toEqual([]);
  });

  it('狙いの構造が実在する（断言が空振りしていない）', () => {
    expect(code).toContain('const payload = {');
    expect(code).toContain('const COLUMNS: ColumnDef[] = [');
    expect(code).toContain('const handleEdit = (customer: Customer) => {');
  });
});

describe('フォームが登録番号を往復させる', () => {
  it('formData の初期値に invoiceRegistration がある', () => {
    // useState の初期値。ここに無いと「新規登録で打った番号が state に入らない」
    const at = code.indexOf('const [formData, setFormData] = useState({');
    expect(at).toBeGreaterThan(0);
    expect(code.slice(at, at + 1200)).toContain('invoiceRegistration:');
  });

  it('handleNew が invoiceRegistration を空に戻す', () => {
    // 戻さないと、前に編集した客の番号が新規登録フォームへ残る
    const at = code.indexOf('const handleNew = () => {');
    expect(at).toBeGreaterThan(0);
    expect(code.slice(at, at + 900)).toContain("invoiceRegistration: ''");
  });

  it('handleEdit が既存の invoiceRegistration を取り込む', () => {
    const at = code.indexOf('const handleEdit = (customer: Customer) => {');
    expect(at).toBeGreaterThan(0);
    expect(code.slice(at, at + 1400)).toContain('invoiceRegistration: customer.invoiceRegistration');
  });

  it('保存前に正規化と検証を通す（後端の 400 を踏ませない）', () => {
    const at = code.indexOf('const handleSave = async () => {');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, code.indexOf('const payload = {', at));
    expect(block).toContain('normalizeInvoiceRegistration(');
    expect(block).toContain('validateInvoiceRegistration(');
  });

  it('payload の invoiceRegistration は nameKana より後ろ', () => {
    // ⚠️ 前に置くと customerKanaWrite.guard.test.ts の「500 文字以内に nameKana」が落ちる
    const at = code.indexOf('const payload = {');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, at + 900);
    const kanaAt = block.indexOf('nameKana:');
    const invAt = block.indexOf('invoiceRegistration:');
    expect(kanaAt).toBeGreaterThan(-1);
    expect(invAt).toBeGreaterThan(-1);
    expect(invAt).toBeGreaterThan(kanaAt);
  });
});

describe('一覧に登録番号の列がある', () => {
  it('COLUMNS に invoiceRegistration が居て、region の後ろ', () => {
    const at = code.indexOf('const COLUMNS: ColumnDef[] = [');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, code.indexOf('];', at));
    const regionAt = block.indexOf("id: 'region'");
    const invAt = block.indexOf("id: 'invoiceRegistration'");
    expect(regionAt).toBeGreaterThan(-1);
    expect(invAt).toBeGreaterThan(regionAt);
    expect(block.slice(invAt, invAt + 120)).toContain("width: 'w-40'");
  });


  it('セルが描かれている（列定義だけ足して中身が空、を防ぐ）', () => {
    expect(code).toContain("col.id === 'invoiceRegistration'");
  });

  it('列順の復元は mergeColumnOrder を使う', () => {
    // 旧 loadColumnOrder は「保存済みに無い列を先頭へ足す」実装で、
    // 新しい列が既存利用者の画面で一番左に出ていた
    const at = code.indexOf('function loadColumnOrder()');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, at + 700);
    expect(block).toContain('mergeColumnOrder(');
    expect(block).not.toContain('...missing,');
  });
});

describe('国税庁で探す入口がある', () => {
  it('picker を描いていて、編集モーダルの外側の兄弟として置いている', () => {
    // 内側に置くと、モーダル overlay の onKeyDown が picker の Escape も拾い、
    // 番号を探すのをやめただけでフォームごと閉じる
    expect(code).toContain('InvoiceRegistrationPicker');
    const modalAt = code.indexOf('{showModal && (');
    const pickerAt = code.indexOf('<InvoiceRegistrationPicker');
    expect(modalAt).toBeGreaterThan(0);
    expect(pickerAt).toBeGreaterThan(modalAt);
    // モーダルの閉じ括弧より後ろ＝兄弟
    const modalEnd = code.indexOf('\n      )}', modalAt);
    expect(modalEnd).toBeGreaterThan(modalAt);
    expect(pickerAt).toBeGreaterThan(modalEnd);
  });

  // ⚠️ 「入口のあたり 1,400 文字のどこかに max-md:min-h-touch がある」では守れない。
  //    ボタンだけが持っていて入力欄が持っていなくても緑になる（実際 2026-09-03 に
  //    入力欄がこの寸法を落としたまま通っていた）。押せる要素を**1つずつ**見る。
  //    origin/main の 6dea0646 が直したのも同型 —— 走査が押せる行の中の本物の
  //    ボタンを飛ばしていた、という「窓が広すぎる」欠陥。
  it('押せる入口が手機で 48px 以上（入力欄とボタンを別々に見る）', () => {
    const inputAt = code.indexOf('<input id="customer-management-invoice"');
    expect(inputAt).toBeGreaterThan(0);
    const inputTag = code.slice(inputAt, code.indexOf('/>', inputAt));
    expect(inputTag, '登録番号の入力欄').toContain('max-md:min-h-touch');
    expect(inputTag, '登録番号の入力欄').not.toContain('md:min-h-0');

    const btnAt = code.indexOf('setInvoicePickerOpen(true)');
    expect(btnAt).toBeGreaterThan(0);
    const btnTag = code.slice(btnAt, code.indexOf('>', code.indexOf('className=', btnAt)));
    expect(btnTag, '国税庁で探すボタン').toContain('max-md:min-h-touch');
    expect(btnTag, '国税庁で探すボタン').not.toContain('md:min-h-0');
  });

  it('picker を帳簿へ載せている（載せないと Escape の判定が空振りする）', () => {
    // Escape の側だけ直しても守れない。ui/Modal は自分を層帳簿へ載せないので、
    // 開閉の状態を持つこの画面が載せる責任を負う。
    expect(code).toContain("useLayer('customers:invoicePicker', invoicePickerOpen)");
  });

  it('picker が開いている間は編集モーダルの Escape が黙る', () => {
    expect(escapeGuardPresent(code)).toBe(true);
  });

  // 上と同じ関数を、壊れた形／直った形の偽スニペットへ撃つ。
  // 走査を書き写すと「対照だけが正しくて本番が空振り」を見逃すので、必ず同じ関数を通す。
  it('陽性対照: その走査は「帳簿を見ていない」形を捕まえる', () => {
    const broken = "{showModal && (\n  onKeyDown={(e) => { if (e.key === 'Escape') setShowModal(false); }}\n)}";
    // ⚠️ 旧方式（層ごとの早退条件を宿主へ並べる）も**捕まえる側**に置く。
    //     子部品が自分で足した層には原理的に届かないので、戻したら赤くなってほしい。
    const oldStyle =
      "{showModal && (\n  onKeyDown={(e) => { if (e.key === 'Escape' && !invoicePickerOpen) setShowModal(false); }}\n)}";
    const fixed =
      "{showModal && (\n  onKeyDown={(e) => { if (e.key === 'Escape' && topLayer() === 'customers:edit') setShowModal(false); }}\n)}";
    expect(escapeGuardPresent(broken)).toBe(false);
    expect(escapeGuardPresent(oldStyle)).toBe(false);
    expect(escapeGuardPresent(fixed)).toBe(true);
    expect(escapeGuardPresent('覆いが無い')).toBe(false);
  });
});
