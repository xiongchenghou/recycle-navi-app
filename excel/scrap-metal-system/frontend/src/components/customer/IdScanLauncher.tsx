import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import { useIsMobile } from '../../hooks/useIsMobile';
import IdDocumentBadge from './IdDocumentBadge';
import type { StoredFrontPending } from '../counter/CounterStoredFrontStrip';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import {
  compactIdDocumentDate,
  resolveIdDocumentEntryMenu,
  type IdDocumentAction,
  type IdDocumentBadgeState,
  type ScannerAvailability,
} from '../../utils/idDocument';

/**
 * 免許証コピーの入口。<b>小札を押す＝その場で始まる（一键）</b>＋ 残りは ▾（第 2 便 2-B）。
 *
 * <p>大王の裁定 2026-09-04（実物を見せたうえで）:「弾窓をやめて一键へ」。
 * 押した瞬間に既定の動作が始まり、画面は塞がらない。誤爆の逃げ道は帯の「中止」で足りる
 * ので、<b>3 秒の猶予は入れない</b>（速さのための変更に待ちを足すのは本末転倒）。</p>
 *
 * <h2>🔴 畳むのであって削らない</h2>
 *
 * <p>入口は 5 つのまま。どれが一键でどれが ▾ かを決めるのは
 * {@link resolveIdDocumentEntryMenu} だけで、この部品は並べるだけ。
 * このリポジトリは一度「幅を稼ぐためにクリアボタンを廃止し、大王の使っていた機能を
 * 4 欄から奪った」ことがある（`utils/slipItemColumns.ts` の節）ので、
 * 「到達できるか」は {@code idDocumentCapabilities.guard.test.tsx} が固定している。</p>
 *
 * <p>⚠️ <b>焦点を奪う仕掛けを書かないこと</b>（autoFocus / scrollIntoView / confirm / alert）。
 * ▾ は人が押したときだけ開く。</p>
 *
 * <h2>🔴 手機は「一覧が先」。行に 2 つ目の的を置けないため</h2>
 *
 * <p>375px の実ブラウザで測ると、この行は<b>もう一つ 48px の的を置ける幅が無い</b> ——
 * 小札(98) + インボイス番号の札(174) + 見出し(50) + 隙間 で既に 343px を使い切っている。
 * 独立した ▾ を並べると「顧客名」の見出しが <b>51 → 24px</b> に潰れ、小札に重なった
 * （実測。見出しは `shrink-0` なので縮まずに<b>溢れる</b>）。薬の中へ入れても 12px 足りない。</p>
 *
 * <p>だから<b>手機では小札そのものが一覧を開く</b>。5 つとも一覧に並ぶ（主役が先頭）。
 * 一键が惜しくないのは、手機で使う場面が「複合機が壊れた日に写真を選ぶ」＝
 * <b>主役ではない入口</b>だから —— そこでは一覧のほうが速い。
 * PC（複合機が手元にある本番の現場）は従来どおり一键 + ▾。</p>
 */
