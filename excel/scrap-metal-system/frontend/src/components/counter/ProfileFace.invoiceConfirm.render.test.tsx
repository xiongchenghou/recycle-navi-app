// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
import type { CounterInvoiceAnswer } from '../../utils/counterInvoiceConfirm';
vi.mock('../../i18n/useI18n',()=>({useI18n:()=>({t:(k:string)=>k})}));
afterEach(cleanup);

/** 屋号 PR-B2（D 草稿 v2 ③）: 号码块で二択のどちらかを選ぶまで「この内容で進む」は灰色。「違います」は出口で、すぐ押せる */
const base={registrationKind:'SOLE_PROPRIETOR' as const,name:'合成 太郎',address:'合成市',phone:'090-0000-0000',plate:{},fromIdDoc:true,
 onChangeName:vi.fn(),onChangeAddress:vi.fn(),onChangePhone:vi.fn(),onConfirm:vi.fn(),onBack:null};
function Host({ invoice = true }: { invoice?: boolean }) {
  const [answer,setAnswer]=useState<CounterInvoiceAnswer>('NONE');
  return <ProfileFace {...base} invoiceConfirm={invoice ? { number: 'T9234567890123' } : null} invoiceAnswer={answer} onInvoiceAnswer={setAnswer}/>;
}
const ok=()=>screen.getByTestId('counter-profile-ok') as HTMLButtonElement;

it('号码块は二択を選ぶまで主釦を止め、「合っています」で進める', () => {
  render(<Host/>);
  expect(screen.getByTestId('counter-invoice-number').textContent).toBe('T9 2345 6789 0123');
  expect(ok().disabled).toBe(true);
  fireEvent.click(screen.getByTestId('counter-invoice-correct'));
  expect(screen.getByTestId('counter-invoice-confirm').getAttribute('data-answer')).toBe('CONFIRMED');
  expect(ok().disabled).toBe(false);
});

it('「番号が違います」は黄色の案内と「戻す」になり、主釦はすぐ押せる。戻せばまた選ぶまで止まる', () => {
  render(<Host/>);
  fireEvent.click(screen.getByTestId('counter-invoice-wrong'));
  expect(screen.getByTestId('counter-invoice-confirm').getAttribute('data-answer')).toBe('DENIED');
  expect(screen.getByTestId('counter-invoice-denied-message')).toBeTruthy();
  expect(ok().disabled).toBe(false);
  fireEvent.click(screen.getByTestId('counter-invoice-undo'));
  expect(ok().disabled).toBe(true);
});

it('サーバが号码块を出さない受付は今までどおり（块なし・主釦は止めない）', () => {
  render(<Host invoice={false}/>);
  expect(screen.queryByTestId('counter-invoice-confirm')).toBeNull();
  expect(ok().disabled).toBe(false);
});

it('块は高さ固定（裁定 111）: 状態が替わっても同じ枠のクラス h-[188px]', () => {
  render(<Host/>);
  const block=()=>screen.getByTestId('counter-invoice-confirm');
  expect(block().className).toContain('h-[188px]');
  fireEvent.click(screen.getByTestId('counter-invoice-wrong'));
  expect(block().className).toContain('h-[188px]');
});
