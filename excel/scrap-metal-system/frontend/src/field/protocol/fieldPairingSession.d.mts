// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
import type { FieldPairingSession } from './fieldWorkConnection.mjs';
import type { FieldPairingPorts } from './fieldPairingPorts.mjs';
export function createFieldPairingSession(options: {
  ports: FieldPairingPorts;
  createWorkClient?: (receipt: unknown, context?: unknown) => unknown;
  qualificationStore?: unknown;
  allocateClientSessionKey?: () => string;
}): FieldPairingSession;
