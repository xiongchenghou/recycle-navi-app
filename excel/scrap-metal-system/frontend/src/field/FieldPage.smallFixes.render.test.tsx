// @vitest-environment jsdom
//
// 2.2 DT3 全量実測（2026-10-25 晩）で出た小さい不具合の描画テスト（偽ポート）。
// ①切れている間の品名待ち行は灰色（橙にしない・裁定 122）②品名の無い行の削除確認は占位字を品名にしない
// ③削除框の失敗は浮き層（ふだん大きな空白を取らない・裁定 111）④新しい行の失敗は赤い行と同じ言い方 ⑤内場の標签は「開かれた」事実
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox } from './fieldRows.testHelper';
import { FieldPortError, type FieldPort } from './fieldPort';
import fieldCss from './field.css?raw';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

const pad = () => within(screen.getByTestId('field-weight-pad'));
const key = (k: string) => fireEvent.click(pad().getByLabelText(`key ${k}`));
const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };

function withOnline(port: FieldPort = createFakeFieldPort('input')) {
  let setOnline: (o: boolean) => void = () => undefined;
  const sub = port.subscribe.bind(port);
  port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
  return { port, setOnline: (o: boolean) => act(() => setOnline(o)) };
}

async function typePendingRow() {
  tap(screen.getAllByTestId('field-blank-gross')[0]);
  key('6'); key('0');
  fireEvent.click(screen.getByTestId('field-weight-done'));
  const rs = screen.getAllByTestId('field-row');
  return rs[rs.length - 1];
}

