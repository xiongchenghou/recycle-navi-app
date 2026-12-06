import type { CSSProperties } from 'react';
import type { FieldTruckCardView } from './fieldTruck';

/**
 * 車の段の大秤の格（v2・裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）。左に「大秤」・状態・次にどうするか、右に読み値 42px。
 * 押せる時は 3px の黒枠（live）、線が切れた・車が居ない時は全体を淡く（dim）。大きさはいつも同じで中身だけ替わる（裁定 111）。
 * 押すと格へ直接書く（裁定 230〔仮番〕）
 */
export default function FieldTruckCard({ view, name, onPress }: { view: FieldTruckCardView; name: string; onPress: () => void }) {
  const style = view.leftPct == null ? undefined : ({ '--left': `${view.leftPct}%` } as CSSProperties);
  const dim = view.tone === 'off' || view.tone === 'zero';
  return (
    <button type="button" className={`fm-tcard ${view.tone}${view.pressable ? ' live' : ''}${dim ? ' dim' : ''}`} style={style} disabled={!view.pressable} onClick={onPress} data-testid="field-truck-card">
      <span className="lft">
        <span className="nm">{name}</span>
        <span className="a">{view.to}</span>
        <span className="b">{view.hint}</span>
      </span>
      <span className="v fm-num">{view.value}{view.value && view.value !== '—' ? <small>kg</small> : null}</span>
    </button>
  );
}
