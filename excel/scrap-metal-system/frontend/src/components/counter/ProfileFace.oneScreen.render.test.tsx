// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { ProfileFace } from './CounterFaces';
import { parseCounterDisplay } from '../../utils/counterTablet';
import { currentVisitPlate } from '../../utils/counterReturningPrefill';
vi.mock('../../i18n/useI18n',()=>({useI18n:()=>({t:(k:string)=>k,lang:'ja-JP',setLang:()=>{}})}));
vi.mock('../../hooks/useMeasuredBox',()=>({useMeasuredBox:()=>[()=>{}, {width:880,height:400}]}));
afterEach(cleanup);
const base={name:'合成 太郎',address:'合成市1-2',phone:'09000000000',plate:{region:'相模',plateClass:'300',kana:'さ',plateNo:'1234'},fromIdDoc:true,onChangeName:vi.fn(),onChangeAddress:vi.fn(),onChangePhone:vi.fn(),onConfirm:vi.fn(),onBack:vi.fn()};
it('初客は確認頁から電話を開き、10桁目・11桁目・削除・完了で職業へ飛ばない',()=>{
 function FirstVisit(){
  const [phone,setPhone]=useState('');
  return <ProfileFace {...base} phone={phone} onChangePhone={setPhone}/>;
 }
 render(<FirstVisit/>);
 expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
 fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
 expect(screen.getByTestId('counter-profile-screen').getAttribute('data-active-field')).toBe('phone');
 for(const digit of '0901234567')fireEvent.click(screen.getByTestId(`counter-phone-key-${digit}`));
 expect(screen.getByTestId('counter-phone-value').textContent).toContain('0901234567'.slice(0,2));
 expect(screen.getByTestId('counter-profile-screen').getAttribute('data-active-field')).toBe('phone');
 fireEvent.click(screen.getByTestId('counter-phone-key-8'));
 expect(screen.getByTestId('counter-phone-value').textContent).toBe('090-1234-5678');
 expect(screen.queryByTestId('counter-profile-editor')).toBeNull();
 fireEvent.click(screen.getByTestId('counter-phone-key-back'));
 expect(screen.getByTestId('counter-profile-screen').getAttribute('data-active-field')).toBe('phone');
 fireEvent.click(screen.getByTestId('counter-phone-key-8'));
 fireEvent.click(screen.getByTestId('counter-phone-done'));
 expect(screen.getByTestId('counter-profile-screen').getAttribute('data-active-field')).toBeNull();
 expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
 expect(screen.getByText('合成 太郎')).toBeTruthy();
});
it('老客の回填待ちでは編集を開かず、復元が終わったら確認頁から続行できる',()=>{
 const confirm=vi.fn();
 const view=render(<ProfileFace {...base} phone="" registrationCanConfirm={false} registrationBusy onConfirm={confirm}/>);
 expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
 view.rerender(<ProfileFace {...base} onConfirm={confirm}/>);
 const ready=screen.getByTestId('counter-profile-ok');
 expect(ready).toHaveProperty('disabled',false);
 fireEvent.click(ready);expect(confirm).toHaveBeenCalledOnce();
 expect(screen.getByText('合成 太郎')).toBeTruthy();
 expect(screen.queryByTestId('counter-profile-ready-panel')).toBeNull();
});
it('登録処理中は編集を開かず、会社待ちでは本人情報を保持する',()=>{
 const view=render(<ProfileFace {...base} registrationBusy registrationCanConfirm={false}/>);
 fireEvent.click(screen.getByTestId('counter-row-name-edit'));
 fireEvent.click(screen.getByTestId('counter-row-address'));
 fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
 expect(screen.queryByTestId('counter-profile-editor')).toBeNull();
 expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
 view.rerender(<ProfileFace {...base} companyPending registrationCanConfirm={false}/>);
 expect(screen.getByTestId('counter-company-pending')).toBeTruthy();
 expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
});
it('法人来店者は電話入力を終えても職業を要求せず、skip後も続行できる',()=>{
 function CorporateVisit(){
  const [phone,setPhone]=useState('');
  return <ProfileFace {...base} phone={phone} registrationKind="CORPORATE" onChangePhone={setPhone}/>;
 }
 render(<CorporateVisit/>);
 fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
 for(const digit of '09012345678')fireEvent.click(screen.getByTestId(`counter-phone-key-${digit}`));
 fireEvent.click(screen.getByTestId('counter-phone-done'));
 expect(screen.queryByTestId('counter-row-occupation')).toBeNull();
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false);
});
it('登録形式は確認頁上部で即時に選び、追加の確認を要求しない',()=>{
 const pick=vi.fn();render(<ProfileFace {...base} registrationKind="CORPORATE" onPickRegistrationKind={pick}/>);
 expect(screen.getByTestId('counter-kind-CORPORATE').getAttribute('aria-pressed')).toBe('true');
 fireEvent.click(screen.getByTestId('counter-kind-INDIVIDUAL'));expect(pick).toHaveBeenCalledExactlyOnceWith('INDIVIDUAL');
 expect(screen.queryByTestId('counter-kind-next')).toBeNull();
});
it('name修正は確認頁を専用の整頁に切り替える',()=>{
 render(<ProfileFace {...base}/>);fireEvent.click(screen.getByTestId('counter-row-name-edit'));
 expect(screen.queryByTestId('counter-profile-list')).toBeNull();
 const panel=screen.getByTestId('counter-profile-editor');expect(panel.className).toContain('h-full');
});
it('address修正は確認頁の上にカードを出し、郵便番号から始め、部分訂正は副の口から原住所のまま開く',()=>{
 render(<ProfileFace {...base}/>);fireEvent.click(screen.getByTestId('counter-row-address-edit'));
 expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
 const panel=screen.getByTestId('counter-profile-editor');
 expect(within(panel).getByTestId('address-code')).toBeTruthy();
 fireEvent.click(within(panel).getByTestId('address-partial-edit'));
 expect(within(panel).getByTestId('counter-address-edit-input')).toHaveProperty('value',base.address);
 expect(screen.queryByTestId('address-picker')).toBeNull();
});
it('鍵盤は離席覆い20より低い全画面で、編集釦は64px以上',()=>{
 render(<ProfileFace {...base}/>);
 expect(Number.parseInt(screen.getByTestId('counter-row-name-edit').style.minHeight)).toBeGreaterThanOrEqual(64);
 fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
 expect(screen.getByTestId('counter-phone-pad').className.split(/\s+/)).toEqual(expect.arrayContaining(['fixed','inset-x-0','bottom-0','top-[var(--counter-header-h,0px)]','z-10']));
});

