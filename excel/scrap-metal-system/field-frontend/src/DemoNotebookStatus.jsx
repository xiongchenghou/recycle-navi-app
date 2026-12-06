import { useT } from './Locale.jsx';
import './DemoNotebook.css';

export const RECOVERY_READ_ONLY_REASON = '復元した未確認稿は閲覧のみです。編集・削除・引き渡し・新規作成はできません。';

// Presentation only: the parent runtime owns recovery, read-only and write guards.
export function DemoNotebookStatus({ status }) {
  const t = useT();
  const recovered = status.kind === 'recovered';
  const durablePending = status.kind === 'error' && status.durablePending === true;
  const label = recovered
    ? '本機デモ：このタブの未確認稿を復元しました（閲覧のみ）。'
    : durablePending
      ? '本機保存は未確認です。このタブの未確認稿は再読み込み後も復元できます。'
      : status.kind === 'error'
        ? '本機保存を確認できません。入力は画面に保持しています。再読み込みしないでください。'
        : status.kind === 'saving'
          ? '本機保存中：このタブを閉じないでください。'
          : status.kind === 'saved'
            ? '本機デモ：このタブの記録を保存しました。注文システムには送信していません。'
            : '本機デモ：記録はこのタブだけに保存します。';
  return <div className="demo-notebook-status" data-state={status.kind} role="status">
    <span>{t(label)}</span>
    {recovered && <small>{t('他のタブの保存版は変更していません。この稿の自動保存・送信は行いません。')}</small>}
    {durablePending && <small>{t('他のタブの保存版は変更していません。注文システムには送信していません。')}</small>}
    {(recovered || durablePending) && <small>{t('復元はこのタブの再読み込み用です。タブを閉じた後・別端末での復元は保証されません。')}</small>}
    {status.kind === 'error' && !durablePending && <small>{t('未保存の車両情報・修正画面は復元対象外です。')}</small>}
    {(status.kind === 'error' || recovered) && status.reason && <small data-diagnostic="">{t('診断情報')}: {status.reason}</small>}
  </div>;
}
