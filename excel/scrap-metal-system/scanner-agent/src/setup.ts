import { promises as fsp } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { discover, type DiscoveredMachine } from './discover/mdns';
import { applyEnvUpdates, readEnvValue } from './setup/envFile';
import { explainSearch } from './setup/explain';
import { describeMachine, planFor } from './setup/plan';
import { AGENT_VERSION } from './version';

/**
 * 導入器（`npm run setup`）。事務所の PC で <b>1 回</b>走らせる。
 *
 * <p>大王の要望「ページを開くと本機と複合機を探して、結果に応じて代理を入れてくれる、
 * というのは作れるか」への答えです。<b>ブラウザからは作れません</b>（板 §5.5 ——
 * 網内へ mDNS を投げる手段が無く、HTTPS のページから `http://192.168.x.x` は
 * 混在コンテンツで遮断され、通っても CORS で読めない）。だから探索は PC 側で走らせます。</p>
 *
 * <h2>この殻がやること / やらないこと</h2>
 * <p>ここは <b>readline と fs だけ</b>。判断は全部
 * {@link planFor} と {@link applyEnvUpdates}（どちらも純関数・テスト済み）に置いてあります。</p>
 * <ul>
 *   <li><b>常駐登録はしない</b> —— `scripts/install-windows.ps1` が既に持っている
 *       （NSSM のサービス / ログオン時タスクの出し分け・管理者確認つき）。最後に案内するだけ</li>
 *   <li><b>試し読みもしない</b> —— `npm run probe` が既に持っている（協議の判定・原点校正）</li>
 *   <li><b>自動で 1 台に決めない</b> —— 隣の事務所の機器を掴む事故は探索の精度では防げない</li>
 * </ul>
 *
 * <h2>どこまで実測したか</h2>
 * <ul>
 *   <li><b>実測済み</b>: 実在する複合機（Brother MFC-J5630CDW）を 8/8 で掴んだ。
 *       届いたバイト列の解釈・`.env` を壊さず書くこと・書いた `.env` を本物の
 *       {@code buildConfig} が読めることも固定してある</li>
 *   <li>⚠️ <b>未実測</b>: 事務所の <b>EPSON PX-M791FT</b> では 1 度も試していない
 *       （まだ導入されていない）。Windows での常駐登録の経路も未実測</li>
 * </ul>
 */

const SERVICE_WAIT_MS = 3000;

async function main(): Promise<number> {
  const installDir = path.resolve(__dirname, '..');
  const envPath = path.join(installDir, '.env');

  say(`recycle-navi スキャン代理 導入器 v${AGENT_VERSION}`);
  say('');

  // ── .env の下ごしらえ ──────────────────────────────────────────────────
  let envText: string;
  try {
    envText = await fsp.readFile(envPath, 'utf8');
  } catch {
    try {
      envText = await fsp.readFile(path.join(installDir, '.env.example'), 'utf8');
      say('.env が無いので .env.example から作ります。');
    } catch {
      say('🔴 .env も .env.example も見つかりません。配布物が壊れています。');
      return 1;
    }
  }

  // 🔴 共有鍵は導入器では**絶対に触りません**（大王が手で貼る値・板と手順書の約束）。
  //    空のまま進めても構いませんが、そのままでは代理は全 403 なので必ず言う。
  const key = readEnvValue(envText, 'SCANNER_AGENT_KEY');
  if (key === undefined || key === '') {
    say('⚠️ SCANNER_AGENT_KEY がまだ空です。この導入器は鍵を書きません（大王が直接貼る値です）。');
    say('   最後に .env をメモ帳で開いて貼り付けてください。');
    say('');
  }

  // ── ① 網の中を探す ────────────────────────────────────────────────────
  say(`網の中の複合機を探しています（${SERVICE_WAIT_MS / 1000} 秒）…`);
  const report = await discover({ waitMs: SERVICE_WAIT_MS });
  say('');

  // 🔴 **件数だけを見せない。** 0 件には「網に無い」「firewall に止められた」
  //    「口を開けなかった」「1 通も投げていない」の 4 通りがあり、件数では区別できない。
  for (const line of explainSearch(report)) say(line);
  say('');

  // ── ② 人が 1 つ選ぶ ───────────────────────────────────────────────────
  const chosen = await choose(report.machines);

  // ── ③ 計画を立てて .env へ書く ────────────────────────────────────────
  const plan = planFor(chosen);
  const updated = applyEnvUpdates(envText, plan.env);
  await fsp.writeFile(envPath, updated, 'utf8');

  say('');
  say(`■ ${envPath} に書きました`);
  for (const [k, v] of Object.entries(plan.env)) say(`    ${k}=${v}`);

  if (plan.warnings.length > 0) {
    say('');
    say('■ 注意');
    for (const w of plan.warnings) say(`  ⚠️ ${w}`);
  }

  // ── ④ 残りは既存の道具へ渡す ──────────────────────────────────────────
  say('');
  say('■ 次にこの順で実行してください');
  for (const c of plan.nextCommands) say(`    ${c}`);
  say('');
  say('  最後の 1 行は「管理者として実行」した PowerShell から打ってください。');
  say('  登録が済むと、画面のバッジが緑（オンライン）に変わります。');

  return 0;
}

/** 一覧を見せて 1 つ選ばせる。0 台なら WIA へ倒すことを確認する。 */
async function choose(machines: DiscoveredMachine[]): Promise<DiscoveredMachine | undefined> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (machines.length === 0) {
      // 何が起きたかは explainSearch が既に出している（ここで繰り返さない）。
      say('WIA（PowerShell 経由）の設定で進めます。');
      say('あとから複合機の IP が分かったら、.env の SCANNER_URL を書き換えれば切り替わります。');
      return undefined;
    }

    say(`■ ${machines.length} 台見つかりました`);
    machines.forEach((m, i) => say(describeMachine(m, i)));
    say('  0) どれでもない（WIA で進める）');
    say('');

    for (;;) {
      const answer = (await rl.question('番号を選んでください: ')).trim();
      const n = Number(answer);
      // ⚠️ 自動で決めない。読めない入力は聞き直す —— ここで既定へ倒すと、
      //    Enter を空打ちしただけで隣の事務所の機器が選ばれうる。
      if (Number.isInteger(n) && n >= 0 && n <= machines.length) {
        return n === 0 ? undefined : machines[n - 1];
      }
      say(`  0 〜 ${machines.length} で入力してください。`);
    }
  } finally {
    rl.close();
  }
}

function say(line = ''): void {
  process.stdout.write(`${line}\n`);
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((e: unknown) => {
      say(`導入器が失敗しました: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
