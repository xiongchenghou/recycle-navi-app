import { useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { slipApi } from '../../api/slips';
import { tempSlipApi } from '../../api/tempSlips';
import type { TempSlipView } from '../../api/tempSlips';
import type { Slip } from '../../types';
import Modal from '../ui/Modal';
import { useLayer } from '../../hooks/useLayer';
import { useI18n } from '../../i18n/useI18n';
import { formatYen } from '../../utils/money';
import {
  classifyLinkFailure, formatNetWeight, formatTempDateTime, parseSlipNoInput, slipItemSummary,
} from '../../utils/tempSlip';
import type { TempLinkFailureKind } from '../../utils/tempSlip';
import ReservedSlot from '../ui/ReservedSlot';

/** 一覧・拦截卡から開く「伝票 № で転記済みにする」の層の名前（Escape・戻るの帳簿に載せる） */
export const TEMP_LINK_LAYER = 'temp-slip-manual-link';

type ErrKey =
  | 'invalid' | 'findFailed' | 'slipNotFound' | 'slipClaimed' | 'slipClaimedUnknown' | 'slipVoid'
  | 'typeMismatch' | 'slipEarlier' | 'alreadyConverted' | 'alreadyConvertedUnknown'
  | 'tempVoid' | 'tempNotFound' | 'unreachable' | 'unknown';

interface ErrState { key: ErrKey; params?: Record<string, string | number> }

/**
 * 「伝票 № で転記済みにする」（大王 2026-10-06 草稿どおり）。仮一時記録を、手で選んだ正式伝票に結び付ける。
 *
 * <p>2 段: ①番号を入れて探す（読むだけ・まだ何も変えない） ②並べて見比べて確認する（ここで初めて転記を送る）。
 * 転記の検証（伝票の存在・作廃・種別・時刻・1 伝票 1 仮記録・同じ伝票の再送は 200）は<b>全部サーバー</b>。
 * この画面は結果を文言に言い換えるだけで、自分では判断しない（探す段で見せる「作廃済み」「別の仮記録に結び付き済み」は
 * サーバーが返した状態をそのまま映しているだけ）。</p>
 *
 * <p>通信が途切れて結果が分からないときは「もう一度試す」で同じ番号を送り直す（サーバーが冪等なので二重にならない）。</p>
 */
export default function TempSlipManualLinkDialog({
  temp, rows, onClose, onLinked, onStale,
}: {
  temp: TempSlipView;
  /** 一覧（他の仮記録がその伝票を押さえているか、名前を出すために使う） */
  rows: ReadonlyArray<TempSlipView>;
  onClose: () => void;
  onLinked: (view: TempSlipView) => void;
  /** 一覧が古かった（別の窓で転記・作廃された）。親が取り直す */
  onStale?: () => void;
}) {
  const { t } = useI18n();
  useLayer(TEMP_LINK_LAYER, true);
  const [input, setInput] = useState('');
  const [found, setFound] = useState<Slip | null>(null);
  const [error, setError] = useState<ErrState | null>(null);
  const [busy, setBusy] = useState<'find' | 'link' | null>(null);

  const kindLabel = (type: 'PURCHASE' | 'SALE' | undefined) => t(`tempSlip.type.${type === 'SALE' ? 'SALE' : 'PURCHASE'}` as 'tempSlip.type.SALE');

  const find = async () => {
    if (busy) return;
    const no = parseSlipNoInput(input);
    if (no === null) { setError({ key: 'invalid' }); return; }
    setBusy('find');
    setError(null);
    try {
      const data = await slipApi.findByNo(no);
      if (!data) { setError({ key: 'slipNotFound', params: { no } }); return; }
      if (data.status === 'VOID') { setError({ key: 'slipVoid', params: { no } }); return; }
      const holder = rows.find(r => r.id !== temp.id && r.convertedSlipId === data.id);
      if (holder) { setError({ key: 'slipClaimed', params: { no, label: holder.tempNoLabel } }); return; }
      setFound(data);
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 404) setError({ key: 'slipNotFound', params: { no } });
      else setError({ key: 'findFailed' });
    } finally {
      setBusy(null);
    }
  };

  const failureToError = async (kind: TempLinkFailureKind, slip: Slip): Promise<ErrState> => {
    const no = slip.slipNo;
    switch (kind) {
      case 'slipVoid': return { key: 'slipVoid', params: { no } };
      case 'typeMismatch': return { key: 'typeMismatch', params: { no, slipKind: kindLabel(slip.slipType), tempKind: kindLabel(temp.slipType) } };
      case 'slipEarlier': return { key: 'slipEarlier', params: { no, time: formatTempDateTime(temp.issuedAt) } };
      case 'slipNotFound': return { key: 'slipNotFound', params: { no } };
      case 'slipClaimed': {
        const holder = rows.find(r => r.id !== temp.id && r.convertedSlipId === slip.id);
        return holder ? { key: 'slipClaimed', params: { no, label: holder.tempNoLabel } } : { key: 'slipClaimedUnknown', params: { no } };
      }
      case 'alreadyConverted': {
        // 誰がいつ転記したかは詳細に在る（番号を添えられれば添える）
        try {
          const { data } = await tempSlipApi.get(temp.id);
          if (data.convertedSlipNo !== undefined) return { key: 'alreadyConverted', params: { no: data.convertedSlipNo } };
        } catch { /* 取れなければ番号なしの文言 */ }
        return { key: 'alreadyConvertedUnknown' };
      }
      case 'tempVoid': return { key: 'tempVoid' };
      case 'tempNotFound': return { key: 'tempNotFound' };
      case 'unreachable': return { key: 'unreachable' };
      default: return { key: 'unknown' };
    }
  };

  const link = async () => {
    if (busy || !found) return;
    setBusy('link');
    setError(null);
    try {
      const { data } = await tempSlipApi.link(temp.id, found.id, true);
      toast.success(t('tempSlip.link.done', { label: temp.tempNoLabel }));
      onLinked(data);
      onClose();
    } catch (e) {
      const status = axios.isAxiosError(e) ? e.response?.status : undefined;
      const message = axios.isAxiosError(e) ? (e.response?.data as { message?: string } | undefined)?.message : undefined;
      const kind = classifyLinkFailure(status, message);
      setError(await failureToError(kind, found));
      if (kind === 'alreadyConverted' || kind === 'tempVoid' || kind === 'tempNotFound') onStale?.();
    } finally {
      setBusy(null);
    }
  };

  const back = () => { setFound(null); setError(null); };

  const errorText = error ? t(`tempSlip.manual.err.${error.key}` as 'tempSlip.manual.err.unknown', error.params) : '';
  const party = (name?: string, plate?: string) => `${name || '—'} · ${plate || '—'}`;

  return (
    <Modal
      title={found ? t('tempSlip.manual.confirmTitle') : t('tempSlip.manual.title')}
      ariaLabel={t('tempSlip.manual.title')}
      onClose={onClose}
      maxWidth={found ? 'max-w-2xl' : 'max-w-lg'}
      mobileFull
    >
      <div className="p-5 space-y-4" data-testid="temp-slip-manual-dialog">
        {!found && (
          <>
            <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 px-3 py-2 text-sm space-y-0.5">
              <div><b>{temp.tempNoLabel}</b> · {formatTempDateTime(temp.issuedAt)}{temp.customerName ? ` · ${temp.customerName}` : ''}{temp.plateNo ? ` · ${temp.plateNo}` : ''}</div>
              <div className="text-content-secondary">
                {temp.itemSummary}（{formatNetWeight(temp.totalWeight)}）
                {temp.totalAmount !== undefined && temp.totalAmount !== null ? ` · ${t('tempSlip.manual.rowTotal')} ${formatYen(temp.totalAmount)}` : ''}
              </div>
            </div>
            <form
              className="space-y-1"
              onSubmit={(e) => { e.preventDefault(); void find(); }}
            >
              <label htmlFor="temp-link-slip-no" className="block text-xs font-semibold text-content-secondary">
                {t('tempSlip.manual.inputLabel')}
              </label>
              <div className="flex gap-2">
                <input
                  id="temp-link-slip-no"
                  data-testid="temp-link-slip-no"
                  autoFocus
                  inputMode="numeric"
                  autoComplete="off"
                  value={input}
                  onChange={(e) => { setInput(e.target.value); if (error) setError(null); }}
                  className="flex-1 min-w-0 rounded-md border-2 border-blue-600 bg-surface-card px-3 py-2 text-base tabular-nums text-content max-md:min-h-touch"
                />
                <button
                  type="submit"
                  data-testid="temp-link-find"
                  disabled={busy !== null}
                  className="rounded-md bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50 max-md:min-h-touch"
                >
                  {busy === 'find' ? t('tempSlip.manual.finding') : t('tempSlip.manual.find')}
                </button>
              </div>
            </form>
            <p className="text-xs text-content-secondary">{t('tempSlip.manual.inputHelp')}</p>
          </>
        )}

        {found && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="temp-link-compare">
                <thead>
                  <tr className="text-left text-xs text-content-secondary">
                    <th className="py-1 pr-2" />
                    <th className="py-1 pr-2 font-semibold">{t('tempSlip.manual.colTemp')}</th>
                    <th className="py-1 font-semibold">{t('tempSlip.manual.colSlip')}</th>
                  </tr>
                </thead>
                <tbody className="[&_td]:border-t [&_td]:border-line [&_td]:py-1.5 [&_td]:pr-2 align-top">
                  <tr>
                    <td className="text-content-secondary">{t('tempSlip.manual.rowNo')}</td>
                    <td>{temp.tempNoLabel}</td>
                    <td><b>{t('tempSlip.converted.slipNo', { no: found.slipNo })}</b></td>
                  </tr>
                  <tr>
                    <td className="text-content-secondary">{t('tempSlip.manual.rowDate')}</td>
                    <td className="tabular-nums">{formatTempDateTime(temp.issuedAt)}</td>
                    <td className="tabular-nums">{formatTempDateTime(found.transactionDate)}</td>
                  </tr>
                  <tr>
                    <td className="text-content-secondary">{t('tempSlip.manual.rowParty')}</td>
                    <td>{party(temp.customerName, temp.plateNo)}</td>
                    <td>{party(found.customerName, found.plateNo)}</td>
                  </tr>
                  <tr>
                    <td className="text-content-secondary">{t('tempSlip.manual.rowItems')}</td>
                    <td>{temp.itemSummary}</td>
                    <td>{slipItemSummary(found.items) || '—'}</td>
                  </tr>
                  <tr>
                    <td className="text-content-secondary">{t('tempSlip.manual.rowWeight')}</td>
                    <td className="tabular-nums">{formatNetWeight(temp.totalWeight)}</td>
                    <td className="tabular-nums">{formatNetWeight(found.totalNetWeight)}</td>
                  </tr>
                  <tr>
                    <td className="text-content-secondary">{t('tempSlip.manual.rowTotal')}</td>
                    <td className="tabular-nums">{temp.totalAmount !== undefined && temp.totalAmount !== null ? formatYen(temp.totalAmount) : '—'}</td>
                    <td className="tabular-nums">{formatYen(found.totalAmount)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-content-secondary">{t('tempSlip.manual.confirmNote')}</p>
          </>
        )}

        <ReservedSlot heightClass="h-9">{error && (
          <div data-no-jump="reserved" role="alert" data-testid="temp-link-error" className="rounded-md bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm text-red-700 dark:text-red-200">
            {errorText}
          </div>
        )}</ReservedSlot>

        <div className="flex flex-wrap justify-end gap-2">
          {found ? (
            <>
              <button
                type="button"
                data-testid="temp-link-back"
                onClick={back}
                disabled={busy !== null}
                className="rounded-md border border-line px-4 py-2 text-sm font-semibold text-content disabled:opacity-50 max-md:min-h-touch"
              >
                {t('tempSlip.manual.back')}
              </button>
              <button
                type="button"
                data-testid="temp-link-confirm"
                onClick={() => { void link(); }}
                disabled={busy !== null}
                className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 max-md:min-h-touch"
              >
                {busy === 'link'
                  ? t('tempSlip.manual.linking')
                  : error?.key === 'unreachable' ? t('tempSlip.manual.retry') : t('tempSlip.manual.confirm')}
              </button>
            </>
          ) : (
            <button
              type="button"
              data-testid="temp-link-cancel"
              onClick={onClose}
              className="rounded-md border border-line px-4 py-2 text-sm font-semibold text-content max-md:min-h-touch"
            >
              {t('tempSlip.manual.cancel')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
