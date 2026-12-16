import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import BackButton from './BackButton';
import { useI18n } from '../i18n/useI18n';
import { mobileSubtitleMode } from '../utils/pageHeaderMobile';
import { NAV_ICONS } from './nav/navIcons';
import { ROUTE_ENTRIES, CTA_ENTRY } from '../navConfig';

/**
 * すべての画面の見出し行。**唯一の実装**。
 *
 * ```
 * [‹戻る] [図標] 見出し  副題                    …右側は各ページの操作
 * ```
 *
 * ## なぜ作ったか（大王 2026-08-17、実物を見ての指摘 5 件）
 *
 * > 1，出納帳返回按钮左侧怎么没有图标
 * > 2，小口現金没有返回，也没有图标，**而且怎么这边靠左上呢？**
 * > 3，…还有好多好多页面都没有返回按钮，**这是为什么呢？理由是什么，你漏掉了…**
 * > 4，同期健全性…**怎么这边靠中间呢？每个页面的显示位置都不太一样，窜来窜去的，怎么不统一呢？**
 * > 5，官网公開価格左侧也没有图标，**全面统一补缺**
 *
 * 3 は**漏れ**だった（25 ルート中 5 つにしか付けていなかった）。
 * だが 2・4 の「窜来窜去」はもっと根が深く、**戻るボタンのせいではなかった**。
 *
 * ### 実測した真因（1280×900・見出しの左端 x）
 *
 * | x | 画面 |
 * |---|---|
 * | **0** | 小口現金（padding が literally ゼロ） |
 * | 24 | 官网公開価格 |
 * | 64–80 | 売掛金・買掛金・統計レポート・ダッシュボード・同期健全性 |
 * | 100–132 | 出納帳・取引履歴 |
 * | **148–152** | 顧客管理・商品管理・現金管理 |
 *
 * **0〜152px を跳び回っていた。** 共通の見出し部品が 1 つも無く（`grep` で 0 件）、
 * 25 ページが 25 通り手書きしていたため。`<main>` は横 padding を一切与えないので
 * 受け皿もゼロ。`max-width` は 8 種類あり、`mx-auto` と組むので**狭いページほど右へ寄る**
 * （同期健全性の 1200px が「中間」に見えたのはこれ）。
 *
 * ## ⚠️ 位置を揃える鍵: **見出しは `max-width` の外に置く**
 *
 * 各ページの `max-w-*` は正当な理由で違う（`/ledger` は月次査帳の表なので**全幅が必須**、
 * 設定画面の狭い帯も正しい）。だから本文の幅は**1 ページも変えない**。
 * 見出しだけを `max-w` の外に出し、自前の `px-4 md:px-6` を持たせる。
 * こうすると**本文の幅は不変のまま、見出しの x だけが全ページで一致**する。
 *
 * ## 図標はルートから自動で引く
 *
 * ページごとに選ばせない（15 ページが手書きしていて、箱の寸法が 3 種・
 * 下地が 3 種・SVG の流儀が 2 種に割れていた）。`navConfig` の `iconKey` →
 * `nav/navIcons` の唯一の表、で自動的に決まる。導航に無いルートだけ `icon` で渡す。
 */
export interface PageHeaderProps {
  /** 見出し。`h1` で描く（以前は h1 が 6 ページ・h2 が 19 ページに割れていた） */
  title: string;
  /** 見出しの右に小さく添える説明。無ければ出さない */
  subtitle?: ReactNode;
  /** 見出しの右端に寄せる操作（CSV・期間・更新 など）。ページごとに自由 */
  actions?: ReactNode;
  /** 見出しのすぐ右に並べる画面の切り替え（tablist）。手機では見出しの下の 1 行になる */
  tabs?: ReactNode;
  /** 導航に載っていないルート用の図標の上書き。既定はルートから自動で引く */
  icon?: ReactNode;
  /** 図標そのものを出さない（意図的に外すときだけ。既定は出す） */
  hideIcon?: boolean;
  /** 戻るボタンの表示条件を画面ごとに追加する。見出しの実装自体は PageHeader に保つ */
  backButtonClassName?: string;
  /** 未保存入力などがある画面で、戻る遷移を確認後まで保留する */
  beforeBackNavigate?: (proceed: () => void) => void;
  /** 手機で副題を 1 行で添えるか ⓘ に入れるか。既定は長さで自動（`utils/pageHeaderMobile`） */
  subtitleOnMobile?: 'inline' | 'info';
}

