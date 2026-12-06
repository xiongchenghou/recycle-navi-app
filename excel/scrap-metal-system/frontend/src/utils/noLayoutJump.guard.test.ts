import { describe, expect, it } from 'vitest';

/**
 * 🔴 最高指示 111（大王 2026-10-23・全系统含弹窗内）: 画面が出た後、提示・状態・釦が<b>出たり消えたり</b>しても
 * 他の物が動いたり大きさが変わったりしてはいけない。使ってよいのは
 *   ① 予約枠（空でも場所を取る） ② 浮層（absolute / fixed） ③ その場の置き換え（既存の札・釦の字や色だけ変える）
 *   ④ 一度きりの結果は toast
 * 例外は利用者自身が押した「展開／折りたたみ／更多」と、窓の開閉そのものだけ。
 *
 * この守衛は「条件つきで流れの中に差し込まれる提示」（`{cond && <div role="alert">…}` / `{cond && <Alert>}` の形）を数える。
 * 2026-11-13 から盲区も数える（audit 11-13 06：CI 緑でも 111 違反が 3 件素通りしていた）:
 *   ・三項の片側が空（`cond ? <div role="alert"/> : null` / `cond ? null : <p …>`）
 *   ・自作の帯部品（`{x && <FooBanner/>}`・名前が Banner/Notice/Hint/Warning/Error/Message/Strip/Toast/Tip/Reason で終わる）
 *   ・role も鍵語の testid も無いが、警告色の class か、失敗・理由・注意の文言キーを持つ提示（`<p className="accent-amber">` / `{t('…FailedReason')}`）
 *   盲区で見つかった物は BLIND_BASELINE（11-13 時点）に数で残す。こちらも増えたら赤・減ったら下げる。注釈の中は数えない。
 * 見た目だけでは判断できないもの（CSS の class で浮かせている・親が高さを予約している・利用者が開いた
 * 展開の中）は、タグに `data-no-jump="<理由>"` を書いて申告する。理由の語は NO_JUMP_REASONS のどれか。
 *
 * 直すときの部品: 予約枠は `components/ui/ReservedSlot`（高さ固定・長文は枠内で滾動）、画面全体の一度きりの知らせは
 * `components/ui/FloatingNotice`（fixed・流れの外）。2026-10-23 の一括清理で残したもの（読み込み時の帯・裁定の掛かる柜台の行など）は
 * 大王の確認待ちで、下の BASELINE に数で残っている。
 *
 * BASELINE は 2026-10-23 時点で残っている違反（ファイルごとの件数）。<b>増えたら赤</b>。直して減ったら
 * BASELINE の数も下げる（下げないと赤 —— 直したことを記録に残すため）。0 になったら行ごと消す。
 */
const sources = import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const NO_JUMP_REASONS = [
  'float', // CSS の class（.fm-toast 等）で absolute / fixed にしている
  'reserved', // 親か自分が高さを予約していて、出ても消えても外寸が変わらない
  'toggle', // 利用者自身が押した展開・更多の中だけに出る
  'replace', // 同じ場所の別の物と入れ替わるだけ（三項の片側など）で外寸が同じ
  'initial', // 画面が出る前（読み込み中の差し替え・窓を開いた瞬間）にだけ決まり、その後は出入りしない
  'tail', // 上から積む器の末尾に出るだけで、後ろに何も無い（中央寄せ・下寄せの器では使わない）
] as const;

/** 2026-10-23 の残り。直したら数を下げる（0 になったら行を消す） */
const BASELINE: Record<string, number> = {
  'components/CustomerDetailModal.tsx': 2,
  'components/cashDaily/CashCalcBar.tsx': 1,
  'components/customer/CounterSessionStrip.tsx': 6,
  'components/customer/DuplicateWorkbench.tsx': 1,
  'components/customer/IdScanBanner.tsx': 2,
  'components/customer/InvoiceRegistrationPicker.tsx': 5,
  'components/history/HistoryPrintVersionsModal.tsx': 1,
  'pages/CashDailyPage.tsx': 2,
  'pages/PublicPricePage.tsx': 1,
  'pages/TaxReportReviewPage.tsx': 1,
};