describe('DT3 実測の小さい不具合', () => {
  it('① 切れている間の品名待ち行は灰色（橙の枠・「品名を選ぶと保存」を出さない）。つながれば戻る', async () => {
    const { port, setOnline } = withOnline();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await typePendingRow();
    expect(screen.getByTestId('field-need-product')).toBeTruthy();
    setOnline(false);
    expect(screen.queryByTestId('field-need-product')).toBeNull();
    expect(document.querySelectorAll('td.need')).toHaveLength(0);
    const kept = screen.getByDisplayValue('60.0');
    expect(kept.closest('tr')!.textContent).toContain('タップして選ぶ'); // 行は残る
    setOnline(true);
    expect(screen.getByTestId('field-need-product')).toBeTruthy();
  });

  it('② 品名の無い行の削除確認は「N 行目」で聞く（占位字「タップして選ぶ」を品名にしない）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await typePendingRow();
    const n = screen.getAllByTestId('field-row').length;
    const xs = screen.getAllByTestId('field-row-x');
    expect(xs[xs.length - 1].getAttribute('aria-label')).toBe(`${n} 行目を消しますか？`);
    fireEvent.click(xs[xs.length - 1]);
    expect(screen.getByTestId('field-row-ask').textContent).toContain(`${n} 行目を消しますか？`);
    expect(screen.getByTestId('field-row-ask').textContent).not.toContain('タップして選ぶ');
  });

  it('② 品名のある行は今までどおり品名で聞く', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.getAllByTestId('field-row-x')[0].getAttribute('aria-label')).toMatch(/^「.+」の行を消しますか？$/);
  });

  it('③ 削除框はふだん失敗用の空き枠を取らない。失敗は浮き層で出て押し直せる', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'discard').mockRejectedValueOnce(new FieldPortError('FIELD_DISCARD_UNKNOWN', true));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu')); fireEvent.click(screen.getByTestId('field-discard'));
    const dlg = screen.getByTestId('field-discard-dialog');
    expect(dlg.querySelector('[data-reserved-slot]')).toBeNull();
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    const err = await screen.findByTestId('field-discard-error');
    expect(err.getAttribute('data-no-jump')).toBe('reserved');
    expect(dlg.contains(err)).toBe(false); // 框の中へ差し込まない（釦を押し下げない）
    expect((screen.getByTestId('field-discard-yes') as HTMLButtonElement).disabled).toBe(false);
  });

  it('③b 失敗は框の下の予約枠に出る（画面の底に釘付けしない＝低い画面や ⚠ の折り返しでも釦に重ならない）', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'discard').mockRejectedValueOnce(new FieldPortError('FIELD_DISCARD_UNKNOWN', true));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu')); fireEvent.click(screen.getByTestId('field-discard'));
    const dlg = screen.getByTestId('field-discard-dialog');
    // 枠は失敗の前から框のすぐ下に在り、框と同じ縦列（一緒に中央へ置かれる）
    const slot = screen.getByTestId('field-discard-errslot');
    expect(dlg.nextElementSibling).toBe(slot);
    expect(slot.parentElement?.className).toBe('fm-dlg-col');
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    const err = await screen.findByTestId('field-discard-error');
    expect(err.parentElement).toBe(slot);
    // 寸法は CSS が決める（jsdom は配置を計算しないので規則そのものを釘で止める）
    const rule = (sel: string) => (fieldCss.match(new RegExp(`(?:^|\\})\\s*${sel.replace(/[.>]/g, (c) => `\\${c}`)}\\{([^}]*)\\}`, 'm')) ?? [])[1] ?? '';
    expect(rule('.fm-dlg-err')).not.toMatch(/position\s*:\s*(absolute|fixed)|bottom\s*:/);
    expect(rule('.fm-dlg-errslot')).toMatch(/flex\s*:\s*none/);
    // 2 行の札（discardSent）まで収まる固定の高さ（DT3 実測 2 行＝85px）
    expect(Number((rule('.fm-dlg-errslot').match(/(?:^|;)height\s*:\s*(\d+)px/) ?? [])[1] ?? 0)).toBeGreaterThanOrEqual(88);
    // 遮罩の行が画面の高さでないと、縦列の max-height（%）が内容の高さに対して効いて画面の外へはみ出す（A 査読 1200×480）
    expect(rule('.fm-scrim')).toMatch(/grid-template-rows\s*:\s*minmax\(0,\s*1fr\)/);
    expect(rule('.fm-dlg-col')).toMatch(/max-height\s*:\s*calc\(100% - \d+px\)/);
    expect(rule('.fm-dlg-col>.fm-dlg')).toMatch(/min-height\s*:\s*0/);
  });

  it('行を消せなかった知らせは削除の言い方（「保存できませんでした」と言わない・2026-11-07 DT3）', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'removeRow').mockRejectedValue(new Error('FIELD_READING_BUSY'));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getAllByTestId('field-row-x')[0]);
    const yes = screen.queryByRole('button', { name: '消す' });
    if (yes) fireEvent.click(yes);
    expect(await screen.findByText('削除できませんでした。もう一度押してください')).toBeTruthy();
    expect(screen.queryByText('保存できませんでした。もう一度入れてください')).toBeNull();
  });

  it('④ 新しい行が書けなかったときの知らせは赤い行と同じ言い方（「もう一度入れてください」と言わない）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow').mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const row = await typePendingRow();
    fireEvent.click(row.querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    await screen.findByTestId('field-row-unsaved');
    expect(await screen.findByText('保存できませんでした。「送信」で保存し直します')).toBeTruthy();
    expect(screen.queryByText('保存できませんでした。もう一度入れてください')).toBeNull();
  });

  it('⑤ 内場の標签は一度開けば消えない事実なので「開かれました」と言う（PC が閉じた後も嘘にならない）', async () => {
    const port = createFakeFieldPort('sent');
    const open = port.openTabs.bind(port);
    port.openTabs = async () => (await open()).map((t) => (t.key === 'w1234' ? { ...t, pcOpened: true } : t));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu')); fireEvent.click(screen.getByTestId('field-discard'));
    const risks = screen.getAllByTestId('field-discard-risk').map((r) => r.textContent);
    expect(risks).toContain('⚠内場で開かれました');
    expect(risks).not.toContain('⚠内場で開いています');
  });
});
