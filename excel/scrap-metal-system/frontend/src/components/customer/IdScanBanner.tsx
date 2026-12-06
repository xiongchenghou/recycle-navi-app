import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import OcrApplyPanel from './OcrApplyPanel';
import type { TranslationKey } from '../../i18n/types';
import type { IdScanEntry } from '../../stores/useIdScanStore';
import {
  resolveScanBannerFace,
  scanFailureHintKey,
  type ScanBannerTone,
} from '../../utils/idDocument';

/**
 * 走っている読み取り 1 件の帯（第 2 便 2-B・下半段）。
 *
 * <h2>🔴 弾窓ではない</h2>
 *
 * <p>大王の裁定 2026-09-04:「扫描这件事一定要做成异步处理，不耽误此时订单上的任何操作，
 * 也不耽误标签间的跳转」。だからこの帯は<b>伝票の中に流し込まれるただの行</b>で、
 * 覆わない・塞がない・<b>焦点を奪わない</b>。読み取りが走っていても、
 * 伝票の入力も保存も印刷もタブの移動も何ひとつ止まらない。</p>
 *
 * <p>⚠️ <b>autoFocus / scrollIntoView / confirm / alert を書かないこと。</b>
 * 伝票を打っている最中に焦点が飛ぶのは、この機能が防ごうとしている事故より
 * 高い頻度で実害を出す（計画 §5.3b）。字面の守衛が入っている。</p>
 *
 * <h2>🔴 宛先を名乗る</h2>
 *
 * <p>大王の裁定 2026-09-04:「条留着、写明『这一便是给○○的』」。
 * 伝票画面の顧客は<b>走っている最中に変わる</b>（客が「車号が違う」と言い、
 * 顧客名を打ち替える・✕ を押す・別の客を選ぶ）。帯はそれでも消えず、
 * <b>押した時点の宛先を名乗ったまま</b>残る —— 消すと、走っている依頼が
 * 画面のどこからも到達不能になり、中止も結果の反映も押せなくなる。</p>
 */
export default function IdScanBanner({
  entry,
  current,
  onCancel,
  onDismiss,
  onPickFile,
  onApplied,
  attachPrompt,
}: {
  entry: IdScanEntry;
  /** 顧客マスタの現在値。読み取り結果の突き合わせに使う */
  current: { address?: string | null; birthDate?: string | null; docNo?: string | null };
  onCancel: () => void;
  /** 人が結末を見た。帯を畳む */
  onDismiss: () => void;
  /** 機械が使えない日の逃げ道。<b>これが消えるとその日は写しを取る手段が無くなる</b> */
  onPickFile: () => void;
  onApplied: () => void;
  /**
   * 預かった写しを、いまこのタブで決まったお客様へ登録してよいか。
   *
   * <p>大王の裁定 2026-09-05:「新客自动接上，老客在带上确认一下」。
   * <b>弾窓では出さない</b> —— §2.5「確認を挟む」と §5.3b「焦点を奪わない」は
   * 帯の一行なら両立する。</p>
   */
  attachPrompt?: { who: string; onAttach: () => void; onReject: () => void } | null;
}) {
  const { t } = useI18n();
  /** 読み取り結果の面を開いた時刻。null = まだ開いていない */
  const [reviewAt, setReviewAt] = useState<number | null>(null);
  const [note, setNote] = useState<TranslationKey | null>(null);

  const face = resolveScanBannerFace({ phase: entry.phase, job: entry.job });
  const hintKey = scanFailureHintKey(entry.error);
  const who = entry.customerName || entry.plateNo || t('idDoc.banner.unknownCustomer');

  return (
    <div
      className={`rounded-lg border px-3 py-2 space-y-2 pointer-events-auto ${TONE_CLASS[face.tone]}`}
      data-testid="id-scan-banner"
    >
      {/* 宛先。顧客が入れ替わっても<b>ここは動かない</b>（押した時点の控え） */}
      <p className="text-xs font-semibold" data-testid="id-scan-banner-who">
        {t('idDoc.banner.addressee', { who })}
      </p>
      <p className="text-sm">{t(face.messageKey)}</p>
      {hintKey && <p className="text-xs opacity-80">{t(hintKey)}</p>}
      {entry.error && !hintKey && (
        <p className="text-xs opacity-70" data-testid="id-scan-banner-error">{entry.error}</p>
      )}
      {note && <p className="text-xs" data-testid="id-scan-banner-note">{t(note)}</p>}

      {attachPrompt && (
        <div className="space-y-1" data-testid="id-scan-attach-prompt">
          <p className="text-xs font-semibold">
            {t('idDoc.banner.attachAsk', { who: attachPrompt.who })}
          </p>
          <div className="flex flex-wrap gap-2">
            <BannerButton onClick={attachPrompt.onAttach} primary>
              {t('idDoc.banner.attachYes')}
            </BannerButton>
            <BannerButton onClick={attachPrompt.onReject}>
              {t('idDoc.banner.attachNo')}
            </BannerButton>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {face.cancellable && (
          <BannerButton onClick={onCancel}>{t('idDoc.action.cancelJob')}</BannerButton>
        )}
        {face.offerUpload && (
          <BannerButton onClick={onPickFile}>{t('idDoc.action.upload')}</BannerButton>
        )}
        {/* 読み取り結果は<b>帯の下でその場に開く</b>（大王の裁定 2026-09-05）。
            弾窓にすると焦点が飛ぶので、この釦は面を開くだけで何も奪わない */}
        {face.offerReview && reviewAt == null && note == null && entry.customerId != null && (
          <BannerButton onClick={() => setReviewAt(Date.now())} primary>
            {t('idDoc.banner.review')}
          </BannerButton>
        )}
        {face.dismissible && (
          <BannerButton onClick={onDismiss}>{t('idDoc.banner.dismiss')}</BannerButton>
        )}
      </div>

      {reviewAt != null && note == null && entry.customerId != null && (
        <OcrApplyPanel
          customerId={entry.customerId}
          side={entry.side}
          customerName={entry.customerName ?? ''}
          current={current}
          startedAt={reviewAt}
          onApplied={onApplied}
          onFinished={(key) => {
            setReviewAt(null);
            setNote(key);
          }}
        />
      )}
    </div>
  );
}

/**
 * 色は 4 段だけ。<b>三項演算子を JSX へ散らさない</b> ——
 * 段を足した日に片方だけ直る形にしないため、表で持つ。
 */
const TONE_CLASS: Record<ScanBannerTone, string> = {
  running: 'border-line bg-surface-alt text-content',
  success: 'accent-green-border accent-green-bg accent-green',
  warning: 'accent-amber-border accent-amber-bg accent-amber',
  danger: 'accent-red-border accent-red-bg accent-red',
};

/** 帯の中の釦。手機では 48px の的にする（`max-md:` だけ＝PC の行を育てない） */
function BannerButton({
  children,
  onClick,
  primary,
}: {
  children: React.ReactNode;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded px-3 py-1 text-xs font-bold border max-md:min-h-touch ${
        primary
          ? 'border-blue-500 bg-blue-600 text-white hover:bg-blue-700'
          : 'border-line bg-surface-card text-content hover:bg-surface-hover'
      }`}
    >
      {children}
    </button>
  );
}
