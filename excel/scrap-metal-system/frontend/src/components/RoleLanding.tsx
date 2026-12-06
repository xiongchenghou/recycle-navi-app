import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { currentLandingPath } from '../navConfig';

/**
 * ルート「/」の着地点をロールと画面の幅で振り分ける（F6）。
 * 既定は全員 伝票入力（開単が仕事）。手機の ADMIN だけホーム（首页改版 P2）。中身は `navConfig.landingPath`。
 */
export default function RoleLanding() {
  const role = useAuthStore(s => s.role);
  return <Navigate to={currentLandingPath(role)} replace />;
}