/** 2026-11-13 に盲区を数え始めた時点の残り（盲区の形だけ・BASELINE とは別に数える）。直したら数を下げる */
const BLIND_BASELINE: Record<string, number> = {
  'components/ClassNumPad.tsx': 1,
  'components/CustomerSearchDropdown.tsx': 9,
  'components/HistoryCellSelectionChip.tsx': 1,
  'components/OffSlipChargeRows.tsx': 1,
  'components/PayLaterBanner.tsx': 2,
  'components/PayLaterPayDialog.tsx': 1,
  'components/PrintResultDialog.tsx': 1,
  'components/ProductSelector.tsx': 3,
  'components/ProductSelectorAppearance.tsx': 1,
  'components/PurchaseMatrixPrint.tsx': 1,
  'components/PurchaseMatrixViews.tsx': 1,
  'components/SalesRecordViews.tsx': 2,
  'components/SlipForm.tsx': 12,
  'components/TabBar.tsx': 1,
  'components/UnattachedScansPanel.tsx': 1,
  'components/cash/BalanceFormulaStrip.tsx': 2,
  'components/cash/CashAccountCard.tsx': 1,
  'components/cash/CashCountDialog.tsx': 1,
  'components/cash/CashMovementDialog.tsx': 2,
  'components/cash/CashNextTaskPanel.tsx': 2,
  'components/cash/CashVarianceSettlementDialog.tsx': 1,
  'components/cash/LedgerBook.tsx': 1,
  'components/cash/LedgerStatsPanel.tsx': 6,
  'components/cashDaily/CashCalcBar.tsx': 2,
  'components/cashDaily/CashChangeTimeline.tsx': 2,
  'components/cashDaily/CashLedgerTable.tsx': 1,
  'components/cashDaily/CashReplenishDialog.tsx': 1,
  'components/cashDaily/ReplenishEntries.tsx': 2,
  'components/counter/AddressPicker.tsx': 1,
  'components/counter/CounterContactInfoDialog.tsx': 3,
  'components/counter/CounterDetailsGateDialog.tsx': 1,
  'components/counter/CounterFaces.tsx': 12,
  'components/counter/CounterHandoffButton.tsx': 1,
  'components/counter/CounterIpadBypassDialog.tsx': 1,
  'components/counter/CounterOpenBanner.tsx': 1,
  'components/counter/CounterRecoveryDialog.tsx': 2,
  'components/counter/CounterStandVideo.tsx': 1,
  'components/counter/CounterStoredFrontStrip.tsx': 1,
  'components/counter/FieldTerminalBanner.tsx': 1,
  'components/counter/IdExitDialog.tsx': 1,
  'components/counter/OperatorTranscribeDialog.tsx': 1,
  'components/counter/StrandedIntakePanel.tsx': 1,
  'components/customer/CompanyNameReviewDialog.tsx': 2,
  'components/customer/CounterIpadConfirmBar.tsx': 1,
  'components/customer/CounterSessionStrip.tsx': 1,
  'components/customer/CustomerBatchActionDialog.tsx': 2,
  'components/customer/CustomerCandidateRow.tsx': 1,
  'components/customer/CustomerHistoryPanel.tsx': 2,
  'components/customer/CustomerHistorySlipTable.tsx': 1,
  'components/customer/CustomerMergeWizard.tsx': 1,
  'components/customer/CustomerProfileFields.tsx': 1,
  'components/customer/DormancyPanel.tsx': 1,
  'components/customer/DuplicateWorkbench.tsx': 2,
  'components/customer/IdDocumentFillPanel.tsx': 1,
  'components/customer/IdDocumentPanel.tsx': 1,
  'components/customer/IntakeOcrReadPanel.tsx': 1,
  'components/customer/InvoiceRegistrationPicker.tsx': 2,
  'components/customer/OcrApplyPanel.tsx': 1,
  'components/customer/ProfileGapPanel.tsx': 2,
  'components/customer/RegistrationDuplicateDialog.tsx': 1,
  'components/history/CustomerAllSlipsModal.tsx': 1,
  'components/history/HistoryIdCell.tsx': 1,
  'components/history/HistoryIdZoom.tsx': 2,
  'components/history/HistoryStatsBar.tsx': 1,
  'components/product/AutoCreatedProductsPanel.tsx': 1,
  'components/product/MarketPricePanel.tsx': 1,
  'components/receivables/AllocateModal.tsx': 2,
  'components/receivables/RecordPaymentModal.tsx': 2,
  'components/sales/SalesInspectionSheet.tsx': 2,
  'components/scaleHistory/useScaleCars.tsx': 1,
  'components/settings/CounterScreenRecordingPanel.tsx': 1,
  'components/settings/CounterVoiceCuesPanel.tsx': 2,
  'components/settings/CounterVoiceSetPanel.tsx': 1,
  'components/settings/IdDocumentOcrProviderPanel.tsx': 2,
  'components/settings/ScannerConfigurationPanel.tsx': 1,
  'components/slip/AccountSwapBar.tsx': 1,
  'components/slip/PendingPlateNotice.tsx': 1,
  'components/slip/SlipCustomerCorrectionPanel.tsx': 1,
  'components/sync/SlipRecoveryModal.tsx': 3,
  'components/taxReport/ExpenseOpeningCard.tsx': 2,
  'components/ui/Input.tsx': 1,
  'field/FieldWeightPadView.tsx': 1,
  'pages/CashLedgerPage.tsx': 1,
  'pages/CashManagementPage.tsx': 2,
  'pages/CashOverviewPage.tsx': 1,
  'pages/CounterDevicesPage.tsx': 3,
  'pages/CounterPerksPage.tsx': 1,
  'pages/CounterScreenPage.tsx': 2,
  'pages/CounterTabletPage.tsx': 5,
  'pages/DailyCashSettlementPage.tsx': 4,
  'pages/Dashboard.tsx': 1,
  'pages/ExpenseAccountsPage.tsx': 1,
  'pages/FieldWorkViewerPage.tsx': 3,
  'pages/OffSlipChargeStatsPage.tsx': 1,
  'pages/OffSlipChargeTypesPage.tsx': 1,
  'pages/PayablesPage.tsx': 5,
  'pages/PettyCashPage.tsx': 2,
  'pages/ProductPriceCenterPage.tsx': 2,
  'pages/PublicPricePage.tsx': 2,
  'pages/PurchaseMatrixPage.tsx': 3,
  'pages/SyncHealthPage.tsx': 1,
  'pages/TaxReportPage.tsx': 4,
  'pages/TransactionHistory.tsx': 12,
};