export default function IdScanLauncher({
  state,
  availability,
  busy,
  customerKnown,
  needsReview,
  hasImages,
  onAction,
  className,
  adoptedRescan,
  storedFrontPending,
  corrected,
  shortable,
}: {
  /** 小札に何を出すか。判断は `resolveIdDocumentBadge` が持つ */
  state: IdDocumentBadgeState;
  availability: ScannerAvailability;
  /** 標記の送信中。二度押しで 2 回書かない */
  busy?: boolean;
  /**
   * 相手の顧客がもう決まっているか（既定 true）。
   * 顧客未定では「コピー済にする」だけが押せない（印を立てる相手が居ない）。
   */
  customerKnown?: boolean;
  /**
   * 読み取り結果が人の判断を待っている（琥珀の小札）。このとき一键は「確認する」。
   * 判断は `resolveIdDocumentBadge` / `resolveIdDocumentActions` が持つ。
   */
  needsReview?: boolean;
  /** 控えの画像が在る。在れば小札を押すと「見る」（BOARD #43） */
  hasImages?: boolean;
  onAction: (action: IdDocumentAction) => void;
  className?: string;
  /**
   * この受付で旧写しを沿用した（D 草稿 v6・大王 2026-10-23）。渡すと小札を<b>その場で</b>青い
   * 「沿用旧证件 日付 · ↻ 重扫」に替え、押すと OCR で読み直す。それまでの入口は ▾ に畳む（削らない）。
   * 🔴 以前は顧客名の下へ一行を足して明細表を押し下げていた（最高指示 111）。行は足さない
   */
  adoptedRescan?: () => void;
  /**
   * 旧写しの自動採用が長引いている（大王 2026-11-25）。帯は描かない（客区を伸ばさない・最高指示 111）ので、小札を<b>その場で</b>青い
   * 「正在沿用旧证件…」に替えて黙らない。押したときの入口は今までどおり（▾ も減らさない）
   */
  storedFrontPending?: StoredFrontPending | null;
  /**
   * 開単の「✎ 修正」で客の資料を直した（D 草稿 FQuHo5zih33sREg6eHfPhN ②）。小札を<b>その場で</b>緑「✓ 修正済」へ替える（行を足さない・111）。
   * 押したときの入口は今までどおり
   */
  corrected?: { text: string; title: string };
  /** 狭い見出し行で「証✓」へ縮めてよい（開単だけ） */
  shortable?: boolean;
}) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /* 🔴 一覧は body へ出して fixed で置く。開単の信息行（.entry-form__identity-actions）は 1 行に縛るため
     overflow: hidden で、中に absolute で置くと一覧が切れて「証件を見る」へ届かなかった（#1052 査読・2026-10-23） */
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuLayer = useId();
  useLayer(menuLayer, open && state.kind !== 'hidden');

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current && !ref.current.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || !isTopLayer(menuLayer)) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      // Return only after the user dismisses the menu; opening it never steals input focus.
      const trigger = ref.current?.querySelector<HTMLButtonElement>('[data-testid="id-scan-more"]')
        ?? ref.current?.querySelector<HTMLButtonElement>('button');
      trigger?.focus({ preventScroll: true });
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, menuLayer]);

  useLayoutEffect(() => {
    if (!open) { setMenuPos(null); return; }
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (r) setMenuPos({ top: r.bottom + 4, left: r.left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // 小札そのものを出さない場面（顧客が決まっていない等）では ▾ も出さない ——
  // 押しても宛先が無い釦を並べない
  // 「✎ 修正」の後だけは、証明書の小札が出ない客（控え無し・Excel 時代の老客）でも緑の「✓ 修正済」を出す（押しても何もしない札）
  const pendingFace = storedFrontPending ? {
    text: t(storedFrontPending === 'adopting' ? 'storedFront.adoptingBadge' : 'storedFront.checkingBadge'),
    shortText: t('storedFront.pendingBadgeShort'),
    tone: 'accent-blue-bg accent-blue border accent-blue-border font-medium',
    title: t(storedFrontPending === 'adopting' ? 'storedFront.adoptingTitle' : 'storedFront.loading'),
  } : undefined;
  if (state.kind === 'hidden') {
    const face = corrected
      ? { text: corrected.text, tone: 'accent-green-bg accent-green border accent-green-border font-medium', title: corrected.title }
      : pendingFace;
    return face ? <IdDocumentBadge state={state} shortable={shortable} className={className} override={face} /> : null;
  }

  const menu = resolveIdDocumentEntryMenu({ availability, busy, customerKnown, needsReview, hasImages });
  // 沿用した受付では小札が「読み直す」になるので、主役も ▾ へ畳む（PC・手機とも主役を落とさない）
  const adopted = adoptedRescan != null;
  const allItems = [...(menu.primary ? [menu.primary] : []), ...menu.overflow];
  // 手機は一覧が先。**4 つとも並べる**（主役を落とさない）
  const items = isMobile || adopted ? allItems : menu.overflow;
  /* 🔴 畳む物が 1 つも無い日は ▾ を出さない（2026-09-18）。
     「ファイルを選ぶ」を畳んだ結果、複合機が居ない日に残る入口は
     「コピー済にする」1 つだけになり、それが一键に昇格するので
     <b>▾ の中身が空になる</b>。押すと何も入っていない箱が開く。
     ⚠️ 手機は小札そのものが一覧なので、この判断は PC だけの話。 */
  const hasOverflow = (adopted ? allItems : menu.overflow).length > 0;

  const run = (action: IdDocumentAction) => {
    setOpen(false);
    onAction(action);
  };

  return (
    <span ref={ref} className={`relative inline-flex items-center ${className ?? ''}`}>
      <IdDocumentBadge
        state={state}
        shortable={shortable}
        override={corrected ? {
          text: corrected.text,
          tone: 'accent-green-bg accent-green border accent-green-border font-medium',
          title: corrected.title,
        } : adopted ? {
          /* 信息行に残るのは約 237px（1920 幅）。「· ↻ 重扫」の字は ↻ だけにし、日付は今年なら月/日（大王 2026-11-01 問答卡）。
             1280 幅（container ≤400px）は「旧证↻」へ縮める —— 押せば読み直すのは同じ、説明は title */
          text: state.kind === 'copied' && state.dateText
            ? t('storedFront.adoptedBadge', { date: compactIdDocumentDate(state.dateText) }) : t('storedFront.adoptedBadgeNoDate'),
          shortText: t('storedFront.adoptedBadgeShort'),
          tone: 'accent-blue-bg accent-blue border accent-blue-border font-medium',
          title: t('storedFront.rescan'),
        } : pendingFace}
        testId={adopted ? 'stored-front-rescan' : undefined}
        /* 入口が 0 件の日（画像も確認待ちも無い客・大王 2026-10-06 に markOnly を消した後）は押せない札。
           押しても何も起きない釦を tab 順へ置かない（IdDocumentBadge は onClick が無ければ span で描く） */
        onClick={adopted ? (isMobile ? () => setOpen((v) => !v) : () => { setOpen(false); adoptedRescan(); })
          : menu.primary == null ? undefined : isMobile ? () => setOpen((v) => !v) : () => run(menu.primary!)}
        title={corrected ? corrected.title : pendingFace && !adopted ? pendingFace.title : adopted ? (isMobile ? t('idDoc.entry.more') : t('storedFront.rescan'))
          : menu.primary == null ? undefined : isMobile ? t('idDoc.entry.more') : t(menu.primary.hintKey)}
        /* 残りの 4 つ。**選択肢は 1 つも削らない**（畳むだけ）。
           🔴 小札の**中**へ入れる —— 外に並べると 375px で
           「顧客名」の見出しが潰れて小札に重なる（実測 51 → 24px）。 */
        trailing={
          isMobile || !hasOverflow ? undefined : (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={t('idDoc.entry.more')}
            title={t('idDoc.entry.more')}
            className="px-1 max-md:pr-2 h-full text-3xs leading-none inline-flex items-center opacity-70 hover:opacity-100"
            data-testid="id-scan-more"
          >
            ▾
          </button>
          )
        }
      />
      {open && menuPos && createPortal(
        <div
          ref={menuRef}
          role="menu"
          className="fixed z-50 w-64 rounded-lg border border-line bg-surface-card shadow-lg p-1"
          style={{ top: menuPos.top, left: menuPos.left }}
          data-testid="id-scan-menu"
        >
          {/* ⚠️ この一行は**押す前**に出す。押した約 3 秒後には代理が無人で読み始めるので、
              読み取り中の面に置いても間に合わない（そこが白紙事故の入口だった）。
              🔴 ただし**複合機が使える日だけ** —— 繋がっていない日は押しても
              ファイル選択が開くので、原稿台の話をすると起きないことを指示することになる
              （2026-09-05 に本番で踏んだ）。判断は `resolveIdDocumentEntryMenu` が持つ。 */}
          {menu.hint === 'placeFirst' && (
            <p className="px-2 py-1 text-3xs text-content-secondary" data-testid="id-scan-menu-place-first">
              {t('idDoc.action.placeFirst')}
            </p>
          )}
          {/* 手機は小札が一覧を開くので、読み直しを先頭に置く（PC は小札そのものが読み直し） */}
          {adopted && isMobile && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); adoptedRescan(); }}
              className="w-full text-left rounded px-2 py-1.5 min-h-touch hover:bg-surface-hover">
              <span className="block text-xs font-bold text-content">{t('storedFront.rescan')}</span>
            </button>
          )}
          {items.map((action) => (
            <button
              key={action.key}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              onClick={() => run(action)}
              className="w-full text-left rounded px-2 py-1.5 min-h-touch hover:bg-surface-hover disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="block text-xs font-bold text-content">{t(action.labelKey)}</span>
              <span className="block text-3xs text-content-secondary">{t(action.hintKey)}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </span>
  );
}
