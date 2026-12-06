import { useT } from '../Locale.jsx';
import { CloudSlashIcon } from './icons.jsx';

// C-SB: full-width state strip while the connection is down. It stays as long as the state lasts
// (no fade-out); unsaved input is kept by the screens themselves.
export function OfflineBanner() {
  const t = useT();
  return <div className="c-offline" role="status"><CloudSlashIcon/><span>{t('通信がありません。未保存入力は保持されます。')}</span></div>;
}
