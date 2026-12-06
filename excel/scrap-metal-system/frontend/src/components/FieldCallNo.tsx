/**
 * 外場の呼び番号の赤丸（大王 10-27 問答卡・D 草稿 https://claude.ai/artifact/UF5xw3iwum57DT9363aRLu ）。
 * 外場の平板の車の札と同じ番号を PC のタブ・外場の線にも出し、口で「3 番」と言えば同じ車を指せるようにする。
 * 戻し中も番号は変わらない。2〜3 桁は丸が横に伸びて錠剤形になる（min-width + padding）。
 * 配布前から開いていたタブは callNumber を持たない → 何も出さない（札だけ）。画面だけの印で、伝票には刷らない。
 */
export default function FieldCallNo({ n, className = '' }: { n?: number; className?: string }) {
  if (n == null) return null;
  return <span data-field-call-no className={`field-call-no ${className}`}>{n}</span>;
}
