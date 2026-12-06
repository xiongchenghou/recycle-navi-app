import { useI18n } from '../../i18n/useI18n';
import type { InvoiceBadgeState } from '../../utils/invoiceRegistration';
import type { InvoiceRegistrationVerificationSource, InvoiceRegistrationVerificationStatus } from '../../types';

/**
 * 顧客名の横に出す「インボイス登録番号」の小札。隣の {@link IdDocumentBadge} と対の作法。
 *
 * <p><b>どの状態でも「インボイス」と名乗る。</b>以前はここが名目のない小さな文字で
 * `登録なし` / `T…` とだけ出ており、<b>押してみるまで何の番号か判らなかった</b>
 * （大王指摘 2026-09-03「一开始上来操作的人都不知道他是干什么用的」）。
 * 同じ値を出す他の 3 画面（顧客管理の列見出し・顧客詳細・取引履歴）には名目が在り、
 * 伝票画面だけが裸だった。</p>
 *
 * <p><b>判断はここに書かない。</b>何を出すかは `resolveInvoiceBadge()` が決め、
 * この部品は渡された `state` を描くだけ（`kind: 'hidden'` なら何も描かない）。</p>
 *
 * <p><b>「なし」は中性の灰。</b>個人客が登録番号を持たないのは普通のことで、
 * 法定の控えが欠けている `免許証 未コピー`（赤）とは性質が違う。ここを警告色にすると、
 * 本当に赤で言いたいことが埋もれる（配色宪法 §5 の例外は免許証にだけ登録されている）。</p>
 *
 * <p><b>押せるかどうかは `onClick` の有無で決める。</b>押せないのに `<button>` を出すと、
 * 鍵盤の tab 順に「押しても何も起きない物」が混ざる。</p>
 */
/**
 * 領収書（インボイス）の絵。隣の {@link IdDocumentBadge} と対で、
 * <b>灰色の小札が 2 つ並んでも見分けが付く</b>ようにするためだけの物。
 * 色は指定しない（`currentColor`）—— 小札の状態色をそのまま継ぐ。
 */
function ReceiptIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="badge-icon w-[1.05em] h-[1.05em] shrink-0"
         fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M4.5 2.8h11v14.4l-2.2-1.4-2.15 1.4-2.15-1.4-2.15 1.4-2.35-1.4z" strokeLinejoin="round" />
      <path d="M7.2 6.6h5.6M7.2 9.4h5.6M7.2 12.2h3.4" strokeLinecap="round" />
    </svg>
  );
}

