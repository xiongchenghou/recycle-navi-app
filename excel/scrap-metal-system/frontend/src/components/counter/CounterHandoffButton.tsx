import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { HANDOFF_CHIP_LABEL, HANDOFF_ROUTE_LABEL, type HandoffChip, type HandoffRoute } from '../../utils/counterHandoffRoute';

const CHIP_CLASS = 'rounded-full border border-amber-500 bg-white px-1.5 text-[11px] font-bold leading-4 text-amber-800';
const TEST_CLASS = 'rounded-full border border-orange-600 bg-white px-1.5 text-[11px] font-bold leading-4 text-orange-700';
/** 幅を決める見本の組（道 × その道に出うる小札）。一番長い組の幅に固定する（卡答 ③・裁定 111） */
const SIZER_SETS: ReadonlyArray<[HandoffRoute | null, HandoffChip | null]> = [
  [null, null], ['CONFIRM', 'NO_PHONE'], ['SCAN', 'EXPIRED'], ['SCAN', 'EXPIRY_UNKNOWN'], ['SCAN', 'UNVERIFIED'],
  ['SCAN', 'NO_ADDRESS'], ['COMPANY', null], ['DETAILS', null],
];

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
 * <h2>🔴 押す前に iPad の道を書く（裁定349〔仮番〕・大王 2026-12-06・D 草稿 ULHYW7Eg）</h2>
 *
 * <p>大王「我选老客户和输入新客户时，交给OCR的按钮没有变化…每次都像是开盲盒一样」。道が判れば字を道に替える
 * （「そのまま確認」緑／「証明書を読む」＋理由の小札／「会社名確認」／「明細を見せる」）。判らなければ「OCR へ渡す」のまま。
 * 🔴 「OCR へ渡す・」を前に付けない（大王 12-06 卡答 A「精简，不要写过长的整句」）—— 開単頁の確認区は 375px 固定（11-24）で
 * 釦は 283px（中身 257px）しか無く、前置き＋小札＋テスト札は日文 327px・英文 347px で釦から溢れた（Codex #1942 指摘・実測）。
 * 客の名前は今も書かない（案 A）。幅は一番長い組に固定するので、道が変わっても列割りは動かない（裁定 111）。
 * 判断は `utils/counterHandoffRoute`（後端の同じ判断の答えを字に直すだけ）。</p>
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
  route,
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
  /**
   * 押したら iPad がどの道を通るか（大王 2026-12-06「像开盲盒」）。判断は `resolveHandoffRoute` だけ。
   * null は「判らない」＝今までどおり「OCR へ渡す」だけ（推測で書かない・止めない）
   */
  route?: { route: HandoffRoute; chip?: HandoffChip } | null;
}) {
  const { t } = useI18n();
  const disabled = !entry.ready || busy === true;
  // 灰色でも出口が在れば押せる（見た目は灰色のまま・押すと行き先へ）
  const exitTo = !entry.ready && busy !== true && onExit ? entry.exitTo : undefined;
  // 道を書くのは「渡せる」ときだけ（走っている・灰色の間は今までの字）
  const shown = entry.ready && entry.labelKey === 'counterHandoff.send' && busy !== true ? route ?? null : null;
  const label = (r: HandoffRoute | null) => t(r ? HANDOFF_ROUTE_LABEL[r] : entry.labelKey);
  const green = !disabled && shown?.route === 'CONFIRM';
  // 見える字は道だけ（短く・卡答 A）。読み上げ・検索の名前は「OCR へ渡す」を頭に残す（何の釦かを失わない）
  const ariaLabel = shown
    ? [t(entry.labelKey), label(shown.route), shown.chip ? t(HANDOFF_CHIP_LABEL[shown.chip]) : '', entry.testMode ? t('counter.testBadge') : '']
      .filter(Boolean).join(' ')
    : undefined;
  return (
    <button
      type="button"
      disabled={disabled && !exitTo}
      onClick={exitTo ? () => onExit?.(exitTo) : onClick}
      /* 宛先を名乗るのはここ。`who` を渡さないと「{who} 様の確認画面」が空欄で出る */
      title={t(entry.hintKey, { who: who ?? '' })}
      aria-label={ariaLabel}
      /* 🔴 幅は「一番長い道＋小札＋テスト札」に固定（大王 2026-12-06 卡答 ③・D 草稿 ULHYW7Eg）。
         客を替えても道が変わっても 1px も動かない（裁定 111）。見本は下の透明な組（字は ::before なので読み上げ・検索に出ない）。
         ⚠️ `whitespace-nowrap` を外さないこと —— 識別行が詰まった幅のとき、これが無いと 2 行に折れて釦だけ高くなる。
         🔴 2 段目は作らない（10-25「明細を送る」の 2 段目の小字は撤去された・裁定 123）。
         ⚠️ 手機ではこの釦が全幅になる（押しやすさ）ので、幅の下限は置かない。 */
      className={`counter-handoff inline-flex items-center justify-center rounded-lg px-3 font-bold whitespace-nowrap
        ${disabled
          ? `border border-line bg-surface-alt text-content-tertiary ${exitTo ? 'cursor-pointer hover:bg-surface-hover' : 'cursor-not-allowed'}`
          /* 押せる間も透明の枠を持つ —— 灰色（枠あり）と切り替わる瞬間に 2px 跳ねない（裁定 111・12-06 実測） */
          : green ? 'border border-transparent bg-green-700 text-white hover:bg-green-800 active:bg-green-900'
          : 'border border-transparent bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800'}
        ${className ?? ''}`}
      data-testid="counter-handoff"
      data-ready={entry.ready ? 'true' : 'false'}
      data-route={shown?.route ?? ''}
    >
      <span className="grid">
        {SIZER_SETS.map(([r, c]) => (
          <span key={`${r}-${c}`} aria-hidden="true" className="invisible h-0 inline-flex items-center gap-1.5 [grid-area:1/1]">
            <span className="w-4 shrink-0" />
            <span data-reserve={r ? label(r) : t('counterHandoff.active')} className="before:content-[attr(data-reserve)]" />
            {c && <span data-reserve={t(HANDOFF_CHIP_LABEL[c])} className={`${CHIP_CLASS} before:content-[attr(data-reserve)]`} />}
            <span data-reserve={t('counter.testBadge')} className={`${TEST_CLASS} before:content-[attr(data-reserve)]`} />
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5 [grid-area:1/1]">
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d="M6 2a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2V4a2 2 0 00-2-2H6zm0 2h8v10H6V4zm4 11.25a.75.75 0 110 1.5.75.75 0 010-1.5z" />
          </svg>
          <span>{label(shown?.route ?? null)}</span>
          {shown?.chip && (
            <span className={CHIP_CLASS} data-testid="counter-handoff-chip">{t(HANDOFF_CHIP_LABEL[shown.chip])}</span>
          )}
          {/* 🔴 送り先がテストの iPad（A の査読 #361）。閉じ忘れを客の前で気づけるよう、釦そのものに出す */}
          {entry.testMode && (
            <span className={TEST_CLASS} data-testid="counter-handoff-test">
              {t('counter.testBadge')}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
