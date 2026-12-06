import ScaleHistoryView from '../components/scaleHistory/ScaleHistoryView';
import { useAuthStore } from '../stores/useAuthStore';

/** 大秤履歴（裁定 229〔仮番〕）。ログインした人は全員見られる。保存と削除は管理者だけ（後端で落実） */
export default function ScaleHistoryPage() {
  const isAdmin = useAuthStore((s) => s.role) === 'ADMIN';
  // 高さは親に合わせる（手機では下の主導航の分が親で引かれている。100dvh だと最後の行が隠れる）
  return (
    <div style={{ height: '100%', minHeight: 480 }}>
      <ScaleHistoryView isAdmin={isAdmin} />
    </div>
  );
}
