import { useEffect, useState } from 'react';
import { productApi } from '../api/products';
import type { Product } from '../types';
import { buildProductNameIndex, type ProductLabelStatus, type ProductNameIndex } from '../utils/fieldProductNames';

export type ProductLoader = () => Promise<readonly Pick<Product, 'id' | 'name'>[]>;
const defaultLoader: ProductLoader = async () => (await productApi.getAll()).data;

/** 品名の索引を一度だけ読む。読めなくても画面は止めない（ID のまま出す）。 */
export function useProductNameIndex(load: ProductLoader = defaultLoader): {
  index: ProductNameIndex | null;
  status: ProductLabelStatus;
} {
  const [state, setState] = useState<{ index: ProductNameIndex | null; status: ProductLabelStatus }>({
    index: null,
    status: 'loading',
  });
  useEffect(() => {
    let live = true;
    load().then(
      (products) => { if (live) setState({ index: buildProductNameIndex(products), status: 'ready' }); },
      () => { if (live) setState({ index: null, status: 'failed' }); },
    );
    return () => { live = false; };
  }, [load]);
  return state;
}
