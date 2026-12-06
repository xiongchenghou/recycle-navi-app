import { useI18n } from '../../i18n/useI18n';
import type { IdDocumentBadgeState } from '../../utils/idDocument';

/**
 * 顧客名の横に出す「免許証コピーの控えが在るか」の小札。
 *
 * <p><b>判断はここに書かない。</b>何を出すかは `resolveIdDocumentBadge()` が決め、
 * この部品は渡された `state` を描くだけ（`kind: 'hidden'` なら何も描かない）。
 * 「顧客が未確定なら出さない」「取得に失敗したら未コピーと言わない」は
 * 純関数側の断言で固定してある。</p>
 *
 * <p>🔴 <b>「未取得」と言う小札（赤・法人の名刺の灰）は無い</b>（大王 2026-10-06「直接拿掉」）。
 * 出すのは 読み取り中／確認待ち（琥珀）／済（緑）／確認中 だけ。</p>
 *
 * <p><b>押せるかどうかは `onClick` の有無で決める。</b>押せないのに
 * `<button>` を出すと、鍵盤の tab 順に「押しても何も起きない物」が混ざる。</p>
 */
/**
 * 免許証の絵（この小札だけの 1 つ）。
 *
 * <p>⚠️ `nav/navIcons` は<b>導航の表</b>で寸法が `w-5 h-5` に揃えてある別物。
 * 13px の小札に混ぜると、あちらの寸法規約が崩れるか、ここで上書きが要る。
 * 1 個ずつしか要らないので各小札に置く（表を 2 つ作らない）。</p>
 *
 * <p>色は指定しない（`currentColor`）—— 小札の状態色をそのまま継ぐ。</p>
 */
function IdCardIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="badge-icon w-[1.05em] h-[1.05em] shrink-0"
         fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="2.2" y="4.2" width="15.6" height="11.6" rx="2" />
      <circle cx="7" cy="9.4" r="1.7" />
      <path d="M4.4 13.6c.5-1.3 1.5-2 2.6-2s2.1.7 2.6 2" strokeLinecap="round" />
      <path d="M12 8.6h4M12 11.4h4" strokeLinecap="round" />
    </svg>
  );
}

