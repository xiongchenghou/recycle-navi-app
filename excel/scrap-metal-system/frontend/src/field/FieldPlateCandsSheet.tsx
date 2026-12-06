/**
 * 車番候補の層（D 草稿 TgFsvkK2GsAzGiNu3hQWVG・大王 10-26 問答卡：日付なし／1 件でも出す／底は「車番を直す」「あとで」の 2 釦）。
 * 車番を決めた後、前に来た車の車両詳細を枡で並べ、押せばその 3 つが入る。客の名前・住所・電話・金額は持たない（外場に見せない）。
 * 並べるだけ。判断は fieldPlateCands.ts。層の外（灰色）を押しても何もしない（手袋で触って閉じないように）。
 */
import { formatPlateNo } from '../components/PlateCard';
import { fieldText, type FieldCopy, type FieldLang } from './fieldCopy';
import type { FieldPlateValue } from './fieldModel';
import { plateCandidateReading } from './fieldPlateCands';
import { FieldSheetLang } from './FieldSheetLang';

const Hole = ({ w }: { w?: 'k' }) => <span className={`hole${w ? ` ${w}` : ''}`} />;

export function FieldPlateCandsSheet({ no, tiles, lang, copy, onPick, onNone, onFix, onLater }: {
  no: string; tiles: readonly FieldPlateValue[]; lang: FieldLang; copy: FieldCopy;
  onPick: (v: FieldPlateValue) => void; onNone: () => void; onFix: () => void; onLater: () => void;
}) {
  return (
    <div className="fm-mask" data-testid="field-plate-cands">
      <div className="fm-sheet big fm-cands">
        <div className="hd"><b>{fieldText(copy.candTitle, { n: no })}</b><span className="sub">{copy.candSub}</span><FieldSheetLang /></div>
        <div className="fm-cgrid">
          {tiles.map((p) => {
            const rd = plateCandidateReading(lang, p);
            return (
              <button key={`${p.region}|${p.plateClass}|${p.kana}`} className="fm-ctile" onClick={() => onPick(p)} data-testid="field-plate-cand">
                <span className="mount">
                  <span className="fm-cplate">
                    <span className="t">{p.region || <Hole />}{p.plateClass || <Hole />}</span>
                    <span className="b"><span className="k">{p.kana || <Hole w="k" />}</span><span className="n">{formatPlateNo(no)}</span></span>
                  </span>
                </span>
                {rd && <span className="rd">{rd}</span>}
              </button>
            );
          })}
          <button className="fm-ctile none" onClick={onNone} data-testid="field-plate-cand-none"><span className="ic">✎</span><span>{copy.candNone}</span></button>
        </div>
        <div className="ft">
          <button className="fm-btn" onClick={onFix} data-testid="field-plate-cand-fix">{copy.candFix}</button>
          <button className="fm-btn" style={{ marginLeft: 'auto' }} onClick={onLater} data-testid="field-plate-cand-later">{copy.skip}</button>
        </div>
      </div>
    </div>
  );
}
