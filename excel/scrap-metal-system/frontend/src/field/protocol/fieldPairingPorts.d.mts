// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
export interface FieldPairingPorts {
  join(code: string): Promise<unknown>;
  qualification(session: unknown): Promise<unknown>;
  leave(session: unknown): Promise<void>;
}
export function createFieldPairingPorts(options: { apiBaseUrl: string; fetchImpl?: typeof fetch; timeoutMs?: number }): FieldPairingPorts;
