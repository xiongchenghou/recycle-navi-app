import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { loginPathWithNext } from '../utils/loginOutcome';
import { emergencyAccountRedirect } from '../utils/emergencyLock';

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  const mustChangePassword = useAuthStore(s => s.mustChangePassword);
  const emergencyLock = useAuthStore(s => s.emergencyLock);
  const location = useLocation();

  if (!isAuthenticated) {
    // 入り直したら今の頁へ戻す（登録頁改版⑧）
    return <Navigate to={loginPathWithNext(location.pathname, location.search)} replace />;
  }

  // 強制パスワード変更が必要な場合、変更画面以外へのアクセスをブロック
  if (mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }

  // 緊急ロックの特別アカウントは緊急ロックの頁だけ（メニューも業務画面も出さない・裁定 300）
  const emergencyTo = emergencyAccountRedirect(emergencyLock, location.pathname);
  if (emergencyTo) return <Navigate to={emergencyTo} replace />;

  return <>{children}</>;
}
