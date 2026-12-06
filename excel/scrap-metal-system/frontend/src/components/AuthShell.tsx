import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { authApi, type BrandingResponse, type MarketBoardRow } from '../api/auth';
import '../styles/system-design.css';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';
import { AUTH_BRANDING_KEY, cacheBranding, readCachedBranding } from '../utils/brandingCache';
import { applyCompanyDocumentTitle } from '../utils/companyDocumentTitle';

const BOARD_METALS: { type: string; labelKey: TranslationKey; dot: string }[] = [
  { type: 'COPPER', labelKey: 'auth.shell.metal.copper', dot: '#d98e5f' },
  { type: 'ALUMINUM', labelKey: 'auth.shell.metal.aluminum', dot: '#94a3b8' },
  { type: 'NICKEL', labelKey: 'auth.shell.metal.nickel', dot: '#a3a3ad' },
  { type: 'ZINC', labelKey: 'auth.shell.metal.zinc', dot: '#7d9aa8' },
];

const FALLBACK_NAME = '仁和商事株式会社';
const FALLBACK_SLOGAN = '街の金属を、次の資源へ。';
const SCENES = ['split', 'sculpture', 'city'] as const;
type AuthScene = (typeof SCENES)[number];

/** この端末で選んだ背景（大王 2026-11-16「全按推荐」③: 自動では換えない・端末ごとに覚える） */
export const AUTH_SCENE_KEY = 'auth_scene';
/** 社名・標語・ロゴの控え（⑧: 開いた瞬間は控えを描き、裏で取り直す） */
// 社名の控えは PC のナビと共用（utils/brandingCache.ts）。鍵はここからも出す（既存テストの入口）
export { AUTH_BRANDING_KEY };

interface AuthShellProps {
  children: ReactNode;
  /** Login alone gets the three immersive compositions; password/PIN pages keep the quiet shell. */
  immersive?: boolean;
}

function FallbackSeal() {
  return <img className="auth-brand__default-logo" src="/assets/auth/login-brand-red.png" alt="" />;
}

function getForcedDevelopmentScene(): AuthScene | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const requested = new URLSearchParams(window.location.search).get('authScene');
  return SCENES.find(scene => scene === requested) ?? null;
}

function readSavedScene(): AuthScene {
  try {
    const saved = localStorage.getItem(AUTH_SCENE_KEY);
    return SCENES.find(scene => scene === saved) ?? SCENES[0];
  } catch {
    return SCENES[0];
  }
}

function saveScene(scene: AuthScene) {
  try { localStorage.setItem(AUTH_SCENE_KEY, scene); } catch { /* 覚えられなくても切り替えは効く */ }
}

const ART: Record<AuthScene, { mobile: [string, string]; desktop: [string, string] }> = {
  // [昼, 夜]
  split: {
    mobile: ['/assets/auth/split-metal-day-mobile.webp', '/assets/auth/split-metal-mobile.webp'],
    desktop: ['/assets/auth/split-metal-day-desktop.webp', '/assets/auth/split-metal-desktop.webp'],
  },
  sculpture: {
    mobile: ['/assets/auth/ribbon-sculpture-mobile.webp', '/assets/auth/ribbon-sculpture-night-mobile.webp'],
    desktop: ['/assets/auth/ribbon-sculpture-desktop.webp', '/assets/auth/ribbon-sculpture-night-desktop.webp'],
  },
  city: {
    mobile: ['/assets/auth/city-metal-day-mobile.webp', '/assets/auth/city-metal-mobile.webp'],
    desktop: ['/assets/auth/city-metal-day-desktop.webp', '/assets/auth/city-metal-desktop.webp'],
  },
};

