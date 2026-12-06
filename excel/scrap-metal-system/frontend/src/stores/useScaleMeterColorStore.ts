import { create } from 'zustand';
import {
  isScaleMeterCustom, nextScaleMeterColor, readScaleMeterColor, readScaleMeterCustomHex, SCALE_METER_COLOR_KEY, SCALE_METER_CUSTOM_KEY,
  sanitizeScaleMeterColor, scaleMeterCustomHex, writeScaleMeterColor, type ScaleMeterColor,
} from '../utils/scaleMeterColor';

/**
 * 大秤メーターの色（端末ごと・utils/scaleMeterColor）。最初の描画で localStorage から<b>同期で</b>取る
 * （後から色が変わると開いた後に画面がちらつく）。同じパソコンの別のタブで選んだ色も storage の知らせで揃える。
 * `customHex` は最後に選んだ自選（快捷键で回すと自選も 1 つの段になる・色板を開いたときの初めの色）。
 */
interface ScaleMeterColorState {
  color: ScaleMeterColor;
  customHex: string | null;
  setColor: (color: ScaleMeterColor) => void;
  cycle: () => void;
}

const initialColor = readScaleMeterColor();

export const useScaleMeterColorStore = create<ScaleMeterColorState>((set, get) => ({
  color: initialColor,
  customHex: isScaleMeterCustom(initialColor) ? scaleMeterCustomHex(initialColor) : readScaleMeterCustomHex(),
  setColor: (color) => {
    writeScaleMeterColor(color);
    set(isScaleMeterCustom(color) ? { color, customHex: scaleMeterCustomHex(color) } : { color });
  },
  cycle: () => { get().setColor(nextScaleMeterColor(get().color, get().customHex)); },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === SCALE_METER_COLOR_KEY) useScaleMeterColorStore.setState({ color: sanitizeScaleMeterColor(e.newValue) });
    if (e.key === SCALE_METER_CUSTOM_KEY) useScaleMeterColorStore.setState({ customHex: readScaleMeterCustomHex() });
  });
}
