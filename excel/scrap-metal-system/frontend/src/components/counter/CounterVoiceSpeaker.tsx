import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { fetchVoicePerson, setVoicePerson, type VoicePerson } from '../../api/counterVoiceFamiliar';
import { useI18n } from '../../i18n/useI18n';
import { speakerChipTone, speakerNextMuted, speakerView, type SpeakerChipTone } from '../../utils/counterVoiceFamiliarPc';

/** 札の色（大王 2026-11-08 D 草稿 8pRHr4vWZxMRrhqi6oEmpV）: 灰＝鳴らさない／青の枠＝案内する／点線＝今回だけ／淡い枠＝押せない */
const TONE_CLASS: Record<SpeakerChipTone, string> = {
  QUIET: 'border-transparent bg-surface-badge text-content-secondary hover:brightness-95',
  PLAY: 'border-blue-600 bg-surface-card text-blue-600 hover:bg-surface-hover dark:border-blue-400 dark:text-blue-400',
  ONCE_QUIET: 'border-dashed border-current bg-transparent text-content-secondary hover:bg-surface-hover',
  ONCE_PLAY: 'border-dashed border-blue-600 bg-surface-card text-blue-600 hover:bg-surface-hover dark:border-blue-400 dark:text-blue-400',
  OFF: 'cursor-not-allowed border-line bg-transparent text-content-tertiary',
};

/**
 * 開単の喇叭の札（大王 2026-11-08 D 草稿・裁定 245）: 「その他」のすぐ右・幅 82px 高 26px 固定の字つきの札（2026-10-28 の 26px の図だけを置き換え）。
 * 押すとその客を今の逆で固定する（灰→放声／青→全く鳴らさない・大王 2026-11-08 問答卡）。自動へ戻すのは会社設定の熟客一覧だけ。平板はその場で黙る。
 * 🔴 席は常に取ってある（決まっていない客でも札が居る）・字が変わっても幅は 82px のまま —— 出入りで隣を押さない（裁定 111）。
 */
export default function CounterVoiceSpeaker({ customerId, contactId, refreshKey, onceMuted, onOnceChange }: {
  customerId: number | null | undefined;
  /** 法人の司機（担当者）。居ればその人を切り替える */
  contactId?: number | null;
  /** 受付を渡し直したときなどに読み直す */
  refreshKey?: string | number | null;
  /** 証明書で認めない人・客なしの「今回だけ」の向き（大王 2026-11-08）。onOnceChange が無ければ今までどおり押せない */
  onceMuted?: boolean;
  /** 今回だけ黙る／戻す（タブと、渡した後なら受付へ書く）。失敗は throw */
  onOnceChange?: (muted: boolean) => Promise<void>;
}) {
  const { t } = useI18n();
  const [person, setPerson] = useState<{ key: string; value: VoicePerson } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const key = customerId ? `${customerId}:${contactId ?? ''}` : '';

  useEffect(() => {
    if (!customerId) return;
    let alive = true;
    const k = `${customerId}:${contactId ?? ''}`;
    fetchVoicePerson(customerId, contactId)
      .then(value => { if (alive) { setPerson({ key: k, value }); setFailedKey(null); } })
      .catch(() => { if (alive) setFailedKey(k); /* 読めなければ押せない札「音声 ー」（開単は止めない） */ });
    return () => { alive = false; };
  }, [customerId, contactId, refreshKey]);

  const current = person && person.key === key ? person.value : null;
  const view = speakerView(current, onOnceChange ? { onceMuted: !!onceMuted, noCustomer: !customerId } : undefined, !!key && failedKey === key);
  const tone = speakerChipTone(view);

  const toggle = async () => {
    if (!view.pressable || busy) return;
    if (view.scope === 'ONCE') {
      if (!onOnceChange) return;
      const next = !onceMuted;
      setBusy(true);
      try {
        await onOnceChange(next);
        toast(t(next ? 'counterVoiceSpeaker.onceSilentSaved' : 'counterVoiceSpeaker.oncePlayingSaved'));
      } catch (error) {
        toast.error(getApiErrorMessage(error, t('counterVoiceSpeaker.saveError')));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!customerId || !current) return;
    setBusy(true);
    try {
      const value = await setVoicePerson(customerId, contactId, speakerNextMuted(current));
      setPerson({ key, value });
      toast(t(value.muted ? 'counterVoiceSpeaker.silentSaved' : 'counterVoiceSpeaker.playingSaved'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterVoiceSpeaker.saveError')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" data-testid="voice-speaker" data-icon={view.icon} data-scope={view.scope ?? 'PERSON'} data-status={view.status ?? ''}
      aria-pressed={view.icon === 'MUTED'} aria-label={`${t(view.labelKey)}${view.subKey ? ` ${t(view.subKey)}` : ''}: ${t(view.titleKey)}`}
      title={t(view.titleKey)} disabled={!view.pressable || busy}
      onClick={() => void toggle()}
      /* 🔴 !text-[12px]: 客の行の釦は index.css で 13px に上書きされ「音声あり」が「音声…」に切れた（1366 実測 2026-11-08）。
         82px − 枠 2 − 内側 4×2 − 絵 15 − 間 4 ＝ 字は 53px まで（日本語 4 字＝Mac 48px・柜台の Windows は字が広いので 5px 残す）—— 文言を延ばすなら幅の測り直しが要る */
      className={`inline-flex h-[26px] w-[82px] shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap rounded-[7px] border px-1 !text-[12px] font-semibold leading-none
        disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600
        ${TONE_CLASS[tone]} ${view.status === 'LOADING' ? 'animate-pulse motion-reduce:animate-none' : ''}`}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
        <path d="M11 5 6 9H2v6h4l5 4V5z" />
        {view.icon === 'MUTED'
          ? <><path d="m22 9-6 6" /><path d="m16 9 6 6" /></>
          : <><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></>}
      </svg>
      <span data-testid="voice-speaker-label" className="min-w-0 truncate">{t(view.labelKey)}</span>
      {view.subKey && <span data-testid="voice-speaker-sub" className="ml-auto shrink-0 text-[10px] opacity-[.85]">{t(view.subKey)}</span>}
    </button>
  );
}