export default function AuthShell({ children, immersive = false }: AuthShellProps) {
  const { t, locale, setLocale } = useI18n();
  const [branding, setBranding] = useState<BrandingResponse>(readCachedBranding);
  const [board, setBoard] = useState<MarketBoardRow[]>([]);
  const forcedScene = useMemo(getForcedDevelopmentScene, []);
  const [scene, setScene] = useState<AuthScene>(() => forcedScene ?? readSavedScene());
  const resolvedTheme = useLayoutStore(state => state.resolvedTheme);

  useEffect(() => {
    authApi.branding().then(res => {
      const next = res.data || {};
      setBranding(next);
      cacheBranding(next);
    }).catch(() => undefined);
    authApi.marketBoard().then(res => setBoard(Array.isArray(res.data) ? res.data : [])).catch(() => setBoard([]));
  }, []);

  // 背景は人が押したときだけ換わる。換えたらこの端末で覚える
  const changeScene = (offset: -1 | 1) => {
    setScene(current => {
      const next = SCENES[(SCENES.indexOf(current) + offset + SCENES.length) % SCENES.length];
      saveScene(next);
      return next;
    });
  };

  // タブ名も会社設定の社名にする（仮の FALLBACK_NAME はタブへ出さない・utils/companyDocumentTitle.ts）
  useEffect(() => {
    applyCompanyDocumentTitle(branding.companyName);
  }, [branding.companyName]);

  const companyName = branding.companyName || FALLBACK_NAME;
  const slogan = branding.sloganText || FALLBACK_SLOGAN;
  const rows = BOARD_METALS
    .map(metal => ({ ...metal, row: board.find(row => row.metalType === metal.type) }))
    .filter((metal): metal is typeof metal & { row: MarketBoardRow } => !!metal.row);

  if (!immersive) {
    return (
      <div className="system-shell system-auth">
        <div className="system-auth__canvas auth-quiet min-h-screen bg-surface text-content">
          <header className="auth-quiet__header">
            <div className="auth-brand">
              {branding.logoImage ? <img src={branding.logoImage} alt="" /> : <FallbackSeal />}
              <div className="auth-brand__copy"><strong>{companyName}</strong><span>{slogan}</span></div>
            </div>
            <div className="auth-language" role="group" aria-label={t('auth.shell.language')}>
              {([['zh-CN', '中文'], ['ja-JP', '日本語'], ['en-US', 'EN']] as const).map(([code, label]) => (
                <button key={code} type="button" aria-pressed={locale === code} onClick={() => setLocale(code)} className="auth-language__button system-action">{label}</button>
              ))}
            </div>
          </header>
          <main className="auth-quiet__main"><div className="system-auth__form bg-surface-card">{children}</div></main>
          <aside className="auth-quiet__market" aria-label={t('auth.shell.marketBoard')}>
            {rows.length > 0 ? rows.map(metal => (
              <div key={metal.type} className="auth-quiet__market-row">
                <span><span className="auth-metal-dot" style={{ backgroundColor: metal.dot }} />{t(metal.labelKey)}</span>
                <strong>¥{Math.round(Number(metal.row.price)).toLocaleString('ja-JP')}<small>/kg</small></strong>
                <time dateTime={metal.row.priceDate}>{metal.row.priceDate}</time>
              </div>
            )) : <p>{slogan}</p>}
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="system-shell system-auth">
      <div
        className={`system-auth__canvas auth-showcase auth-scene--${scene} min-h-screen text-content`}
        data-auth-scene={scene}
      >
        {/* 今の 1 枚だけ読む（他の 2 枚は押されるまで落とさない） */}
        <div className="auth-art-stack" aria-hidden="true">
          <picture key={scene} className={`auth-art auth-art--${scene}`}>
            <source media="(max-width: 1199px)" srcSet={ART[scene].mobile[resolvedTheme === 'dark' ? 1 : 0]} />
            <img src={ART[scene].desktop[resolvedTheme === 'dark' ? 1 : 0]} alt="" />
          </picture>
        </div>

        <button
          type="button"
          className="auth-scene-nav auth-scene-nav--previous system-action"
          aria-label={t('auth.shell.previousScene')}
          onClick={() => changeScene(-1)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
        </button>
        <button
          type="button"
          className="auth-scene-nav auth-scene-nav--next system-action"
          aria-label={t('auth.shell.nextScene')}
          onClick={() => changeScene(1)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
          </svg>
        </button>

        <header className="auth-showcase__header">
          <div className="auth-brand">
            {branding.logoImage ? <img src={branding.logoImage} alt="" /> : <FallbackSeal />}
            <div className="auth-brand__copy"><strong>{companyName}</strong><span>RECYCLE NAVI</span></div>
          </div>
          <p className="auth-showcase__slogan">{slogan}</p>
          <div className="auth-language" role="group" aria-label={t('auth.shell.language')}>
            {([
              ['zh-CN', '中文'],
              ['ja-JP', '日本語'],
              ['en-US', 'EN'],
            ] as const).map(([code, label]) => (
              <button
                key={code}
                type="button"
                aria-pressed={locale === code}
                onClick={() => setLocale(code)}
                className="auth-language__button system-action"
              >
                {label}
              </button>
            ))}
          </div>
        </header>

        <main className="auth-showcase__main">
          <div className="system-auth__form auth-showcase__form">{children}</div>
        </main>

        <aside className="auth-market" aria-label={t('auth.shell.marketBoard')}>
          {rows.length > 0 ? (
            <>
              <span className="auth-market__heading">{t('auth.shell.marketBoard')}</span>
              <div className="auth-market__rows">
                {rows.map(metal => (
                  <div key={metal.type} className="auth-market__row">
                    <span className="auth-market__label"><span className="auth-metal-dot" style={{ backgroundColor: metal.dot }} />{t(metal.labelKey)}</span>
                    <strong className="system-number">¥{Math.round(Number(metal.row.price)).toLocaleString('ja-JP')}<small>/kg</small></strong>
                    <time dateTime={metal.row.priceDate}>{metal.row.priceDate}</time>
                  </div>
                ))}
              </div>
              <span className="auth-market__site">recycle-navi.co.jp</span>
              <span className="auth-market__concept">{t('auth.shell.visualConcept')}</span>
            </>
          ) : (
            <p className="auth-market__fallback">{slogan}</p>
          )}
        </aside>
      </div>
    </div>
  );
}
