// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import css from '../../styles/index.css?raw';
import { ProfileFace } from './CounterFaces';
vi.mock('../../i18n/useI18n',()=>({useI18n:()=>({t:(k:string)=>k,lang:'ja-JP',setLang:()=>{}})}));
vi.mock('../../hooks/useMeasuredBox',()=>({useMeasuredBox:()=>[()=>{}, {width:880,height:400}]}));
afterEach(cleanup);
function face(phoneChange=vi.fn()) {
 render(<ProfileFace name="合成 太郎" address="合成市1-2" phone="" plate={{region:'相模',plateClass:'',kana:'',plateNo:'1234'}} fromIdDoc onChangeName={()=>{}} onChangeAddress={()=>{}} onChangePhone={phoneChange} onConfirm={()=>{}} onBack={null}/>);
 return phoneChange;
}
it('電話は親の描画更新を待たない連続入力と削除を落とさない',()=>{
 const changed=face();fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
 act(()=>{fireEvent.click(screen.getByTestId('counter-phone-key-0'));fireEvent.click(screen.getByTestId('counter-phone-key-9'));fireEvent.click(screen.getByTestId('counter-phone-key-0'));fireEvent.click(screen.getByTestId('counter-phone-key-back'));});
 expect(changed.mock.calls.map(c=>c[0])).toEqual(['0','09','090','09']);
});
it('電話鍵盤は番号ラベルを出し、削除キーは字の無い D1 の図形＋読み上げ名（大王 10-16）',()=>{
 face();fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
 expect(within(screen.getByTestId('counter-phone-pad')).getByText('counterTablet.phone.label')).toBeTruthy();
 const del=screen.getByTestId('counter-phone-key-back');
 expect(del.getAttribute('aria-label')).toBe('plateQuick.backspace');
 expect(del.textContent).toBe('');
 expect(del.querySelector('svg')).toBeTruthy();
 expect(del.className).toContain('bg-slate-200');
});
it('counter-pressはスクロールと双指を残すmanipulationを指定する',()=>{
 expect(css.match(/\.counter-press\s*\{([^}]+)\}/)?.[1]).toMatch(/touch-action:\s*manipulation\s*;/);
});
