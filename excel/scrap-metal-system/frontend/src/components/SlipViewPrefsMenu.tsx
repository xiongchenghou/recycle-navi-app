import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useI18n } from '../i18n/useI18n';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useNavMenuStore } from '../stores/useNavMenuStore';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { useEntrySkinStore } from '../stores/useEntrySkinStore';
import { useScaleMeterColorStore } from '../stores/useScaleMeterColorStore';
import { entryRailMinWidth } from '../utils/entryRail';
import { canChangeOrderLayout, orderLayoutView, type OrderLayout } from '../utils/orderLayout';
import { ENTRY_SKINS } from '../utils/entrySkin';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import {
  DEFAULT_SCALE_METER_COLOR, isScaleMeterCustom, SCALE_METER_DARK_COLORS, SCALE_METER_LIGHT_BASES, SCALE_METER_LIGHT_COLORS, scaleMeterCustom,
  scaleMeterCustomHex, scaleMeterSwatch, type ScaleMeterPreset,
} from '../utils/scaleMeterColor';
import OrderShortcutCaps from './OrderShortcutCaps';
import ScaleMeterColorPicker from './ScaleMeterColorPicker';

/** 開単頁の背景色の既定 8 色（旧 SlipForm の SlipBgColorPicker から移した・色と順は不変） */
export const SLIP_BG_PRESETS = [
  { color: '', labelKey: 'slip.bg.default' },
  { color: '#f0f9ff', labelKey: 'slip.bg.lightBlue' },
  { color: '#f0fdf4', labelKey: 'slip.bg.green' },
  { color: '#fefce8', labelKey: 'slip.bg.yellow' },
  { color: '#fef2f2', labelKey: 'slip.bg.pink' },
  { color: '#faf5ff', labelKey: 'slip.bg.purple' },
  { color: '#fff7ed', labelKey: 'slip.bg.orange' },
  { color: '#f8fafc', labelKey: 'slip.bg.gray' },
  { color: '#fffbeb', labelKey: 'slip.bg.cream' },
] as const;

const ROW_CHOICES = [3, 5, 7] as const;
/**
 * 視口の幅（resize で読み直す）。SlipForm の useIsMobile（matchMedia の max-width: N−1）と同じ「幅 < N」で判定する。
 * ☰ は TabBar の中で描かれ、matchMedia を持たない試験環境もあるので、ここは innerWidth だけを読む。
 */
const subscribeResize = (cb: () => void) => { window.addEventListener('resize', cb); return () => window.removeEventListener('resize', cb); };
const readViewportWidth = () => (typeof window === 'undefined' ? 0 : window.innerWidth);

const LAYOUT_CHOICES = [
  { value: 'classic', labelKey: 'slip.layout.classic' },
  { value: 'rail', labelKey: 'slip.layout.rail' },
] as const satisfies readonly { value: OrderLayout; labelKey: string }[];

/**
 * ☰ 菜単の「表示」の 3 行（品目明細の見出し 方案 A・大王 11-07 問答卡・D 草稿 YJV4ZUANQkSnHW85GLiUaF）:
 * 初期行数 3/5/7・背景色・配置・大秤の色・明暗。どれも毎単は触らないので見出しの行から外した（見出しの行は固定の席だけ・裁定 111）。
 * 初期行数のロック中・保存中の扱いは store（setDefaultItemRows）が持つ —— ここは選ぶだけ。
 */
