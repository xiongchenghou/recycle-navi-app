/**
 * /field —— 外場の本番の入口（大王 10-21「今日现在就做」）。偽データは使わず、この版の API（VITE_API_URL || '/api'）の /field-agent へつなぐ。
 * 見本（偽データ・場面切替）は開発サーバーか VITE_FIELD_DEMO=1 の版だけ（FieldDemoRoute・fieldRouteGate.ts）。
 * ?lang= で言語だけ選べる。
 */
import { FIELD_LANGS, type FieldLang } from './fieldCopy';
import FieldDevice from './FieldDevice';
import { localFieldDraftRows, type FieldDraftRows } from './fieldDraftRows';
import { probeFieldLockdown, realFieldRuntime } from './realFieldRuntime';
import DeviceLockdownOverlay from '../components/DeviceLockdownOverlay';
import { useI18n } from '../i18n/useI18n';
import { countingDraftRows, useFieldBuildSwap } from './fieldBuildSwap';

// 品名待ちの行の覚え（この端末の localStorage）。使えないブラウザでは覚えずに動く
// 画面が渡した行を数えながら覚える（書けなかった時も数は正しい・fieldBuildSwap.ts countingDraftRows）
const drafts: (FieldDraftRows & { pending(): number }) | undefined = (() => {
  try { return countingDraftRows(localFieldDraftRows(window.localStorage)); } catch { return undefined; }
})();

/** 品名待ちの重量行（裁定 122）の数 —— 在る間は新版へ入れ替えない。覚える所が無い端末では数えられない（null＝入れ替えない） */
const draftRowCount = () => (drafts ? drafts.pending() : null);

export default function FieldLiveRoute() {
  // 置きっぱなしの DT3 が古い JS を回し続けない：誰も触っていない間だけ新版へ（fieldBuildSwap.ts・11-13 実測で 9 便取り残し）
  useFieldBuildSwap({ draftRows: draftRowCount });
  const rawLang = new URLSearchParams(window.location.search).get('lang') as FieldLang | null;
  const lang = rawLang && FIELD_LANGS.includes(rawLang) ? rawLang : undefined;
  const rt = realFieldRuntime();
  const { t } = useI18n();
  return (
    <>
      <FieldDevice pairing={rt.pairing} port={rt.port} initialLang={lang} page={{ drafts }} />
      {/* 緊急ロック（裁定 300）: 上に被せるだけ。下の画面（入力の途中）は外さない＝解除で元の画面へ戻る */}
      <DeviceLockdownOverlay variant="staff" probe={probeFieldLockdown} staffLine={t('deviceLockdown.staff.field')} />
    </>
  );
}
