import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';

/**
 * 「このお客様を iPad へ」（V93）。<b>開単の本流にある主釦</b>。
 *
 * <h2>🔴 毎単押す。だから小札の ▾ に畳まない（大王の裁定 2026-09-17）</h2>
 *
 * <p>原文「每单都传，不然我怎么让客户签字呢? 每一单都要签字，每一单必传」。
 * 2026-09-15 までは証件の小札（{@code IdScanLauncher}）の ▾ の第一項に居たが、
 * <b>署名が伝票 1 枚ごとの要件</b>である以上それは脇道の置き場所だった。
 * 大王の指摘「这个按钮按理说最常用的功能就是把客人传给ipad，而不是选择图片」。</p>
 *
 * <h2>🔴 識別行の<b>右端</b>に置く（大王の裁定 2026-09-18・案 A）</h2>
 *
 * <p>2026-09-17 は「車号のすぐ右」に置いていたが、大王が実画面を見て差し戻した
 * （「破坏了整个页面的美感」）。原因は位置そのものより<b>4 つ</b>あった:
 * ①同じ車を指す 車号 と 車牌詳細 の間に動作の釦が割り込み、行が 2 つに割れる
 * ②字に客の名前が入るので<b>幅が客ごとに変わり</b>、伝票 1 枚ごとに列割りが組み直される
 * ③行で唯一の濃い実心塊なので、いま打っている車号より視線を引く
 * ④高さ 38px が隣の入力欄 48px と揃わず、底を合わせると浮いて見える。</p>
 *
 * <p>直した形は<b>「入力区 ｜ 動作区」の 2 段構え</b> —— 入力欄 4 つを業務の順に
 * 連ね、細い縦線の右に動作だけを置く。読み下すと「左で埋める → 右で渡す」になり、
 * 柜台で実際に手が動く順と一致する。字は固定・高さは 48px で揃え、
 * 宛先は title（`counterStrip.resolveCounterEntry` の hintKey）が名乗る。</p>
 *
 * <h2>🔴 押せない日も消さない</h2>
 *
 * <p>iPad が 1 台も登録されていない・車号も名前も空 のときは<b>灰色で残す</b>。
 * 消すと「この画面にはその機能が無い」に見え、設定しに行く道が閉じる
 * （`guard-must-offer-an-exit`）。理由は title に出す。</p>
 */
export default function CounterHandoffButton({
  entry,
  who,
  busy,
  onClick,
  onExit,
  className,
}: {
  /** 何を名乗り、押せるか。判断は `resolveCounterEntry` だけが持つ（JSX に条件を書かない） */
  entry: { ready: boolean; hintKey: TranslationKey; labelKey: TranslationKey; exitTo?: string; testMode?: boolean };
  /** 宛先の名前。<b>title（説明）だけが使う</b> —— 釦の字は幅を固定するため名乗らない */
  who?: string;
  busy?: boolean;
  onClick: () => void;
  /** 渡せないが行き先が在るとき（今日の受付が未開始）に押された */
  onExit?: (path: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const disabled = !entry.ready || busy === true;
  // 灰色でも出口が在れば押せる（見た目は灰色のまま・押すと行き先へ）
  const exitTo = !entry.ready && busy !== true && onExit ? entry.exitTo : undefined;
  return (
    <button
      type="button"
      disabled={disabled && !exitTo}
      onClick={exitTo ? () => onExit?.(exitTo) : onClick}
      /* 宛先を名乗るのはここ。`who` を渡さないと「{who} 様の確認画面」が空欄で出る */
      title={t(entry.hintKey, { who: who ?? '' })}
      /* 🔴 字が固定になったので `max-w` + `truncate` は要らなくなった（上の「案 A」の節）。
         PC は内容ぶんの幅で足り、客が変わっても 1px も動かない。
         ⚠️ `whitespace-nowrap` を外さないこと —— 識別行が詰まった幅のとき、
         これが無いと「iPad へ渡す」が 2 行に折れて釦だけ高くなる。
         ⚠️ 手機ではこの釦が全幅になる（押しやすさ）ので、幅の下限は置かない。 */
      className={`counter-handoff inline-flex items-center justify-center gap-1.5 rounded-lg px-3 font-bold whitespace-nowrap
        ${disabled
          ? `border border-line bg-surface-alt text-content-tertiary ${exitTo ? 'cursor-pointer hover:bg-surface-hover' : 'cursor-not-allowed'}`
          : 'bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800'}
        ${className ?? ''}`}
      data-testid="counter-handoff"
      data-ready={entry.ready ? 'true' : 'false'}
    >
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path d="M6 2a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2V4a2 2 0 00-2-2H6zm0 2h8v10H6V4zm4 11.25a.75.75 0 110 1.5.75.75 0 010-1.5z" />
      </svg>
      <span>{t(entry.labelKey)}</span>
      {/* 🔴 送り先がテストの iPad（A の査読 #361）。閉じ忘れを客の前で気づけるよう、釦そのものに出す */}
      {entry.testMode && (
        <span className="rounded-full border border-orange-600 bg-white px-1.5 text-[11px] font-bold leading-4 text-orange-700" data-testid="counter-handoff-test">
          {t('counter.testBadge')}
        </span>
      )}
    </button>
  );
}
