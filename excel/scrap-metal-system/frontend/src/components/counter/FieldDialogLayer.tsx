import { useInRouterContext } from 'react-router-dom';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { useLayer } from '../../hooks/useLayer';

/**
 * 開単の外場まわりの確認窓（強制印刷・外場へ戻す・外場メモ全文）を層の帳簿へ載せ、ブラウザの「戻る」で
 * <b>その窓だけ</b>を閉じる（#960 Codex P2 —— 載せないと戻るで開単頁ごと離れる）。Escape も帳簿で最前面のときだけ受ける。
 *
 * ⚠️ 宿主は開閉の状態を持ったまま<b>窓が閉じていても描く</b>。閉じた瞬間に、戻るのために積んだ履歴を回収するため
 *（窓と一緒に消すと回収の effect が走らず、次の戻るが 1 回空振りする）。
 * SlipForm はルーターの外で描かれることがある（描画テスト）。そのときは帳簿だけ（戻るは無いので積まない）。
 */
export default function FieldDialogLayer({ token, isOpen, onClose }: { token: string; isOpen: boolean; onClose: () => void }) {
  useLayer(token, isOpen);
  return useInRouterContext() ? <BackCloses token={token} isOpen={isOpen} onClose={onClose} /> : null;
}

function BackCloses(props: { token: string; isOpen: boolean; onClose: () => void }) {
  useBackClosesLayer(props);
  return null;
}
