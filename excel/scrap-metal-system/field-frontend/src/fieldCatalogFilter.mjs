// Local filtering of the already loaded catalog rows: never fetches, never mutates a row, never claims the loaded pages are the
// whole catalog. Width and case are ignored so a half-width "vvf" finds a full-width name.
const normalize = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase().trim();
export const UNCLASSIFIED = 'none';
export const categoryOf = item => (item.categoryId !== null && item.categoryId !== undefined ? item.categoryId : UNCLASSIFIED);
export function filterCatalogItems(items, category, query) {
  const needle = normalize(query);
  return items.filter(item => (category === null || categoryOf(item) === category) &&
    (!needle || [item.name, item.nameEn, item.nameVi, item.nameZh, item.category, item.productId].some(value => normalize(value).includes(needle))));
}
