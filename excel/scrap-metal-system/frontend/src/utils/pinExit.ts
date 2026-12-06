import { CTA_ENTRY, visibleEntries } from '../navConfig';
import { isPinProtected } from '../pinProtectedRoutes';

/**
 * PIN を入れずに関所から出るときの行き先。
 *
 * <p>大王 2026-08-22:「假设我不想输入密码想返回上一个页面呢，怎么连个返回或关闭按钮都没有呢…
 * 哪怕是忘了密码，大不了我关掉不进入这些需要输入 pin 码的页面就得了呗」</p>
 *
 * <h3>なぜ `navigate(-1)` だけでは駄目か</h3>
 * <p>ADMIN の着地先 `/dashboard` は保護対象なので、<b>ログイン直後にいきなり関所に出る</b>。
 * そこで履歴を1つ戻ると `/login` へ行き、認証済みなので `/` へ跳ね返され、
 * `RoleLanding` がまた `/dashboard` へ送る —— <b>関所に戻ってくる</b>。
 * だから「直前に実際に開けていた画面」を覚えておき、それが無いときだけここへ落ちる。</p>
 *
 * <h3>ここが返す先は「必ず開ける」ことが要る</h3>
 * <p>保護対象を返してしまうと、閉じるボタンを押しても関所が出続ける＝閉じられない。
 * 方針は大王が画面から編集できる（全部にチェックを入れることもできる）ので、
 * 候補は<b>そのときの方針に照らして</b>選ぶ。</p>
 *
 * @param protectedPaths いまの会社の方針
 * @param role 見えるメニューを絞るため
 */
export function safeExitPath(protectedPaths: readonly string[], role: string | null): string {
  // 伝票入力は全ロールの CTA なので最優先。保護されていなければここへ。
  const candidates = [CTA_ENTRY, ...visibleEntries(role)].map(e => e.to);
  for (const to of candidates) {
    if (!isPinProtected(to, protectedPaths)) return to;
  }
  // 🔴 最後の砦。`/settings/pin`（自分の PIN を変える画面）は<b>方針に入れられない</b> —
  // 前端は選択肢から外し、後端 `PinPolicyService.normalize` も落とす。
  // 「全部保護」にされても、ここだけは必ず開ける＝閉じるボタンが死なない。
  return '/settings/pin';
}
