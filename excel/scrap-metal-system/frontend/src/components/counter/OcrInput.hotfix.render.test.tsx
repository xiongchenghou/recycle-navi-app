// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 980, height: 400 }] }));
afterEach(cleanup);
it('氏名修正のキーボード切替でも確認値を保ち、明るい入力欄に濃い文字を表示する', () => {
 const changed = vi.fn();
 render(<ProfileFace name="合成 太郎" address="合成市" phone="09000000000"
   plate={{plateNo:'1234',region:'',plateClass:'',kana:''}} fromIdDoc
   onChangeName={changed} onChangeAddress={vi.fn()} onChangePhone={vi.fn()}
   onConfirm={vi.fn()} onBack={null}/>);
 fireEvent.click(screen.getByTestId('counter-row-name-edit'));
 const input = screen.getByTestId('handwriting-keyboard-input') as HTMLInputElement;
 expect(input.value).toBe('合成 太郎');
 expect(input.style.colorScheme).toBe('light');
 expect(input.style.backgroundColor).toBe('rgb(255, 255, 255)');
 expect(input.style.getPropertyValue('-webkit-text-fill-color')).toBe('rgb(15, 23, 42)');
 expect(input.className).toContain('text-slate-900');
 fireEvent.change(input,{target:{value:'合成 花子'}});
 fireEvent.click(screen.getByTestId('handwriting-adopt'));
 expect(changed).toHaveBeenCalledWith('合成 花子');
 expect(screen.queryByTestId('handwriting-keyboard-input')).toBeNull();
});