export default function InvoiceRegistrationBadge({
  state,
  onClick,
  className,
  title,
  verificationStatus,
  verifiedAt,
  verificationSource,
  customerKind,
  shortable,
}: {
  state: InvoiceBadgeState;
  /** 渡したときだけ `<button>` になる。閲覧専用の場所では省く */
  onClick?: () => void;
  className?: string;
  /** 既定の説明を上書きしたいときだけ。通常は状態から引く */
  title?: string;
  verificationStatus?: InvoiceRegistrationVerificationStatus;
  verifiedAt?: string | null;
  verificationSource?: InvoiceRegistrationVerificationSource | null;
  /** 顧客マスタに明示した区分。個人事業主は国税庁に無くても申告どおり刷る（裁定 158〔仮番〕・後端 printableOrNull と同じ） */
  customerKind?: string | null;
  /**
   * 開単の見出し行の札（#1257 意見③・D 草稿 SzZqc7xpvArE3jeQod3Ruc）。狭い行（1280 幅など）で「申告・未確認」→「申告」・「登録なし」→「なし」。
   * 「インボイス」の名はどの幅でも残す（09-03 裁定: 札は自分が何かを言う）。出し分けは CSS の container query
   */
  shortable?: boolean;
}) {
  const { t } = useI18n();
  if (state.kind === 'hidden') return null;

  const face =
    state.kind === 'registered'
      ? {
          // 🔴 <b>番号そのものを札に出さない</b>（大王裁定 2026-09-20）。
          //    以前は `インボイス T1234567890123 · 確認済` と番号を丸ごと並べており、
          //    札だけで 218px。隣の {@link IdDocumentBadge} と見出しを足すと
          //    <b>容器 373px を必ず越え、見出し行が 2 行になって顧客欄が 32px 伸びた</b>
          //    （実測: 有番号 131px / 無番号 99px）。登録番号を持つのは法人で、
          //    法人は毎日来る ＝ <b>毎日起きていた</b>。
          //    🔴 幅を客ごとに変えない —— 出すのは<b>状態だけ</b>で、番号は説明（title）と
          //    押した先の画面が持つ。3 種の証件状態すべてと並べても折り返さない
          //    （最悪 327/373・実測）唯一の形。
          text:
            verificationStatus === 'VERIFIED_REGISTERED'
              ? t('slip.invoice.badge.verified')
              : verificationStatus === 'VERIFIED_NOT_FOUND'
                ? t('slip.invoice.badge.notFound')
                : t('slip.invoice.badge.unverified'),
          // 済んだ確認は緑（`IdDocumentBadge` の「本人確認 ✓」と同じ語彙）。
          // ⚠️ `VERIFIED_NOT_FOUND` は<b>番号が在るのに国税庁に無い</b>＝打ち間違いの疑い
          //    （本番 980 件中 34 件）。「そもそも番号を持たない個人客」の中性灰とは別物なので
          //    人を呼ぶ色を当てる。登録番号<b>なし</b>は従来どおり中性のまま（下の 'none'）。
          // 🔴 2026-10-07（大王 Q-07「客户坚持就让这么记录」・D の N49 小図）: 国税庁に無い・未確認は<b>間違いではなく事実の表示</b>。
          //    赤・琥珀（警告色）をやめ、青灰の中性色にする。確認できたときだけ緑。
          tone: verificationStatus === 'VERIFIED_REGISTERED'
            ? 'accent-green-bg accent-green border accent-green-border font-medium'
            : 'bg-slate-100 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600 font-medium',
          // 番号は札から降ろした分、<b>説明の先頭</b>へ置く（マウスを載せれば読める）
          title: [
            state.value,
            verificationStatus === 'VERIFIED_REGISTERED'
              ? t('invoiceVerification.registered')
              : verificationStatus === 'VERIFIED_NOT_FOUND'
                ? t(customerKind === 'SOLE_PROPRIETOR' ? 'invoiceVerification.notFoundSoleProprietor' : 'invoiceVerification.notFound')
                : t('invoiceVerification.unverified'),
            verificationSource === 'NTA_API' ? t('invoiceVerification.source.nta')
              : verificationSource === 'MANUAL' ? t('invoiceVerification.source.manual') : '',
            verifiedAt ? new Date(verifiedAt).toLocaleString() : '',
          ].filter(Boolean).join(' · '),
        }
      : state.kind === 'none'
        ? {
            text: t('slip.invoice.badge.none'),
            tone: 'border border-dashed border-line bg-transparent text-content-secondary font-medium',
            title: t('slip.invoice.badge.noneTitle'),
          }
        : state.kind === 'unassigned'
          ? {
              // 名刺を受け取った第一時間に押せるための顔。**警告色にしない** ——
              // 個人客が登録番号を持たないのは普通のことで、まだ客すら決まっていない
              text: t('slip.invoice.badge.unassigned'),
              tone: 'bg-surface-badge text-content-secondary font-medium',
              title: t('slip.invoice.badge.unassignedTitle'),
            }
          : state.kind === 'unknown'
          ? {
              text: t('slip.invoice.badge.unknown'),
              tone: 'text-content-tertiary font-medium',
              title: t('slip.invoice.badge.unknownTitle'),
            }
          : {
              text: t('slip.invoice.badge.loading'),
              tone: 'text-content-tertiary font-medium',
              title: undefined as string | undefined,
            };

  // 手機だけ 48px の的にする。`md:min-h-0` は呼び出し側の寸法指定を後勝ちで
  // 打ち消すので使わない（`max-md:` なら PC に宣言が 1 行も出ない = 行高を増やさない）
  // 大王の裁定 2026-09-05「这几个字也都太小了」—— 10px(text-3xs) から 13px へ
  const base =
    'ml-1 inline-flex items-center gap-1 text-[13px] leading-4 px-1.5 py-0.5 rounded whitespace-nowrap ' +
    'max-md:min-h-touch max-md:px-3';
  const cls = `${base} ${face.tone} ${className ?? ''}`.trim();
  const resolvedTitle = title ?? face.title;
  const shortText = !shortable || state.kind !== 'registered' || verificationStatus === 'VERIFIED_REGISTERED' ? undefined
    : verificationStatus === 'VERIFIED_NOT_FOUND' ? t('slip.invoice.badge.notFoundShort') : t('slip.invoice.badge.unverifiedShort');
  // badge-text: 行の最後の札が縮むときの「…」の受け皿（entry-compact.css の .slip-identity-tail）
  // 開単の行の外（顧客管理など）は字をそのまま置く
  const label = !shortable ? face.text
    : <span className="badge-text">{shortText
      ? <><span className="badge-label__full">{face.text}</span><span className="badge-label__short" aria-hidden="true">{shortText}</span></>
      : face.text}</span>;

  if (!onClick) {
    return (
      <span className={cls} title={resolvedTitle}>
        <ReceiptIcon />
        {label}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(event) => {
        // Mouse clicks do not focus buttons in every browser; the picker records this return target.
        event.currentTarget.focus({ preventScroll: true });
        onClick();
      }}
      className={`${cls} cursor-pointer hover:brightness-95 transition`}
      title={resolvedTitle}
    >
      <ReceiptIcon />
      {label}
    </button>
  );
}
