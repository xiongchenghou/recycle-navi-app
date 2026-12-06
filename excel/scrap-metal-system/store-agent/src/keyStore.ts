import fs from 'node:fs';
import path from 'node:path';
import { runPowerShell } from './powershell';

/**
 * 端末の鍵の置き場（登録の時に 1 回だけ届く・後端には平文が無い）。
 *
 * <ul>
 *   <li>Windows: DPAPI（CurrentUser）で暗号化して置く —— 同じ Windows の同じ利用者でしか戻せない。
 *       ファイルを別の PC へ写しても使えない</li>
 *   <li>それ以外（開発機）: 平文だが本人だけ読める 0600</li>
 * </ul>
 * 鍵が効かなくなったら（作廃・移された）消して、登録の顔へ戻る。
 */
export interface KeyStore {
  load(): Promise<string | null>;
  save(key: string): Promise<void>;
  clear(): Promise<void>;
}

const DPAPI_PROTECT = 'Add-Type -AssemblyName System.Security; '
  + '$b=[Text.Encoding]::UTF8.GetBytes($env:STORE_APP_PLAIN); '
  + "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const DPAPI_UNPROTECT = 'Add-Type -AssemblyName System.Security; '
  + '$b=[Convert]::FromBase64String($env:STORE_APP_CIPHER); '
  + "[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";

export function fileKeyStore(file: string, platform: string = process.platform,
  ps: typeof runPowerShell = runPowerShell): KeyStore {
  const dpapi = platform === 'win32';
  return {
    async load() {
      let stored: string;
      try {
        stored = fs.readFileSync(file, 'utf8').trim();
      } catch {
        return null;
      }
      if (!stored) return null;
      if (!dpapi) return stored.startsWith('plain:') ? stored.slice('plain:'.length) : null;
      if (!stored.startsWith('dpapi:')) return null;
      try {
        const key = await ps(DPAPI_UNPROTECT, { STORE_APP_CIPHER: stored.slice('dpapi:'.length) });
        return key || null;
      } catch {
        return null;   // 別の利用者・別の PC の写し
      }
    },
    async save(key) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const body = dpapi ? `dpapi:${await ps(DPAPI_PROTECT, { STORE_APP_PLAIN: key })}` : `plain:${key}`;
      fs.writeFileSync(file, body, { encoding: 'utf8', mode: 0o600 });
    },
    async clear() {
      fs.rmSync(file, { force: true });
    },
  };
}
