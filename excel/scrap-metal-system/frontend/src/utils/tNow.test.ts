import { afterEach, describe, expect, it } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import { parsePriceCenterTemplateCsv } from './priceCenterTemplate';
import { tNow } from './tNow';

afterEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));

describe('tNow', () => {
  it('今の言語で引き、切り替えればその場で変わり、差し込みも効く', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    expect(tNow('priceTemplate.columnCount', { row: 3 })).toBe('Row 3 has the wrong number of columns.');
    useLayoutStore.setState({ locale: 'zh-CN' });
    expect(tNow('priceTemplate.columnCount', { row: 3 })).toBe('第 3 行的列数不正确。');
  });

  it('壊れた言語の値でも落ちず既定（中文）へ倒れる', () => {
    useLayoutStore.setState({ locale: 'xx' });
    expect(tNow('apiError.network')).toBe('无法连接服务器');
  });

  it('🔴 React の外の純関数の例外も画面の言語で出る', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    expect(() => parsePriceCenterTemplateCsv('a,b\n')).toThrow('The template column names do not match');
  });
});
