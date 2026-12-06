import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { tempSlipApi } from '../../api/tempSlips';
import { decodeBlobErrorBody, getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import type { SlipTabState } from '../../types';
import { printPdfBlob } from '../../utils/printPdf';
import {
  TEMP_SLIP_MAX_ITEMS, buildTempSlipBody, newClientRequestId, tempSlipBlocker, tempSlipFingerprint,
} from '../../utils/tempSlip';
import Button from '../ui/Button';

/**
 * 開単頁の「仮一時印刷」釦（大王 2026-10-05 Q-20261005-04・草稿 v3.1 第 10 版）。
 *
 * <p>品目が 1 行（品名と総重）でもあれば、客・車号・証件・支払方法が空でも「正式な伝票ではない」計量の紙を出す。
 * <b>正式伝票・現金・台帳・正式番号には一切触れない</b>。押すと ①{@code POST /temp-slips}（発行）②{@code POST /print}（PDF）
 * ③印刷の窓、の順。正味・金額・税額・合計は<b>サーバーが正式伝票と同じ計算で出す</b>（ここでは送らない・計算しない）。</p>
 *
 * <p>🔴 <b>タブ（store）へは何も書かない</b>（読むだけ）。1.3 の L3 でこの釦は置き場所ごと動くので、
 * 親の DOM にも依存しない。同じ内容を押し直したときは<b>同じ鍵</b>を使い回す（サーバーが元の番号を返す＝
 * 二重押し・印刷失敗後の再押下で 2 枚目の番号を取らない）。内容を変えたら別の鍵（別の紙）。</p>
 */
export default function TempWeighSlipButton({ tab }: { tab: SlipTabState }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ label: string; fingerprint: string } | null>(null);
  const keyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const blocker = tempSlipBlocker(tab.items);
  const fingerprint = tempSlipFingerprint(buildTempSlipBody(tab, ''));
  const reason = blocker === 'NO_ITEM' ? t('tempSlip.blocker.noItem')
    : blocker === 'TOO_MANY' ? t('tempSlip.blocker.tooMany', { max: TEMP_SLIP_MAX_ITEMS })
      : blocker === 'NO_NET' ? t('tempSlip.blocker.noNet')
        : t('tempSlip.help.ready');
  // 内容を変えたら「印刷しました」は消す（その紙はもう今の内容ではない）
  const showIssued = issued !== null && issued.fingerprint === fingerprint;

  const onClick = async () => {
    // busy の間は押せない（二重押し）。blocker があれば押せない（disabled でも念のため）
    if (busy || blocker) return;
    if (keyRef.current?.fingerprint !== fingerprint) {
      keyRef.current = { fingerprint, key: newClientRequestId() };
    }
    const body = buildTempSlipBody(tab, keyRef.current.key);
    setBusy(true);
    let label = '';
    let tempNo = 0;
    let id = 0;
    try {
      const res = await tempSlipApi.issue(body);
      label = res.data.tempNoLabel;
      tempNo = res.data.tempNo;
      id = res.data.id;
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('tempSlip.failed')));
      setBusy(false);
      return;
    }
    try {
      const pdf = await tempSlipApi.print(id);
      await printPdfBlob(pdf.data, `一時計量票_${String(tempNo).padStart(4, '0')}`);
      setIssued({ label, fingerprint });
    } catch (e) {
      // 番号は取れている（紙だけ出なかった）。もう一度押せば同じ鍵で同じ番号の紙を出し直す
      await decodeBlobErrorBody(e);
      toast.error(getApiErrorMessage(e, t('tempSlip.printFailed', { label })));
    } finally {
      setBusy(false);
    }
  };

  return (
    /* 最高指示 111: 「印刷しました」の札は釦の上に浮かせる。並べて差し込むと保存・印刷の釦が横へずれる（操作帯の格子も 1 つずれる） */
    <span className="relative inline-flex">
      <Button
        variant="secondary"
        onClick={() => { void onClick(); }}
        disabled={busy || blocker !== null}
        title={reason}
        aria-label={`${t('tempSlip.button')}。${reason}`}
        data-testid="btn-temp-weigh-slip"
        className="entry-form__temp-slip gap-1.5 md:gap-2 px-3 md:px-4 py-2 md:py-2.5 text-sm font-semibold shadow-sm bg-surface-alt"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-2M6 14h12v7H6z" />
        </svg>
        <span>{busy ? t('tempSlip.busy') : t('tempSlip.button')}</span>
      </Button>
      {showIssued && (
        // 緑は「記入済」専用なので使わない（草稿どおり中立の灰）
        <span
          data-testid="temp-weigh-slip-issued"
          role="status"
          className="absolute bottom-full left-0 z-10 mb-1 flex items-center gap-1 whitespace-nowrap text-xs text-content bg-surface-alt border border-line px-2.5 py-1 rounded-full shadow-sm"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M20 6L9 17l-5-5" />
          </svg>
          {t('tempSlip.printed', { label: issued.label })}
        </span>
      )}
    </span>
  );
}