export default function IdDocumentBadge({
  state,
  onClick,
  className,
  title,
  trailing,
  override,
  testId,
  shortable,
}: {
  state: IdDocumentBadgeState;
  /** 渡したときだけ `<button>` になる。詳細一覧など閲覧専用の場所では省く */
  onClick?: () => void;
  className?: string;
  /** 既定の説明を上書きしたいときだけ。通常は状態から引く */
  title?: string;
  /**
   * 小札の<b>中</b>へ並べる追加の押下対象（伝票画面の ▾）。
   *
   * <p>🔴 <b>外に並べると 375px で顧客名の見出しが潰れる。</b>実測: 小札の隣に
   * 独立した ▾ を置くと、見出しを包む `<label>` が 51 → 24px まで縮み、
   * 「顧客名」が小札に重なる（見出しは `shrink-0` なので<b>縮まずに溢れる</b>）。
   * 同じ薬の中へ入れると左右の余白を共有できるので、増えるのは caret のぶんだけで済む。</p>
   *
   * <p>釦の入れ子は HTML で不正なので、<b>薬の外枠を `<span>` にして
   * 中に釦を 2 つ並べる</b>形にしてある（`onClick` を渡したときだけ）。</p>
   */
  trailing?: React.ReactNode;
  /**
   * 状態から引く字・色を<b>その場で</b>差し替える（D 草稿 v6・2026-10-23: 旧写しを沿用した後の「沿用旧证件 · ↻ 重扫」）。
   * 🔴 知らせを行として足さず、既にある小札を替える（最高指示 111: 他の物を動かさない）。寸法は同じ base のまま
   */
  override?: { text: string; tone: string; title?: string; shortText?: string };
  /**
   * 開単の見出し行の札（D 草稿 FQuHo5zih33sREg6eHfPhN ①＋SzZqc7xpvArE3jeQod3Ruc）。狭い行（1280 幅など）で「証✓」「証 要確認」へ縮め、
   * 済の日付はどの幅でも字に出さず鼠标提示へ回す。
   * 出し分けは CSS の container query（`.entry-form__identity-actions`）—— 幅を JS で測らない
   */
  shortable?: boolean;
  /** 押せる所（主の釦）に付ける data-testid */
  testId?: string;
}) {
  const { t } = useI18n();
  if (state.kind === 'hidden' && !override) return null;

  const face = override ? { text: override.text, tone: override.tone, title: override.title }
    : state.kind === 'copied'
      ? {
          // 開単の行（shortable）は日付を字に出さず鼠标提示へ（#1257 意見③・大王 2026-11-01 問答卡）。顧客管理などは今までどおり
          text: state.dateText && !shortable
            ? t('idDoc.badge.copied', { date: state.dateText })
            : t('idDoc.badge.copiedNoDate'),
          // 緑（大王裁定 2026-09-20）—— カウンターで「この単は本人確認が済んでいる」を一目で見せる。
          // 🔴 2026-09-17 の信号清点「動作を求めない印は中性へ」を、<b>この札についてだけ</b>
          // 上書きした裁定。中性（bg-surface-alt）へ戻さないこと。
          // ただし催促する赤より軽く保つため font-medium のまま（font-bold にしない）。
          tone: 'accent-green-bg accent-green border accent-green-border font-medium',
          title: state.dateText && shortable
            ? `${t('idDoc.badge.copied', { date: state.dateText })} · ${t('idDoc.badge.copiedTitle')}`
            : t('idDoc.badge.copiedTitle'),
        }
      : state.kind === 'unconfirmed'
        ? {
            // 琥珀。控えは在るので赤ではないが、<b>人が見るまで消えない</b>
            text: t('idDoc.badge.unconfirmed'),
            tone: 'accent-amber-bg accent-amber border accent-amber-border font-bold',
            title: t('idDoc.badge.unconfirmedTitle'),
          }
        : state.kind === 'scanning'
        ? {
              // 🔴 走っている間は控えの有無より優先（`resolveIdDocumentBadge` の 2 番目の規則）。
              //    撮り直しの最中に前の控えの緑「✓」を出すと、走っている便が無かったことになる
              text: t('idDoc.badge.scanning'),
              tone: 'accent-blue-bg accent-blue font-medium',
              title: t('idDoc.badge.scanningTitle'),
            }
            : {
            text: t('idDoc.badge.loading'),
            tone: 'text-content-tertiary font-medium',
            title: undefined as string | undefined,
          };

  // 手機だけ 48px の的にする。`md:min-h-0` は呼び出し側の寸法指定を後勝ちで
  // 打ち消すので使わない（`max-md:` なら PC に宣言が 1 行も出ない）
  // 大王の裁定 2026-09-05「这几个字也都太小了」—— 10px(text-3xs) から 13px へ
  const base =
    'ml-1 inline-flex items-center gap-1 text-[13px] leading-4 px-1.5 py-0.5 rounded whitespace-nowrap ' +
    'max-md:min-h-touch max-md:px-3';
  const cls = `${base} ${face.tone} ${className ?? ''}`.trim();
  // 縮める字: 済の「証✓」・要確認の「証 要確認」、または差し替えの側が持つ短い字（沿用旧证件の「旧证↻」）
  const shortText = !shortable ? undefined
    : override ? override.shortText
      : state.kind === 'copied' ? t('idDoc.badge.copiedShort')
        : state.kind === 'unconfirmed' ? t('idDoc.badge.unconfirmedShort') : undefined;
  const label = shortText
    ? <><span className="badge-label__full">{face.text}</span><span className="badge-label__short" aria-hidden="true">{shortText}</span></>
    : face.text;
  const resolvedTitle = title ?? face.title;

  if (!onClick) {
    return (
      <span className={cls} title={resolvedTitle}>
        <IdCardIcon />
        {label}
      </span>
    );
  }
  if (trailing) {
    // 薬は 1 つ、押す所は 2 つ。左右の余白を共有するので行が太らない。
    // 🔴 PC では縦の余白も持たない —— 中の釦が 26px の下限を持つので、余白 4＋枠 2 を足すと 32px になり、
    //    ▾ の無い札（26px）から替わった瞬間に見出し行が 28→32px へ伸びて下を 4px 押していた（2026-11-25 実測・最高指示 111）
    return (
      <span className={`${cls} !px-0 max-md:!px-0 md:!py-0`}>
        <button
          type="button"
          onClick={onClick}
          data-testid={testId}
          className="px-1.5 max-md:pl-3 max-md:pr-1 h-full inline-flex items-center cursor-pointer hover:brightness-95 transition"
          title={resolvedTitle}
        >
          <IdCardIcon />
          {label}
        </button>
        {trailing}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={`${cls} cursor-pointer hover:brightness-95 transition`}
      title={resolvedTitle}
    >
      <IdCardIcon />
      {label}
    </button>
  );
}