it('通信中は登録形式と続行が押せず、PC会社待ちでも続行できない',()=>{
 const pick=vi.fn(),confirm=vi.fn();const view=render(<ProfileFace {...base} registrationKind="INDIVIDUAL" onPickRegistrationKind={pick} registrationBusy onConfirm={confirm}/>);
 fireEvent.click(screen.getByTestId('counter-kind-CORPORATE'));fireEvent.click(screen.getByTestId('counter-profile-ok'));
 expect(pick).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled();
 view.rerender(<ProfileFace {...base} companyPending registrationCanConfirm={false} onConfirm={confirm}/>);
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',true);
 expect(confirm).not.toHaveBeenCalled();
});
it('姓名の保存・戻るは従来の変更と一層閉じを保つ',()=>{
 const change=vi.fn(),back=vi.fn();render(<ProfileFace {...base} onChangeName={change} onBack={back}/>);
 fireEvent.click(screen.getByTestId('counter-row-name-edit'));
 expect(screen.queryByTestId('handwriting-canvas')).toBeNull();
 const panel=screen.getByTestId('counter-profile-editor');fireEvent.change(within(panel).getByRole('textbox'),{target:{value:'合成 次郎'}});
 fireEvent.click(within(panel).getByTestId('handwriting-adopt'));expect(change).toHaveBeenCalledExactlyOnceWith('合成 次郎');
 expect(screen.queryByTestId('counter-profile-editor')).toBeNull();
 fireEvent.click(screen.getByTestId('counter-row-name-edit'));fireEvent.click(screen.getByTestId('handwriting-back'));
 expect(screen.queryByTestId('counter-profile-editor')).toBeNull();expect(back).not.toHaveBeenCalled();
});
it('車牌が空なら任意の表示で、欠けた区間を必須エラーにしない',()=>{
 render(<ProfileFace {...base} plate={{region:'',plateClass:'',kana:'',plateNo:''}}/>);
 expect(screen.getByTestId('counter-plate-optional-empty').textContent).toBe('counterTablet.plate.optionalEmpty');
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false);
});
it.each(['INDIVIDUAL','SOLE_PROPRIETOR','CORPORATE'] as const)('%s: PCの四桁車号だけでも表示し、任意の三枠を埋めずに続行できる',registrationKind=>{
 const confirm=vi.fn();
 render(<ProfileFace {...base} registrationKind={registrationKind}
  plate={currentVisitPlate(parseCounterDisplay('{"plateNo":"5155"}'),null,null)} onConfirm={confirm}/>);
 expect(screen.getByTestId('counter-plate-plateNo').textContent).toBe('5155');
 expect(screen.queryByTestId('counter-plate-optional-empty')).toBeNull();
 for(const slot of ['region','plateClass','kana'])expect(screen.getByTestId(`counter-plate-${slot}-empty`)).toBeTruthy();
 expect(screen.getByTestId('counter-row-plate').getAttribute('data-required')).toBe('no');
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false);
 fireEvent.click(screen.getByTestId('counter-profile-ok'));
 expect(confirm).toHaveBeenCalledOnce();
});

it('会社待ちでも本人の編集入口を保持する',()=>{
 render(<ProfileFace {...base} companyPending registrationCanConfirm={false}/>);
 expect(screen.getByTestId('counter-row-name-edit')).toHaveProperty('disabled',false);
 expect(screen.getByTestId('counter-row-phone-edit')).toHaveProperty('disabled',false);
 expect(screen.queryByTestId('counter-company-panel')).toBeNull();
 expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
});

it('面板が閉じてもサーバの登録選択が未確定なら続行しない',()=>{
 const confirm=vi.fn();render(<ProfileFace {...base} registrationCanConfirm={false} onConfirm={confirm}/>);
 fireEvent.click(screen.getByTestId('counter-profile-ok'));expect(confirm).not.toHaveBeenCalled();
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',true);
});

it('任意車牌の三枠が空でも、資料確認から独立署名へ進む操作を妨げない',()=>{
 const confirm=vi.fn();render(<ProfileFace {...base} plate={{region:'',plateClass:'',kana:'',plateNo:'1234'}} onConfirm={confirm}/>);
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false);
 fireEvent.click(screen.getByTestId('counter-profile-ok'));expect(confirm).toHaveBeenCalledOnce();
});
