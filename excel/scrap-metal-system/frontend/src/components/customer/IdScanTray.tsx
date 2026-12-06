import type { IdScanEntry } from '../../stores/useIdScanStore';
import IdScanBanner from './IdScanBanner';

/**
 * そのタブが起こした読み取りを並べる盆（第 2 便 2-B・下半段）。
 *
 * <p><b>古い便を締め出さない。</b>2 便目が 1 便目を隠すと、1 便目の中止が押せなくなる
 * （`visibleEntriesForTab` が新しい順に全部返す。ここは並べるだけ）。</p>
 *
 * <h2>🔴 説明の行を常駐させない（2026-09-05・大王の指摘 2 巡目）</h2>
 *
 * <p>1 巡目: ここに「先に原稿台の左上へ証件を置き…」を常駐させていたが、代理が未導入で
 * <b>押すとファイル選択が開いていた</b>（起きないことを指示していた）。</p>
 *
 * <p>2 巡目: それを「複合機が繋がっていません」の行に差し替えたところ、
 * 大王<b>「为什么把姓名往下移，不好看」</b> —— 見出しと入力の間に行が挟まって
 * <b>顧客名の枠だけ 2 行ぶん下がり、3 列の高さが揃わなくなった</b>。</p>
 *
 * <p>🔴 <b>結論: 説明の行は置かない。小札そのものが名乗る</b>
 * （`resolveIdDocumentBadge` が {@code offerUpload} を返す ＝「免許証 画像を選ぶ」）。
 * 「原稿台へ置け」は ▾ を開いたときだけ。<b>この盆に出るのは走っている便だけ</b>で、
 * 便が無ければ 1 行も描かない ＝ 3 列の高さが揃う。</p>
 */
export default function IdScanTray({
  entries,
  current,
  onCancel,
  onDismiss,
  onPickFile,
  onApplied,
  attachPrompt,
}: {
  /** そのタブが起こした便（新しい順）。<b>顧客では引かない</b> */
  entries: IdScanEntry[];
  current: { address?: string | null; birthDate?: string | null; docNo?: string | null };
  onCancel: (jobId: number) => void;
  onDismiss: (jobId: number) => void;
  onPickFile: () => void;
  onApplied: () => void;
  /** 紐付けの確認を出す便（jobId で 1 件だけ）。判断は `resolveIntakeAttach` が持つ */
  attachPrompt?: { jobId: number; who: string; onAttach: () => void; onReject: () => void } | null;
}) {
  // ⚠️ 説明の行を足さないこと（行が挟まると顧客名の枠だけ下がる）。小札が名乗る
  if (entries.length === 0) return null;

  return (
    <div className="space-y-1.5" data-testid="id-scan-tray">
      {entries.map((entry) => (
        <IdScanBanner
          key={entry.jobId}
          entry={entry}
          current={current}
          onCancel={() => onCancel(entry.jobId)}
          onDismiss={() => onDismiss(entry.jobId)}
          onPickFile={onPickFile}
          onApplied={onApplied}
          attachPrompt={attachPrompt?.jobId === entry.jobId ? attachPrompt : null}
        />
      ))}
    </div>
  );
}
