import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { authApi } from '../api/auth';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import ReservedSlot from './ui/ReservedSlot';

/**
 * PIN 入力。全画面遷移にしないのは、遷移すると今見ていたものを失うから。
 * ⚠️ この殻の下に守りたい画面は描画されていない（PinGate 側で描画していない）。
 *
 * ⚠️ <b>閉じられること</b>（大王 2026-08-22）:「假设我不想输入密码想返回上一个页面呢，
 * 怎么连个返回或关闭按钮都没有呢…哪怕是忘了密码，大不了我关掉不进入这些需要输入 pin 码的
 * 页面就得了呗」。以前は出口が「PIN を再設定する」か「ログアウトする」の2つしか無く、
 * <b>間違って現金画面に入っただけで、自分を丸ごとログアウトさせるしかなかった</b>。
 * `onCancel` は PinGate が「直前に実際に開けていた画面」を渡してくる（無ければ
 * `safeExitPath` の計算結果）ので、押せば必ずどこかへ抜けられる。
 *
 * ⚠️ 最終査読 Fix 3: このモーダルには脱出経路が2つ要る。`PinGate` が未検証の間は
 * `<Layout/>`（ナビ）ごとマウントしないので、ここで詰むと ADMIN の着地先
 * `/dashboard` も PIN 保護対象のため、ログインのたびに「ナビが1つも無い裸のモーダル」
 * に出る。`/settings/pin` は `pinProtectedRoutes.ts` の対象外（PIN_PROTECTED_PATHS に
 * 無い）なので、そこへ逃がせば PinGate は children（Layout）をそのまま描画する。
 */
export default function PinPromptModal(
  { onSuccess, onCancel }: { onSuccess: () => void; onCancel: () => void },
) {
  const { t } = useI18n();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const logout = useAuthStore(s => s.logout);
  // ⚠️ 誰としてログインしているかを必ず出す（大王 2026-08-22:「这个窗口容易分不清楚
  // 登陆的用户是谁？是一个问题啊」）。複数アカウントを持っていると、名前が無いと
  // <b>どの PIN を入れればよいのか判断できない</b>。
  const operatorName = useAuthStore(s => s.operatorName);

  // Layout.tsx の handleLogout と同じ形（replace: true — 戻るでログイン後の画面に
  // 戻ろうとして弾かれる往復を防ぐ）。
  const handleForgotPin = () => navigate('/settings/pin');

  // Escape でも閉じられる。⚠️ IME の変換確定でも keydown は飛ぶので `isComposing` を見る
  // （このリポジトリの Modal と同じ流儀）。PIN 欄は数字だけだが、閉じるのは全画面の操作なので揃える。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const handleLogout = () => { logout(); navigate('/login', { replace: true }); };

  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await authApi.verifyPin({ pin, path: location.pathname });
      onSuccess();
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number; data?: { error?: string } } }).response?.status;
      const msg = (err as { response?: { data?: { error?: string } } }).response?.data?.error;
      // 後端は自分が断ったときは必ず理由を返す（429 = 回数制限・何分待つかは文言に入る /
      // 401 = PIN 違い）。だから msg が入っていればそれが正しい。
      // 🔴 ここの既定値を「PIN が違います」にしてはいけない —— msg も status も無いのは
      //    <b>後端が答えなかった</b>とき（網絡断・500・ゲートウェイ）で、そのとき
      //    「違います」と言うと、<b>合っている PIN を何度も打ち直させる</b>。
      //    本人には原因を知りようがなく、PIN の関所は全保護画面の入口なので詰む。
      setError(msg
        ?? (status === 429 ? t('pinPrompt.error.locked')
          : status === 401 ? t('pinPrompt.error.wrong')
            : t('pinPrompt.error.unavailable')));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form onSubmit={submit}
            className="relative w-full max-w-xs rounded-lg bg-white p-6 shadow-xl dark:bg-slate-800">
        <button type="button" onClick={onCancel} aria-label={t('pinPrompt.close')}
                className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center
                           rounded text-2xl leading-none text-content-tertiary
                           hover:text-slate-700 dark:hover:text-slate-200">
          ×
        </button>
        <h2 className="mb-1 pr-10 text-lg font-bold text-slate-900 dark:text-slate-100">
          {t('pinPrompt.title')}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t('pinPrompt.description')}
        </p>
        {/* 🔴 誰としてログインしているか。無いとどの PIN を入れるか分からない */}
        <p className="mb-4 mt-1 text-sm font-bold text-slate-800 dark:text-slate-200">
          {operatorName ?? t('pinPrompt.operatorLoading')}
          <span className="ml-1 font-normal text-xs text-slate-500 dark:text-slate-400">{t('pinPrompt.signedInAs')}</span>
        </p>
        <input
          aria-label="PIN"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => {
            // 4桁打って Enter は「確認を押した」。form の暗黙送信は submit ボタンが
            // disabled のあいだに Enter を押した端末で以後効かなくなることがあり、
            // 実測で「Enter が効かずマウスで確認を押すしかない」が出た（2026-09-01 L-01）。
            // IME 変換確定の Enter は送信にしない（このリポジトリの Modal と同じ流儀）。
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (pin.length === 4 && !busy) void submit(e);
            }
          }}
          className="w-full rounded border px-3 py-3 text-center text-2xl tracking-[0.5em]
                     dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
        <ReservedSlot heightClass="h-7">{error && <p data-no-jump="reserved" role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}</ReservedSlot>
        <button type="submit" disabled={pin.length !== 4 || busy}
                className="mt-4 w-full rounded bg-blue-600 py-3 font-bold text-white
                           disabled:opacity-40 max-md:min-h-[48px]">
          {busy ? t('pinPrompt.verifying') : t('pinPrompt.confirm')}
        </button>
        <div className="mt-3 flex items-center justify-between gap-2 text-sm">
          <button type="button" onClick={handleForgotPin}
                  className="rounded px-2 text-blue-600 underline max-md:min-h-[48px]
                             dark:text-blue-400">
            {t('pinPrompt.forgot')}
          </button>
          <button type="button" onClick={handleLogout}
                  className="rounded px-2 text-slate-500 underline max-md:min-h-[48px]
                             dark:text-slate-400">
            {t('pinPrompt.logout')}
          </button>
        </div>
      </form>
    </div>
  );
}
