// @vitest-environment jsdom
//
// 手袋版の版面（大王 11-10 卡答・D 稿 KhBhxsTwDTxJV5ApcJZmxm・2.0 批復）: 上の帯・車の行・下の帯。
// 下の帯は 3 格（左「＋ 次の品目」｜まん中 状態の一行｜右 送信）・主釦 120・合計 kg と「外場」の札は出さない（⑥）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox, openDedField } from './fieldRows.testHelper';
import fieldCss from './field.css?raw';
import sheetsSrc from './FieldSheets.tsx?raw';

const TABLE_ONLY_CLASSES = ['fm-rno', 'fm-wded'];

afterEach(cleanup);

describe('手袋版の下の帯と上の帯', () => {
  it('🔴 下の帯は「＋ 次の品目」・状態の一行・送信の 3 つだけ。合計 kg・品目数・「外場」の札は無い', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const co = document.querySelector('.fm-co')!;
    expect(co.firstElementChild?.getAttribute('data-testid')).toBe('field-next-row');
    expect(screen.getByTestId('field-next-row').textContent).toBe('＋ 次の品目');
    expect(co.querySelector('[data-testid="field-status-line"]')).not.toBeNull();
    expect(co.querySelector('[data-testid="field-send"]')).not.toBeNull();
    expect(document.querySelector('.fm-sum')).toBeNull();
    expect(document.querySelector('.fm-id')).toBeNull();
    expect(co.textContent).not.toMatch(/kg|外場/);
  });

  it('「＋ 次の品目」は行を足す（品目の層が開く）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-next-row'));
    expect(screen.getByTestId('field-product-sheet')).toBeTruthy();
  });

  it('上の帯の ＋ は何台あっても字つきの広い釦「＋ 新しい車」（読み上げ名は「新しい車」のまま・v2）', async () => {
    const port = createFakeFieldPort('input');
    const tabs = await port.openTabs();
    expect(tabs.length).toBeGreaterThan(0); // 母数: 1 台以上ある時は下で 1 台ずつ消す
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    // v2（裁定 278〔仮番〕）: 車卡は 3 枠固定なので、何台あっても字つき
    expect(screen.getByLabelText('新しい車').textContent).toBe('＋ 新しい車');
    cleanup();
    for (const t of tabs) await port.discard(t);
    render(<FieldPage port={port} initialLang="ja" />);
    const plus = await screen.findByLabelText('新しい車');
    expect(plus.textContent).toBe('＋ 新しい車');
    expect(plus.className).toContain('wide');
  });

  it('🔴 寸法: 上の帯 64・明細は 168 から下の帯の上 143 まで・下の帯 136・主釦 120（低い画面でも帯は同じ）', () => {
    expect(fieldCss).toMatch(/\.fm-tabs,\.fm-app\.cmp \.fm-tabs\{height:64px\}/);
    expect(fieldCss).toMatch(/\.fm-items,\.fm-app\.cmp \.fm-items\{top:168px;bottom:143px\}/);
    expect(fieldCss).toMatch(/\.fm-co,\.fm-app\.cmp \.fm-co\{height:136px;display:grid;grid-template-columns:430px minmax\(0,1fr\) 430px/);
    expect(fieldCss).toMatch(/\.fm-app \.fm-co \.fm-btns \.fm-btn\{height:120px/);
    expect(fieldCss).toMatch(/\.fm-app \.fm-co \.fm-next\{height:120px/);
  });
});

// 紙のメモ版（大王 11-12 問答卡「挪进键盘」・259 ⑤ を覆す）: 明細の 1 行は 品名｜重さ｜✕。皮重・ダスト・重量引は重さの鍵盤の「引く」の札。
describe('紙のメモ版の明細（品名｜重さ｜✕・▲▼）', () => {
  const rowOf = (i: number) => screen.getAllByTestId('field-row')[i];
  const noteOf = (i: number) => rowOf(i).querySelector('[data-testid="field-ded-note"]');
  const grossOf = (i: number) => rowOf(i).querySelector('[data-testid="field-cell-gross"]') as HTMLInputElement;

  it('🔴 1 行は 3 格だけ（品名｜重さ｜✕）。「▸ 引く」の釦も子行も無い', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(rowOf(0).children).toHaveLength(3);
    expect(document.querySelectorAll('.fm-table col')).toHaveLength(3);
    expect(document.querySelector('[data-testid="field-ded"]')).toBeNull();
    expect(document.querySelector('.fm-table tr.fm-sub')).toBeNull();
    expect(rowOf(0).querySelectorAll('input[data-wcell]')).toHaveLength(1); // 見せる重さは総重量だけ
  });

  it('引く物がある行だけ重さの右下に小さく「引 −X kg」。無い行は何も書かない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('860.0');
    expect(noteOf(0)).toBeNull();
    expect(noteOf(1)!.textContent).toBe('引 −43.0 kg'); // 860kg × 5%
  });

  it('🔴 重さを押すと鍵盤の頭に「総重量｜引く」。引くの中は 皮重・ダスト・重量引 の 3 枚', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.pointerDown(grossOf(0)); fireEvent.click(grossOf(0));
    expect(screen.getByTestId('field-pad-tab-gross').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByTestId('field-pad-tab-ded'));
    expect(screen.getByTestId('field-pad-tab-ded').getAttribute('aria-selected')).toBe('true');
    expect(['tare', 'dust', 'deduction'].map((f) => screen.getByTestId(`field-pad-ded-${f}`).textContent?.replace(/[✓⚖複\s]/g, ''))).toEqual(['皮重', 'ダスト', '重量引']);
    expect(screen.getByTestId('field-pad-ded-tare').getAttribute('aria-pressed')).toBe('true'); // 引くを押すと最初は皮重
  });

  it('🔴 引くで皮重を打って「決定」→ 行の右下に「引 −3.0 kg」・総重量はそのまま', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    openDedField(rowOf(0), 'tare');
    fireEvent.click(screen.getByLabelText('key 3'));
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(noteOf(0)!.textContent).toBe('引 −3.0 kg');
    expect(grossOf(0).value).toBe('120.0');
  });

  it('🔴 札を行き来して打った物は「決定」でまとめて残り、「取消」なら行ごと元どおり（総重量も引くも）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.pointerDown(grossOf(0)); fireEvent.click(grossOf(0));
    fireEvent.click(screen.getByLabelText('key 9'));
    fireEvent.click(screen.getByTestId('field-pad-tab-ded'));
    fireEvent.click(screen.getByLabelText('key 5'));
    fireEvent.click(screen.getByTestId('field-weight-cancel'));
    expect(grossOf(0).value).toBe('120.0');
    expect(noteOf(0)).toBeNull();
    fireEvent.pointerDown(grossOf(0)); fireEvent.click(grossOf(0));
    fireEvent.click(screen.getByLabelText('key 9'));
    fireEvent.click(screen.getByTestId('field-pad-tab-ded'));
    fireEvent.click(screen.getByLabelText('key 5'));
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(grossOf(0).value).toBe('9.0');
    expect(noteOf(0)!.textContent).toBe('引 −5.0 kg');
  });

  it('▲▼ は 1 行ずつ。上端で ▲ は灰色、「a–b／n」で今どこかを言う（v2・278）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const n = screen.getAllByTestId('field-row').length;
    expect(n).toBe(3); // 母数: 偽ポートの「入力中」の車は 3 行（jsdom の窓 768 で 1 画面 3 行）
    const up = screen.getByTestId('field-scroll-up') as HTMLButtonElement;
    const down = screen.getByTestId('field-scroll-down') as HTMLButtonElement;
    expect(up.disabled).toBe(true);
    expect(screen.getByTestId('field-scroll-label').textContent).toBe('1–3／3');
    expect(down.disabled).toBe(false); // 4 行目に空行（次の品目）がある
    fireEvent.click(down);
    expect(up.disabled).toBe(false);
    expect(down.disabled).toBe(true);
    expect(screen.getByTestId('field-scroll-label').textContent).toBe('2–3／3');
    fireEvent.click(up);
    expect(screen.getByTestId('field-scroll-label').textContent).toBe('1–3／3');
  });

  it('🔴 行の ✕：確認に替わるのは押した行だけ・下の行の並びは動かさない・取消で元どおり（111）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const shape = () => Array.from(document.querySelectorAll('.fm-table tbody > tr')).map((tr) => tr.getAttribute('data-testid') ?? tr.className);
    const before = shape();
    expect(before.slice(0, 3)).toEqual(['field-row', 'field-row', 'field-row']); // 母数
    fireEvent.click(rowOf(0).querySelector('[data-testid="field-row-x"]')!);
    expect(shape()).toEqual(['field-row-ask', ...before.slice(1)]);
    fireEvent.click(screen.getByTestId('field-row-ask-no'));
    expect(shape()).toEqual(before);
  });

  it('▲▼ は滾らない間（1 画面に収まる）は淡い（idle）・滾れるなら普通', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.getByTestId('field-scroll').className).not.toContain('idle'); // 実の行 3＋空行 1（▼ が押せる）
    cleanup();
    const port = createFakeFieldPort('input');
    for (const t of await port.openTabs()) await port.discard(t); // 車が 1 台も無い＝空行だけ
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByTestId('field-blank-vehicle');
    expect(screen.getByTestId('field-scroll').className).toContain('idle');
    expect((screen.getByTestId('field-scroll-down') as HTMLButtonElement).disabled).toBe(true);
  });

  it('CSS（v2・278）: 旧い行 132 の規則は残っていない・子行の規則も無い・▲▼ は 100×116・淡いのは .idle・行番号の類名は品名層の .fm-rn と別', () => {
    const css = fieldCss.replace(/\s+/g, ' ');
    expect(css).not.toContain('height:132px');
    expect(css).not.toContain('fm-sub');
    expect(css).toContain('.fm-gscroll.idle{opacity:.3}');
    expect(css).toContain('.fm-gscroll button{width:100px;height:116px;');
    expect(css).toMatch(/\.fm-table \.fm-rno\{position:absolute/);
    expect(css).not.toMatch(/(^|\})\s*\.fm-rn\{position:absolute/); // 車番の層の格子（.fm-rn）を壊さない
  });

  it('CSS: 明細の表で足した類名（行番号・引いた量の小さい字）は .fm-table の中だけで定義し、他の層は使わない（11-10 実ブラウザで .fm-cl が車牌層の格子と撞いて縦書きになった）', () => {
    const css = fieldCss.replace(/\s+/g, ' ');
    for (const c of TABLE_ONLY_CLASSES) {
      const all = css.match(new RegExp(`\\.${c}(?![\\w-])`, 'g')) ?? [];
      const scoped = css.match(new RegExp(`\\.fm-table \\.${c}(?![\\w-])`, 'g')) ?? [];
      expect([c, all.length]).toEqual([c, scoped.length]);
      expect(scoped.length).toBeGreaterThan(0);
      expect(sheetsSrc.includes(`"${c}"`) || sheetsSrc.includes(`${c} `) || sheetsSrc.includes(` ${c}"`)).toBe(false);
    }
  });
});

