/** 客人の iPad の画面（設備資格で動く）。`/counter-screen` は PC の操作員の別窓なので含まない */
export function isCounterDevicePath(pathname: string): boolean {
  return /^\/counter(\/|$)/.test(pathname);
}
