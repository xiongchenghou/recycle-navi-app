/**
 * 大王が本番で見つけた 3 件の逆戻りを防ぐ（2026-08-16）。
 *
 * ① 新規登録した客の車牌が、画面にも**伝票にも**載らない
 * ② 写真の入口ごとに相机の挙動がバラバラ
 * ③ 顧客詳細の車牌カードが潰れて「横浜」が 2 行に折れる
 *
 * ①〜③ はどれも「JSX の書き方」なので、型検査もふつうのテストも通ってしまう。
 */
import { describe, it, expect } from 'vitest';
import * as ts from 'typescript';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import customerDetailModalSrc from '../components/CustomerDetailModal.tsx?raw';
import customerManagementSrc from '../pages/CustomerManagement.tsx?raw';
import customerSearchDropdownSrc from '../components/CustomerSearchDropdown.tsx?raw';
import transactionHistorySrc from '../pages/TransactionHistory.tsx?raw';
import newCustomerPayloadSrc from './newCustomerPayload.ts?raw';
import slipPhotoPanelSrc from '../components/slip/SlipPhotoPanel.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from './testing/sourceGuards';

const ALL_UPLOAD_SOURCES: ReadonlyArray<[string, string]> = [
  ['CustomerDetailModal.tsx', customerDetailModalSrc],
  ['CustomerManagement.tsx', customerManagementSrc],
  ['CustomerSearchDropdown.tsx', customerSearchDropdownSrc],
  ['TransactionHistory.tsx', transactionHistorySrc],
  // 伝票の写真（別窓の V73）。ここを登録し忘れると、新しい口だけが
  // この守衛の射程外になる（「4 か所書いて 2 つだけ付いていた」の再演）
  ['SlipPhotoPanel.tsx', slipPhotoPanelSrc],
  // 本人確認の控えの弾窗（2026-09-03 追加）。写真を受け取る 6 つ目の口。
  // ここだけ相机を直接起動すると「先に撮っておいて事務所で選ぶ」が使えなくなる
];

describe('前提: 材料とコメント除去が壊れていない', () => {
  // 空の ?raw も、`accept="image/*"` をコメント開始と誤認する除去も、
  // どちらも否定断言を「合格」に化けさせる。判定は testing/sourceGuards に集約。
  it.each([
    ['SlipForm.tsx', slipFormSrc],
    ['NewSlip.tsx', newSlipSrc],
    ...ALL_UPLOAD_SOURCES,
  ])('%s が読めていて、除去でコードが消えていない', (name, src) => {
    expect(sourceMaterialProblems(name, src)).toEqual([]);
  });

  it('材料に狙いの構造が実在する（断言が空振りしていない）', () => {
    expect(codeOnly(slipFormSrc)).toContain('customerApi.create');
    expect(codeOnly(customerDetailModalSrc)).toContain('<PlateCard');
  });

  // ②の否定断言は `accept="image/*"` の直後を見に行く。ここが落ちたら
  // 「capture が無い」ではなく「そもそも読めていない」を意味する。
  it.each(ALL_UPLOAD_SOURCES)('%s: accept の直後のコードが生き残っている', (_name, src) => {
    const code = codeOnly(src);
    const i = code.indexOf('accept="image/*"');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(code.slice(i, i + 400)).toContain('onChange');
  });
});