describe('手袋版の品名の層（首頁 12 枡・新裁定 ①）', () => {
  const openRowB = async (port = createFakeFieldPort('input')) => {
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getAllByTestId('field-row')[1].querySelector('button.pn')!); // 車番 1234 の 2 行目
    return port;
  };
  const kindIs = (k: string) => waitFor(() => expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe(k));
  const names = () => screen.getAllByTestId('field-usual-tile').map((t) => t.querySelector('.in')!.textContent);
  const slots = () => screen.getByTestId('field-usual').querySelectorAll(':scope > button, :scope > .ph').length;

  it('「この車」札はこの車の品目だけ・全店で補った枡には付かない・枡は常に 12 席', async () => {
    await openRowB();
    expect(slots()).toBe(12); // 読む前から 12 席（111）
    const why = () => screen.getByTestId('field-usual').querySelector('[role="status"]') as HTMLElement;
    expect(why().hidden).toBe(true); // 「読めません」の一言は常駐・読めている間は隠すだけ（111）
    await kindIs('vehicle');
    expect(why().hidden).toBe(true);
    const tiles = screen.getAllByTestId('field-usual-tile');
    expect(tiles).toHaveLength(12);
    expect(tiles.map((t) => !!t.querySelector('.car'))).toEqual([true, true, true, true, false, false, false, false, false, false, false, false]);
  });

  it('新しい車（この車の記録なし）: 全店 12・「この車」札は 1 つも無い', async () => {
    const port = createFakeFieldPort('input');
    const base = await port.usualProducts!('9999', { signal: new AbortController().signal });
    vi.spyOn(port, 'usualProducts').mockImplementation(async (no) => ({ ...(base as Extract<typeof base, { ok: true }>), number: no, vehicle: [] }));
    await openRowB(port);
    await kindIs('shop');
    expect(screen.getAllByTestId('field-usual-tile')).toHaveLength(12);
    expect(screen.getByTestId('field-usual').querySelector('.car')).toBeNull();
  });

  it('凑不满: 全店が 3 つしか無ければ 3 枡＋空席 9（席は詰めない）', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'usualProducts').mockImplementation(async (no) => ({ ok: true, number: no, vehicle: [], shop: [{ productId: '2', count: 9 }, { productId: '1', count: 5 }, { productId: '3', count: 1 }] }));
    await openRowB(port);
    await kindIs('shop');
    expect(names()).toEqual(['鉄くず（H2）', '込銅（上）', 'アルミ缶']);
    expect(screen.getByTestId('field-usual').querySelectorAll('.ph')).toHaveLength(9);
  });

  it('読めない: 12 席は空のまま一言・「全部の品目」から分類→品名で選べる', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'usualProducts').mockResolvedValue({ ok: false, status: 500 });
    await openRowB(port);
    await kindIs('failed');
    expect(screen.getByTestId('field-usual').querySelectorAll('.ph')).toHaveLength(12);
    expect((screen.getByTestId('field-usual').querySelector('[role="status"]') as HTMLElement).hidden).toBe(false);
    expect(screen.getByTestId('field-usual').querySelector('[role="status"]')!.textContent).toBe('いつもの品目を読めません。「全部の品目」から選べます');
    fireEvent.click(screen.getByTestId('field-usual-all'));
    expect(screen.queryByTestId('field-usual')).toBeNull();
    fireEvent.click(screen.getByTestId('field-pick-home')); // 分類の層から首頁へ戻れる
    expect(screen.getByTestId('field-usual')).toBeTruthy();
    expect(screen.queryByTestId('field-cats')).toBeNull();
  });

  it('同じ車で読み直した答えの順が変わっても、出ている枡は動かない（換車でだけ並べ直す）', async () => {
    const port = createFakeFieldPort('input');
    const ask = vi.spyOn(port, 'usualProducts');
    await openRowB(port);
    await kindIs('vehicle');
    const first = names();
    fireEvent.click(screen.getByTestId('field-pick-close'));
    // 5 分過ぎて聞き直す → この車の 1 位と 2 位が入れ替わった答え
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60_000);
    ask.mockImplementation(async (no) => ({ ok: true, number: no, vehicle: [{ productId: '2', count: 9 }, { productId: '1', count: 5 }, { productId: '18', count: 2 }, { productId: '3', count: 1 }], shop: [] }));
    fireEvent.click(screen.getAllByTestId('field-row')[1].querySelector('button.pn')!);
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(names()).toHaveLength(4)); // 全店なし＝新しい答えが描かれた
    expect(names()).toEqual(first.slice(0, 4));
    clock.mockRestore();
  });

  it('🔴 枡の字は品名の長さで揺れない（4 字も 7 字も 34px・11-12 統一）', async () => {
    await openRowB();
    await kindIs('vehicle');
    const tiles = screen.getAllByTestId('field-usual-tile');
    const px = (name: string) => (tiles.find((t) => t.querySelector('.in')!.textContent === name)!.querySelector('.in') as HTMLElement).style.fontSize;
    expect(px('アルミ缶')).toBe('34px');
    expect(px('雑線（被覆線）')).toBe('34px');
  });

  it('全部の品目 → 11 分類が出る（catsBox で開ける）', async () => {
    await openRowB();
    expect(catsBox().querySelectorAll('[data-testid="field-cat"]')).toHaveLength(11);
  });
});
