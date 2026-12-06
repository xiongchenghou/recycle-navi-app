import { useNavigate } from 'react-router-dom';
import { decideBackAction } from '../utils/backNavigation';
import { useAuthStore } from '../stores/useAuthStore';
import { landingPath } from '../navConfig';
import { useI18n } from '../i18n/useI18n';

/**
 * 画面の見出しの**左隣**に置く「‹ 戻る」。
 *
 * 判定の理由は `utils/backNavigation.ts` に集約してある。ここは描画と遷移だけ。
 *
 * ## ⚠️ 二度、大王に置き方を却下されている
 *
 * 1. **`Layout` に 1 個置いて全画面へ一度に載せた** →
 *    > 本来空间就有限，你还要用这个按钮占一行，**不行不行，绝对不行**
 *
 *    実際そのとおりで、42px の帯が増えた分だけ**開単の一屏契約が破れ**、
 *    辻褄合わせに品目表を 414→372px へ縮めていた（本末転倒）。
 *
 * 2. **5 画面にだけ付けた** →
 *    > 还有好多好多页面都没有返回按钮，**这是为什么呢？理由是什么，你漏掉了…**
 *
 *    漏れだった。今は `PageHeader` が全画面で必ずこれを描くので、
 *    「この画面だけ無い」が原理的に起きない。**単体で使わないこと。**
 *
 * ## 常に出す
 *
 * 戻り先が無いときは**その人の首頁**へ逃がす。出し分けると
 * 「在ったり無かったり」が復活する（大王の不満の本体はそれだった）。
 */
export default function BackButton({
  className = '',
  beforeNavigate,
}: {
  className?: string;
  /** 入力中の画面が、実際の戻る操作を確認ダイアログの後まで保留するための関所 */
  beforeNavigate?: (proceed: () => void) => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.role);

  const handleClick = () => {
    const proceed = () => {
      const action = decideBackAction(typeof window === 'undefined' ? null : window.history.state);
      if (action.kind === 'history') navigate(-1);
      else navigate(landingPath(role), { replace: true });
    };
    if (beforeNavigate) beforeNavigate(proceed);
    else proceed();
  };

  return (
    <button
      type="button"
      /* 商品管理の未保存確認（裁定 126）がここで止める。その画面が無ければ何も起きない */
      data-leave-guard=""
      onClick={handleClick}
      aria-label={t('common.back')}
      title={t('common.back')}
      /* 48px を既定にし、**本当の PC のときだけ**外す。
         `max-md:`（幅だけで判定）にすると、**横に倒した手機（812×375）で 48px 化が
         効かない** —— 幅 812 は「PC」に見えてしまう（2026-08-17 実測で 30px だった）。
         門は `index.css` の `--slip-*` と同じ「幅 768 かつ 高さ 650」に揃える。 */
      className={`min-h-touch min-w-touch [@media(min-width:768px)_and_(min-height:650px)]:min-h-0 [@media(min-width:768px)_and_(min-height:650px)]:min-w-0 shrink-0 inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-surface-card px-2.5 py-1.5 text-xs font-medium text-content-secondary shadow-sm transition-colors hover:bg-surface-alt hover:text-content focus:outline-none focus:ring-2 focus:ring-blue-500 ${className}`}
    >
      <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={2.4} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
      </svg>
      <span className="max-[380px]:sr-only">{t('common.back')}</span>
    </button>
  );
}