export default function SlipViewPrefsMenu() {
  const { t } = useI18n();
  const colorInputId = useId();
  const defaultItemRows = useSlipTabStore(s => s.defaultItemRows);
  const setDefaultItemRows = useSlipTabStore(s => s.setDefaultItemRows);
  const slipBgColor = useLayoutStore(s => s.slipBgColor);
  const setSlipBgColor = useLayoutStore(s => s.setSlipBgColor);
  const resolvedTheme = useLayoutStore(s => s.resolvedTheme);
  const toggleTheme = useLayoutStore(s => s.toggleTheme);
  // 配置（元の配置⇄新しい配置・大王 2026-11-18 問答卡）。選んだ値は人ごと、実際に右栏で描けるかは画面の幅で決まる（utils/orderLayout）
  const orderLayout = useOrderLayoutStore(s => s.layout);
  const setOrderLayout = useOrderLayoutStore(s => s.setLayout);
  const navMenuMode = useNavMenuStore(s => s.prefs.mode);
  const viewportWidth = useSyncExternalStore(subscribeResize, readViewportWidth, readViewportWidth);
  const screenFitsRail = viewportWidth >= entryRailMinWidth(navMenuMode);
  const { narrowFallback, rail } = orderLayoutView(orderLayout, screenFitsRail);
  // 手機・狭い画面では配置を替えさせない（人ごとの設定なので柜台まで替わる・大王 2026-11-20 問答卡）。釦は残して押せなくするだけ（111）
  const layoutLocked = !canChangeOrderLayout(viewportWidth);
  // 新しい配置は明細が常に 7 行（裁定 287〔仮番〕）なので、初期行数は押せなくする（値は残し、元の配置へ戻すと効く）。
  // 行は消さず席もそのまま —— 配置をこの菜単の中で切り替えても下の行が動かない（裁定 111）
  const rowsInactive = rail;
  // 大秤の色（このパソコンだけ・大王 2026-11-19 問答卡）。メーターは新しい配置にしか無いので、元の配置では押せなくする（行は消さない＝111）
  const meterColor = useScaleMeterColorStore(s => s.color);
  const setMeterColor = useScaleMeterColorStore(s => s.setColor);
  const meterColorInactive = !rail;
  // 自選（任意の色・大王 11-22）。色板は頁の中の弹窗（body へ描く）。☰ が閉じても中身は描いたままなので弹窗も残る
  const meterCustomHex = useScaleMeterColorStore(s => s.customHex);
  const meterIsCustom = isScaleMeterCustom(meterColor);
  const meterDotHex = meterIsCustom ? scaleMeterCustomHex(meterColor) : meterCustomHex;
  const [meterPickerOpen, setMeterPickerOpen] = useState(false);
  // 快捷键で色板を開く（裁定 234・既定キーなし）。TabBar が ORDER_SHORTCUT_EVENT を出す。元の配置・狭い幅では釦と同じく開かない
  const meterColorInactiveRef = useRef(meterColorInactive);
  meterColorInactiveRef.current = meterColorInactive;
  useEffect(() => {
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail === 'scaleMeterPick' && !meterColorInactiveRef.current) setMeterPickerOpen(true);
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, []);
  // 開単頁左側の見た目（大王 2026-11-19 問答卡・人ごと）。色と線だけなので、どちらの配置でも・幅が狭くても押せる
  const skin = useEntrySkinStore(s => s.skin);
  const setSkin = useEntrySkinStore(s => s.setSkin);

  return (
    <div className="order-tools-menu__prefs" data-testid="slip-view-prefs">
      <div className="order-tools-menu__pref-row" role="group" aria-label={t('slip.items.defaultRows')}
        data-inactive={rowsInactive ? '' : undefined} title={rowsInactive ? t('slip.items.defaultRowsRail') : undefined}>
        <span className="order-tool__label">{t('slip.items.defaultRows')}</span>
        <span className="order-tools-menu__choices">
          {ROW_CHOICES.map(count => (
            <button key={count} type="button" aria-pressed={defaultItemRows === count}
              data-testid={`slip-default-rows-${count}`}
              disabled={rowsInactive}
              title={rowsInactive ? t('slip.items.defaultRowsRail') : undefined}
              onClick={() => setDefaultItemRows(count)}>{count}</button>
          ))}
        </span>
      </div>
      <div className="order-tools-menu__pref-row" role="group" aria-label={t('slip.bg.heading')}>
        <span className="order-tool__label">{t('slip.bg.heading')}</span>
        <span className="order-tools-menu__swatches">
          {SLIP_BG_PRESETS.map(p => (
            <button key={p.color || 'default'} type="button" title={t(p.labelKey)} aria-label={t(p.labelKey)}
              aria-pressed={slipBgColor === p.color}
              onClick={() => setSlipBgColor(p.color)}
              style={{ backgroundColor: p.color || 'rgb(var(--layout-bg))' }} />
          ))}
          <label htmlFor={colorInputId} className="sr-only">{t('slip.bg.customLabel')}</label>
          <input id={colorInputId} type="color" title={t('slip.bg.customLabel')}
            value={slipBgColor || '#ffffff'} onChange={e => setSlipBgColor(e.target.value)} />
        </span>
      </div>
      <div className="order-tools-menu__pref-row" role="group" aria-label={t('slip.layout.heading')} data-testid="slip-layout-row"
        data-locked={layoutLocked ? '' : undefined}>
        <span className="order-tool__label">
          {t('slip.layout.heading')}
          {/* 狭い画面では切り替えられないこと／新しい配置を選んでいても幅が足りず元の配置で描いていることを、ここで言う（頁には帯を出さない＝裁定 111） */}
          {layoutLocked ? (
            <span className="order-tools-menu__note" data-testid="slip-layout-locked" title={t('slip.layout.lockedHint')}>{t('slip.layout.lockedBadge')}</span>
          ) : narrowFallback && (
            <span className="order-tools-menu__note" data-testid="slip-layout-narrow" title={t('slip.layout.narrowFallback')}>{t('slip.layout.narrowBadge')}</span>
          )}
        </span>
        <span className="order-tools-menu__choices">
          {LAYOUT_CHOICES.map(c => (
            <button key={c.value} type="button" aria-pressed={orderLayout === c.value}
              data-testid={`slip-layout-${c.value}`}
              disabled={layoutLocked}
              title={layoutLocked ? t('slip.layout.lockedHint') : c.value === 'rail' && narrowFallback ? t('slip.layout.narrowFallback') : undefined}
              onClick={() => setOrderLayout(c.value)}>{t(c.labelKey)}</button>
          ))}
        </span>
        {/* 本人が ☰ のショートカットで決めたキー（既定なし・裁定 234） */}
        <OrderShortcutCaps action="layoutToggle" />
      </div>
      <div className="order-tools-menu__pref-row" role="group" aria-label={t('slip.skin.heading')} data-testid="slip-skin-row" title={t('slip.skin.hint')}>
        <span className="order-tool__label">{t('slip.skin.heading')}</span>
        <span className="order-tools-menu__choices">
          {ENTRY_SKINS.map(value => (
            <button key={value} type="button" aria-pressed={skin === value}
              data-testid={`slip-skin-${value}`}
              onClick={() => setSkin(value)}>{t(`slip.skin.${value}`)}</button>
          ))}
        </span>
        {/* 本人が ☰ のショートカットで決めたキー（既定なし・裁定 234） */}
        <OrderShortcutCaps action="skinCycle" />
      </div>
      <div className="order-tools-menu__pref-row" role="group" aria-label={t('slip.meterColor.heading')} data-testid="slip-meter-color-row"
        data-inactive={meterColorInactive ? '' : undefined} title={t(meterColorInactive ? 'slip.meterColor.railOnly' : 'slip.meterColor.hint')}>
        <span className="order-tool__label">{t('slip.meterColor.heading')}</span>
        <span className="order-tools-menu__swatches">
          {/* 明るい 3 色｜深い 6 色｜自選（D 草稿 v4）。行の高さは 1 段のまま（111） */}
          {[SCALE_METER_LIGHT_COLORS, SCALE_METER_DARK_COLORS].map((group, gi) => (
            <span key={gi} className="order-tools-menu__swatch-group" data-testid={`slip-meter-color-group-${gi === 0 ? 'light' : 'dark'}`}>
              {group.map((c: ScaleMeterPreset) => (
                <button key={c} type="button" data-testid={`slip-meter-color-${c}`}
                  title={t(`slip.meterColor.${c}`)} aria-label={t(`slip.meterColor.${c}`)}
                  aria-pressed={meterColor === c}
                  disabled={meterColorInactive}
                  onClick={() => setMeterColor(c)}
                  style={{ backgroundColor: scaleMeterSwatch(c) }} />
              ))}
            </span>
          ))}
          <button type="button" className="order-tools-menu__swatch-custom" data-testid="slip-meter-color-custom"
            title={t('slip.meterColor.customHint')} aria-pressed={meterIsCustom} aria-haspopup="dialog"
            disabled={meterColorInactive}
            onClick={() => setMeterPickerOpen(true)}>
            <span aria-hidden="true" className="order-tools-menu__swatch-dot"
              style={meterDotHex ? { backgroundColor: meterDotHex, borderStyle: 'solid', borderColor: 'var(--capsule-line)' } : undefined} />
            {t('slip.meterColor.custom')}
          </button>
          {/* 本人が決めた「自選」のキー（釦の右・既定なし・裁定 234）。幅は CSS で上限を切る＝菜単の固定幅 440px を越えない（111） */}
          <OrderShortcutCaps action="scaleMeterPick" />
        </span>
        {/* 本人が ☰ のショートカットで決めたキー（既定なし・裁定 234） */}
        <OrderShortcutCaps action="scaleMeterColor" />
      </div>
      {meterPickerOpen && (
        <ScaleMeterColorPicker
          initialHex={meterIsCustom ? scaleMeterCustomHex(meterColor) : meterCustomHex ?? SCALE_METER_LIGHT_BASES[DEFAULT_SCALE_METER_COLOR as keyof typeof SCALE_METER_LIGHT_BASES]}
          onClose={() => setMeterPickerOpen(false)}
          onApply={hex => { const c = scaleMeterCustom(hex); if (c) setMeterColor(c); setMeterPickerOpen(false); }} />
      )}
      <button type="button" className="entry-tabbar__action order-tool" data-testid="slip-theme-toggle" onClick={toggleTheme}>
        {resolvedTheme === 'dark' ? (
          <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="10" cy="10" r="3.5" /><path d="M10 2.5v1.5M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1 1M14.3 14.3l1 1M4.7 15.3l1-1M14.3 5.7l1-1" /></svg>
        ) : (
          <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="M16.5 12.5A7 7 0 017.5 3.5a7 7 0 109 9z" /></svg>
        )}
        <span className="order-tool__label">{resolvedTheme === 'dark' ? t('slip.theme.toLight') : t('slip.theme.toDark')}</span>
        {/* 本人が ☰ のショートカットで決めたキー（既定なし・裁定 234） */}
        <OrderShortcutCaps action="themeToggle" />
      </button>
    </div>
  );
}
