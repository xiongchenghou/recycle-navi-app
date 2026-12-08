/**
 * Web の組件より先に import する（main.tsx の 1 行目）。localStorage の 3 つの口を差し替える（pickerStorage.ts）:
 * 鍵はメモリだけ・それ以外はブックごと。ブックの印は iframe の URL（?book=・面板の端末ID）から取る。
 * Web の store（layout-settings 等）は import した瞬間に localStorage を読むので、ここで先に済ませる。
 */
import { scopeStorage } from '../pickerStorage';
import { pinExcelLocale } from '../uiLocale';

const book = new URLSearchParams(location.search).get('book') ?? '';
// Excel は日本語だけ（uiLocale.ts）。Web の store より先に毎回固定する。前置きは pinExcelLocale が付ける → 差し替えの前に
pinExcelLocale(window.localStorage, book);
scopeStorage(window.localStorage, book);
export {};
