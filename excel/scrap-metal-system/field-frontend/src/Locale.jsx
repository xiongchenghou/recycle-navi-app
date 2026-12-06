import { createContext, useContext, useEffect, useState } from 'react';
import { allowedLocales, effectiveLocale, translate } from './i18n.mjs';

const LocaleContext = createContext({ locale: 'ja', role: 'field', select: () => {}, t: value => value });
export const useLocale = () => useContext(LocaleContext);
export const useT = () => useLocale().t;
const preferenceKey = 'jinwa-ui-languages-v1';
function preferences() {
  try { return JSON.parse(localStorage.getItem(preferenceKey)) || {}; } catch { return {}; }
}
export function LocaleProvider({ role, children }) {
  const [saved, setSaved] = useState(preferences);
  const locale = effectiveLocale(role, saved[role]);
  const select = next => {
    if (!allowedLocales(role).includes(next)) return;
    setSaved(previous => {
      const value = { ...previous, [role]: next };
      try { localStorage.setItem(preferenceKey, JSON.stringify(value)); } catch { /* Session switching still works. */ }
      return value;
    });
  };
  useEffect(() => { document.documentElement.lang = localeLang(locale); }, [locale]);
  return <LocaleContext.Provider value={{ role, locale, select, t: value => translate(value, locale) }}>{children}</LocaleContext.Provider>;
}
// Connected mode keeps its own language choice (the connection menu); the demo screens only read it.
export function StaticLocale({ role = 'field', locale, children }) {
  return <LocaleContext.Provider value={{ role, locale, select: () => {}, t: value => translate(value, locale) }}>{children}</LocaleContext.Provider>;
}
// Each language is shown in its own script (menu C-S1 and the 言語 popover C-S2).
export const localeNames = { ja: '日本語', zh: '中文', en: 'English', vi: 'Tiếng Việt' };
export const localeLang = value => value === 'zh' ? 'zh-Hans' : value;
