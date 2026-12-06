// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
export type FieldCommonRemarksResult =
  | { ok: true; remarks: readonly string[] }
  | { ok: false; status: number }
  | { aborted: true };
export function decodeCommonRemarksReply(value: unknown): readonly string[];
export function fetchCommonRemarks(
  deps: { apiBaseUrl: string; fetchImpl: typeof fetch; credential: () => string | null },
  options?: { signal?: AbortSignal },
): Promise<FieldCommonRemarksResult>;
