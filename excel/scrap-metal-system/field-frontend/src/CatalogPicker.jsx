import { useT } from './Locale.jsx';
import { useState } from 'react';
import { catalog } from './catalog.mjs';
import { searchCatalog } from './catalogSearch.mjs';
import './FieldWorkflowFifth.css';
import { CheckIcon, PlusIcon } from './ui/icons.jsx';

const categories = [...new Set(catalog.map(p => p.category))];
// 「アルミガラA（付物無）」 → main name + the bracketed note on its own line (C-Catalog).
const nameParts = name => { const at = name.indexOf('（'); return at > 0 ? [name.slice(0, at), name.slice(at)] : [name, '']; };

// C-Catalog: 12 categories in two rows, 4-column product tiles (only the tile area scrolls).
// `visit` marks products this visit already has readings for (記録あり · N 回).
// `note` is the right-hand source note of the office entry (C-O3), already translated.
// 大秤 assign (S3-Big-AssignItem, task-22): `selected` = the load's current item (check mark, opens on its
// category), `foot(product)` replaces the unit chip, `unavailable(product)` = a reason the tile cannot be chosen.
export function CatalogPicker({ select, visit, note, selected, foot, unavailable, design }) {
  const t = useT();
  const [category, setCategory] = useState(() => catalog.find(p => p.name === selected)?.category || categories[0]);
  const [query, setQuery] = useState('');
  const products = searchCatalog(catalog, query, category, t);
  const readings = name => visit?.items.find(row => row.name === name)?.weights.length || 0;
  return <div className={`c-catalog ${design==='fifth'?'b-fifth-catalog':''}`}>
    <div className="c-catalog-search"><input type="search" value={query} aria-label={t('品目を検索')} placeholder={t('品目を検索')} onChange={event=>setQuery(event.target.value)}/></div>
    <section className="c-catalog-categories" aria-label={t('区分')}>
      {categories.map(c => <button key={c} type="button" className="c-catalog-category" aria-pressed={category === c} onClick={() => {setCategory(c);setQuery('');}}>{category === c && <CheckIcon/>}{t(c)}</button>)}
    </section>
    <section className="c-catalog-products" aria-label={t(category)}>
      <div className="c-catalog-heading"><h2>{t(category)}</h2><span className="c-num">{products.length}</span>{note && <p className="c-catalog-note">{note}</p>}</div>
      <div className="c-catalog-grid">{products.map(p => {
        const count = readings(p.name);
        const [main, note] = nameParts(t(p.name));
        const isSelected = selected === p.name, blocked = unavailable?.(p);
        return <button key={p.name} type="button" className="c-catalog-tile" data-recorded={count ? '' : undefined} data-selected={isSelected ? '' : undefined} aria-pressed={selected !== undefined ? isSelected : undefined} disabled={Boolean(blocked)} onClick={event => select(p.name, event)}>
          {count > 0 && <span className="c-catalog-recorded"><CheckIcon size={16}/>{t('記録あり')} · <span className="c-num">{count}</span> {t('回')}</span>}
          <span className="c-catalog-name"><span>{main}</span>{note && <span>{note}</span>}</span>
          <span className="c-catalog-foot">{blocked ? <span className="c-catalog-unit">{t(blocked)}</span> : foot ? foot(p) : <span className="c-catalog-unit">{t(p.unit)}</span>}{!blocked && <span className="c-catalog-add" aria-hidden="true">{isSelected ? <CheckIcon/> : <PlusIcon/>}</span>}</span>
        </button>;
      })}</div>
      {!products.length && <p role="status">{t('一致する品目がありません')}</p>}
    </section>
  </div>;
}
