import { describe, expect, it } from 'vitest';
import compactCss from '../styles/entry-compact.css?raw';
import orderEntryCss from '../styles/order-entry.css?raw';
import slipFormSrc from './SlipForm.tsx?raw';
import { enUS } from '../i18n/locales/en-US';

/**
 * 開単の客の行: 車牌詳細の列が中身で伸びると、余りを貰う顧客名の枠が潰れる（2026-11-04 実測: 1280 幅・老客の
 * 「顧客台帳から」で枠 186px・字の余地 14px。英語は 176px で行が 41px はみ出した）。車牌を入れただけで枠が動くのは裁定 111 にも反する。
 * jsdom は layout しないので、ここは幅を担う宣言だけを守る。実測の数字は PR に残してある。
 */
const rule = (css: string, sel: string) => css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

describe('開単の客の行: 顧客名の枠を潰さない', () => {
  it('車牌詳細の列は中身に関わらず固定幅（空・地名 4 字・台帳由来で同じ）', () => {
    const declared = rule(compactCss, '.entry-form--compact .entry-form__plate-detail');
    // 11-24 黄金比で 200 にしたら地名 4 字（伊勢志摩）＋分類 3 桁＋かな で「伊勢…」に切れた（本番）。ヒラギノは 212 で入る → 余裕込み 216
    const px = Number(declared.match(/width:\s*(\d+)px/)?.[1] ?? 0);
    expect(px).toBeGreaterThanOrEqual(212);
  });

  it('枠に入らない地名は列を広げず字だけ省略する', () => {
    expect(rule(orderEntryCss, '.entry-plate-detail-trigger')).toMatch(/overflow:\s*hidden/);
    expect(slipFormSrc).toMatch(/data-testid="plate-region"[^>]*truncate|truncate[^>]*data-testid="plate-region"/);
  });

  it('「顧客台帳から」は PC では見出しの行へ（釦の中で列を広げない）', () => {
    const label = slipFormSrc.indexOf('data-testid="plate-from-master"');
    const trigger = slipFormSrc.indexOf('className={`entry-plate-detail-trigger');
    expect(label).toBeGreaterThan(0);
    expect(trigger).toBeGreaterThan(0);
    expect(label).toBeLessThan(trigger);
  });

  it('🔴 車号は 4 桁が必ず入る幅（2026-11-24 本番: 150px 固定で値が入ると字の余地 70px・「8888」は 72〜89px で 4 桁目が切れた）', () => {
    // 列を px で決め打ちしない（字幅は書体・皮肤で 1.3 倍違う）。幅は入力欄が数字の字幅から出す
    expect(slipFormSrc).toContain('entry-form__plate relative w-full md:w-auto md:shrink-0');
    expect(slipFormSrc).not.toMatch(/entry-form__plate relative[^"]*md:w-\[\d+px\]/);
    const declared = rule(compactCss, '.entry-form--compact .entry-form__plate input.entry-customer-plate');
    // 4ch＝数字 4 字・0.16em＝字間 .04em×4・84px＝値が入ったときの左右の余白 40px×2（🔍 と ✕）＋枠 2px＋余裕 2px
    expect(declared).toMatch(/width:\s*calc\(4ch \+ 0\.16em \+ 84px\)/);
    // 84px の前提: 値が入ると左右 40px（px-10）・字間 .04em。どちらかを変えたら上の式も測り直す
    expect(slipFormSrc).toMatch(/entry-customer-plate w-full[^`]*\$\{\s*tab\.plateNo \? 'px-10'/);
    expect(rule(orderEntryCss, '.entry-form .entry-customer-plate')).toMatch(/letter-spacing:\s*\.04em/);
  });

  it('狭い容器は間隔だけ詰める（確認区には触らない）', () => {
    const narrow = compactCss.match(/@container entry-body \(max-width: 1500px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(narrow.length).toBeGreaterThan(20);   // 規則を拾えていること
    // 旧 184px（狭い容器で車号を 200→184 へ詰めていた）は、既定が 150 になったので逆に広げてしまう
    expect(narrow).not.toMatch(/\.entry-form__plate\s*\{[^}]*width/);
    expect(narrow).toMatch(/\.entry-form__identity\s*\{[^}]*column-gap:\s*16px/);
    expect(narrow).not.toContain('entry-zone-c');
    expect(rule(compactCss, '.entry-form .entry-zone-c')).toMatch(/width:\s*375px/);
  });

  it('高い画面（≥1000px）で出る見出しが車両の組を広げない —— 容器の幅を問わず PC 全部（右栏の版は容器が 1500 を超え、組が約 111px 広がっていた）', () => {
    const narrow = compactCss.match(/@container entry-body \(max-width: 1500px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    // flex の折り返しは最大内容幅に見出しの字幅も足す。grid の 2 列なら見出しは列幅を決めない
    const pc = compactCss.match(/@media \(min-width: 768px\) \{\n(\s*\.entry-form--compact \.entry-form__vehicle-group \{[^}]*\}\n[^}]*\})\n\}/)?.[1] ?? '';
    expect(pc).toMatch(/\.entry-form__vehicle-group\s*\{[^}]*display:\s*grid/);
    expect(pc).toMatch(/\.entry-form__group-title\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
    expect(narrow).not.toContain('entry-form__vehicle-group');   // 狭い容器だけに閉じ込めない
    // 高い画面だけの区切り線の余白も、狭い容器では顧客名へ回す（高さで枠の幅を変えない）
    expect(narrow).toMatch(/\.entry-form__name\s*\{[^}]*padding-inline-start:\s*0/);
  });

  it('顧客名の列に下限があり、入らなければ確認区を次の行へ送る（1024〜1100 幅で枠が確認区に重なった）', () => {
    const narrow = compactCss.match(/@container entry-body \(max-width: 1500px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(narrow).toMatch(/\.entry-form__name\s*\{[^}]*min-width:\s*200px/);
    // 最大 435（車号 203〔v9 皮肤 38px・ヒラギノ〕＋16＋車牌詳細 216）＋16＋200（顧客名）＋16＋375（確認区）＋カードの余白 34 ≈ 1076 → 1084。これより狭いと 1 行に入らない
    // （1056 は既定皮肤の車号 178 で数えていた。v9 では 1057〜1081 で組が縮み顧客名が押される）
    const tooNarrow = compactCss.match(/@container entry-body \(max-width: 1084px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(tooNarrow).toMatch(/\.entry-form__identity\s*\{[^}]*flex-wrap:\s*wrap/);
    // 組が縮むと顧客名が車牌詳細に重なる（1024 幅で組 269px・枠 x=371 を実測）
    expect(tooNarrow).toMatch(/\.entry-form__vehicle-group\s*\{[^}]*flex-shrink:\s*0/);
  });

  it('字は放大鏡の手前で止まる（右の余白 142px＝枠の右端から放大鏡の左端まで・A #1317 指摘）', () => {
    expect(slipFormSrc).toContain("'pl-4 pr-[8.875rem]'");
    expect(slipFormSrc).not.toContain("'pl-4 pr-[8.5rem]'");
  });

  it('省略された名前は鼠标を載せれば全文が読める', () => {
    expect(slipFormSrc).toMatch(/data-tour="customer-name"[\s\S]{0,120}title=\{tab\.customerName \|\| undefined\}/);
  });

  it('英語の文言は 200px の列に収まる長さ', () => {
    expect(enUS['slip.plate.detailEmpty'].length).toBeLessThanOrEqual(24);
    expect(enUS['slip.plate.fromMaster'].length).toBeLessThanOrEqual(12);
  });
});
