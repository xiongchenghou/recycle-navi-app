const normalize = value => value.normalize('NFKC').trim().toLocaleLowerCase();

export function searchCatalog(catalog, query, category, translate = value => value) {
  const needle = normalize(query);
  return catalog.filter(product => needle
    ? [product.name, product.category, translate(product.name), translate(product.category)].some(value => normalize(value).includes(needle))
    : product.category === category);
}
