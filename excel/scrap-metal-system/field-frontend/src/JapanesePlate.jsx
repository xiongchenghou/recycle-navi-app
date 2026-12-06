import { formatPlateNumber } from './plateNumber.mjs';
import './JapanesePlate.css';
import { useT } from './Locale.jsx';

// One plate component, four sizes (home bubble / C-Catalog chip / C-Detail identity / C-V3 entry).
// Missing fields are empty dashed slots and are never inferred. `compact` is the legacy size name
// kept as an alias until every caller has moved to the C sizes.
const aliases = { compact: 'chip' };
const fields = [['region', '地名'], ['kind', '分類番号'], ['kana', 'かな']];

export function JapanesePlate({ plate = {}, size = 'identity', activeField, onMissingNumber }) {
  const t = useT();
  const kind = aliases[size] || size;
  const serial = formatPlateNumber(plate.number);
  const active = key => activeField === key ? t('（入力中）') : '';
  const spoken = [
    ...fields.map(([key, label]) => (plate[key] || `${t(label)} ${t('未入力')}`) + active(key)),
    (serial || t('車号 未入力')) + active('number'),
  ];
  const asButton = !serial && onMissingNumber;
  const on = key => activeField === key ? ' jp-active' : '';
  const value = (key, numeric) => plate[key]
    ? <span className={`jp-${key}${numeric ? ' c-num' : ''}${on(key)}`} aria-hidden="true">{plate[key]}</span>
    : <span className={`jp-slot jp-slot-${key}${on(key)}`} aria-hidden="true"/>;
  const marker = asButton
    ? <button type="button" className="jp-missing" onClick={onMissingNumber}>
        <PlusCircle/><span className="jp-missing-lines"><span>{t('車号 未入力')}</span><span>{t('車号を入れる')}</span></span>
      </button>
    : <span className="jp-missing" aria-hidden="true">{t('車号 未入力')}</span>;
  return <span className={`japanese-plate jp-size-${kind}${serial ? '' : ' jp-no-number'}`}
    role={asButton ? 'group' : 'img'} aria-label={`${t('ナンバー')} ${spoken.join(' ')}`}>
    {kind !== 'chip' && <><span className="jp-screw jp-screw-left" aria-hidden="true"/><span className="jp-screw jp-screw-right" aria-hidden="true"/></>}
    <span className="jp-top" aria-hidden="true">{value('region')}{value('kind', true)}</span>
    <span className="jp-bottom">
      {value('kana')}
      {serial ? <span className={`jp-serial c-num${on('number')}`} aria-hidden="true"><Serial text={serial}/></span> : marker}
    </span>
  </span>;
}

// Leading padding 「・」 (formatPlateNumber: 「・・72」) as their own boxes, so a size can give each one a digit's width.
function Serial({ text }) {
  const pad = text.match(/^・*/)[0].length;
  return <>{Array.from({ length: pad }, (_, i) => <span key={i} className="jp-pad"><span>・</span></span>)}{text.slice(pad)}</>;
}

function PlusCircle() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 8.5v7M8.5 12h7"/></svg>;
}
