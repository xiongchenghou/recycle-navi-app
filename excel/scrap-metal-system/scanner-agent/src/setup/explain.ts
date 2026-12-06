import type { DiscoverReport } from '../discover/mdns';

/**
 * 探索の結果を「事務所で初めて走らせる人が次の一手を選べる形」に訳す純関数。
 *
 * 🔴 <b>0 件には少なくとも 4 通りの意味があり、件数では見分けがつきません。</b>
 * ①網に複合機が無い ②ファイアウォールがマルチキャストを落とした
 * ③ポートを 1 つも掴めなかった ④そもそも 1 通も投げていない ——
 * 全部「0 台」と表示されます。「0 件でした」だけを見せると、
 * <b>現場は次に何をすればいいか分からないまま WIA へ倒す</b>ことになる
 * （そして間違った設定のまま完了する）。
 *
 * だから必ず<b>何秒・どの口から・何通投げて・何が返ったか</b>を出し、
 * 見分けが付いたものについては<b>次の一手</b>まで書きます。
 */
export function explainSearch(report: DiscoverReport): string[] {
  const lines: string[] = [];

  const where =
    report.boundPort === undefined
      ? '（ポートを掴めませんでした）'
      : report.usedUnicastFallback
        ? `ポート ${report.boundPort}（5353 は他のソフトが使用中のため逃げ道を使用）`
        : `ポート ${report.boundPort}`;

  lines.push(
    `探索: ${Math.round(report.waitedMs / 100) / 10} 秒間 / ${report.queriesSent} 回問い合わせ / ${where}`
  );
  lines.push(
    `応答: ${report.packetsReceived} パケット・${report.recordsDecoded} レコード` +
      (report.decodeFailures > 0 ? `（読めなかった応答 ${report.decodeFailures} 件）` : '')
  );

  if (report.machines.length > 0) return lines;

  // ── ここから下は 0 件のときだけ。見分けが付く順に並べる ──────────────
  lines.push('');
  if (report.boundPort === undefined) {
    lines.push('🔴 ネットワークの口を 1 つも開けませんでした。探索は事実上「動いていません」。');
    lines.push('   → PowerShell を「管理者として実行」で開き直すか、セキュリティソフトの');
    lines.push('     ブロックを確認してください。0 件は「複合機が無い」という意味ではありません。');
    return lines;
  }

  if (report.queriesSent === 0) {
    lines.push('🔴 問い合わせを 1 通も送れませんでした。探索は事実上「動いていません」。');
    lines.push('   → 有線 LAN / Wi-Fi が繋がっているか確認してください。');
    return lines;
  }

  if (report.packetsReceived === 0) {
    lines.push('複合機からの応答が 1 つもありませんでした。考えられるのは次の 3 つです。');
    lines.push('  1) この PC と複合機が別のネットワークに居る（Wi-Fi とゲスト回線など）');
    lines.push('  2) ファイアウォールが mDNS（UDP 5353）を止めている');
    lines.push('  3) この複合機がネットワーク探索に対応していない（USB 直結を含む）');
    lines.push('   → 複合機の操作パネルで IP を確認できるなら、探索を飛ばして直接指定できます:');
    lines.push('     npm run probe -- --scanner http://<その IP>');
    return lines;
  }

  // ここまで来たら「網は生きていて、他の機器は喋っている」が確定している
  lines.push(`ネットワークからの応答はありました（${report.packetsReceived} パケット）が、`);
  lines.push('その中に読み取り・印刷を名乗る機器がありませんでした。');
  lines.push('  → 複合機の電源が入っているか、ネットワーク機能（AirPrint / eSCL）が');
  lines.push('    有効かを確認してください。USB 直結なら WIA で進めます。');
  return lines;
}
