import { useLayoutEffect, useRef, useState } from 'react';

/**
 * タブの車号の横に出す車牌詳細。候補を長い順に試し、入る最初の 1 つを描く（描画前に決めるので文字は跳ねない・裁定 111）。
 * どれも入らなければ詳細は出さない（字の途中で切れるより良い・車号と ①② が先）。全文は title に残す。タブの幅が変われば全文から選び直す。
 * 候補が変わったら呼び手が key を変えて作り直す。
 */
export default function FieldTabDetail({ candidates }: { candidates: string[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState(0);
  // 幅が変わるたびに増やす。全文のまま狭くなったとき at は 0→0 で描き直されないので、これで測り直させる
  const [measure, setMeasure] = useState(0);
  // last ＝候補の数：最後の候補も入らなければ詳細を出さない（字の途中で切らない・空の枠は測るために残す）
  const last = candidates.length;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && at < last && el.scrollWidth > el.clientWidth + 0.5) setAt(at + 1);
  }, [at, last, measure]);

  useLayoutEffect(() => {
    const box = ref.current?.closest('.fm-tab');
    if (!box || typeof ResizeObserver === 'undefined') return;
    let width = box.clientWidth;
    const ro = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      setAt(0);
      setMeasure((n) => n + 1);
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  if (candidates.length === 0) return null;
  return <span ref={ref} className="fd" title={candidates[0]} data-testid="field-tab-detail">{candidates[at] ?? ''}</span>;
}
