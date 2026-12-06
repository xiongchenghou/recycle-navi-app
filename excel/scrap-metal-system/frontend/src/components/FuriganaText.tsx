import { useMemo } from 'react';
import { splitFurigana } from '../utils/furiganaSegments';

type Props = {
  name: string;
  kana?: string | null;
  /** <rt> に載せる字号・色。呼び出し側の既存の見た目をそのまま渡す */
  rtClassName?: string;
};

/**
 * 顧客名を、読みが要る区間にだけルビを振って表示する。
 *
 * 素の `<ruby>{name}<rt>{kana}</rt></ruby>` だとブラウザが読みを**字数で均等割り**するため、
 * 「（株）クラフト」に「かぶしきがいしゃくらふと」を渡すと
 * 「くらふと」が「クラフト」の上に乗る（元から読める字に読みが付く）。
 * 分節してから ruby を並べると、各区間の中でブラウザが中央寄せしてくれる。
 */
export default function FuriganaText({ name, kana, rtClassName = '' }: Props) {
  const segments = useMemo(() => splitFurigana(name, kana), [name, kana]);

  return (
    <>
      {segments.map((seg, i) =>
        seg.kana ? (
          <ruby key={i}>
            {seg.text}
            <rt className={rtClassName}>{seg.kana}</rt>
          </ruby>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  );
}
