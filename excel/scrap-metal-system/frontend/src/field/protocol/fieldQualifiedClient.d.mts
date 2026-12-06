// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
import type { FieldPairingSession } from './fieldWorkConnection.mjs';
export function createQualifiedFieldKernelClient(options: {
  pairingSession: FieldPairingSession;
  baseUrl: string;
  session: unknown;
  clientSessionKey: string;
  fetchImpl?: typeof fetch;
}): unknown;