describe('① 新規顧客の車牌は伝票にも載る（大王 2026-08-16 実測）', () => {
  const code = codeOnly(slipFormSrc);

  // かつて新規顧客用に別の useState(newCustPlate) を持っていた。その結果
  // 画面に車牌編集器が 2 つ並び、下（新規顧客カード）だけ打つと
  // **顧客には車牌が付くのに、その日 1 枚目の伝票の控えは空**で保存されていた。
  // 伝票本文(plateRegion/Class/Kana)はタブ状態しか読まないため。
  it('車牌 3 項目の入れ物はタブ状態ひとつだけ（別 state を復活させない）', () => {
    expect(code).not.toContain('newCustPlate');
    expect(code).not.toContain('NewCustPlate');
  });

  // 「登録は成功したのに車牌詳細が空欄」の直接原因。ここで消すと
  // 表示だけでなく**伝票の控えからも消える**（同じ値を読んでいるため）。
  it('顧客登録の成功直後に車牌を消していない', () => {
    // 目印は三言語化で文言から翻訳キーへ移った。位置（成功トーストの直前後）は同じ。
    const block = sliceAround(code, 'slip.toast.customerRegistered');
    expect(block).not.toMatch(/pendingPlateRegion:\s*''/);
  });

  // 目印にしているキーが、日本語で従来どおりの成功文であること（字面側の守衛）。
  it('登録成功の日本語文は「…を登録しました」のまま', async () => {
    const { jaJP } = await import('../i18n/locales/ja-JP');
    expect(jaJP['slip.toast.customerRegistered']).toContain('を登録しました');
  });

  // 送信先が別 state に戻ると、また顧客だけに車牌が付いて伝票が空になる。
  //
  // ⚠️ 2026-09-03 に「3 か所が手で同じオブジェクトを組む」構造そのものを
  // `utils/newCustomerPayload.ts` へ 1 本化した。だから車牌 3 項の出どころは
  // **各呼び出し側ではなくその純関数**にある。守る性質は変えず、見る場所を移す:
  //   ① すべての `customerApi.create(` が `newCustomerPayload(` を渡している
  //   ② その `newCustomerPayload` が車牌 3 項をタブ状態から読んでいる
  // 呼び出し側の逐字だけを見続けると、純関数の中で 3 項が落ちても緑のままになる。
  /* ⚠️ <b>丸括弧まで見る</b>（2026-09-18）。`customerApi.create` だけで割ると
     `customerApi.createContact(`（便5 の担当者名簿）まで「顧客作成」として数え、
     無関係な便でこの護りが赤くなる —— 子串包含で嘘をつく形
     （`grep-pattern-matches-more-than-it-means`）。守る性質は変えていない。 */
  it('顧客作成は newCustomerPayload(tab) を通す（SlipForm の 2 か所とも）', () => {
    const creates = code.split('customerApi.create(').slice(1);
    expect(creates.length).toBe(2); // 保存パス と 顧客登録ボタン
    for (const [i, tail] of creates.entries()) {
      expect(tail.slice(0, 40), `create #${i + 1}`).toContain('newCustomerPayload(');
    }
  });

  // 「保存して閉じる」の一括保存経路（NewSlip）は SlipForm と別実装の同機能。
  // 2026-09-01 の実測（F-09）まで**ここだけ**三項を落としていて、
  // 閉じる経由の新規顧客は伝票に車牌が載るのに顧客マスタは空だった。
  it('NewSlip（保存して閉じる）の顧客作成も同じ純関数を通す', () => {
    const creates = codeOnly(newSlipSrc).split('customerApi.create(').slice(1);
    expect(creates.length).toBe(1); // 一括保存の新規顧客自動登録
    expect(creates[0].slice(0, 40)).toContain('newCustomerPayload(');
  });

  it('newCustomerPayload が車牌 3 項目をタブ状態から読む（1 本化した先の中身）', () => {
    const payload = codeOnly(newCustomerPayloadSrc);
    // 地名は 2 列同時書きのため `plateRegionUpdate(tab.pendingPlateRegion)` を経由する
    // （下の it が「2 列へ同値で入る」ほうを守る）。ここは<b>タブ状態から読む</b>ことだけ見る。
    expect(payload).toMatch(/plateRegionUpdate\(\s*tab\.pendingPlateRegion/);
    expect(payload).toMatch(/plateClass:\s*tab\.pendingPlateClass/);
    expect(payload).toMatch(/plateKana:\s*tab\.pendingPlateKana/);
  });

  /**
   * 🔴 地名だけは `customers` の 2 列（`region` / `plate_region`）へ同じ値で入る。
   *
   * <p>2026-09-18 まで `region: ''` が直書きされており、後端の `create()` / `toEntity()` は
   * ミラーしないので、開単頁から作った客は `plate_region` だけが埋まっていた。
   * 地名で検索する側が読むのは `region` のほうなので<b>地名で引けない客</b>になる
   * （本番実測 9 人・V104 が埋め戻した）。</p>
   *
   * <p>2 列同時書きの正本は `plateRegionUpdate()` の 1 か所だけ。ここで
   * `region: ''` や `region: tab.pendingPlateRegion` のように<b>組み直させない</b>
   * —— 同じ判断が 2 か所に増えた瞬間、片方だけ直る形が戻ってくる。</p>
   */
  it('🔴 地名は plateRegionUpdate 経由で 2 列へ入る（region を手で組み直さない）', () => {
    const payload = codeOnly(newCustomerPayloadSrc);
    expect(payload).toContain("import { plateRegionUpdate } from './plateFace'");
    // region は plateRegionUpdate の戻り値からしか来ない
    expect(payload).toMatch(/region:\s*plateRegion\.region/);
    // 旧実装（直書き）が戻っていないこと
    expect(payload).not.toMatch(/region:\s*''/);
    expect(payload).not.toMatch(/region:\s*tab\.pendingPlateRegion/);
  });

  // 新規顧客カードのパネルが自分専用の state へ戻ると、上の車牌詳細と食い違う
  it('新規顧客カードのパネルもタブ状態へ書く', () => {
    // 新規顧客カードは同じ全画面 PlateQuickEntry を開く構造へ統合した。
    // 字数の窓や隣の callback ではなく、実際の JSX 属性と書込先を読む。
    const source = ts.createSourceFile('SlipForm.tsx', slipFormSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const panels: ts.JsxSelfClosingElement[] = [];
    const findPanel = (node: ts.Node) => {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === 'PlateQuickEntry') panels.push(node);
      ts.forEachChild(node, findPanel);
    };
    findPanel(source);
    expect(panels).toHaveLength(1);
    for (const [attribute, field] of [
      ['onRegionChange', 'pendingPlateRegion'],
      ['onClassChange', 'pendingPlateClass'],
      ['onKanaChange', 'pendingPlateKana'],
    ]) {
      const prop = panels[0].attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(source) === attribute);
      const handler = prop && ts.isJsxAttribute(prop) && prop.initializer && ts.isJsxExpression(prop.initializer)
        ? prop.initializer.expression : undefined;
      expect(handler && ts.isArrowFunction(handler), attribute).toBe(true);
      if (!handler || !ts.isArrowFunction(handler)) throw new Error(`入力 callback がない：${attribute}`);
      const value = handler.parameters[0].name.getText(source);
      let writesCurrentTab = false;
      const findWrite = (node: ts.Node) => {
        if (ts.isCallExpression(node) && node.expression.getText(source) === 'updateFields'
          && node.arguments[0]?.getText(source) === 'tabId' && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
          writesCurrentTab ||= node.arguments[1].properties.some(p => ts.isPropertyAssignment(p)
            && p.name.getText(source) === field && p.initializer.getText(source) === value);
        }
        ts.forEachChild(node, findWrite);
      };
      findWrite(handler.body);
      expect(writesCurrentTab, `${attribute} → 本次タブの ${field}`).toBe(true);
    }
  });

  // 手で打った「事前入力」を新規顧客ボタンで消すと、打ち直しになる
  it('新規顧客へ切り替えても、手打ちの事前入力は消さない（顧客由来の値だけ落とす）', () => {
    const block = sliceAround(code, 'const handleNewCustomer', 0, 700);
    expect(block).toContain('tab.customerId');
    // 無条件クリア（三項演算子を通さない直書き）へ戻っていないこと
    expect(block).not.toMatch(/updateFields\(tabId,\s*\{\s*customerId:\s*undefined,\s*pendingPlateRegion:/);
  });
});

describe('② 写真の入口はどれも「選択肢を出す」（大王裁定 2026-08-16）', () => {
  // capture="environment" が付いた口だけ相机が直接起動し、
  // 「先に院子で撮っておいて事務所で選んで付ける」運用ができなくなる。
  // 設計した差ではなく、口を別々に書いて 2 つだけ付いていた。
  it.each(ALL_UPLOAD_SOURCES)('%s に capture 属性が無い', (_name, src) => {
    expect(codeOnly(src)).not.toContain('capture=');
  });

  it('前提: 一覧の口はどれも実際に写真を受け取る口である', () => {
    // 空配列だと it.each が 0 件になり、上の否定断言が「合格」に化ける。
    // 件数は増える一方なので下限で縛る（増えたら足す、減ったら理由を書く）。
    // 6 → 5: 免許証の弾窓（IdDocumentDialog）を 2026-10-06 に削除した（Q-20261006-04）
    expect(ALL_UPLOAD_SOURCES.length).toBeGreaterThanOrEqual(5);
    for (const [name, src] of ALL_UPLOAD_SOURCES) {
      expect(codeOnly(src), name).toContain('type="file"');
    }
  });
});

describe('③ 顧客詳細の車牌カードが潰れない', () => {
  // compact の PlateCard は inline-flex で shrink-0 を持たない。右隣の
  // PlateEditRow が広いため、包まないと flex に圧縮されて「横浜」が 横/浜 に折れる。
  it('呼び出し側が shrink-0 で包んでいる', () => {
    const block = sliceAround(codeOnly(customerDetailModalSrc), '<PlateCard', 200, 300);
    expect(block).toContain('shrink-0');
  });

  // 本体に付けると compact を使う他 5 か所が溢れる側に倒れる。射程はここだけ。
  // 2026-10-25 の改版で人物カードは大きい面（size="lg"・240×120）を使う
  it('PlateCard 本体ではなく呼び出し側で閉じている', () => {
    const block = sliceAround(codeOnly(customerDetailModalSrc), '<PlateCard', 0, 300);
    expect(block).toContain('size="lg"');
  });
});
