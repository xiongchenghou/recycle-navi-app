import { useEffect, useState } from 'react';
import type { CounterPerkChoiceCue } from '../../api/counter';
import { perkAdminApi } from '../../api/counterPerks';
import { useI18n } from '../../i18n/useI18n';
import { perkCueKind, perkCueName } from '../../utils/counterPerkCue';
import ReservedSlot from '../ui/ReservedSlot';
import '../../styles/counter-perk.css';

type Result = 'ok' | 'failed';

/**
 * 品の写真を認証つきで取って object URL にする（img の src に JWT を付けられない）。取れなければ null —— 札は写真なしで出す。
 * 外れる・品が替わるときに URL を返す。
 */
function usePerkPhoto(perkId: number | null | undefined): string | null {
  const [photo, setPhoto] = useState<{ id: number; url: string } | null>(null);
  useEffect(() => {
    if (perkId == null) return;
    let url: string | null = null;
    let alive = true;
    perkAdminApi.photo(perkId)
      .then((blob) => {
        if (!alive || !blob || blob.size === 0) return;
        url = URL.createObjectURL(blob);
        setPhoto({ id: perkId, url });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [perkId]);
  return photo && photo.id === perkId ? photo.url : null;
}

/**
 * PC 右上の「特典」札（大王 2026-10-25・2026-11-21 看板娘で深い金の札＋品の写真）。
 * 品を選んだら金の札＋写真＋大きい品名、おまかせ・結構です・時間切れは灰色。
 * 勝手に消えない・焦点を奪わない。出納帳へ記入すると後端が出さなくなり、× は手で閉じる。判断は `utils/counterPerkCue.ts`。
 * 写真の枠は最初から取っておく（写真が後から届いても札の高さは変わらない・裁定 111）。
 */
export default function PerkCueCard({ cue, onClose }: { cue: CounterPerkChoiceCue; onClose: () => Promise<Result> }) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const kind = perkCueKind(cue);
  const item = kind === 'item';
  const photo = usePerkPhoto(item ? cue.perkId : null);
  const plate = cue.plateNo ?? '—';
  return (
    <div
      className={item ? 'cpk-pc-item rounded-xl p-3' : 'rounded-xl border border-line bg-surface-alt p-3 shadow-lg'}
      data-testid="perk-cue-card" data-perk-kind={kind} data-session-id={cue.sessionId}
    >
      <div className="relative flex items-start gap-2">
        <p className={`min-w-0 flex-1 text-sm font-bold ${item ? 'text-[#e9d9b4]' : 'text-content-secondary'}`}>
          <span aria-hidden="true" className="mr-1">{item ? '🎁' : '·'}</span>
          {t('counterPerkPc.title', { no: plate })}
        </p>
        {/* 新版は状態を出すだけ（× も渡したも無い・大王 2026-12-09 ⑦）。札は出納帳へ記入すると後端が下ろす */}
        {!cue.statusOnly && <button type="button" disabled={busy} aria-label={t('counterPerkPc.close')}
          onClick={async () => { setBusy(true); setFailed(false); const r = await onClose(); setBusy(false); if (r === 'failed') setFailed(true); }}
          className={`-mr-1 -mt-1 grid h-7 w-7 flex-none place-items-center rounded-lg disabled:opacity-40 max-md:min-h-touch max-md:min-w-touch ${item ? 'text-[#e9d9b4] hover:bg-white/10' : 'text-content-secondary hover:bg-surface-hover'}`}
          data-testid="perk-cue-close">×</button>}
      </div>
      {item ? (
        <div className="relative mt-1 flex items-center gap-3">
          <span className="flex h-[72px] w-14 flex-none items-center justify-center overflow-hidden rounded-lg bg-black/40 ring-1 ring-[#f1d592]/60"
            data-testid="perk-cue-photo">
            {photo ? <img src={photo} alt="" draggable={false} className={`h-full w-full ${cue.statusOnly ? 'object-contain' : 'object-cover'}`} />
              : <span aria-hidden className="text-2xl">🥤</span>}
          </span>
          <span className="min-w-0 flex-1">
            <p className="break-words text-2xl font-black leading-tight text-[#f1d592]" data-testid="perk-cue-name">
              {perkCueName(cue, locale)}
            </p>
            <p className="mt-0.5 text-sm text-[#e9d9b4]">{t('counterPerkPc.chose')}</p>
          </span>
        </div>
      ) : (
        <>
          <p className="mt-1 break-words text-base font-bold text-content-secondary" data-testid="perk-cue-name">
            {t(`counterPerkPc.${kind}`)}
          </p>
          {kind === 'timeout' && <p className="mt-0.5 text-sm text-content-tertiary">{t('counterPerkPc.timeoutSub')}</p>}
        </>
      )}
      <ReservedSlot heightClass="h-4" className="relative mt-1">
        {failed && <p role="alert" data-no-jump="reserved" className={`text-xs font-bold ${item ? 'text-[#ffb4a0]' : 'text-red-600 dark:text-red-400'}`}>{t('counterPerkPc.failed')}</p>}
      </ReservedSlot>
    </div>
  );
}
