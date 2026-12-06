import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import counterTabletSrc from './counterTablet.ts?raw';
import counterTabletPageSrc from '../pages/CounterTabletPage.tsx?raw';
import counterDeclaredSrc from './counterDeclared.ts?raw';
import { buildCounterDeclared, type CounterDeclaredInput } from './counterDeclared';

/**
 * 🔴 <b>ナンバーを iPad まで通す管の、繋ぎ目を全部釘付けにする</b>（裁定 71-1・2026-09-18）。
 *
 * <h2>なぜ字面を見るのか</h2>
 *
 * <p>この管は<b>4 つの部品を跨ぐ</b>（PC の送り手 2 か所 → 後端 → iPad の白名単 → iPad の返し）。
 * どこか 1 か所が落ちても<b>例外は出ず、テストも赤くならず、機能だけが起きない</b> ——
 * このリポジトリが何度も踏んだ「作った層の最後の一跳びが繋がっていない」形。
 * 実行して確かめようが無いので、<b>ソースの字面</b>で繋がっていることを固定する。</p>
 *
 * <h2>いちばん危ないのは「送り手が 2 か所ある」こと</h2>
 *
 * <p>後端の `updateDisplay` は<b>列ごと上書き</b>。だから
 * 「session を作るとき」と「明細を送るとき」の両方に同じ鍵を積まないと、
 * <b>操作員が『明細を送る』を押した瞬間に、iPad からナンバーだけが消える</b>。
 * 片方だけ直っている形は目で見つからない（両方 5,400 行のファイルの中に居る）。</p>
 */

/** コメントを外す。この仓库はコメントに禁止形そのものが書いてあるので、外さないと誤読する */
function codeOnly(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const PLATE_KEYS = ['plateRegion', 'plateClass', 'plateKana'] as const;

/**
 * オブジェクトリテラルの<b>いちばん外側だけ</b>の鍵名。
 *
 * <p>🔴 なぜ要るか: 素朴に `/\baddress\s*:/` で探すと、法人の
 * <code>company: { address: ... }</code> に当たってしまい、
 * <b>頂上の address を消しても守衛が赤くならない</b>（2026-09-19 に変異で実際に踏んだ）。
 * 入れ子を数えて深さ 1 の鍵だけを見る。</p>
 */
function topLevelKeys(block: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let i = 0;
  while (i < block.length) {
    const c = block[i];
    if (c === '{' || c === '[' || c === '(') { depth++; i++; continue; }
    if (c === '}' || c === ']' || c === ')') { depth--; i++; continue; }
    if (c === "'" || c === '"' || c === '`') {           // 文字列は丸ごと飛ばす
      const q = c; i++;
      while (i < block.length && block[i] !== q) { if (block[i] === '\\') i++; i++; }
      i++; continue;
    }
    if (depth === 1) {
      const m = /^([A-Za-z_$][\w$]*)\s*:/.exec(block.slice(i));
      if (m && (i === 0 || /[\s,{]/.test(block[i - 1]))) { keys.push(m[1]); i += m[0].length; continue; }
    }
    i++;
  }
  return keys;
}

/** `JSON.stringify({ ... })` の中身を、括弧の対応で切り出す */
function stringifyBlocks(src: string): string[] {
  const blocks: string[] = [];
  const needle = 'JSON.stringify({';
  let from = 0;
  for (;;) {
    const at = src.indexOf(needle, from);
    if (at < 0) break;
    const open = at + needle.length - 1;
    let depth = 0;
    let end = open;
    for (let i = open; i < src.length; i++) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    blocks.push(src.slice(open, end + 1));
    from = end + 1;
  }
  return blocks;
}

describe('ナンバーを iPad へ送る 2 か所（列ごと上書きなので両方に要る）', () => {
  const code = codeOnly(slipFormSrc);

  it('母数: SlipForm に受付へ送る JSON が 2 つある', () => {
    // 陽性対照。0 件なら「一致した」ではなく<b>探し方が壊れている</b>
    const senders = stringifyBlocks(code).filter((b) => b.includes('plateNo:') && b.includes('name:'));
    expect(senders.length).toBeGreaterThanOrEqual(2);
  });

  it('🔴 受付へ送る JSON は、どれも 3 鍵をすべて積んでいる', () => {
    const senders = stringifyBlocks(code).filter((b) => b.includes('plateNo:') && b.includes('name:'));
    const missing: string[] = [];
    senders.forEach((block, i) => {
      for (const k of PLATE_KEYS) {
        if (!new RegExp(`${k}\\s*:`).test(block)) missing.push(`送り手 #${i + 1} に ${k} が無い`);
      }
    });
    expect(missing).toEqual([]);
  });

  it('🔴 session 作成の送り手にも 3 鍵がある（createCounterSession の displayJson）', () => {
    const at = code.indexOf('displayJson: JSON.stringify({');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, at + 600);
    for (const k of PLATE_KEYS) expect(block).toContain(`${k}:`);
  });

  it('🔴 明細送信の送り手にも 3 鍵がある（pushCounterDisplay）', () => {
    const at = code.indexOf('pushCounterDisplay(');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, at + 900);
    for (const k of PLATE_KEYS) expect(block).toContain(`${k}:`);
  });
});