const HINT = /(role="(alert|status)"|aria-live=|data-testid="[^"]*(banner|notice|hint|warn|line|strip|alert|toast|message|error|reason|note|tip)[^"]*")/;
const FLOATING = /\b(absolute|fixed|sticky|sr-only)\b/;
const COND = /&&\s*\(?\s*<(div|p|section|span|output|Alert)\b/g;
/** 盲区: 三項の真側 `? <tag`（後で偽側が空かを確かめる）・偽側 `? null : <tag` */
const TERNARY_THEN = /\?\s*\(?\s*<(div|p|section|span|output)\b/g;
const TERNARY_ELSE = /\?\s*(?:null|undefined|false|'')\s*:\s*\(?\s*<(div|p|section|span|output)\b/g;
/** 盲区: 自作の帯部品 */
const COND_COMPONENT = /&&\s*\(?\s*<([A-Z][A-Za-z0-9]*(?:Banner|Notice|Hint|Warning|Warn|Error|Message|Strip|Toast|Tip|Reason))\b/g;
/** 盲区: role も鍵語 testid も無い提示の手がかり（警告色の class・testid の鍵語の追加分） */
const SOFT_HINT = /(accent-(amber|red|orange)|\b(text|bg|border)-(red|amber|orange|yellow)-\d|data-testid="[^"]*(blocked|why|fail|caution)[^"]*")/;
/** 盲区: 中身の最初の文言キーが失敗・理由・注意 */
const HINT_TEXT_KEY = /^\s*\{\s*t\(\s*'[^']*(Fail|fail|Error|error|Warn|warn|Reason|reason|Blocked|blocked|Caution|caution)[^']*'/;

/** 開始タグ（head の終わり end）に対応する閉じタグの直後の位置。同名の入れ子を数える。自己閉じなら end+1 */
function elementEnd(s: string, tag: string, start: number, end: number): number {
  if (s[end - 1] === '/') return end + 1;
  const re = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
  re.lastIndex = end + 1;
  let depth = 1;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m[0].startsWith('</')) { if (--depth === 0) return m.index + m[0].length; }
    else { const e = tagEnd(s, m.index + 1); if (e > 0 && s[e - 1] !== '/') depth++; }
  }
  return start;
}

/** `{` `}` の深さを数えて、属性の中の `>` で止まらないように開始タグの終わりを探す */
function tagEnd(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return i;
  }
  return -1;
}

type Finding = { file: string; line: number; head: string; blind?: boolean };

/** 注釈を空白へ（改行は残して行番号を保つ）。注釈の中の書き方の例を数えない */
function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}

function scanNoJump(src: Record<string, string>) {
  const bad: Finding[] = [];
  const declared: { file: string; reason: string }[] = [];
  let conditionals = 0;
  for (const [path, raw] of Object.entries(src)) {
    const s = stripComments(raw);
    const file = path.replace(/^\.\.\//, '');
    for (const m of s.matchAll(COND)) {
      conditionals++;
      const start = m.index! + m[0].lastIndexOf('<');
      const end = tagEnd(s, start + 1);
      if (end < 0) continue;
      const head = s.slice(start, end + 1);
      if (m[1] !== 'Alert' && !HINT.test(head)) continue;
      const reason = /data-no-jump="([^"]*)"/.exec(head)?.[1];
      if (reason != null) { declared.push({ file, reason }); continue; }
      if (FLOATING.test(head)) continue;
      bad.push({ file, line: s.slice(0, m.index).split('\n').length, head: head.slice(0, 120) });
    }
    const lineOf = (i: number) => s.slice(0, i).split('\n').length;
    /** 盲区の 1 件: 申告・浮層を除き、提示の手がかりがあれば数える */
    const blind = (at: number, start: number, head: string, isHint: boolean) => {
      if (!isHint) return;
      const reason = /data-no-jump="([^"]*)"/.exec(head)?.[1];
      if (reason != null) { declared.push({ file, reason }); return; }
      if (FLOATING.test(head)) return;
      bad.push({ file, line: lineOf(at), head: head.slice(0, 120), blind: true });
    };
    const hintish = (head: string, end: number) => HINT.test(head) || SOFT_HINT.test(head) || HINT_TEXT_KEY.test(s.slice(end + 1, end + 160));
    // && の後の素のタグで、role・鍵語 testid が無く上の COND が見逃した物
    for (const m of s.matchAll(COND)) {
      if (m[1] === 'Alert') continue;
      const start = m.index! + m[0].lastIndexOf('<');
      const end = tagEnd(s, start + 1);
      if (end < 0) continue;
      const head = s.slice(start, end + 1);
      if (HINT.test(head)) continue;   // 上で数えた
      blind(m.index!, start, head, SOFT_HINT.test(head) || HINT_TEXT_KEY.test(s.slice(end + 1, end + 160)));
    }
    for (const m of s.matchAll(TERNARY_THEN)) {
      conditionals++;
      const start = m.index! + m[0].lastIndexOf('<');
      const end = tagEnd(s, start + 1);
      if (end < 0) continue;
      const after = s.slice(elementEnd(s, m[1], start, end), elementEnd(s, m[1], start, end) + 40);
      if (!/^\s*\)?\s*:\s*(null|undefined|false|'')\b/.test(after)) continue;   // 両側が中身＝その場の置き換え
      const head = s.slice(start, end + 1);
      blind(m.index!, start, head, hintish(head, end));
    }
    for (const m of s.matchAll(TERNARY_ELSE)) {
      conditionals++;
      const start = m.index! + m[0].lastIndexOf('<');
      const end = tagEnd(s, start + 1);
      if (end < 0) continue;
      const head = s.slice(start, end + 1);
      blind(m.index!, start, head, hintish(head, end));
    }
    for (const m of s.matchAll(COND_COMPONENT)) {
      conditionals++;
      const start = m.index! + m[0].lastIndexOf('<');
      const end = tagEnd(s, start + 1);
      if (end < 0) continue;
      blind(m.index!, start, s.slice(start, end + 1), true);
    }
  }
  return { bad, declared, conditionals };
}

