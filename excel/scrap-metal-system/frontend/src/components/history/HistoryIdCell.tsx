import type { MouseEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { Slip, SlipIdEvidence } from '../../types';
import type { HistoryIdThumbView } from '../../hooks/useHistoryIdThumbs';
import { idEvidenceFace, type IdEvidenceFace } from '../../utils/idEvidenceFace';

/**
 * 取引履歴の「証件」列の 1 格（52×34・2026-10-10 v8 草稿・規格 §2.6.3）。
 *
 * <ul>
 *   <li>🔴 <b>材料（`idEvidence`）が無い行は何も描かない</b>（「なし」と描かない）。判断は
 *       `utils/idEvidenceFace.ts` だけが持ち、ここは見た目を当てるだけ</li>
 *   <li>格は 1 つの `<button>`。`aria-label` ＝ `title` ＝ 状態の文（触屏・鍵盤でも同じ文が読める）</li>
 *   <li>🔴 <b>押しても伝票の詳細は開かない</b>（`<tr>` に onClick が居るので必ず伝播を止める）。
 *       小図の 3 態だけ拡大を開く</li>
 *   <li>期限切れは赤点＋読み上げ用の文字（色だけで伝えない）</li>
 * </ul>
 */

/** 角標の地色（草稿 thx.html の値。白字との対比 既往 5.2:1・控え 6.0:1） */
const CORNER_BG: Record<'reused' | 'onFile', string> = {
  reused: 'bg-[#b25000]',
  onFile: 'bg-[#636366]',
};

const BOX_CLASS: Record<'none' | 'muted' | 'sale', string> = {
  // 赤の破線「なし」（要対応）。文字は red-700 —— 選んだ行の地 blue-50 の上で red-600 は 4.44:1 と
  // 文字の合格線 4.5:1 を割る（red-700 は 5.9:1・白地 6.5:1）。枠は非文字なので red-600（≥3:1）のまま
  none: 'border-[1.5px] border-dashed border-red-600 text-red-700 dark:border-red-400 dark:text-red-400 font-bold',
  // 灰の枠（法人・Excel・?）—— 対象外・不明は「欠け」ではないので無彩。
  // 暗色では地（surface-alt）が明るく、text-content-secondary だと 4.06:1 で文字の合格線を割る（実測）→ 本文色へ
  muted: 'border border-line bg-surface-alt text-content-secondary dark:text-content',
  // 販売は本人確認の対象外 —— 枠も描かない
  sale: 'border border-transparent text-content-tertiary text-base',
};

function ExpiredDot({ face }: { face: IdEvidenceFace }) {
  if (!face.expired) return null;
  return (
    <span data-testid="history-id-expired" className="inline-flex">
      <span aria-hidden="true" className="block h-2 w-2 rounded-full bg-red-600 ring-1 ring-white dark:ring-black" />
      <span className="sr-only">{face.expiredText}</span>
    </span>
  );
}

function ThumbBody({ face, view }: { face: IdEvidenceFace; view: HistoryIdThumbView | null }) {
  if (view?.status === 'ready') {
    return (
      <img
        src={view.src}
        alt={face.title}
        className={`block h-full w-full rounded-[5px] border border-line bg-white object-contain ${face.faded ? 'opacity-45' : ''}`}
        loading="lazy"
        data-testid="history-id-thumb"
      />
    );
  }
  if (view == null || view.status === 'loading') {
    // 取得中は灰の骨組み
    return <span data-testid="history-id-loading" className="block h-full w-full animate-pulse rounded-[5px] bg-surface-alt" />;
  }
  // 取れなかった／出せる小図が無い —— 黙って空の枠（知らせない・再試行しない）
  return <span data-testid="history-id-empty" className="block h-full w-full rounded-[5px] border border-line" />;
}

export default function HistoryIdCell({
  slip,
  view,
  onOpen,
}: {
  slip: Slip;
  /** `useHistoryIdThumbs().viewFor(slip)` */
  view: HistoryIdThumbView | null;
  onOpen: (slip: Slip) => void;
}) {
  const { t } = useI18n();
  const face = idEvidenceFace(slip, t);
  if (!face) return null;

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    // ⚠️ <tr> に onClick={viewSlipDetail} が居る。止めないと格を押しただけで詳細が開く
    e.stopPropagation();
    if (face.zoomable) onOpen(slip);
  };

  return (
    <button
      type="button"
      data-testid="history-id-cell"
      data-id-evidence={face.kind}
      aria-label={face.title}
      title={face.title}
      onClick={handleClick}
      // ⚠️ system-action を付けない —— その min-height:40px（触屏・窄屏 48px）が h-[34px] に勝ち、
      //    格が 52×40 に伸びて小図の比が崩れる。焦点の輪は下の focus-visible:outline-* が持つ
      className={`relative block h-[34px] w-[52px] shrink-0 rounded-[5px] p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
        face.zoomable ? 'cursor-zoom-in hover:ring-2 hover:ring-blue-400' : 'cursor-default'
      }`}
    >
      {face.showsThumb ? (
        <ThumbBody face={face} view={view} />
      ) : (
        <span
          className={`flex h-full w-full flex-col items-center justify-center rounded-[5px] text-center text-[11px] leading-tight ${
            face.boxTone ? BOX_CLASS[face.boxTone] : ''
          }`}
        >
          <span>{face.boxText}</span>
          {face.subText && <span className="text-[9px] font-normal leading-tight">{face.subText}</span>}
        </span>
      )}
      {(face.cornerTag || face.expired) && (
        <span className="pointer-events-none absolute -right-1 -top-1.5 flex items-center gap-0.5">
          <ExpiredDot face={face} />
          {face.cornerTag && face.cornerTone && (
            <span className={`rounded-[5px] px-1 text-[9.5px] font-bold leading-[15px] text-white ${CORNER_BG[face.cornerTone]}`}>
              {face.cornerTag}
            </span>
          )}
        </span>
      )}
      {face.afterTag && (
        <span className={`pointer-events-none absolute -bottom-1.5 -right-1 rounded-[5px] px-1 text-[9.5px] font-bold leading-[15px] text-white ${CORNER_BG.onFile}`}>
          {face.afterTag}
        </span>
      )}
    </button>
  );
}

