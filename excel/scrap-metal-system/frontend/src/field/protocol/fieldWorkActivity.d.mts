// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
import type { FieldWorkConnection } from './fieldWorkConnection.mjs';
type Listening = { addEventListener(type: string, listener: () => void): void; removeEventListener(type: string, listener: () => void): void };
export function bindFieldWorkReadActivity(options: {
  connection: Pick<FieldWorkConnection, 'setReadActivity'>;
  page: Listening & { visibilityState: string };
  events: Listening;
  network: { onLine: boolean };
}): () => void;
