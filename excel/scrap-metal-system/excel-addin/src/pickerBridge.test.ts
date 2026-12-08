import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { isPickerMsg, matchPicked, PICKER_PAGE } from './pickerBridge';

/** 商品選択は Web の ProductSelector そのもの（大王 11-18「必须一样」）。加载项に簡略版を二度と書かない */
describe('Web の商品選択をそのまま使う（picker.html の iframe）', () => {
  const P = (id: number, name: string) => ({ id, name, unitPrice: 100, dustRate: 0 });
  it('選ばれた品目は id で面板の品目に当てる。id が無い・知らない時は品名で。どれでも無ければ undefined（勝手に入れない）', () => {
    const list = [P(1, '銅'), P(2, 'アルミ缶')];
    expect(matchPicked({ id: 2, name: '別名' }, list)?.name).toBe('アルミ缶');
    expect(matchPicked({ id: 99, name: '銅' }, list)?.id).toBe(1);
    expect(matchPicked({ id: 99, name: '真鍮' }, list)).toBeUndefined();
  });
  it('便りの形を見分ける（ほかの窓の message は無視）', () => {
    expect(isPickerMsg({ ns: 'xl-picker', t: 'ready' })).toBe(true);
    expect(isPickerMsg({ ns: 'xl-picker', t: 'select', product: { id: 1, name: '銅' } })).toBe(true);
    expect(isPickerMsg({ ns: 'other', t: 'ready' })).toBe(false);
    expect(isPickerMsg('x')).toBe(false);
  });
  it('picker.html は Web の ProductSelector と index.css を import する・vite の入口に入っている', () => {
    expect(PICKER_PAGE).toBe('picker.html');
    const main = readFileSync(resolve(__dirname, 'picker/main.tsx'), 'utf8');
    expect(main).toMatch(/from '@\/components\/ProductSelector'/);
    expect(main).toMatch(/import '@\/styles\/index\.css'/);
    expect(existsSync(resolve(__dirname, '../picker.html'))).toBe(true);
    expect(readFileSync(resolve(__dirname, '../vite.config.ts'), 'utf8')).toMatch(/picker: fileURLToPath\(new URL\('picker\.html'/);
  });
  it('React などは frontend の node_modules の 1 本だけ（加载项に別の版を入れない）', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8'));
    for (const d of ['react', 'react-dom', '@dnd-kit/core', 'zustand', 'sonner', 'axios']) expect({ ...pkg.dependencies, ...pkg.devDependencies }[d]).toBeUndefined();
    expect(readFileSync(resolve(__dirname, '../vite.config.ts'), 'utf8')).toContain("frontend/node_modules");
  });
  it('大窓: 開いた後の空き時間に iframe を先読み・F2 は iframe を出す', () => {
    const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
    expect(dlg).toMatch(/requestIdleCallback/);
    expect(dlg).toMatch(/preloadPicker\(/);
    const open = dlg.slice(dlg.indexOf('function openPicker('), dlg.indexOf('function closePicker('));
    expect(open).toMatch(/webPicker\.open\(/);
  });
  it('加载项の src に ProductSelector の写しを置かない', () => {
    const bad = readdirSync(__dirname).filter((f) => /ProductSelector/i.test(f));
    expect(bad).toEqual([]);
  });
});
