// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
// 主前端では偽の後端（テスト）が digest を同じ口径で作るためにだけ使う。
export type FieldPreparedRequest = {
  readonly requestKind: string;
  readonly requestId: string;
  readonly workId: string | null;
  readonly digest: string;
  readonly command: unknown;
};
export function createFieldKernelClient(options: {
  baseUrl: string;
  session: unknown;
  clientSessionKey: string;
  fetchImpl?: typeof fetch;
}): { prepare(requestKind: 'createWork' | 'line' | 'lease' | 'producer', command: unknown): Promise<FieldPreparedRequest> };
