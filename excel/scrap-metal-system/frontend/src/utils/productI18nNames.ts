import type { Product } from '../types';

/** 編集欄の英・越・中の名前から、変えたものだけの patch を作る。空にした欄は '' を送る（後端は空白＝消す） */
export function i18nNamesPatch(
  product: Pick<Product, 'nameEn' | 'nameVi' | 'nameZh'>,
  edit: { en: string; vi: string; zh: string },
): Partial<Pick<Product, 'nameEn' | 'nameVi' | 'nameZh'>> {
  const patch: Partial<Pick<Product, 'nameEn' | 'nameVi' | 'nameZh'>> = {};
  const changed = (now: string | null | undefined, next: string) => next.trim() !== (now ?? '').trim();
  if (changed(product.nameEn, edit.en)) patch.nameEn = edit.en.trim();
  if (changed(product.nameVi, edit.vi)) patch.nameVi = edit.vi.trim();
  if (changed(product.nameZh, edit.zh)) patch.nameZh = edit.zh.trim();
  return patch;
}
