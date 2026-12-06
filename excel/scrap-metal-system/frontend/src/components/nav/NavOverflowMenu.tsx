import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { AREA_TITLE_KEYS, navLinkTargetProps, type NavArea, type NavEntry } from '../../navConfig';
import { useI18n } from '../../i18n/useI18n';
import type { SidebarPosition } from '../../stores/useLayoutStore';

/**
 * 横バーに入りきらなかった項目の逃げ道。
 *
 * <p>元は `Layout.tsx` の `SettingsDropdown`（設定専用）。<b>「溢れた全部」へ一般化した</b>もので、
 * 外側 mousedown で閉じる・上下の配置に追従する・現在地が中に在ればボタン自身が光る、
 * という完成していた挙動はそのまま引き継いでいる。</p>
 *
 * <p>⚠️ <b>この部品はクリップ容器の「外」に置くこと。</b> 中に置くと、見積りが外れたときに
 * <b>切られてはいけない唯一の要素＝脱出口</b>が切られ、隠れた項目へ到達する手段が画面から消える。
 * 今日（重なるが押せる）より悪くなる。</p>
 *
 * <p>⚠️ <b>常設にする。</b> 中身が空でも出したり消したりしない。出し入れすると予約幅が変わり、
 * 予約幅が変わると入る個数が変わり、振動する。</p>
 *
 * <p>⚠️ アイコン表は `Layout.tsx` のローカル定数なので prop で受け取る。
 * ここへ写すと `pageTransition.guard.test.ts` の「両ファイルに2スペースで在ること」に触れる。</p>
 */
export default function NavOverflowMenu({
  items, icons, position, txtActive, activeBg, label,
}: {
  items: NavEntry[];
  icons: Record<string, ReactNode>;
  position: SidebarPosition;
  txtActive: string;
  activeBg: string;
  /**
   * 呼び名を上書きしたいときだけ渡す。未指定なら「その他」を選択中の言語で出す。
   *
   * <p>⚠️ <b>既定値を引数のところに書けない。</b> {@code t()} は部品の中でしか呼べないので、
   * 既定は本体で {@code ?? t('nav.overflow.more')} として解く。</p>
   */
  label?: string;
}) {
  const { t } = useI18n();
  const buttonLabel = label ?? t('nav.overflow.more');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const loc = useLocation();

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // 畳んだ先に現在地があれば、入口のほうを光らせる。これが無いと
  // 「今どこに居るか」を示すものが画面から消える（折り畳み UI の最低条件）
  const holdsCurrent = items.some(i => loc.pathname.startsWith(i.to));

  // 見出しで区切る。16 項目を平らに並べると探せない、が大王の指摘だったため
  // ⚠️ 束ねる鍵も React の key も `area`。表示名で束ねると、訳した瞬間に別物になる
  // ⚠️ ここでは titleKey だけを持ち、訳は描画側で t() に通す（訳済み文字列を
  //    データ構造へ焼き込むと、言語切替時に古い訳が残る二重構造になる）
  const groups = (['daily', 'management', 'settings'] as NavArea[])
    .map(area => ({ area, titleKey: AREA_TITLE_KEYS[area], items: items.filter(i => i.area === area) }))
    .filter(g => g.items.length > 0);

  // ⚠️ 全部バーに収まっている場合、ボタンは**残すが押せなくする**。
  //    消すと予約幅が変わり、幅が変わると入る個数が変わり、出す⇄消すの振動になる。
  //    かといって押せたままだと、空のパネルが開いて「壊れている」ように見える
  //    （1920px の OPERATOR で実際にそうなっていた）。
  const empty = items.length === 0;

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        onClick={() => { if (!empty) setOpen(!open); }}
        disabled={empty}
        /* ⚠️ `opacity-40` も `disabled:opacity-40` も、実測で計算値が 1 のままだった
           （別の規則に負けている）。インライン style は class に必ず勝つので、
           ここは確実に効く形にする。見た目だけの話なので副作用も無い。 */
        style={empty ? { opacity: 0.4 } : undefined}
        aria-expanded={empty ? undefined : open}
        aria-haspopup={empty ? undefined : 'menu'}
        data-nav-overflow
        className={`flex items-center gap-1 px-2.5 py-2 rounded-lg text-[13px] transition-all whitespace-nowrap ${
          empty
            // ⚠️ 素の `opacity-40` は他の規則に負けて効かなかった（実測: 計算値が 1 のまま）。
            //    `disabled:` 修飾子はクラス + 擬似クラスで詳細度が上がるので勝つ。
            ? 'text-content-tertiary disabled:opacity-40 cursor-default'
            : open || holdsCurrent ? `${activeBg} ${txtActive}` : 'text-content-secondary hover:bg-surface-hover'
        }`}
      >
        {icons.remarks}
        <span>{buttonLabel}</span>
        {items.length > 0 && (
          <span className="text-[11px] tabular-nums opacity-70">{items.length}</span>
        )}
        <svg className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor">
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
        </svg>
      </button>
      {open && !empty && (
        <div
          role="menu"
          /* ⚠️ max-h が無いと、狭い画面ではパネルの下端が画面外へ出て押せない項目が生まれる
             ＝溢れを直す変更が別の溢れを作る */
          className={`absolute right-0 ${position === 'bottom' ? 'bottom-full mb-1' : 'top-full mt-1'} rounded-xl shadow-xl border border-line py-1 min-w-[190px] max-h-[70svh] overflow-y-auto z-50 bg-surface-card`}
        >
          {groups.map(g => (
            <div key={g.area}>
              <div className="px-4 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-content-tertiary">
                {t(g.titleKey)}
              </div>
              {g.items.map(item => (
                <NavLink
                  key={item.to}
                  to={item.to} {...navLinkTargetProps(item)}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2 px-4 py-2.5 text-[13px] transition-all ${
                      isActive ? `${activeBg} ${txtActive}` : 'text-content-secondary hover:bg-surface-hover'
                    }`
                  }
                >
                  {icons[item.iconKey]}
                  <span>{t(item.labelKey)}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
