import { describe, expect, it } from 'vitest';

const sources = import.meta.glob(['/src/**/*.tsx', '!/src/**/*.test.tsx', '!/src/components/ui/DateField.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/**
 * 日付欄は読めない字のとき値を直前の有効値のまま持つ。保存を直に呼ぶ釦はこの誤りを見ないと、
 * 打ち直したつもりの日付を捨てて古い値で保存し、「保存しました」と言って閉じる。
 * 下の例外は「押しても何も書かない絞り込み」か「原生の form 検査（setCustomValidity）が止める」物だけ。
 */
const EXEMPT: Record<string, string> = {
  'components/cash/CashSafeFinalizeDialog.tsx': 'form の検査が止める',
  'components/counter/CorporateQuickDialog.tsx': 'form の検査が止める',
  'pages/OffSlipChargeStatsPage.tsx': '絞り込み',
  'pages/Reports.tsx': '絞り込み',
};

function tagsOf(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<DateField\b/g)) {
    let i = m.index + m[0].length;
    let depth = 0;
    while (i < src.length && !(depth === 0 && src.startsWith('/>', i))) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      i++;
    }
    out.push(src.slice(m.index, i));
  }
  return out;
}

const isFilter = (tag: string) => /kind="(range|month)"/.test(tag) || /\breadOnly\b/.test(tag);

describe('日付欄の字が読めないとき保存を止める', () => {
  const rel = (p: string) => p.replace(/^\/src\//, '');
  const all = Object.entries(sources).flatMap(([path, src]) => tagsOf(src).map(tag => ({ file: rel(path), tag })));

  it('母数: 日付欄を使う所を実際に読めている', () => {
    expect(all.length).toBeGreaterThan(30);
    expect(all.some(x => x.file === 'components/receivables/DueDateEditor.tsx')).toBe(true);
    for (const f of Object.keys(EXEMPT)) expect(all.some(x => x.file === f), f).toBe(true);
  });

  it('🔴 値を書く日付欄はどれも onErrorChange で誤りを受け取る', () => {
    const bad = all.filter(x => !EXEMPT[x.file] && !isFilter(x.tag) && !/onErrorChange=/.test(x.tag)).map(x => x.file);
    expect(bad).toEqual([]);
  });

  it('🔴 onErrorChange で受けた誤りは保存の判定に使う（受けただけで捨てない）', () => {
    for (const [path, src] of Object.entries(sources)) {
      for (const m of src.matchAll(/onErrorChange=\{(set\w+)\}/g)) {
        const name = m[1].slice(3);
        const v = name[0].toLowerCase() + name.slice(1);
        expect(new RegExp(`(!!|!)${v}\\b|if \\(${v}\\)`).test(src), `${rel(path)} ${v}`).toBe(true);
      }
    }
  });
});