function countByFile(list: { file: string }[]) {
  const out: Record<string, number> = {};
  for (const f of list) out[f.file] = (out[f.file] ?? 0) + 1;
  return out;
}

describe('最高指示 111: 条件つきの提示で他を押し動かさない', () => {
  const { bad, declared, conditionals } = scanNoJump(sources);

  it('全部の画面を読めている（母数）', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
    expect(conditionals).toBeGreaterThan(1000);
  });

  it('data-no-jump の理由は決めた語だけ', () => {
    const unknown = declared.filter((d) => !(NO_JUMP_REASONS as readonly string[]).includes(d.reason));
    expect(unknown).toEqual([]);
  });

  it('新しく差し込む提示は無い（BASELINE より増えたら赤）', () => {
    const now = countByFile(bad.filter((b) => !b.blind));
    const grew = Object.entries(now)
      .filter(([f, n]) => n > (BASELINE[f] ?? 0))
      .map(([f, n]) => ({ file: f, now: n, baseline: BASELINE[f] ?? 0, sites: bad.filter((b) => b.file === f) }));
    expect(grew, '予約枠・浮層・その場の置き換え・toast のどれかにする。どうしても該当しないなら data-no-jump に理由').toEqual([]);
  });

  it('直した分は BASELINE も下げる（記録を実態に揃える）', () => {
    const now = countByFile(bad.filter((b) => !b.blind));
    const stale = Object.entries(BASELINE).filter(([f, n]) => (now[f] ?? 0) < n).map(([f, n]) => ({ file: f, baseline: n, now: now[f] ?? 0 }));
    expect(stale).toEqual([]);
  });

  it('盲区（三項・自作の帯部品・role の無い提示）も増やさない（BLIND_BASELINE・11-13〜）', () => {
    const now = countByFile(bad.filter((b) => b.blind));
    const grew = Object.entries(now)
      .filter(([f, n]) => n > (BLIND_BASELINE[f] ?? 0))
      .map(([f, n]) => ({ file: f, now: n, baseline: BLIND_BASELINE[f] ?? 0, sites: bad.filter((b) => b.blind && b.file === f).map((b) => `${b.line}: ${b.head}`) }));
    expect(grew, '予約枠・浮層・その場の置き換え・toast のどれかにする。どうしても該当しないなら data-no-jump に理由').toEqual([]);
    const stale = Object.entries(BLIND_BASELINE).filter(([f, n]) => (now[f] ?? 0) < n).map(([f, n]) => ({ file: f, baseline: n, now: now[f] ?? 0 }));
    expect(stale).toEqual([]);
  });
});