/** 手機カードの小札の色（状態ごと。判断ではなく見た目の対応表） */
const CHIP_CLASS: Record<SlipIdEvidence, string> = {
  THIS_SLIP: 'border border-blue-600/40 text-blue-700 dark:text-blue-300',
  REUSED: 'border border-[#b25000]/50 text-[#b25000] dark:text-orange-300',
  ON_FILE: 'border border-line text-content-secondary',
  NONE: 'border border-dashed border-red-600 text-red-700 dark:border-red-400 dark:text-red-400 font-bold',
  // 灰の札は格の muted と同じ理由で暗色だけ本文色（surface-alt の上の secondary は 4.06:1）
  CORP_QUICK: 'border border-line bg-surface-alt text-content-secondary dark:text-content',
  SALE: 'text-content-tertiary',
  EXCEL: 'border border-line bg-surface-alt text-content-secondary dark:text-content',
  UNKNOWN: 'border border-line bg-surface-alt text-content-secondary dark:text-content',
};

/**
 * 手機カードの証件の小札（規格 §2.11）。文字は CSV の文字と同じ。小図は出さない。
 * 小図の 3 態は押すと拡大（手機では全画面）。他の態は押せない札（押せば詳細＝カードの既定）。
 */
export function HistoryIdChip({ slip, onOpen }: { slip: Slip; onOpen: (slip: Slip) => void }) {
  const { t } = useI18n();
  const face = idEvidenceFace(slip, t);
  if (!face) return null;
  const pill = (
    <span data-testid="history-id-chip-text" className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] leading-tight ${CHIP_CLASS[face.kind]}`}>
      {face.expired && <span aria-hidden="true" className="block h-1.5 w-1.5 rounded-full bg-red-600" />}
      {face.chip}
    </span>
  );
  if (!face.zoomable) {
    return (
      <span data-testid="history-id-chip" data-id-evidence={face.kind} title={face.title}>
        <span className="sr-only">{face.title}</span>
        <span aria-hidden="true">{pill}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid="history-id-chip"
      data-id-evidence={face.kind}
      aria-label={face.title}
      title={face.title}
      onClick={(e) => {
        // カード本体（role=button）の「詳細を開く」へ伝えない
        e.stopPropagation();
        onOpen(slip);
      }}
      // 見た目は小札のまま、指の的だけ 48px（負のマージンでカードの高さは増やさない）
      className="system-action -my-3.5 inline-flex items-center justify-center max-md:min-h-touch max-md:min-w-touch"
    >
      {pill}
    </button>
  );
}
