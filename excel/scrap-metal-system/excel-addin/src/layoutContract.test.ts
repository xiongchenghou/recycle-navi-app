/// <reference types="node" />
/**
 * 画面の「動かない」約束を CSS の字面で守る（jsdom は寸法を測れないので、ここは字面の門。
 * 実寸の前後比較はブラウザで getBoundingClientRect を取って確認する）。
 *
 * 2026-11-17 大王: 商品選択で「tie」と打つと候補が 4 件に減り、窓が縮んで中央に寄り直し、
 * 検索欄が上から画面の真ん中へ跳んだ（「很突兀」）。原因は `.ps` が max-height だけで高さを
 * 中身任せにし、外側の place-items:center で毎回中央寄せし直していたこと。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// vitest は CSS を空にする（?raw でも 0 文字だった）ので、ファイルを直接読む。
const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
const paneCss = readFileSync(resolve(__dirname, 'style.css'), 'utf8');
const tokens = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');

/** `sel{...}` の宣言を取り出す（同じ選択子が複数あれば全部つなぐ）。 */
function decls(sel: string): string {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[}\\s,])${esc}\\s*\\{([^}]*)\\}`, 'gm');
  return [...css.matchAll(re)].map((m) => m[1]).join(';');
}

describe('上の帯は狭い窓で押し潰さず折り返す（大王 11-17「買取」「新規伝票」が 2 段に割れた）', () => {
  it('.trade は flex-wrap:wrap', () => expect(decls('.trade')).toMatch(/flex-wrap\s*:\s*wrap/));
  it.each(['.seg button', '.slipno', '.meta'])('%s は折り返さない', (sel) =>
    expect(decls(sel)).toMatch(/white-space\s*:\s*nowrap/));
});

/* ---------- 文字の対比（WCAG AA 4.5:1） ---------- */
function hex(v: string): [number, number, number] {
  const m = v.trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) throw new Error(`色が読めない: ${v}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) as [number, number, number];
}
function lum([r, g, b]: [number, number, number]) {
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const ratio = (a: string, b: string) => { const x = lum(hex(a)), y = lum(hex(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
function scheme(dark: boolean): Record<string, string> {
  const light = tokens.split('@media')[0];
  const darkPart = tokens.split('@media')[1] ?? '';
  const read = (src: string) => Object.fromEntries([...src.matchAll(/--([a-z]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
  return { ...read(light), ...(dark ? read(darkPart) : {}) };
}

describe.each([['明', false], ['暗', true]])('対比 %s', (_n, dark) => {
  const t = scheme(dark as boolean);
  it.each(['fillblue', 'fillbuy', 'fillsale'])('白文字 on --%s ≥ 4.5', (k) => {
    expect(t[k], `--${k} が無い`).toBeTruthy();
    expect(ratio('#ffffff', t[k])).toBeGreaterThanOrEqual(4.5);
  });
  // 2026-12-21 Mac 実測: 青い帯の「ログアウト」が --link の青のままで読めなかった
  it('青い帯（.slipbar）の文字ボタンは 4.5 以上', () => {
    const c = /\.slipbar \.link\{color:(#fff)\}/.exec(paneCss)?.[1];
    expect(c, '.slipbar .link の色が無い').toBeTruthy();
    expect(ratio(c!.replace('#fff', '#ffffff'), t.fillblue)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t.link, t.fillblue)).toBeLessThan(4.5); // 上書きが要る理由（--link のままでは読めない）
  });
  it.each(['card', 'bg', 'soft'])('--muted on --%s ≥ 4.5', (k) => expect(ratio(t.muted, t[k])).toBeGreaterThanOrEqual(4.5));
});

describe('白文字を載せる塗りは --fill* だけ（--blue/--buy/--k は暗い配色で白が読めない）', () => {
  it.each([['dialog.css', css], ['style.css', paneCss]])('%s', (_n, src) => {
    const bad = [...(src as string).matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => /color:\s*(#fff\b|#ffffff|var\(--bluefg\))/i.test(m[2]) && /background:\s*var\(--(blue|buy|sale|k)\)/.test(m[2]))
      .map((m) => m[1].trim());
    expect(bad).toEqual([]);
  });
});

describe('--faint は placeholder・無効・枠線だけ（字に使うと明るい配色で 3:1 を切る。秤の「—」56px でも 2.77）', () => {
  it.each([['dialog.css', css], ['style.css', paneCss]])('%s', (_n, src) => {
    const ok = /placeholder|:disabled|:hover/;
    const bad = [...(src as string).matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => /(^|;)\s*color:\s*var\(--faint\)/.test(m[2]) && !ok.test(m[1]))
      .map((m) => m[1].trim());
    expect(bad).toEqual([]);
  });
});

describe('背の低い窓で合計が秤に重ならない（800×600 で「買取 顧客名」が F8 総重量へ に重なった）', () => {
  it('.totals は縮まない（flex-shrink 0）', () => expect(decls('.totals')).toMatch(/flex\s*:\s*1\s+0\s+auto/));
  it('.scale が縮む側（flex-shrink 1 と下限）', () => {
    expect(decls('.scale')).toMatch(/flex\s*:\s*0\s+1\s+auto/);
    expect(decls('.scale')).toMatch(/min-height\s*:\s*\d+px/);
  });
  it('狭い窓（1100px 以下）では右の列を詰める', () => expect(css).toMatch(/@media \(max-width:1100px\)\{[^}]*--rcol/));
});

describe('長いお客様名・候補の案内で窓が横に伸びない（800 幅で長い名前が窓全体を 1115px に押した）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  it('.who-card b は … で切る', () => expect(decls('.who-card b')).toMatch(/text-overflow\s*:\s*ellipsis/));
  it('.cust label は縮める（min-width:0）', () => expect(decls('.cust label')).toMatch(/min-width\s*:\s*0/));
  it('.cust .cap（「2 人該当・↑↓…」）は … で切る', () => expect(decls('.cust .cap')).toMatch(/text-overflow\s*:\s*ellipsis/));
  it('切った名前は title で全文が読める', () => expect(ts).toMatch(/card\.title\s*=/));
});

describe('印刷層の「系統の金額が違う」警告が 800 幅で読める（ボタンに押されて 143px・4.4em の中でスクロールしていた）', () => {
  it('.p-acts は折り返す', () => expect(decls('.p-acts')).toMatch(/flex-wrap\s*:\s*wrap/));
  it('警告は自分の行を取る（ボタンを 2 段に割らない）', () => expect(decls('.p-acts .msg')).toMatch(/flex\s*:\s*1\s+1\s+100%/));
  it('警告は高さで切らない', () => expect(decls('.p-acts .msg')).toMatch(/max-height\s*:\s*none/));
});

describe('800×600 で 離線・保存エラーが出ても「保存して印刷」が画面に残る（エラー 1 件で下端 615px へ押し出されていた）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
  it('離線の札は短く（説明は title へ）— 札が伸びて見出しが 106→139px に跳ねた', () => {
    expect(ts).not.toMatch(/'離線（台帳に残して後で送る）'/);
    expect(ts).toMatch(/s\.title\s*=/);
  });
  const short = css.slice(css.indexOf('@media (max-height:700px)'));
  it('背の低い窓では大秤の最小高を下げて、合計と保存ボタンに場所を譲る', () =>
    expect(short).toMatch(/^@media \(max-height:700px\)\{\s*\.scale\{[^}]*min-height:150px/));
  it('縮めた大秤の中身も縮める（150px に 88/56px の数字を入れると文字が重なった）', () =>
    expect(short).toMatch(/\.sc-v b[^{]*\{font-size:40px\}/));
  it('数字の段は 40px を割らない・案内の小文字は 1 行（3 行に折れて数字の段を 30px へ押し、文字が重なった）', () => {
    expect(short).toMatch(/grid-template-rows:auto minmax\(40px,1fr\) auto auto/);
    expect(short).toMatch(/\.sc-say small\{white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/);
  });
});

describe('見出し（取引区分〜戻る）の高さが状態で変わらない（1280 で 離線・未同期が出ると 58→106px に跳ねた）', () => {
  const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
  const m = css.slice(css.indexOf('@media (max-width:1760px)'));
  it('札（未保存・仮番・未同期）が増えても段は増えない: 縮むのは札・1761px 以上は折り返さない（実測は layout-check.html）', () => {
    expect(css).toMatch(/@media \(min-width:1761px\)\{ \.trade:not\(:has\(>\.web-bar:not\(\[hidden\]\)\)\)\{flex-wrap:nowrap\} \}/);
    expect(css).toMatch(/@media \(max-width:1760px\)\{ \.meta\{max-width:calc\(100% - 670px\)\} \}/);
    expect(css).toMatch(/\.meta>\*\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/);
    expect(css).toMatch(/\.trade\{min-width:0\}/); // 無いと折り返さない見出しが窓ごと横へ広げる
    expect(readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8')).toMatch(/\$\('sync'\)\.title = m\.pending/);
  });
  it('1760px 以下は常に 2 段（区分の段／番号・状態・戻るの段）に固定', () => {
    expect(css).toContain('@media (max-width:1760px)');
    expect(m).toMatch(/\.trade::before\{content:'';flex-basis:100%;order:2\}/);
    expect(m).toMatch(/\.trade>\.grp\{order:1\}/);
    expect(m).toMatch(/\.trade>:not\(\.grp\)\{order:3\}/);
  });
});

describe('販売の単価見出し「単価 ¥/kg 売値」が 1500px 以下で潰れない（84px に中身 91px）', () => {
  it('.c-p は 1500px 以下でも 92px 以上', () => {
    const m = /@media \(max-width:1500px\)\{.*?\.c-p\{width:(\d+)px\}/.exec(readFileSync(resolve(__dirname, 'dialog.css'), 'utf8'));
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(92);
  });
});

describe('捨てる前の確認箱（2 回押しの代わり・discard.ts）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const ask = ts.slice(ts.indexOf('function askDiscard'), ts.indexOf('function discardDo'));
  const key = ts.slice(ts.indexOf('function discardKey'), ts.indexOf('function newSlip'));
  it('開いたときの光標は「キャンセル」（Enter を続けて押しても消えない）＝ Web の TabCloseDialog が自分で置く（B2）', () => {
    const web = readFileSync(resolve(__dirname, '../../frontend/src/components/TabCloseDialog.tsx'), 'utf8');
    expect(ask).toMatch(/webPicker\.tabClose\(/);
    expect(web).toMatch(/ref=\{cancelRef\}/);
    expect(web).toMatch(/cancelRef\.current\?\.focus\(\)/);
  });
  it('箱が出ている間の Esc は「戻る」・ほかのキーは背後へ漏らさない', () => {
    expect(key).toMatch(/Escape[^\n]*discardBack\(\)/);
    expect(key).toMatch(/preventDefault\(\);\s*return true;\s*\}$/m);
  });
  it('キーの見張りの先頭で箱を見る（N で次の伝票などが背後で走らない）', () => {
    // 期限切れの入り直し窓（relogin.ts）だけは箱より上に重なるので先に見る
    expect(ts).toMatch(/keydown', \(e\) => \{\s*if \(reloginKey\(e\)\) return;\s*if \(discardKey\(e\)\) return;/);
  });
});

describe('どちらの版を使いますか（conflict.ts・大王 11-18）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const DIALOG_HTML = readFileSync(resolve(__dirname, '../dialog.html'), 'utf8');
  const box = ts.slice(ts.indexOf('function cfKey'), ts.indexOf('/** 開いたとき: 前回の打ちかけ'));
  it('列名・按钮・下の一文は conflictTexts（出どころ）で毎回書き直す', () => {
    for (const id of ['cf-sub', 'cf-col', 'cf-note']) expect(DIALOG_HTML).toContain(`id="${id}"`);
    expect(ts).toMatch(/const tx = conflictTexts\(c\.changedVia\)/);
    for (const id of ['cf-sub', 'cf-col', 'cf-web', 'cf-note']) expect(ts).toContain(`$('${id}').textContent = tx.`);
  });
  it('4 つの答え（Excel・Web・コピー・あとで）がそろい、開いたときの光標は「あとで決める」', () => {
    for (const id of ['cf-excel', 'cf-web', 'cf-copy', 'cf-later']) expect(DIALOG_HTML).toContain(`id="${id}"`);
    expect(ts).toMatch(/\$\('cf-later'\)\.focus\(\)/);
  });
  it('Esc＝あとで決める・ほかのキーは背後へ漏らさない・キーの見張りで箱を見る', () => {
    expect(box).toMatch(/Escape[^\n]*cfDone\('later'\)/);
    expect(box).toMatch(/preventDefault\(\);\s*return true;\s*\}/);
    expect(ts).toMatch(/if \(printConfirmKey\(e\)\) return;\s*if \(cfKey\(e\)\) return;/);
  });
});

describe('開いている伝票が Web で変わった（webWatch.ts・草稿 v3 ①③）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const html = readFileSync(resolve(__dirname, '../dialog.html'), 'utf8');
  it('帯は見出しの中（.app の格子の段を増やさない）・作廃にはコピーのボタン', () => {
    const head = html.slice(html.indexOf('<header class="trade">'), html.indexOf('</header>'));
    expect(head).toContain('id="web-bar"');
    expect(head).toContain('id="web-copy"');
    expect(css).toMatch(/\.web-bar\{flex-basis:100%/);
  });
  it('タブが出ているときも見出しは auto の段・縮むのは本体（11-18 実機: タブ 3 枚で見出しが 1fr の段に入り、黄色い帯が切れて見えなかった）', () => {
    // .app の子は タブ・見出し・本体。タブが出ると 2 段の型では見出しが minmax(0,1fr) に落ちる
    expect(css).toMatch(/\.app:has\(>\s*\.tabs:not\(\[hidden\]\)\)\{grid-template-rows:auto auto minmax\(0,1fr\)\}/);
    expect(html.indexOf('id="tabs"')).toBeLessThan(html.indexOf('<header class="trade">'));
    expect(html.indexOf('<header class="trade">')).toBeLessThan(html.indexOf('<div class="body">'));
  });
  it('作廃・完了の標签は保存ボタンも押せない見た目・下の古い注記は消す（11-18 実機: 完了なのに青いボタンと「保存すると書き直します」が残った）', () => {
    expect(ts).toMatch(/function renderWebBar\(\) \{[^}]*if \(!busy\) \$<HTMLButtonElement>\('b-save'\)\.disabled = webLock\(\);/);
    expect(ts).toMatch(/function endSave\(\) \{\s*busy = false;\s*const b = \$<HTMLButtonElement>\('b-save'\);\s*b\.disabled = webLock\(\);/);
    expect(ts).toMatch(/if \(i === active\) msg\(w\.mark\.kind === 'reloaded' \? w\.mark\.text : '', 'wn'\);/);
  });
  it('作廃・完了の標签は打てない・保存できない・作廃は印刷できない', () => {
    expect(ts).toMatch(/const locked = \(\) => inLedger\(draft\) \|\| webLock\(\);/);
    expect(ts).toMatch(/function save\(\) \{\s*if \(busy\) return;\s*if \(webLock\(\)\)/);
    expect(ts).toMatch(/function printNow\(\) \{\s*if \(marks\.get\(draft\.clientId\)\?\.kind === 'void'\)/);
  });
  it('「Web では」は行を塗るたびに付け直す（打っても消えない・色は暗色でも読める令牌）', () => {
    expect(ts).toMatch(/cell\.dataset\.web = h/);
    expect(css).toMatch(/content:attr\(data-web\)[^}]*color:var\(--web\)/);
    expect(css).toMatch(/prefers-color-scheme:dark\)\{:root\{[^}]*--web:/);
  });
});

describe('出納帳へ記入の確認箱（ledgerConfirm.ts）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const ok = ts.slice(ts.indexOf('async function printOk'), ts.indexOf('function printSkip'));
  it('印刷成功の後（オンライン・断網とも）に、聞くべき伝票だけ開く', () => {
    // 両方とも printDone を通る（B1）: オンラインは online 無し、断網は面板の返事の online を渡す
    const done = ts.slice(ts.indexOf('function printDone('), ts.indexOf('\n}\n', ts.indexOf('function printDone(')));
    expect(done).toMatch(/if \(ledgerAsk\(draft\)\) openLedger\(online\);/);
    expect(ok).toMatch(/s\.printed = true;\s*printDone\(\);/);
    expect(ok).toMatch(/printDone\([^;]*, r\.online\);/);
  });
  it('補発が先に済んでいた伝票（online）には「断網中」と言わない', () => {
    expect(ts.slice(ts.indexOf('function openLedger'), ts.indexOf('function lgIdle'))).toMatch(/isKept\(\) && !online \? /);
  });
  it('印刷画面の札は開くたびに付け直す（前の伝票の「記入済」が次の伝票に残らない）', () => {
    const op = ts.slice(ts.indexOf('function openPrinter'), ts.indexOf('async function showPdf'));
    expect(op).toMatch(/badge\.textContent = draft\.saved \? '保存済' : '台帳に保存'/);
  });
  it('箱が出ている間のキーは背後へ漏らさない・見張りは印刷の確認より先', () => {
    expect(ts).toMatch(/if \(discardKey\(e\)\) return;\s*if \(ledgerKey\(e\)\) return;\s*if \(printConfirmKey\(e\)\) return;/);
  });
});

describe('作業ウィンドウ 300px 幅（B 第 9 批）', () => {
  const pane = readFileSync(resolve(__dirname, 'style.css'), 'utf8');
  const tk = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');
  it('灰色の地に載る文字リンクは 4.5:1 以上（#0071e3 は #f5f5f7 上で 4.31）', () => {
    expect(pane).toMatch(/\.link\{[^}]*color:var\(--link\)/);
    expect(tk).toMatch(/^ --link:#0066cc;/m);
  });
});

describe('素の `npm run build`（一键安装の手順）で作った面板が本機の小服務の /api を使う', () => {
  // 11-17 夜 実測: VITE_API_BASE を付けずに build → 既定 http://localhost:8080/api へ行き、Excel の面板がずっと「離線」。
  // 一键安装の README は `npm ci && npm run build` なので、店の PC では必ずこうなる。
  for (const f of ['main.ts', 'dialog.ts']) {
    it(`${f} の既定は /api（localhost:8080 ではない）`, () => {
      const ts = readFileSync(resolve(__dirname, f), 'utf8');
      expect(ts).toMatch(/const API_BASE: string = import\.meta\.env\.VITE_API_BASE \|\| '\/api';/);
      expect(ts).not.toMatch(/localhost:8080/);
    });
  }
});

/* ---------- 明細の 10 列が横スクロールに隠れない（B1 やり直し 11-17） ---------- */
/** 一番外側の `@media (max-width:Npx){…}` と地の規則を、ファイルの順に取り出す（括弧を数えて切る） */
function cascade(src: string): Array<{ max: number | null; body: string }> {
  const out: Array<{ max: number | null; body: string }> = [];
  let i = 0, top = '';
  while (i < src.length) {
    const at = src.indexOf('@media', i);
    if (at < 0) { top += src.slice(i); break; }
    top += src.slice(i, at);
    const open = src.indexOf('{', at);
    let depth = 1, j = open + 1;
    while (depth && j < src.length) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
    const head = src.slice(at, open);
    const m = /^@media \(max-width:(\d+)px\)\s*$/.exec(head.trim());
    if (m) { out.push({ max: null, body: top }); top = ''; out.push({ max: Number(m[1]), body: src.slice(open + 1, j - 1) }); }
    i = j;
  }
  out.push({ max: null, body: top });
  return out;
}

/** 窓の幅 w で効いている列幅と右の列の幅 */
function widthsAt(w: number) {
  const cols: Record<string, number> = {};
  let rcol = 0;
  for (const b of cascade(css)) {
    if (b.max != null && w > b.max) continue;
    for (const m of b.body.matchAll(/\.c-(n|w|d|p|a|x)\{width:(\d+)px\}/g)) cols[m[1]] = Number(m[2]);
    for (const m of b.body.matchAll(/--rcol:(\d+)px/g)) rcol = Number(m[1]);
  }
  return { cols, rcol };
}

describe('Excel の窓が 1000px 以上なら明細 10 列（品名〜金額・行の操作）が全部見える（800 で 重量引〜金額 が横スクロールの外だった）', () => {
  // 窓の余白（最大 14px×2）＋左右の間 10px＋明細の枠（余白 12×2＋線 1×2）＋表の枠 2px
  const chrome = 28 + 10 + 26 + 2;
  const NAME_MIN = 150; // .c-name の min-width
  const bps = [...new Set(cascade(css).map((b) => b.max).filter((m): m is number => m != null && m >= 1000))];
  // 分かれ目のちょうどと 1px 上（1201px で品名が最小幅を割り、行の操作が隠れた）
  const ws = [...new Set([1000, 1050, 1100, 1150, 1200, 1250, 1280, 1366, 1440, 1500, 1920, ...bps.flatMap((b) => [b, b + 1])])].sort((a, b) => a - b);
  it('分かれ目が 1000〜1500 の間に 3 つ以上ある（門が空振りしていない）', () => expect(bps.filter((b) => b <= 1500).length).toBeGreaterThanOrEqual(3));
  it.each(ws)('%ipx', (w) => {
    const { cols, rcol } = widthsAt(w);
    expect(Object.keys(cols).sort()).toEqual(['a', 'd', 'n', 'p', 'w', 'x']);
    const table = cols.n + cols.w * 4 + cols.d + cols.p + cols.a + cols.x + NAME_MIN;
    expect(table, `表 ${table}px ＞ 置き場 ${w - chrome - rcol}px`).toBeLessThanOrEqual(w - chrome - rcol);
  });
  it('金額の欄は 8 桁（¥14,520,189）が入る幅：14px 字で 104px 以上、15px で 114、16px で 122 以上', () => {
    expect(widthsAt(1920).cols.a).toBeGreaterThanOrEqual(122);
    expect(widthsAt(1500).cols.a).toBeGreaterThanOrEqual(122);
    expect(widthsAt(1320).cols.a).toBeGreaterThanOrEqual(114);
    expect(widthsAt(1000).cols.a).toBeGreaterThanOrEqual(104);
  });
});

describe('秤の小さい字は最も細い右の列でも 1 行に収まる（800×600 で「…重さは手で打ってくださ」で切れた）', () => {
  // 文言は仪表の部品 scaleMeter.ts へ移った。門（10 状態 × 3 語の幅）は scaleMeter.test.ts。ここは renderScale がその部品を使っていることだけ
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const body = ts.slice(ts.indexOf('function renderScale'), ts.indexOf('function paintGhost'));
  it('renderScale は文言を自分で書かず仪表の部品に任せる', () => {
    expect(body).toMatch(/renderMeter\(el, meterFace\(/);
    expect(body).not.toMatch(/<small>/);
  });
});

describe('車号候補: 長い客名を … で切らない（法人名の区別は後ろ半分にある）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  it('名前は折り返して全文を出す（nowrap / ellipsis を使わない）', () => {
    expect(decls('.cand b.cand-nm')).not.toMatch(/nowrap|ellipsis/);
    expect(decls('.cand b.cand-nm')).toMatch(/overflow-wrap:anywhere/);
    expect(decls('.cand-top')).toMatch(/flex-wrap:wrap/); // 目印は名前の後ろで折り返す
  });
  it('名前と小書きは縦に積む（小書きが名前の幅を食わない）', () => {
    // 名前の段と小書き（副行）は .cand-main の中で縦に積む。右の実績列は auto（名前の幅を食わない側）
    expect(decls('.cand-main')).toMatch(/display:grid/);
    expect(decls('.cand-main')).not.toMatch(/grid-template-columns/);
    expect(decls('.cand')).toMatch(/grid-template-columns:minmax\(0,1fr\) auto/);
  });
  it('行に全文の title を付ける', () => {
    const body = ts.slice(ts.indexOf('function paintCands'), ts.indexOf('function pickCand'));
    expect(body).toMatch(/d\.title\s*=/);
  });
});

describe('選んだ客のカード: 狭い窓でも「販売税率」を切らない（外税の率が変わる大事な表示）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  it('小書きは 2 行まで折り返す（1 行 … で税率が消えない）', () => {
    expect(decls('.who-card span')).not.toMatch(/nowrap/);
    expect(decls('.who-card span')).toMatch(/-webkit-line-clamp:2/);
  });
  it('高さは最低値だけ決める（中身が 2 行でも行の高さは名前欄が決めるので跳ばない）', () => {
    expect(decls('.who-card')).toMatch(/min-height:52px/);
    expect(decls('.who-card')).not.toMatch(/(^|;)height:/);
  });
  it('小書きは販売税率を先頭に出す', () => {
    const body = ts.slice(ts.indexOf('const hitSub'), ts.indexOf('function chooseCustomer'));
    expect(body.indexOf('taxNote(c)')).toBeGreaterThan(-1);
    expect(body.indexOf('taxNote(c)')).toBeLessThan(body.indexOf('c.region'));
    expect(ts.slice(ts.indexOf('const taxNote'), ts.indexOf('const hitSub'))).toMatch(/販売税率/);
  });
});

describe('1000px 未満: 明細の上に 1 行だけ知らせる（止めない・横スクロールはそのまま）', () => {
  const html = readFileSync(resolve(__dirname, '../dialog.html'), 'utf8');
  it('知らせの行がある', () => expect(html).toMatch(/id="narrow-note"[^>]*>窓が狭いので一部の列が隠れています。Excel の窓を広げてください</));
  it('ふだんは出さない・999px 以下だけ出す', () => {
    expect(decls('.narrow-note')).toMatch(/display:none/);
    expect(css).toMatch(/@media \(max-width:999px\)\{[^}]*\.narrow-note\{display:block/);
  });
  it('止めない（明細の横スクロールは残す）', () => expect(decls('.grid-wrap')).toMatch(/overflow:auto|overflow-x:auto/));
});

describe('品名を選んだら「品目一覧から選んで」の注意は消す（直したのに残ると嘘になる）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  it('pick() が前の注意を消す', () => {
    const body = ts.slice(ts.indexOf('function pick('), ts.indexOf('/* ---------- 入力'));
    expect(body).toMatch(/msg\(''\)/);
  });
});

describe('「印刷は成功しましたか？」→ 印刷成功で印刷済（統括窗裁定・Web の PrintResultDialog と同じ関門）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const html = readFileSync(resolve(__dirname, '../dialog.html'), 'utf8');
  const fn = (name: string) => { const i = ts.indexOf(`function ${name}(`); return ts.slice(i, ts.indexOf('\n}\n', i)); };
  it('確認の窓は Web の PrintResultDialog（webPrintDialog.test.ts）', () => expect(fn('openPrintConfirm')).toMatch(/webPicker\.print\(/));
  it('印刷したら確認を出す（まだ印刷済でないとき）', () => expect(fn('printNow')).toMatch(/openPrintConfirm\(\)/));
  it('印刷済にするのは「印刷成功」だけ（mark-printed を呼ぶ所は 1 か所）', () => {
    expect(ts.match(/api\.markPrinted\(/g)?.length).toBe(1);
    expect(fn('printOk')).toMatch(/api\.markPrinted\(/);
  });
  it('Enter＝印刷成功・Esc＝戻る（何も送らない）', () => {
    const k = fn('printConfirmKey');
    expect(k).toMatch(/'Enter'[\s\S]*printOk\(\)/);
    expect(k).toMatch(/'Escape'[\s\S]*closePrintConfirm\(\)/);
    expect(fn('closePrintConfirm')).not.toMatch(/api\./);
  });
  it('印刷済にできなかったら窓を閉じずに言う（黙って閉じない）', () => expect(fn('printOk')).toMatch(/catch[\s\S]*pr\.status = [\s\S]*showPrint\(\)/));
});

describe('単価未入力の行: Web と同じく伝票に入れず、保存時に件数を言う（止めない）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const save = ts.slice(ts.indexOf('function save()'), ts.indexOf('\n}\n', ts.indexOf('function save()')));
  it('save() は isSlipLine で詰めて、unpricedNote を言う', () => {
    expect(save).toMatch(/filter\(isSlipLine\)/);
    expect(save).toMatch(/unpricedNote\(/);
  });
  it('2 回押させる仕組みは無い', () => expect(ts).not.toMatch(/zeroArmed|ZERO_ARM_MS/));
  it('行を灰色にする', () => expect(ts).toMatch(/classList\.toggle\('unpriced'/));
});

describe('7 行を超えたら保存前に「何枚に分かれるか」を言う（統括窗裁定 2・Web と同じ切り方）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const totals = ts.slice(ts.indexOf("$('t-total').textContent"), ts.indexOf('function renderTrade'));
  it('行数の札に枚数を常に出す（保存を押す前から見える）', () => {
    expect(totals).toMatch(/continuationSizes\(/);
    expect(totals).toMatch(/枚/);
  });
  it('札にマウスを載せると切り方の全文', () => expect(totals).toMatch(/t-lines'\)\.title = \[splitNote\(/));
  it('保存の時にも一言いう', () => {
    const body = ts.slice(ts.indexOf('function save()'), ts.indexOf('function openPrinter'));
    expect(body).toMatch(/splitNote\(compact\.lines\.length\)/);
  });
});

describe('続き伝票の保存・印刷（7 行超）', () => {
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const core = main.slice(main.indexOf('async function saveCore'), main.indexOf('async function saveAndPrint'));
  it('番号は openSlip が枚数ぶん決めて台帳に書く（有網＝サーバーの番号・送れない＝仮番。振る舞いは openSlip.test.ts）', () => {
    expect(core).toMatch(/await openSlip\(\{ book, api, deviceId: boundDevice, online: reach\.ok !== false/);
    expect(core).not.toMatch(/pickNos|reserveBlock|availableNos/);
  });
  it('返事の組（slips）をまとめて面板に載せる', () => expect(core).toMatch(/applyServerSlip\(d, hit\.slip, hit\.slips\)/));
  it('断網の知らせに全部の番号を出す（印刷シートは 1 枚ずつ）', () => expect(core).toMatch(/keys\.join\('・'\)/));
  it('2 枚以上は束の PDF（印刷画面 1 回・Web と同じ print-pdf-group）', () => {
    const body = ts.slice(ts.indexOf('async function showPdf'), ts.indexOf('function showKept'));
    expect(body).toMatch(/sheets\.length > 1 \? api\.slipPdfGroup\(/);
  });
  it('印刷成功は全枚を印刷済にする・印刷せずに閉じるも全枚を記録', () => {
    const ok = ts.slice(ts.indexOf('async function printOk'), ts.indexOf('function printSkip'));
    expect(ok).toMatch(/for \(const sh of s\.sheets\)/);
    const skip = ts.slice(ts.indexOf('function printSkip'), ts.indexOf('function printSkip') + 300);
    expect(skip).toMatch(/s\.sheets/);
  });
});
describe('打ちかけのタブ（統括窗 11-18 C・tabs.ts）', () => {
  const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  const fn = (src: string, a: string, b: string) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + 1));
  it('「新しい伝票」・N・Esc は捨てない（聞かずに標签／本機へ残す）', () => {
    expect(ts).toMatch(/\$\('b-new'\)\.addEventListener\('click', newSlip\)/);
    expect(ts).toMatch(/\$\('b-close'\)\.addEventListener\('click', backToExcel\)/);
    expect(ts).not.toMatch(/askDiscard\('(new|close)'\)/);
    expect(fn(ts, 'function backToExcel', '\n}\n')).toMatch(/sendTabs\(\);[^\n]*\n\s*link\.send\(\{ t: 'close' \}\)/);
  });
  it('台帳に入ったタブは離れたら閉じる（保存済が打ちかけで並ばない）', () => {
    expect(fn(ts, 'function switchTab', '\n}\n')).toMatch(/if \(inLedger\(tabs\[from\]\.draft\)\) \{ tabs\.splice\(from, 1\)/);
  });
  it('秤の読み: 台帳入りの伝票の分は返さない・窓を閉じたら面板が打ちかけの分を返す', () => {
    expect(fn(ts, 'function sendTabs', '\n}\n')).toMatch(/inLedger\(ds\[i\]\) \? \[\]/);
    expect(fn(main, 'function onChildClosed', '\n}\n')).toMatch(/for \(const seq of childTakes\) void api\.scaleDiscard\(seq\)/);
  });
  it('開き直し: 台帳の clientId で落としてから戻す・保存中と秤を取っている間は移らない', () => {
    expect(main).toMatch(/const restore = restorable\(mine<Kept\[\]>\('xl\.tabs', \[\]\), ids\)/);
    expect(fn(main, "case 'ready'", 'const restore')).toMatch(/book\.readLedger\(\)/);
    expect(fn(ts, 'function switchTab', '\n}\n')).toMatch(/busy \|\| taking\) return;/);
  });
});

it('断網で残した伝票の見出し: 補発のたび（showPending）に台帳から出し直して大窓に送る', () => {
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  const pend = main.slice(main.indexOf('async function showPending'), main.indexOf('const RETRY_MS'));
  expect(pend).toMatch(/keptTitle\(rows, childKept\.clientId/);
  expect(pend).toMatch(/t: 'status'[^\n]*kept \}/);
  expect(main).toMatch(/if \(r\.kind === 'kept'\) childKept = /);
  expect(dlg).toMatch(/m\.kept && m\.kept\.clientId === draft\.clientId && isKept\(\)\) \{\s*\$\('p-title'\)\.textContent = m\.kept\.title;\s*const note = keptSyncedNote\(m\.kept\.title\);\s*if \(note\) \$\('p-note'\)\.textContent = note;/);
});

it('印刷シートの頭: 日付は文字にして溢れさせる（列幅 70 で ### になった）・空の車号は 0 でなく空・前からある工作簿も同じ式に', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const head = xb.slice(xb.indexOf('function writePrintHead'), xb.indexOf('\n}\n', xb.indexOf('function writePrintHead')));
  expect(head).toMatch(/\['日付', `=IFERROR\(TEXT\(XLOOKUP\(\$I\$2,\$\{L\}\[伝票番号\],\$\{L\}\[日付\]\),"yyyy\/m\/d"\),""\)`\]/);
  expect(head).toMatch(/\['車号', `=IFERROR\(XLOOKUP\(\$I\$2,\$\{L\}\[伝票番号\],\$\{L\}\[車号\]\)&"",""\)`\]/);
  const build = xb.slice(xb.indexOf('function buildPrint'), xb.indexOf('function writeProvisionalLine'));
  const up = xb.slice(xb.indexOf('async function upgradePrint'), xb.indexOf('// 下ごしらえは 1 回だけ'));
  expect(build).toMatch(/writePrintHead\(s\)/);
  expect(up).toMatch(/writePrintHead\(s\)/);
  // n/N が在っても頭も n/N も書き直す（前の版の式は B1 を直接引いていた）
  expect(up).not.toMatch(/!== ''\) return/);
  expect(up).toMatch(/writePrintGroup\(s\)/);
});

it('印刷シートの「※未同期」は伝票が見つかって未同期のときだけ（同期後に仮番で引くと空の紙に未同期と出ていた）', () => {
  // 11-18 草稿 v3: 未同期・要確認のときだけ出す形に（見つからない＝s が空・同期済・完了・作廃は出さない）
  const ps = readFileSync(resolve(__dirname, 'printSheet.ts'), 'utf8');
  const line = ps.split('\n').find((l) => l.includes('※未同期（系統にはまだ入っていません）'))!;
  expect(line).toMatch(/IF\(OR\(s="未同期",s="要確認"\),"※未同期/);
});

it('印刷シートの重量は「20.」でなく「20.0」', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  expect(xb).not.toMatch(/'#,##0\.##'/); // 整数で末尾に点が残る書式
  const head = xb.slice(xb.indexOf('function writePrintHead'), xb.indexOf('\n}\n', xb.indexOf('function writePrintHead')));
  expect(head).toMatch(/B9:E24'\)\.numberFormat = Array\(16\)\.fill\(Array\(4\)\.fill\('#,##0\.0#'\)\)/);
});

it('台帳の印刷時刻・記入時刻は日時の書式と幅（既定の幅では ##### だった）・新しい表と列を足したとき', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const fn = xb.slice(xb.indexOf('function stampColumns'), xb.indexOf('\n}\n', xb.indexOf('function stampColumns')));
  expect(fn).toMatch(/\['印刷時刻', '記入時刻'\]/);
  expect(fn).toMatch(/numberFormat = \[\['yyyy\/m\/d h:mm'\]\]/);
  expect(fn).toMatch(/columnWidth = 110/);
  expect(xb.match(/stampColumns\(t\);/g)?.length).toBe(2); // 作るとき・列を足したとき
});

it('紙の「※未同期…」（G28・右端の列）は右揃え: 左の空き列へ溢れて印刷範囲に収まる（右へ溢れて切れた・11-19 jinwa-pc）・前からある工作簿も', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const fn = xb.slice(xb.indexOf('function writePrintState'), xb.indexOf('\n}\n', xb.indexOf('function writePrintState')));
  expect(fn).toMatch(/getRange\(c\.state\)\.format\.horizontalAlignment = 'Right'/);
  const body = xb.slice(xb.indexOf('function writePrintBody'), xb.indexOf('\n}\n', xb.indexOf('function writePrintBody')));
  expect(body).toMatch(/getRange\('G27'\)\.format\.horizontalAlignment = 'Right'/); // 単価は…時点
  const head = xb.slice(xb.indexOf('function writePrintHead'), xb.indexOf('\n}\n', xb.indexOf('function writePrintHead')));
  expect(head).toMatch(/writePrintState\(s\)/);
  const up = xb.slice(xb.indexOf('async function upgradePrint'), xb.indexOf('\n}\n', xb.indexOf('async function upgradePrint')));
  expect(up).toMatch(/writePrintHead\(s\)/);
});

it('台帳の日付は幅 80（既定の幅では ######## だった・11-19 jinwa-pc）・起動のたびに', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const fn = xb.slice(xb.indexOf('function stampColumns'), xb.indexOf('\n}\n', xb.indexOf('function stampColumns')));
  expect(fn).toMatch(/getItem\('日付'\)\.getRange\(\)\.format\.columnWidth = 80/);
  const setup = xb.slice(xb.indexOf('const setup = once'), xb.indexOf('}));', xb.indexOf('const setup = once')));
  expect(setup).toMatch(/stampColumns\(/);
});

it('印刷の紙は A4 横・横 1 縦 1 に縮める・字 12pt（A4 縦で 単価 と 金額 の間で 2 枚に割れた・11-19 jinwa-pc）', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const fn = xb.slice(xb.indexOf('function printPage'), xb.indexOf('\n}\n', xb.indexOf('function printPage')));
  expect(fn).toMatch(/orientation = Excel\.PageOrientation\.landscape/);
  expect(fn).toMatch(/zoom = \{ horizontalFitToPages: 1, verticalFitToPages: 1 \}/);
  expect(fn).toMatch(/paperSize = Excel\.PaperType\.a4/);
  expect(fn).toMatch(/getRange\(PRINT_AREA\)\.format\.font\.size = 12/);
  expect(fn).toMatch(/setPrintArea\(PRINT_AREA\)/);
  // 列の幅の合計（A＋B〜G×6）が A4 横の幅（842pt から余白を引いて約 740pt）に入る
  const a = Number(fn.match(/'A:A'\)\.format\.columnWidth = (\d+)/)?.[1]);
  const b = Number(fn.match(/'B:G'\)\.format\.columnWidth = (\d+)/)?.[1]);
  expect(a + 6 * b).toBeGreaterThanOrEqual(600); // 前の 140＋70×6＝560 は字 12pt で詰まる
  expect(a + 6 * b).toBeLessThanOrEqual(740);
  // 作るとき・前からある工作簿の両方
  for (const name of ['function buildPrint', 'async function upgradePrint']) {
    const body = xb.slice(xb.indexOf(name), xb.indexOf('\n}\n', xb.indexOf(name)));
    expect(body).toMatch(/printPage\(s\)/);
  }
});

it('続き伝票の 2・3 枚目は B1 の ▼ で選ぶ（長い仮番を手で打たない）・手で打った番号も拒まない・前からある工作簿も', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const head = xb.slice(xb.indexOf('function writePrintHead'), xb.indexOf('\n}\n', xb.indexOf('function writePrintHead')));
  expect(head).toMatch(/getRange\('H1:I1'\)\.formulas = \[\['この組の枚', f\.list\]\]/);
  expect(head).toMatch(/rule = \{ list: \{ inCellDropDown: true, source: '=\$I\$1#' \} \}/);
  expect(head).toMatch(/errorAlert = \{ showAlert: false/);
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  expect(main).toMatch(/B1 の ▼ で/);
  expect(main).not.toMatch(/順に変えて/);
});

it('前からある台帳の 印刷時刻・記入時刻 も日時の書式と幅に（列が既に在る工作簿は ##### のままだった・11-18 実機）', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const setup = xb.slice(xb.indexOf('const setup = once('), xb.indexOf('async function run<T>'));
  expect(setup).toMatch(/stampColumns\(/); // 起動に 1 回だけ（書くたびに人が広げた幅を戻さない）
});

describe('面板: 仮番の黄色い帯が 1fr の段を取らない（11-18 実機: ホームで帯が画面の半分まで伸びた）', () => {
  const rule = (sel: string) => {
    const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [...paneCss.matchAll(new RegExp(`(?:^|})\\s*${esc}\\{([^}]*)\\}`, 'gm'))].map((m) => m[1]).join(';');
  };
  const tracks = (d: string) => (/grid-template-rows:([^;]*)/.exec(d)?.[1] ?? '').trim().split(/\s+/);
  it('帯は 3 段目の auto・明細は 4 段目の 1fr（帯が隠れても段がずれない）', () => {
    expect(rule('.prov-bar')).toMatch(/grid-row:3/);
    expect(rule('.entry .scroll')).toMatch(/grid-row:4/);
    expect(tracks(rule('.entry'))).toEqual(['auto', 'auto', 'auto', '1fr']);
  });

  it('開き直し: 閉じた時の標签が 5 枚なら先頭の空の伝票を出さない・面板は覚えた Web の印を init の後に流す', () => {
    const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
    expect(dlg).toMatch(/function restoreTabs[\s\S]{0,400}kept\.length >= MAX_TABS/);
    const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
    expect(main).toMatch(/t: 'init'[\s\S]{0,300}replayFor\(/);
    expect(main).toMatch(/rememberWeb\(/);
  });
  it('画面に出る文字に中国語の「標签」を使わない（日本語は「タブ」・11-18 実機: 保存失敗の文に出た）', () => {
    const files = ['main.ts', 'dialog.ts', 'tabs.ts', 'webWatch.ts', 'reopen.ts', 'sync.ts'];
    const hits = files.flatMap((f) => readFileSync(resolve(__dirname, f), 'utf8').split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .flatMap((l) => [...l.matchAll(/(['`])((?:(?!\1).)*)\1/g)].map((m) => m[2]))
      .filter((t) => t.includes('標签')).map((t) => `${f}: ${t}`));
    expect(hits).toEqual([]);
    expect(readFileSync(resolve(__dirname, 'main.ts'), 'utf8')).toContain('この直しは保存できません'); // 空振りしない（数える対象の文がある）
  });
});

describe('どちらの版: タブが満杯の時（11-18 実機: 5 枚で「新しい伝票にコピー」を押すと窓が閉じ、何もできずに要選択のまま）', () => {
  const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
  it('窓を出す時、満杯ならコピーの釦を押せなくして理由を出す', () => {
    expect(dlg).toMatch(/\$<HTMLButtonElement>\('cf-copy'\)\.disabled = tabs\.length >= MAX_TABS/);
    expect(readFileSync(resolve(__dirname, '../dialog.html'), 'utf8')).toContain('id="cf-full"');
  });
});

it('画面の文に中国語の「工作簿」を出さない（日本語は「ブック」）', () => {
  const src = ['main.ts', 'dialog.ts'].map((f) => readFileSync(resolve(__dirname, f), 'utf8')).join('\n');
  const shown = [...src.matchAll(/(?:msg\(|textContent = )`([^`]*)`/g)].map((m) => m[1]);
  expect(shown.length).toBeGreaterThan(5); // 空振りしない
  expect(shown.filter((t) => t.includes('工作簿'))).toEqual([]);
});

it('名簿・品目の書き込みは serial で包む（同時に 2 本走らせない）', () => {
  const src = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  expect(src).toMatch(/const refreshCustomers = serial\(async \(\) => \{/);
  expect(src).toMatch(/const refreshProducts = serial\(async \(\) => \{/);
});

it('🔴 新しいブックの下ごしらえ: シートは 1 回だけ作る（ws(0) を 2 回呼ぶと 2 回目も worksheets.add して「同じ名前…既に存在」・11-18 実機 WorksheetCollection.add）', () => {
  const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const body = src.slice(src.indexOf('async function ensure('), src.indexOf('async function refreshFormulas('));
  expect((body.match(/ws\(0\)/g) ?? []).length).toBeGreaterThan(1); // 空振りしない: 2 回呼ぶ形が今もある
  expect(body).toMatch(/const ws = \(i: number\) => \(made\[i\] \?\?= /);
});

it('🔴 開いていた標签・Web の印はブックごとの鍵（同じ PC の 2 冊で混ざらない・bookStore.ts）', () => {
  const src = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  expect(src).not.toMatch(/(load|save)(<[^>]*>)?\('xl\.(tabs|webSeen)'/);
  expect(src).toMatch(/mine(<[^>]*>)?\('xl\.tabs'/);
  expect(src).toMatch(/mine(<[^>]*>)?\('xl\.webSeen'/);
});

describe('台帳: Web で替わった行は紫の底（草稿 v3・その日だけ）', () => {
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  it('🔴 行を塗る（状態・系統金額・系統合計は自分の色があるので塗らない）', () => {
    expect((xb.match(/paintWeb\(body, /g) ?? []).length).toBe(2); // 直した行・入れ替えた行の 2 か所
    expect(xb).toMatch(/const OWN_FILL = new Set<LedgerColumn>\(\['状態', '系統金額', '系統合計'\]\)/);
  });
  it('🔴 日が替わって最初に開いた時に紫の底を消す（ブックごとに覚える）', () => {
    expect(xb).toMatch(/async clearWebFill\(\)/);
    expect(main).toMatch(/mine<string>\('xl\.webFillDay', ''\) !== today\(\)/);
  });
});

describe('売鉄の結果の枠: 長い保存先（空白の無いパス）でも枠が面板の外へ出ない（2026-12-21 Mac 実機で 350px の面板に 563px）', () => {
  it('🔴 .sl-res>p は途中でも折り返す', () => {
    const d = /\.sl-res>p\{([^}]*)\}/.exec(paneCss)?.[1];
    expect(d).toMatch(/overflow-wrap\s*:\s*anywhere/);
  });
});