/** `pathname` から導航の図標を引く。前方一致も見る（`/settings/xxx` 等） */
function iconForPath(pathname: string): ReactNode | undefined {
  const entries = [...ROUTE_ENTRIES, CTA_ENTRY];
  const exact = entries.find((e) => e.to === pathname);
  const prefix = exact ?? entries.find((e) => pathname.startsWith(e.to + '/'));
  return prefix ? NAV_ICONS[prefix.iconKey] : undefined;
}

export default function PageHeader({
  title,
  subtitle,
  actions,
  tabs,
  icon,
  hideIcon,
  backButtonClassName,
  beforeBackNavigate,
  subtitleOnMobile,
}: PageHeaderProps) {
  const { pathname } = useLocation();
  const { t } = useI18n();
  const shown = hideIcon ? undefined : (icon ?? iconForPath(pathname));
  const mobileMode = mobileSubtitleMode(subtitle, subtitleOnMobile);
  const [infoOpen, setInfoOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // ⓘ の浮き層は外を押すか Esc で閉じる
  useEffect(() => {
    if (!infoOpen) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setInfoOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setInfoOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [infoOpen]);

  return (
    <div
      ref={rootRef}
      className={`system-page-header flex flex-wrap items-center gap-3 px-4 pt-4 pb-3 md:px-6 md:pt-6 md:pb-4 max-md:relative max-md:gap-2 max-md:pt-1 max-md:pb-1 max-md:min-h-[56px] ${tabs ? '' : 'max-md:flex-nowrap'}`}
    >
      <BackButton className={backButtonClassName} beforeNavigate={beforeBackNavigate} />
      {shown && (
        /* 页头图标框＝灰底细边（D 10-10 定）。system-design.css にあった「透明・無枠」の規則は一度も効いていなかったので消した。手機は出さない（11-19 大王） */
        <span className="system-page-header__icon shrink-0 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface-alt text-content-secondary max-md:hidden">
          {shown}
        </span>
      )}
      {/* 見出し＋副題の塊。PC では md:contents＝塊が無いのと同じ（従来の並びのまま） */}
      <div className="system-page-header__heading md:contents max-md:flex max-md:min-w-0 max-md:items-center max-md:gap-1">
        <div className="md:contents max-md:min-w-0 max-md:flex max-md:flex-col max-md:justify-center">
          <h1 className="system-page-header__title text-2xl font-bold text-content max-md:truncate">{title}</h1>
          {subtitle && (
            <span
              className={`system-page-header__subtitle text-sm text-content-secondary min-w-0 ${
                mobileMode === 'info' ? 'max-md:hidden' : 'max-md:block max-md:truncate'
              }`}
            >
              {subtitle}
            </span>
          )}
        </div>
        {mobileMode === 'info' && (
          <button
            type="button"
            className="system-page-header__info md:hidden shrink-0 inline-flex h-12 w-12 -mx-2 items-center justify-center rounded-full text-content-secondary active:bg-surface-alt"
            aria-label={t('pageHeader.showDescription')}
            aria-expanded={infoOpen}
            onClick={() => setInfoOpen((v) => !v)}
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <circle cx="10" cy="10" r="8" />
              <path d="M10 9v5M10 6.2v.1" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
      {tabs && <div className="min-w-0 max-md:order-last max-md:basis-full md:ml-3">{tabs}</div>}
      {actions && (
        <div className="system-page-header__actions ml-auto flex flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
      {mobileMode === 'info' && infoOpen && (
        /* 浮き層＝下の物を 1px も動かさない（裁定 111・押した人だけが開く） */
        <div
          role="note"
          className="system-page-header__info-layer md:hidden absolute left-4 right-4 top-full z-40 rounded-xl border border-line bg-surface-card p-3 text-sm leading-relaxed text-content-secondary shadow-lg"
        >
          {subtitle}
        </div>
      )}
    </div>
  );
}