describe('履歴の車の印も送り手 2 か所に積む（裁定 204。片方が落とすと、その送信で受付の印が消えて档案の主車が書き換わる）', () => {
  const code = codeOnly(slipFormSrc);
  it('🔴 受付へ送る JSON は、どれも historyCar を積んでいる', () => {
    // 法人の Quick 受付は証件で認人しない（後端の sanitizeDisplay が鍵を落とす）ので数えない
    const senders = stringifyBlocks(code).filter((b) => b.includes('plateNo:') && b.includes('name:') && !b.includes('q.snapshot'));
    expect(senders.length).toBe(2);
    senders.forEach((block) => expect(block).toMatch(/historyCar: historyCarDisplayMark\(tab\)/));
  });
  it('🔴 iPad の白名単には入れない（客の画面へ出す値ではない）', () => {
    expect(codeOnly(counterTabletSrc)).not.toMatch(/historyCar/);
  });
});

describe('iPad 側の白名単（ここを通らない鍵は画面に出ない）', () => {
  const code = codeOnly(counterTabletSrc);

  it('🔴 3 鍵とも pick() で拾っている', () => {
    for (const k of PLATE_KEYS) {
      expect(code).toMatch(new RegExp(`${k}\\s*:\\s*pick\\('${k}'\\)`));
    }
  });

  it('母数の陽性対照: 既存の鍵も同じ形で拾えている', () => {
    expect(code).toMatch(/plateNo\s*:\s*pick\('plateNo'\)/);
  });

  it('🔴 お電話は今も白名単に入れない（裁定 B-5）', () => {
    // ⚠️ 住所はここから外した —— 大王が 2026-09-18 に裁定 70-4 を廃止し「地址也显示」と決めた。
    //    **電話は動かしていない**。一緒くたに緩めないこと
    expect(code).not.toMatch(/\bphone\s*:\s*pick\(/);
  });

  it('🔴 ご住所は白名単に入れない（根の裁定表 2026-09-25「住所・生年月日は従来どおり出さない」・Q-20）', () => {
    expect(code).not.toMatch(/\baddress\s*:\s*pick\('address'\)/);
  });
});

/**
 * 🔴 ご住所を iPad まで通す管（裁定 70-4 の廃止・大王 2026-09-18「地址也显示」）。
 *
 * <p>ナンバー 71-1 とまったく同じ管を通るので、同じ所で切れる ——
 * とくに<b>送り手が 2 か所</b>。片方が落ちると
 * 「操作員が『明細を送る』を押した瞬間に住所だけ iPad から消える」になる。</p>
 *
 * <p>⚠️ この一族を消すときは<b>裁定を確かめてから</b>。
 * 2026-09-18 まで、ここには「70-4 は今も有効」と書かれた守衛が立っていた ——
 * 大王が同じ日に 70-4 を廃止したのに文言が残り、<b>実装しようとした人を押し返す
 * 逆向きの安全装置</b>になっていた。決まりを変えたら、守衛の文言も同じ便で直すこと。</p>
 */
describe('ご住所を iPad へ通す道（裁定 70-4 の廃止）', () => {
  const slip = codeOnly(slipFormSrc);
  const tablet = codeOnly(counterTabletSrc);
  const page = codeOnly(counterTabletPageSrc);

  it('母数: SlipForm に受付へ送る JSON が 2 つある（陽性対照）', () => {
    const senders = stringifyBlocks(slip).filter((b) => b.includes('plateNo:') && b.includes('name:'));
    expect(senders.length).toBeGreaterThanOrEqual(2);
  });

  it('母数の陽性対照: topLevelKeys が入れ子の company.address を拾わない', () => {
    const sample = "JSON.stringify({ name: a, company: { address: b } })";
    const block = stringifyBlocks(sample)[0];
    expect(topLevelKeys(block)).toContain('name');
    expect(topLevelKeys(block)).toContain('company');
    // 🔴 ここが要点。入れ子の address を拾ってしまうと、この下の守衛が永久に緑になる
    expect(topLevelKeys(block)).not.toContain('address');
  });

  it('🔴 送り手 2 か所とも、頂上に address を積まない（主档の住所を客の端末へ出さない）', () => {
    const senders = stringifyBlocks(slip).filter((b) => b.includes('plateNo:') && b.includes('name:'));
    const found: string[] = [];
    senders.forEach((block, i) => {
      // ⚠️ 頂上の鍵だけを見る —— 法人の company.address（登記された所在地・公開情報）は残す
      if (topLevelKeys(block).includes('address')) found.push(`送り手 #${i + 1} の頂上に address が在る`);
    });
    expect(found).toEqual([]);
  });

  it('🔴 白名単を通らない', () => {
    expect(tablet).not.toMatch(/\baddress\s*:\s*pick\('address'\)/);
  });

  it('🔴 法人の担当者の生年月日も送らない・白名単に入れない（生年月日は出さない）', () => {
    const senders = stringifyBlocks(slip).filter((b) => b.includes('plateNo:') && b.includes('name:'));
    const ordinary = senders.filter(block => topLevelKeys(block).includes('contact'));
    expect(ordinary.length).toBeGreaterThanOrEqual(2);
    for (const block of senders) expect(block).not.toMatch(/\bbirthDate\s*:/);
    ordinary.forEach((block) => {
      const contact = /contact\s*:[\s\S]*?\}\s*:\s*undefined/.exec(block)?.[0] ?? '';
      expect(contact).toContain('furigana');   // 母数: 担当者の塊を掴めている
      expect(contact).not.toMatch(/\bbirthDate\s*:/);
    });
    // 担当者の白名単（pickContact）だけを見る —— 証件の読み（pickIdDocument）の生年月日は客の手元の証件なので出してよい
    const pickContact = /function pickContact[\s\S]*?\n\}/.exec(tablet)?.[0] ?? '';
    expect(pickContact).toMatch(/furigana\s*:\s*str\('furigana'\)/);   // 母数: 担当者の白名単を掴めている
    expect(pickContact).not.toMatch(/birthDate/);
  });

  it('🔴 ページは判断を自前で書かず、純関数へ渡している（規則 ⑦）', () => {
    // 字面ではなく<b>この一行だけ</b>を固定する。順序そのものの検査は
    // counterTablet.test.ts が振る舞いで見ている（そちらのほうが強い）
    expect(page).toMatch(/shownAddress\s*=\s*shownCustomerAddress\(/);
    // ⚠️ JSX の中で ?? を並べ直す形へ戻っていないこと
    expect(page).not.toMatch(/shownAddress\s*=\s*editedAddress\s*\?\?/);
  });

  it('⚠️ お電話は送らない（大王が動かしたのは住所だけ）', () => {
    const senders = stringifyBlocks(slip).filter((b) => b.includes('plateNo:') && b.includes('name:'));
    senders.forEach((block, i) => {
      expect(topLevelKeys(block), `送り手 #${i + 1} が電話を積んでいる`).not.toContain('phone');
    });
  });
});

