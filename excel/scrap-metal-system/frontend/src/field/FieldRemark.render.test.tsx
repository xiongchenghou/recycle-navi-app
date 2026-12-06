// @vitest-environment jsdom
//
// 備考の面板の「よく使う備考」と欄の ×（大王 11-01 改動清单 第二版 第 6 条・D 草稿 AMLUzjtuwgaHBu9hg1eVwr）。
// 一覧は PC 開単の備考の▼と同じ（GET /field-agent/remarks）。押すと欄の字がその句に替わる。備考の釦の位置は変えない。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { FieldRemarkSheet } from './FieldSheets';
import { FIELD_COPY } from './fieldCopy';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FieldPortEvent } from './fieldPort';
import fieldCss from './field.css?raw';

afterEach(cleanup);

const ja = FIELD_COPY.ja;
const input = () => screen.getByTestId('field-remark-input') as HTMLInputElement;

describe('備考の面板', () => {
  it('🔴 よく使う備考を大きな釦で並べ、押すと欄がその句に替わり（選んだ釦は青）、「決定」でその句', () => {
    const onDone = vi.fn();
    render(<FieldRemarkSheet value="" remarks={['雨濡れあり', '後日精算', '袋込み']} copy={ja} onDone={onDone} />);
    expect(screen.getByText(ja.remarkCommon)).toBeTruthy();
    const list = screen.getByTestId('field-remark-common');
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['雨濡れあり', '後日精算', '袋込み']);
    fireEvent.click(within(list).getByText('後日精算'));
    expect(input().value).toBe('後日精算');
    expect(within(list).getByText('後日精算').getAttribute('aria-pressed')).toBe('true');
    expect(within(list).getByText('後日精算').className).toContain(' on');
    expect(within(list).getByText('袋込み').getAttribute('aria-pressed')).toBe('false');
    // 別の句を押すと置き換え（足さない）
    fireEvent.click(within(list).getByText('袋込み'));
    expect(input().value).toBe('袋込み');
    expect(onDone).not.toHaveBeenCalled(); // 押しただけでは送らない
    fireEvent.click(screen.getByText(ja.ok));
    expect(onDone).toHaveBeenCalledWith('袋込み');
  });

  it('🔴 欄の × は字があるときだけ・押すと空（確認なし）。一覧があれば鍵盤を自分からは出さない', () => {
    render(<FieldRemarkSheet value="雨濡れあり" remarks={['雨濡れあり']} copy={ja} onDone={vi.fn()} />);
    expect(document.activeElement).not.toBe(input());
    fireEvent.click(screen.getByTestId('field-remark-x'));
    expect(input().value).toBe('');
    expect(screen.queryByTestId('field-remark-x')).toBeNull();
  });

  it('一覧が無い（読めない・口が無い）ときは従来どおり字を打つ欄だけ・鍵盤を出す', () => {
    render(<FieldRemarkSheet value="" remarks={[]} copy={ja} onDone={vi.fn()} />);
    expect(screen.queryByTestId('field-remark-common')).toBeNull();
    expect(screen.queryByText(ja.remarkCommon)).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it('🔴 画面：PC の▼の一覧を口から読み、⋯ の「✎ 備考」で開いた面板に出す', async () => {
    const port = createFakeFieldPort('input');
    const read = vi.spyOn(port, 'commonRemarks').mockResolvedValue({ ok: true, remarks: ['計量のみ', '油付き'] });
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await waitFor(() => expect(read).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-remark'));
    expect(within(screen.getByTestId('field-remark-common')).getAllByRole('button').map((b) => b.textContent)).toEqual(['計量のみ', '油付き']);
  });
});

// 手袋版 ⑦（大王 11-10・2.0 批復）: 帯の備考の欄と車の行の「✎ 備考」は無くなり、備考は ⋯ の「✎ 備考」から面板で打つ。
// 以前この節は「帯の欄」と面板の食い違いを守っていた。欄が無くなったので、同じ保存の約束（送り中の覚え・送り直し・同じ字は送らない）を面板の経路で守る。
describe('✎ 備考は ⋯ の中（手袋版 ⑦・裁定 176 ⑥ の位置を覆す）と保存の約束', () => {
  const menuBtn = () => screen.getByTestId('field-menu');
  const openPanel = () => { fireEvent.click(menuBtn()); fireEvent.click(screen.getByTestId('field-remark')); };
  /** 面板で字を打って「決定」 */
  const decide = (v: string) => { openPanel(); fireEvent.change(input(), { target: { value: v } }); fireEvent.click(screen.getByText(ja.ok)); };
  /** ⋯ の備考の項に出ている今の字（開いて読んで閉じる） */
  const shown = () => { fireEvent.click(menuBtn()); const t = screen.getByTestId('field-remark').querySelector('.sub')?.textContent ?? ''; fireEvent.click(menuBtn()); return t; };
  const start = async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'commonRemarks').mockResolvedValue({ ok: true, remarks: ['計量のみ'] });
    const real = port.saveRemark.bind(port); // spy より先に取る（後だと自分を呼び続けて止まらない）
    const save = vi.spyOn(port, 'saveRemark');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    return { port, save, real };
  };
  /** start ＋ 端末の外からの読み直し（tabs の知らせ）を流す口 */
  const startWithEvents = async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'commonRemarks').mockResolvedValue({ ok: true, remarks: ['計量のみ'] });
    const real = port.saveRemark.bind(port);
    const save = vi.spyOn(port, 'saveRemark');
    let listener: (e: FieldPortEvent) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { listener = l; return sub(l, o); };
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    return { port, save, real, emit: (e: FieldPortEvent) => act(() => listener(e)) };
  };

  it('🔴 差し戻しの札の字は 1 行で切る（✎ の分だけ狭い幅で 1 字ずつ折れ、札が車の行を突き抜けない）', () => {
    expect(fieldCss).toMatch(/\.fm-alert > span:last-child,\.fm-alert small\{[^}]*white-space:nowrap[^}]*overflow:hidden/);
  });

  it('🔴 差し戻しの札は ↩ が切れない幅より縮まない（幅 1000 で札 28px・↩ が半分になった）。場所は車両詳細の格が譲る', () => {
    // 札の最小幅 = ↩ 34 + 左右の余白 14×2 = 62（幅 1200 未満は余白を 14 に揃える）
    expect(fieldCss).toMatch(/\.fm-alert\{[^}]*flex:0 1 auto;min-width:62px/);
    expect(fieldCss).toMatch(/\.fm-app\.tight \.fm-alert\{padding-left:14px;padding-right:14px\}/);
    // 差し戻しの時だけ縮めると切替で動くので、この幅ではいつも 260（裁定 111）
    expect(fieldCss).toMatch(/\.fm-app\.tight:not\(\.nar\) \.fm-platebtn\{min-width:260px\}/);
  });

  it('🔴 ✎ 備考と 🕘 履歴は ⋯ の中にいつもある。画面の上には帯の欄も ✎ の釦も履歴の釦も出さない', async () => {
    await start();
    expect(document.querySelector('.fm-rem')).toBeNull();
    expect(document.querySelector('.fm-remb')).toBeNull();
    expect(document.querySelector('.fm-hist')).toBeNull();
    fireEvent.click(menuBtn());
    const list = screen.getByTestId('field-menu-list');
    expect(within(list).getByTestId('field-remark').textContent).toContain('✎ 備考');
    expect(within(list).getByTestId('field-history').textContent).toContain('🕘 履歴');
    fireEvent.click(screen.getByTestId('field-remark'));
    expect(screen.getByTestId('field-remark-input')).toBeTruthy();
    expect(screen.queryByTestId('field-menu-list')).toBeNull();
  });

  it('🔴 面板で決めた備考は ⋯ の項に今の字として出て、開き直すとその字・同じ字のまま決定しても送り直さない', async () => {
    const { port, save } = await start();
    await waitFor(() => expect(port.commonRemarks).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    openPanel();
    fireEvent.click(within(screen.getByTestId('field-remark-common')).getByText('計量のみ'));
    fireEvent.click(screen.getByText(ja.ok));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(shown()).toBe('計量のみ'));
    openPanel();
    expect(input().value).toBe('計量のみ');
    fireEvent.click(screen.getByText(ja.ok));
    await new Promise((r) => setTimeout(r, 0));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('🔴 保存が返る前に開き直すと、面板は送り中の字で開く。「キャンセル」しても古い字へ戻さない', async () => {
    const { save, real } = await start();
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    save.mockImplementation(async (t, v) => { await gate; return real(t, v); });
    decide('打ちかけ');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    openPanel();
    expect(input().value).toBe('打ちかけ');
    fireEvent.click(screen.getByText(ja.cancel));
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(save.mock.calls.every((c) => c[1] === '打ちかけ')).toBe(true);
    await waitFor(() => expect(shown()).toBe('打ちかけ'));
  });

  it('🔴 保存が返る前に面板で空にして決定：空も保存し、送り中の字を残さない（Codex #1365）', async () => {
    const { save, real } = await start();
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    save.mockImplementation(async (t, v) => { await gate; return real(t, v); });
    decide('打ちかけ');
    openPanel();
    fireEvent.click(screen.getByTestId('field-remark-x'));
    fireEvent.click(screen.getByText(ja.ok));
    release();
    await waitFor(() => expect(save.mock.calls.map((c) => c[1])).toEqual(['打ちかけ', '']));
    await waitFor(() => expect(shown()).toBe(ja.remarkPlaceholder));
  });

  it('🔴 保存に失敗した字は、もう一度決定すれば送り直す（送り中の覚えを残さない）', async () => {
    const { save, real } = await start();
    save.mockRejectedValueOnce(new Error('network'));
    save.mockImplementation((t, v) => real(t, v));
    decide('あ');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    decide('あ');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  });

  it('🔴 読み直しで届いていない印が付いた字は、同じ字のまま決定しても送り直す（実後端で再現: 画面は B・後端は A のまま）', async () => {
    const { save, real, port, emit } = await startWithEvents();
    save.mockRejectedValueOnce(new Error('network'));
    save.mockImplementation((t, v) => real(t, v));
    decide('B');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    // 実の口は読み直しで remarks の字を返す。読み直しの後は tab.remark が打った字と同じになる
    const [tab] = await port.openTabs();
    emit({ kind: 'tabs', tabs: [{ ...tab, remark: 'B', remarkUnsent: true }] });
    await waitFor(() => expect(shown()).toBe('B'));
    openPanel();
    expect(input().value).toBe('B');
    fireEvent.click(screen.getByText(ja.ok));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1]).toBe('B');
  });

  describe('🔴 内場へ送信: 届いていない備考を先に 1 回だけ送り直す（2.0 11-06）', () => {
    const sendBtn = () => screen.getByTestId('field-send') as HTMLButtonElement;
    const flagged = async (s: Awaited<ReturnType<typeof startWithEvents>>) => {
      const [tab] = await s.port.openTabs();
      s.emit({ kind: 'tabs', tabs: [{ ...tab, remark: 'B', remarkUnsent: true }] });
      await waitFor(() => expect(shown()).toBe('B'));
    };

    it('印があれば、備考を送ってから内場へ送る', async () => {
      const s = await startWithEvents();
      await flagged(s);
      const order: string[] = [];
      s.save.mockImplementation(async (t, v) => { order.push(`remark:${v}`); return { ...(await s.real(t, v)), remarkUnsent: undefined }; });
      const realSend = s.port.send.bind(s.port);
      vi.spyOn(s.port, 'send').mockImplementation(async (t) => { order.push('send'); return realSend(t); });
      fireEvent.click(sendBtn());
      await waitFor(() => expect(order).toEqual(['remark:B', 'send']));
      expect(screen.queryByText(ja.writeFailed)).toBeNull();
    });

    it('送り直しが失敗しても送信は止めず、失敗の一言を出す。繰り返さない', async () => {
      const s = await startWithEvents();
      await flagged(s);
      s.save.mockRejectedValue(new Error('down'));
      const send = vi.spyOn(s.port, 'send');
      fireEvent.click(sendBtn());
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(s.save).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByText(ja.writeFailed)).toBeTruthy());
      await new Promise((r) => setTimeout(r, 20));
      expect(s.save).toHaveBeenCalledTimes(1);
    });

    it('印が無ければ、送信で備考を送らない', async () => {
      const s = await startWithEvents();
      const send = vi.spyOn(s.port, 'send');
      fireEvent.click(sendBtn());
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(s.save).not.toHaveBeenCalled();
    });
  });

  it('届いた字（印なし）は、同じ字のまま決定しても送らない', async () => {
    const { save, real, port, emit } = await startWithEvents();
    save.mockImplementation((t, v) => real(t, v));
    const [tab] = await port.openTabs();
    emit({ kind: 'tabs', tabs: [{ ...tab, remark: 'B' }] });
    await waitFor(() => expect(shown()).toBe('B'));
    openPanel();
    fireEvent.click(screen.getByText(ja.ok));
    await new Promise((r) => setTimeout(r, 20));
    expect(save).not.toHaveBeenCalled();
  });

  it('🔴 端末の外から備考が変わると ⋯ の項も追いつく。面板で打っている最中の字は触らない', async () => {
    const { save, real, port, emit } = await startWithEvents();
    save.mockImplementation((t, v) => real(t, v));
    const [tab] = await port.openTabs();
    emit({ kind: 'tabs', tabs: [{ ...tab, remark: '内場が直した' }] });
    await waitFor(() => expect(shown()).toBe('内場が直した'));
    openPanel();
    fireEvent.change(input(), { target: { value: '打っている' } });
    emit({ kind: 'tabs', tabs: [{ ...tab, remark: 'さらに直した' }] });
    await new Promise((r) => setTimeout(r, 20));
    expect(input().value).toBe('打っている');
    fireEvent.click(screen.getByText(ja.cancel));
    expect(shown()).toBe('さらに直した');
    expect(save).not.toHaveBeenCalled();
  });

  it('🔴 前の保存が返っても、面板で打ち直している最中の字を消さない', async () => {
    const { save, real } = await start();
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    save.mockImplementation(async (t, v) => { await gate; return real(t, v); });
    decide('あ');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    openPanel();
    fireEvent.change(input(), { target: { value: 'あい' } });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(input().value).toBe('あい');
  });
});
