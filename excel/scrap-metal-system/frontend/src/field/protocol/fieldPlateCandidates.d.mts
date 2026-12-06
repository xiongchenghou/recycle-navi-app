// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
export type FieldPlateCandidate = Readonly<{ number: string; region: string | null; class: string | null; kana: string | null }>;
export type FieldPlateCandidatesResult =
  | { ok: true; items: FieldPlateCandidate[]; number: string }
  | { ok: false; status: number }
  | { aborted: true };
export function decodePlateCandidatesReply(value: unknown, number: string): FieldPlateCandidate[];
export function fetchPlateCandidates(
  deps: { apiBaseUrl: string; fetchImpl: typeof fetch; credential: () => string | null },
  number: string,
  options?: { signal?: AbortSignal },
): Promise<FieldPlateCandidatesResult>;