describe('scanNoJump 自体が効いている（変異）', () => {
  it('差し込みの提示を拾い、浮層と申告は拾わない', () => {
    const r = scanNoJump({
      '../a.tsx': [
        '{err && <div role="alert" className="mt-2">x</div>}',
        '{err && <div role="alert" className="absolute top-0">x</div>}',
        '{err && (\n <p data-no-jump="reserved" role="status">x</p>)}',
        '{ok && <div className="mt-2">no hint</div>}',
        '{err && <Alert variant="error">x</Alert>}',
        '/* {err && <div role="alert">例</div>} */',
      ].join('\n'),
    });
    expect(r.bad.map((b) => b.line)).toEqual([1, 6]);
    expect(r.declared).toEqual([{ file: 'a.tsx', reason: 'reserved' }]);
  });

  it('盲区の 3 形を拾い、置き換え・浮層・申告・ただの文は拾わない（audit 11-13 06 の 1・3・4 の形）', () => {
    const r = scanNoJump({
      '../b.tsx': [
        '{err ? <div role="alert" className="mt-2">x</div> : null}',
        '{busy ? <p role="status">a</p> : <p role="status">b</p>}',
        '{ok ? null : <p className="accent-amber">warn</p>}',
        '{x && <SyncBanner kind="a" />}',
        '{x && <SyncBanner data-no-jump="reserved" />}',
        '{list.length > 0 && <div className="rounded-xl border accent-amber-border p-4">箱</div>}',
        '{blocked && <div className="why" data-testid="field-weight-blocked">先に</div>}',
        "{failed && <p className=\"mt-1 text-xl\">{t('scan.noIdFailedReason')}</p>}",
        "{ok && <p className=\"mt-1\">{t('scan.done')}</p>}",
        '{err ? <div role="alert" className="absolute top-0">x</div> : null}',
      ].join('\n'),
    });
    expect(r.bad.filter((b) => b.blind).map((b) => b.line).sort((a, b) => a - b)).toEqual([1, 3, 4, 6, 7, 8]);
    expect(r.declared).toEqual([{ file: 'b.tsx', reason: 'reserved' }]);
  });
});
