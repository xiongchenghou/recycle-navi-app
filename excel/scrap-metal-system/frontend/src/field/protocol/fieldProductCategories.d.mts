// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
export type FieldProductCategory = Readonly<{ name: string; color: string }>;
export type FieldProductCategoriesResult =
  | { ok: true; categories: readonly FieldProductCategory[] }
  | { ok: false; status: number }
  | { aborted: true };
export function decodeProductCategoriesReply(value: unknown): readonly FieldProductCategory[];
export function fetchProductCategories(
  deps: { apiBaseUrl: string; fetchImpl: typeof fetch; credential: () => string | null },
  options?: { signal?: AbortSignal },
): Promise<FieldProductCategoriesResult>;
