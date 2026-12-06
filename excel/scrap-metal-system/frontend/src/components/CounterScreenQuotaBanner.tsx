import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchScreenStatus, type ScreenStatus } from '../api/counterScreen';
import { useI18n } from '../i18n/useI18n';
import { useAuthStore } from '../stores/useAuthStore';
import { bannerFace } from '../utils/counterScreenStatus';
import CounterScreenPurgeButton from './counterScreen/CounterScreenPurgeButton';

const POLL_MS = 60_000;

/**
 * OCR 画面の録画が容量の 90% を超えたら、PC の操作員と管理者に出す横幅（大王 2026-10-16）。
 * 閉じられない。容量が下がれば自分で消える。管理者が録画を止めている間は出さない。
 * 100% で録画は止まるが営業は普段どおり（生中継も続く）—— それを画面で言う。
 */
export default function CounterScreenQuotaBanner() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.role);
  const watch = role === 'ADMIN' || role === 'OPERATOR';
  const [status, setStatus] = useState<ScreenStatus | null>(null);

  useEffect(() => {
    if (!watch) return;
    let alive = true;
    const load = () => {
      // 取れなければ前の状態のまま（ここは営業の邪魔をしない便利表示。失敗で赤を出さない）
      fetchScreenStatus().then((s) => { if (alive) setStatus(s); }).catch(() => {});
    };
    load();
    const id = window.setInterval(load, POLL_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [watch]);

  const face = watch ? bannerFace(status) : null;
  if (!face) return null;
  const isAdmin = role === 'ADMIN';

  return (
    <div role="status" data-testid={`counter-screen-banner-${face.level}`}
      className={`sticky top-0 z-40 flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm ${face.level === 'full' ? 'bg-red-600 text-white' : 'bg-amber-400 text-amber-950'}`}>
      <span className="font-bold">⚠ {t(face.level === 'full' ? 'counterScreen.banner.full' : 'counterScreen.banner.warn', { percent: face.percent })}</span>
      <span>{t(isAdmin ? 'counterScreen.banner.adminHint' : 'counterScreen.banner.operatorHint')}</span>
      {isAdmin && (
        <span className="ml-auto flex gap-2">
          <CounterScreenPurgeButton onDone={setStatus}
            className="rounded border border-current px-3 py-0.5 font-semibold hover:bg-black/10" />
          <button type="button" data-leave-guard="" className="rounded border border-current px-3 py-0.5 hover:bg-black/10"
            onClick={() => navigate('/settings/company#counter-screen-recording')}>
            {t('counterScreen.banner.openSettings')}
          </button>
        </span>
      )}
    </div>
  );
}