describe('iPad から PC へ返す道（客が直した枠だけ）', () => {
  const code = codeOnly(counterTabletPageSrc);

  /* ⚠️ 2026-09-19: 申告の組み立ては `counterDeclared.ts` へ移した（署名便と途中便が
     同じ物を送るため）。<b>守りたい 2 つは変えていない</b> —— 3 鍵が載ること、
     出どころが「客が触った枠」だけであること。見る場所だけを移す。 */
  it('🔴 declared に 3 鍵を載せている', () => {
    for (const k of PLATE_KEYS) expect(counterDeclaredSrc).toContain(`${k}:`);
  });

  it('🔴 OCR はナンバーを申告に載せない（客は入れない・直さない＝「触った枠」が常に無い・大王 2026-10-18）。主档の値をそのまま返さない', () => {
    // 以前は editedPlate（客が触った枠）だけを渡していた。いまは客が触る口そのものが無い
    expect(code).not.toMatch(/plate:\s*editedPlate/);
    expect(code).not.toMatch(/plate:\s*display\./);
  });

  // 実際の送信形を見る。undefined は JSON から落ちるが、明示クリアの '' は残る。
  const sentDeclaration = (plate: CounterDeclaredInput['plate']) =>
    JSON.parse(JSON.stringify(buildCounterDeclared({ plate })));

  it.each([
    undefined, null, {},
    { region: undefined, plateClass: undefined, kana: undefined },
    { region: null, plateClass: null, kana: null },
  ] satisfies CounterDeclaredInput['plate'][])('触っていない枠は JSON に付けない: %j', plate => {
    expect(sentDeclaration(plate)).toEqual({});
  });

  it.each([
    ['region', 'plateRegion'], ['plateClass', 'plateClass'], ['kana', 'plateKana'],
  ] as const)('客が直した %s だけを返し、明示クリアも残す', (slot, key) => {
    expect(sentDeclaration({ [slot]: '' })).toEqual({ [key]: '' });
    expect(sentDeclaration({ [slot]: '  今回の値  ' })).toEqual({ [key]: '今回の値' });
  });

  it('地域が無くても変更した分類だけを返し、他の枠を補わない', () => {
    expect(sentDeclaration({ plateClass: '300' })).toEqual({ plateClass: '300' });
    expect(sentDeclaration({ region: null, plateClass: '300', kana: undefined })).toEqual({ plateClass: '300' });
  });

  it('🔴 ProfileFace へナンバーを渡している（渡し忘れると 4 行目が永久に空）。直す口は渡さない（客は OCR でナンバーを直さない・大王 2026-10-18）', () => {
    expect(code).toMatch(/plate=\{shownPlate\}/);
    expect(code).not.toMatch(/onChangePlate=\{/);
  });
});
