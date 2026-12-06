import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { fieldSharedWorkApi } from '../../api/fieldSharedWork';
import { useI18n } from '../../i18n/useI18n';
import { useFieldHandoverStore } from '../../stores/useFieldHandoverStore';
import { useFieldTerminalBannerStore } from '../../stores/useFieldTerminalBannerStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import type { SlipTabState } from '../../types';
import { fieldClock } from '../../utils/fieldLaunch';
import { returnTabToField } from '../../utils/fieldLaunchActions';
import { fieldHandoverFaceOf, fieldHandoverRequestOf } from '../../utils/fieldHandover';

const newRequestId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `h-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * 「外場へ回す」（D 草稿 7ZMZzo7fqxi1DYqiDz9zd4・大王 10-26）。開単頁の最下段、保存と印刷の間の幅 150px の固定枠。
 * 釦は枠の中で顔だけ替わる（押せる／もう一度回す／灰＋理由／外場と共有中／何も出さない）—— 出入りで印刷の釦を動かさない（裁定 111）。
 * 押しても確認は出さない（回した後も PC で直せる・印刷できる）。顔の判断は utils/fieldHandover.fieldHandoverFaceOf
 */
export default function FieldHandoverButton({ tab }: { tab: SlipTabState }) {
  const { t } = useI18n();
  const target = useFieldHandoverStore((s) => s.target);
  const [busy, setBusy] = useState(false);
  // 同じ押下の再送は同じ requestId（後端が同じ答えを返し、来場を 2 件作らない）。通ったら次の押下は新しい id
  const requestId = useRef<string | null>(null);
  // 外場端末がつながっているか（受付の輪詢で訊く・OCR の班とは無関係）。分からない間もつながっていない扱い —— 受け手の確かでない外場へ回さない
  const terminalConnected = useFieldTerminalBannerStore((s) => s.fieldTerminalConnected === true);
  const face = fieldHandoverFaceOf(tab, target, terminalConnected);

  // 外場が送信して戻ってきた来場を、同じ来場のまま外場へもう一度回す（後端の return-to-field・PC は止めない・裁定 147）
  const again = async () => {
    if (face.kind !== 'again' || busy) return;
    setBusy(true);
    try {
      if (await returnTabToField(tab.id) !== 'ok') toast.error(t('fieldHandover.failed'));
    } finally {
      setBusy(false);
    }
  };

  const handover = async () => {
    if (face.kind !== 'ready' || !target || busy) return;
    const req = fieldHandoverRequestOf(tab);
    requestId.current ??= newRequestId();
    setBusy(true);
    try {
      const reply = await fieldSharedWorkApi.handoverFromPc(target.deviceKey, requestId.current, req);
      requestId.current = null;
      if (!useSlipTabStore.getState().handoverToField(tab.id, req, reply)) toast.error(t('fieldHandover.failed'));
    } catch {
      toast.error(t('fieldHandover.failed'));
    } finally {
      setBusy(false);
    }
  };

  const base = 'absolute inset-0 flex flex-col items-center justify-center rounded-lg border-[1.5px] px-1 text-center leading-tight';
  let body: React.ReactNode = null;
  if (face.kind === 'shared') {
    body = (
      <div data-testid="field-handover-shared" className={`${base} border-[#0071e3] bg-[#e8f1fd] text-[#0058b0]`}>
        <span className="text-sm font-bold">{t('fieldHandover.shared')}</span>
        {face.at != null && <span className="text-[11px] font-medium tabular-nums">{t('fieldHandover.sharedAt', { time: fieldClock(face.at) })}</span>}
      </div>
    );
  } else if (face.kind !== 'none') {
    const reason = face.kind === 'noPlate' ? t('fieldHandover.needPlate') : face.kind === 'closed' ? t('fieldHandover.closed')
      : face.kind === 'noTerminal' ? t('fieldHandover.noTerminal') : null;
    const live = face.kind === 'ready' || face.kind === 'again';
    const disabled = !live || busy;
    body = (
      <button type="button" data-testid="field-handover" data-face={face.kind} disabled={disabled}
        title={reason ?? undefined} onClick={() => void (face.kind === 'again' ? again() : handover())}
        className={`${base} ${live
          ? 'border-[#0071e3] bg-white text-[#0071e3] hover:bg-[#f0f6fe] focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-60'
          : 'border-[#d1d1d6] bg-[#f5f5f7] text-[#8e8e93]'}`}>
        <span className="text-sm font-bold">{t(face.kind === 'again' ? 'fieldHandover.again' : 'fieldHandover.action')}</span>
        <span className="text-[11px] font-medium">{reason ?? t(busy ? 'fieldHandover.sending' : face.kind === 'again' ? 'fieldHandover.againHint' : 'fieldHandover.hint')}</span>
      </button>
    );
  }
  return (
    <div data-testid="field-handover-slot" className="entry-form__field-handover relative w-[150px] shrink-0 self-stretch min-h-[44px]">
      {body}
    </div>
  );
}
