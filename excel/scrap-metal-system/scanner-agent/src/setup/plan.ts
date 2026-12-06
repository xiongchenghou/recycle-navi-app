import type { DiscoveredMachine } from '../discover/mdns';
import type { EnvUpdate } from './envFile';

/**
 * 「見つけた 1 台」から「`.env` に何を書き、人に次へ何をさせるか」を決める純関数。
 *
 * <p>導入器の判断はすべてここに置いてあります。ソケットも readline も触らないので、
 * <b>実機が無くても全部検証できます</b>（実機が要るのは探索の socket 層だけ）。</p>
 *
 * <h2>やらないこと</h2>
 * <ul>
 *   <li><b>自動で 1 台に決めない</b>（板 §5.5 の 2 番）。隣の事務所の機器を掴む事故は
 *       探索の精度では防げないので、決めるのは人</li>
 *   <li><b>常駐登録をここでやらない。</b> {@code scripts/install-windows.ps1} が既に
 *       持っている（NSSM のサービス / ログオン時タスクの出し分け・管理者確認つき）。
 *       導入器は<b>その 1 行を案内するだけ</b> —— 同じ判断を 2 か所に置かない</li>
 * </ul>
 */

export type ScanBackend = 'escl' | 'wia';

export interface SetupPlan {
  /** `.env` へ書く鍵と値。 */
  env: EnvUpdate;
  /** 常駐登録のモード。`install-windows.ps1 -Mode <これ>`。 */
  installMode: 'service' | 'logon';
  /** 人が次に打つコマンド（順番どおり）。 */
  nextCommands: string[];
  /** 画面に出す注意。空なら注意なし。 */
  warnings: string[];
}

/**
 * 選ばれた 1 台から計画を立てる。
 *
 * @param machine 人が選んだ機械。WIA 経路（網に出てこない USB 直結など）では undefined
 */
export function planFor(machine: DiscoveredMachine | undefined): SetupPlan {
  const env: EnvUpdate = {};
  const warnings: string[] = [];

  // 網で見つかった ＝ eSCL が名乗っている。見つからなければ WIA へ倒す。
  const backend: ScanBackend = machine?.scannerUrl ? 'escl' : 'wia';
  env['SCAN_BACKEND'] = backend;

  if (machine?.scannerUrl) env['SCANNER_URL'] = machine.scannerUrl;

  if (machine?.printerIppUrl) {
    env['PRINT_BACKEND'] = 'ipp';
    env['PRINTER_IPP_URL'] = machine.printerIppUrl;
  } else {
    // 🔴 印刷が名乗られていないのに ipp のままにすると、代理は起動時に
    //    「PRINTER_IPP_URL が設定されていません」で落ちる（config.ts が必須にしている）。
    //    windows のスプーラ経由なら既定プリンタで出せるので、そちらへ倒す。
    env['PRINT_BACKEND'] = 'windows';
    warnings.push(
      '印刷サービス（_ipp）を名乗っていないので PRINT_BACKEND=windows にしました。' +
        'Windows の既定プリンタから出ます。別のプリンタなら WINDOWS_PRINTER_NAME を書いてください。'
    );
  }

  if (backend === 'wia') {
    warnings.push(
      '網の中に読み取りサービス（_uscan）が見つかりませんでした。USB 直結か、' +
        'eSCL を持たない機種の可能性があります。`npm run probe -- --wia-list` で機器名を確かめてください。'
    );
  }

  if (machine && machine.address === undefined) {
    // `.local` 名でも Windows は解決できるが、DHCP で名前が変わる機種があるので言っておく
    warnings.push(
      `IP アドレスを引けなかったので ${machine.key} という名前で書いています。` +
        '動かない場合は複合機の操作パネルで IP を確認して SCANNER_URL を書き換えてください。'
    );
  }

  // 🔴 WIA は利用者ごとの登録なので、サービス（Session 0）からは通常見えない。
  //    ここを間違えると「登録できたのに一生スキャンできない」形になる（手順書 R2）。
  const installMode = backend === 'wia' ? 'logon' : 'service';

  const nextCommands = [
    'npm run build',
    machine?.scannerUrl
      ? `npm run probe -- --scanner ${machine.scannerUrl} --scan-test`
      : 'npm run probe -- --wia-list',
    `powershell -ExecutionPolicy Bypass -File scripts\\install-windows.ps1 -Mode ${installMode}`,
  ];

  return { env, installMode, nextCommands, warnings };
}

/** 現場で読み上げる一覧の 1 行。 */
export function describeMachine(m: DiscoveredMachine, index: number): string {
  const where = m.address ?? m.key;
  const can: string[] = [];
  if (m.scannerUrl) can.push('読み取り');
  if (m.printerIppUrl) can.push('印刷');
  return `  ${index + 1}) ${m.label}  [${where}]  ${can.join('・') || '（用途不明）'}`;
}
