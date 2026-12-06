// The field app reuses the order system's plate data (one source). The cloud build uploads only
// field-frontend/, so the PC files are copied byte-for-byte into src/pcShared/. Run after the PC files change:
//   node scripts/sync-pc-shared.mjs
// src/pcShared.test.mjs fails whenever a copy drifts from the PC original.
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export const PC_SHARED = ['plateValidation.ts', 'kanaTable.ts', 'plateSearch.ts', 'romajiKana.ts', 'pinyinFold.ts'];
export const pcDir = fileURLToPath(new URL('../../frontend/src/utils/', import.meta.url));
export const copyDir = fileURLToPath(new URL('../src/pcShared/', import.meta.url));
if (import.meta.url === `file://${process.argv[1]}`) for (const f of PC_SHARED) copyFileSync(pcDir + f, copyDir + f);
