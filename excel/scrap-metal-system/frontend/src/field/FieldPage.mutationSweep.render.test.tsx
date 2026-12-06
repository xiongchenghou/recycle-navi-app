// @vitest-environment jsdom
//
// 11-18 外場 v2 の変異検査で生き残った判断を、画面の上で釘留めする（業務の口径は変えない・既に上線している振る舞いを固定するだけ）。
// - 空の新規札の「車番を入れる」は、切れている間は光らない（N5: canTakeHere を外しても赤くならなかった）
// - 送信の ▶ は押せる時だけ（S5）・戻しを直した後の釦の字は「もう一度送信」（S11）
// - ゴミの行の鍵盤の小字は「紙に出ない」（K4: 欄の名に戻しても赤くならなかった）
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { FIELD_COPY } from './fieldCopy';

afterEach(cleanup);

const ja = FIELD_COPY.ja;
const sendBtn = () => screen.getByTestId('field-send') as HTMLButtonElement;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('空の新規札の光り方', () => {
  it('🔴 来場が無くても、通信が切れたら「車番を入れる」は光らない・つながり直せば光る', async () => {
    const port = createFakeFieldPort('input');
    for (const t of await port.openTabs()) await port.discard(t);
    let setOnline: (o: boolean) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
    render(<FieldPage port={port} initialLang="ja" />);
    const veh = await screen.findByTestId('field-blank-vehicle');
    expect(veh.classList.contains('nx')).toBe(true);
    act(() => setOnline(false));
    expect(screen.getByTestId('field-blank-vehicle').classList.contains('nx')).toBe(false);
    expect(screen.getByTestId('field-blank-vehicle').hasAttribute('data-next')).toBe(false);
    act(() => setOnline(true));
    expect(screen.getByTestId('field-blank-vehicle').classList.contains('nx')).toBe(true);
  });
});

describe('下の帯の送信釦', () => {
  it('🔴 押せる送信にだけ ▶（.fm-tri）・押せない灰色には付けない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="numpad" />);
    fireEvent.click(await screen.findByTestId('field-plate-later'));
    fireEvent.click(await screen.findByTestId('field-plate-skip'));
    await screen.findByTestId('field-plate-not-yet');
    expect(sendBtn().disabled).toBe(true);
    expect(sendBtn().querySelector('.fm-tri')).toBeNull();
    cleanup();
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(sendBtn().disabled).toBe(false);
    expect(sendBtn().querySelector('.fm-tri')).not.toBeNull();
  });
  it('🔴 戻された来場を「修正する→決定」した後の釦は「もう一度送信」（初めての送信は「内場へ送信」のまま）', async () => {
    render(<FieldPage port={createFakeFieldPort('back')} initialLang="ja" />);
    await screen.findByTestId('field-status-line');
    press('修正する');
    press('決定');
    expect(sendBtn().textContent).toBe(ja.resend);
    expect(ja.resend).not.toBe(ja.send);
    cleanup();
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(sendBtn().textContent).toBe(ja.send);
  });
});

describe('鍵盤の頭の小字', () => {
  it('🔴 ゴミの行は「紙に出ない」・品目の行は欄の名（総重量）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    expect(screen.getByTestId('field-weight-pad-sub').textContent).toBe(ja.gomiOffPaper);
    fireEvent.click(screen.getByTestId('field-weight-cancel'));
    const gross = screen.getAllByTestId('field-row')[0].querySelector('input[data-wcell]') as HTMLInputElement;
    fireEvent.pointerDown(gross); fireEvent.click(gross);
    expect(screen.getByTestId('field-weight-pad-sub').textContent).toBe('総重量');
  });
});
