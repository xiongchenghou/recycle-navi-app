// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
export type FieldUsualProduct = Readonly<{ productId: string; count: number }>;
export type FieldUsualProductsResult =
  | { ok: true; number: string; vehicle: readonly FieldUsualProduct[]; shop: readonly FieldUsualProduct[] }
  | { ok: false; status: number }
  | { aborted: true };
export function decodeUsualProductsReply(value: unknown): { vehicle: readonly FieldUsualProduct[]; shop: readonly FieldUsualProduct[] };
export function fetchUsualProducts(
  deps: { apiBaseUrl: string; fetchImpl: typeof fetch; credential: () => string | null },
  number: string,
  options?: { signal?: AbortSignal; /** 2＝v=2 で聞く（/2・shop は近 8 週の小秤・最大 24）。付けなければ今までどおり /1 */ version?: 2 },
): Promise<FieldUsualProductsResult>;
