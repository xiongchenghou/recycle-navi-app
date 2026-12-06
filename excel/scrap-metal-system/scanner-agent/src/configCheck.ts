import path from 'node:path';
import { loadConfig } from './config';
import { AGENT_VERSION } from './version';

/** Only local validation: no client, heartbeat, scanner, print job or shared-key output. */
export function checkConfiguration(envPath = process.env.SCANNER_AGENT_ENV ?? path.resolve(process.cwd(), '.env')): void {
  const config = loadConfig(envPath);
  process.stdout.write(`設定確認 OK / ${AGENT_VERSION} / ${config.agentEnvironment} / ${config.agentId}\n`);
}

if (require.main === module) {
  try { checkConfiguration(process.argv[2]); }
  catch { process.stderr.write('設定確認 NG。.env の接続先・OS・事務所PC名・必須項目を確認してください（値は表示しません）。事務所旧版の更新では AGENT_ENVIRONMENT=production と OFFICE_WINDOWS_HOSTNAME の追加が必須です。設定確認が通るまで旧代理を置き換え・再起動しないでください。\n'); process.exitCode = 1; }
}
