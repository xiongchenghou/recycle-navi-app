import { useEffect, useState } from 'react';
import { getCounterManualDeclaration, type CounterManualProfile } from '../../api/counter';
import { useI18n } from '../../i18n/useI18n';
import { Modal } from '../ui';
import {
  COUNTER_ID_EXIT_CHOICES,
  counterIdExitEnabled,
  type CounterIdExitRoute,
} from '../../utils/counterIdExit';
import ReservedSlot from '../ui/ReservedSlot';

/**
 * 「身分証が出せない／読めない」ときの道を、<b>操作員が</b>選ぶ一覧（裁定 2026-09-18）。
 *
 * <h2>🔴 この窓は PC にしか無い</h2>
 * かつて同じ出口は iPad の読み取り画面に「証明書をお持ちでない方」として在り、
 * <b>客が自分で</b>押せた。大王の裁定「这个控制权在操作员，不要客户自己」で、
 * 道はそのまま・<b>押す手だけ</b>を操作員へ移した。
 * だから iPad 側に同じ釦を「ついでに」置き直さないこと —— 置いた時点で裁定は消える。
 *
 * <h2>🔴 順に進ませない</h2>
 * 4 つは<b>並んだ釦</b>で、いつでもどれでも押せる（裁定 6:「随时可切」「系统不判断
 * 第几次该放弃」）。「N 回失敗したら次の道を出す」式の案内にしないこと。
 *
 * <p>判断（並び・押せるか・理由）は純関数 `utils/counterIdExit.ts` が持つ。
 * ここは並べるだけ —— 既存の出口判断と手入力履歴の描画をそれぞれテストで守る。</p>
 */
export function IdExitDialog({
  scannerOnline,
  sessionId, customerId, onReuse,
  onPick,
  onClose,
}: {
  /** PC 側の読み取り機が生きているか。居ないときは<b>消さずに</b>灰色＋理由 */
  scannerOnline: boolean;
  sessionId?: string; customerId?: number | null;
  onReuse?: (sourceSessionId: string) => Promise<void>;
  onPick: (route: CounterIdExitRoute) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [profile, setProfile] = useState<CounterManualProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true; setProfile(null); setFailed(false);
    if (sessionId && customerId && onReuse) {
      void getCounterManualDeclaration(sessionId, customerId).then(value => { if (current) setProfile(value); })
        .catch(() => { if (current) setFailed(true); });
    }
    return () => { current = false; };
  }, [sessionId, customerId, onReuse]);


  return (
    <Modal onClose={onClose} title={t('counterIdExit.title')} maxWidth="max-w-md" mobileFull>
      <div className="p-4">
        <p className="mb-3 text-xs text-content-tertiary">{t('counterIdExit.subtitle')}</p>


        <ReservedSlot heightClass="h-8">{failed && <p data-no-jump="reserved" role="status" className="mb-3 text-sm text-amber-700">{t('counterIdExit.reuseFailed')}</p>}</ReservedSlot>
        <ul className="flex flex-col gap-2">
          {COUNTER_ID_EXIT_CHOICES.map((choice) => {
            const state = counterIdExitEnabled(choice, { scannerOnline });
            const disabled = busy || !state.enabled;
            return (
              <li key={choice.testId}>
                <button
                  type="button"
                  data-testid={choice.testId}
                  disabled={disabled}
                  onClick={() => {
                    // 先頭（CLOSE）は何の状態も変えない —— iPad は読み取り画面のまま。
                    if (choice.kind === 'ROUTE' && choice.route) onPick(choice.route);
                    onClose();
                  }}
                  className={`w-full rounded-xl border px-4 py-3 text-left transition-colors max-md:min-h-touch ${
                    disabled
                      ? 'cursor-not-allowed border-gray-200 dark:border-gray-700 opacity-60'
                      : 'border-gray-200 dark:border-gray-600 hover:border-blue-400 hover:bg-blue-50/60 dark:hover:bg-blue-950/30'
                  }`}
                >
                  <span className="block text-sm font-bold text-content">{t(choice.labelKey)}</span>
                  <span className="mt-0.5 block text-xs text-content-secondary">
                    {t(choice.descKey)}
                  </span>
                  {/* 🔴 押せない理由は<b>その場で</b>言う。灰色だけだと「壊れている」に見える */}
                  {!state.enabled && (
                    <span className="mt-1 block text-xs font-medium text-amber-700 dark:text-amber-400">
                      {t(state.reasonKey)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {profile && onReuse && <button type="button" data-testid="counter-idexit-reuse" disabled={busy}
          className="mt-3 w-full rounded-xl border border-blue-400 px-4 py-3 text-left max-md:min-h-touch"
          onClick={() => { setBusy(true); void onReuse(profile.sourceSessionId).then(onClose)
            .catch(() => setFailed(true)).finally(() => setBusy(false)); }}>
          <span className="block text-sm font-bold">{t('counterIdExit.reuseManual')}</span>
          <span className="block text-xs">{t('counterIdExit.reuseManualHint')}</span>
        </button>}
      </div>
    </Modal>
  );
}
