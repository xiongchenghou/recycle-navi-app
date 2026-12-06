// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
vi.mock('../../i18n/useI18n',()=>({useI18n:()=>({t:(k:string)=>k})}));
afterEach(cleanup);
it.each(['INDIVIDUAL','CORPORATE','SOLE_PROPRIETOR'] as const)('証明書なしの%sでも職業は問わず、年齢の行は維持する（v3.2: 空はとばせる・範囲外だけ止める）',registrationKind=>{
 const base={registrationKind,name:'合成 太郎',address:'合成市',phone:'09000000000',plate:{},fromIdDoc:false,declaration:true,
 onChangeName:vi.fn(),onChangeAddress:vi.fn(),onChangePhone:vi.fn(),onConfirm:vi.fn(),onBack:null};
 const view=render(<ProfileFace {...base}/>);
 expect(screen.queryByTestId('counter-row-occupation')).toBeNull();
 expect(screen.getByTestId('counter-row-age')).toBeTruthy();
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false);
 view.rerender(<ProfileFace {...base} age="150"/>);
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',true);
 view.rerender(<ProfileFace {...base} age="45"/>);
 expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false);
});
