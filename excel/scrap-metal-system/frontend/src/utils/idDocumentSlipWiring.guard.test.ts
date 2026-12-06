import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import badgeSrc from '../components/customer/IdDocumentBadge.tsx?raw';
import panelSrc from '../components/customer/IdDocumentPanel.tsx?raw';
import launcherSrc from '../components/customer/IdScanLauncher.tsx?raw';
import bannerSrc from '../components/customer/IdScanBanner.tsx?raw';
import traySrc from '../components/customer/IdScanTray.tsx?raw';
import ocrPanelSrc from '../components/customer/OcrApplyPanel.tsx?raw';
import hookSrc from '../hooks/useScanJob.ts?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 伝票入力画面への「本人確認の控え」の<b>結線</b>の守衛。
 *
 * <p>顧客の選択・非同期応答は `SlipForm.customerIdentity.render.test.tsx` で実描画も守る。
 * ここでは身分証機能の<b>結線の境界</b>を補助的に固定する。見るのは 4 つ:</p>
 * <ol>
 *   <li>状態の取得は <b>`tab.customerId` ひとつ</b>から始まる（客が決まる 7 経路を全部拾う）</li>
 *   <li>徽章は完了伝票の上でも押せる（親カードの `pointer-events-none` を抜ける）</li>
 *   <li>弾窗は<b>開いた時点の客</b>を捕まえて持つ（スキャン中に車号を打たれても別人へ入れない）</li>
 *   <li>保存・印刷の経路には 1 文字も混ぜない（金と紙の道を太らせない）</li>
 * </ol>
 *
 * <p>⚠️ この手の守衛は「材料が空」「コメント除去がコードを食う」で
 * 静かに空転する。`sourceMaterialProblems` を先に通し、肯定の断言も置く。</p>
 */

const NEW_COMPONENTS: ReadonlyArray<[string, string]> = [
  ['IdDocumentBadge.tsx', badgeSrc],
  ['IdDocumentPanel.tsx', panelSrc],
  ['IdScanLauncher.tsx', launcherSrc],
  ['IdScanBanner.tsx', bannerSrc],
  ['IdScanTray.tsx', traySrc],
  ['OcrApplyPanel.tsx', ocrPanelSrc],
];

/**
 * 2 つの標識に挟まれた区間だけを切り出す。
 * 長さ指定の `sliceAround` と違って<b>関数の終わりで必ず止まる</b>ので、
 * 「隣の関数まで巻き込んで、否定断言が別の場所に当たる」ことが起きない。
 *
 * <h2>🔴 終わりの標識に<b>依存配列の中身</b>を使わない（2026-09-16）</h2>
 *
 * <p>以前は `'}, [tabId, markSaving, …, t]);'` と<b>一字一句</b>で終わりを探していた。
 * 依存を 1 つ足しただけ（eslint の exhaustive-deps を満たす正当な変更）で標識が消え、
 * 守りは<b>「守った」でも「破られた」でもなく「終了の標識が見つからない」で落ちた</b> ——
 * 直す人は中身ではなく標識を直すことになり、守りの意味が毎回薄れていく。</p>
 *
 * <p>だから終わりは<b>形</b>で決める: 開始位置より後ろで最初に現れる
 * 「行頭スペース 2 つ ＋ `}, [`」＝<b>この component の階層に在る useCallback の閉じ</b>。
 * 入れ子の callback は字下げが深いので当たらない。依存の中身が変わっても動く。</p>
 */
function functionSlice(code: string, start: string, end?: string): string {
  const i = code.indexOf(start);
  if (i < 0) throw new Error(`開始の標識が見つからない： ${start}`);
  if (end) {
    const j = code.indexOf(end, i);
    if (j < 0) throw new Error(`終了の標識が見つからない： ${end}`);
    return code.slice(i, j + end.length);
  }
  // 開始行そのものを飛ばしてから探す（`useCallback(async () => {` の直後）
  const from = code.indexOf('\n', i);
  const m = /\n {2}\}, \[[^\]]*\]\);/.exec(code.slice(from));
  if (!m) throw new Error(`useCallback の閉じが見つからない（開始： ${start}）`);
  return code.slice(i, from + m.index + m[0].length);
}

const code = codeOnly(slipFormSrc);

describe('前提: 材料と切り出しが壊れていない', () => {
  it.each([['SlipForm.tsx', slipFormSrc], ...NEW_COMPONENTS])(
    '%s が読めていて、除去でコードが消えていない',
    (name, src) => {
      expect(sourceMaterialProblems(name, src)).toEqual([]);
    }
  );

  it('肯定の断言: 結線そのものが実在する（否定断言が空転していない）', () => {
    expect(code).toContain('useIdDocumentStatus');
    expect(code).toContain('IdScanLauncher');
    expect(code).toContain('IdScanTray');
  });

  it('切り出しが本当に狙いの関数を掴んでいる', () => {
    // 中身に固有の目印が入っていることまで見る。空の区間に否定断言を当てないため
    expect(performSaveSlice()).toContain('customerApi.create');
    expect(handlePrintSlice()).toContain('setPrintLoading');
    expect(printConfirmSlice()).toContain('updateActionsDoneWithoutDirty');
    expect(selectCustomerSlice()).toContain('finishSelection(candidate)');
    // 証件による明示訂正も通常の選択と同じ口径で車牌詳細を入れる（大王 10-08「都带出」）。止めるのは車号ダイアログ系の intent だけ。
    // 「顔で探す」の intent だけが空の車番を空のまま残す（keepEmptyPlate・大王 2026-11-24 8888→88）。固定の true を渡さない
    expect(selectCustomerSlice()).toContain('applyCustomerSelection(customer, intent?.preserveVehicleDetails, false, intent?.detailsFromSlip, false, undefined, intent?.pickedFromCandidates, intent?.keepEmptyPlate)');
    expect(selectCustomerSlice()).not.toContain('!!documentSource ||');
    expect(selectCustomerSlice()).not.toContain('const applyCustomerSelection =');
    expect(applyCustomerSelectionSlice()).toContain('customerId: c.id');
    expect(applyCustomerSelectionSlice()).toContain('updateFields(tabId, fields)');
    // Q-29（空の車番へ档案の車番）を止めるのは keepEmptyPlate だけ
    expect(applyCustomerSelectionSlice()).toContain("if (plateNow === '' && !keepEmptyPlate) {");
    expect(applyCustomerSelectionSlice()).not.toContain('const handlePickSurname =');
  });
});

const performSaveSlice = () =>
  functionSlice(
    code,
    'const performSave = useCallback((): Promise<boolean> => {'
  );
const handlePrintSlice = () =>
  functionSlice(code, 'const handlePrint = useCallback(async () => {');
const printConfirmSlice = () =>
  functionSlice(
    code,
    'const handlePrintConfirmWithActions = useCallback(() => {'
  );
// ⚠️ 終わりの標識に<b>コメントを使わない</b>。`codeOnly` がコメントを落とした後の
// 文字列を見ているので、見出しコメントを標識にすると必ず「見つからない」で落ちる
const selectCustomerSlice = () =>
  functionSlice(
    code,
    'const selectCustomer =',
    'selectCustomerRef.current = selectCustomer;'
  );
const applyCustomerSelectionSlice = () => {
  const block = functionSlice(code, 'const applyCustomerSelection =', 'const handlePickSurname =');
  return block.slice(0, block.lastIndexOf('const handlePickSurname ='));
};

describe('① 取得の起点は tab.customerId ひとつ', () => {
  it('`useIdDocumentStatus(tab?.customerId)` で購読している', () => {
    expect(code).toMatch(/useIdDocumentStatus\(\s*tab\?\.customerId\s*\)/);
  });

  it('🔴 `selectCustomer` の中では状態を取りに行かない', () => {
    // ここに書くと、候補選択でしか更新されない。車号の打ち替え・顧客名の打ち替え・
    // 新規客・保存時の自動登録・その場の顧客登録・タブ切替の 6 経路で
    // <b>前の客の札が残る</b>（しかも「済 ✓」のまま残るのが最悪の形）
    for (const slice of [selectCustomerSlice(), applyCustomerSelectionSlice()]) {
      expect(slice).not.toContain('useIdDocumentStatus');
      expect(slice).not.toContain('idDocumentApi');
      expect(slice).not.toContain('getStatus');
    }
  });
});

describe('② 一键の入口は完了伝票の上でも押せる', () => {
  // ⚠️ describe の本体では切り出さない。標識が消えたとき `sliceAround` が投げて
  // **ファイルごと収集に失敗し**、「no tests」で緑にも赤にも見えなくなる
  const badgeSlice = () => sliceAround(code, '<IdScanLauncher', 200, 900);

  it('入口そのものが伝票に載っている', () => {
    expect(code).toContain('<IdScanLauncher');
  });

  it('判断は純関数から受け取る（JSX に条件を書かない）', () => {
    const badge = badgeSlice();
    expect(badge).toContain('resolveIdDocumentBadge(');
    expect(badge).toContain('customerId: tab.customerId');
  });

  it('🔴 `pointer-events-auto` が付いている', () => {
    const badge = badgeSlice();
    // 親の顧客カードは isLocked のとき `pointer-events-none` になる。
    // 身分証の控えは顧客マスタ側の義務なので、印刷済み・記入済みの伝票を
    // 開いている最中でも登録できなければならない（客はまだ目の前に居る）
    expect(badge).toContain('pointer-events-auto');
  });

  it('親カードのロックが実在する（この断言の前提が生きている）', () => {
    // 閲覧モードの見た目の修飾クラス（entry-form__customer--locked）が付いても、ロック（pointer-events-none）は変わらない
    expect(code).toContain("isLocked ? 'pointer-events-none slip-paper entry-form__customer--locked' : ''");
  });

  it('🔴 徽章が `htmlFor` を持たない `<label>` の中に入っていない', () => {
    // HTML 仕様: `for` の無い label は「最初の labelable な子孫」を被制御要素にする。
    // 中に `<button>` を置くと**見出しの文字・アイコン・請求書チップ・右の余白まで
    // どこを押しても弾窗が開き**、釦の読み上げ名も label の全文に化ける。
    // 顧客名の見出しは今も `htmlFor` を持たないので、外に出す以外の逃げ道が無い。
    const labels = bareLabelBodies(code);
    // ⚠️ 空の配列に対して for..of の断言は**全部素通りする** ——
    // このファイルの冒頭が警告している「材料が空なら否定断言は合格に化ける」そのもの。
    // 顧客カードだけでも `htmlFor` 無しの label は複数在るので、0 なら検出器が壊れている
    expect(labels.length, '`htmlFor` の無い <label> が 1 つも見つからない＝検出器が壊れている')
      .toBeGreaterThan(0);
    for (const label of labels) {
      expect(label).not.toContain('<IdScanLauncher');
    }
  });
});

/**
 * `htmlFor` を持たない `<label>` の中身だけを列挙する。
 * `htmlFor` が在る label は被制御要素が明示されているので、この罠に掛からない。
 */
function bareLabelBodies(src: string): string[] {
  const out: string[] = [];
  const open = /<label\b([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(src)) !== null) {
    if (m[1].includes('htmlFor')) continue;
    const end = src.indexOf('</label>', m.index);
    out.push(src.slice(m.index, end < 0 ? m.index + 2000 : end));
  }
  return out;
}

describe('③ 🔴 走っている便は「起こしたタブ」に錨づく（顧客では引かない）', () => {
  /**
   * 伝票画面の顧客は<b>走っている最中に変わる</b> —— 客が「車号が違う、うちじゃない」と言い、
   * 顧客名を 1 文字打つ・✕ を押す・別の客を選ぶ。どれも `tab.customerId` を書き換える。
   * 顧客で引くと、その瞬間に帯も小札も消え、<b>走っている依頼が画面のどこからも到達不能</b>
   * になる —— 中止も、読み取り結果の反映も押せない。
   * 機械は原稿台を読み続けているのに、止める手段が無い。
   */
  it('画面はタブで引く', () => {
    expect(code).toMatch(/visibleEntriesForTab\(\s*idScanEntryMap,\s*tabId\s*\)/);
  });

  it('🔴 顧客で引く選択子を伝票画面が使っていない', () => {
    // `findEntryForCustomer` / `unownedEntries` は別の画面（預かり一覧）のもの。
    // ここで使うと、客が入れ替わった瞬間に走っている便を見失う形へ逆戻りする
    expect(code).not.toContain('findEntryForCustomer');
  });

  it('依頼を出すときは起こしたタブを控える', () => {
    const start = sliceAround(code, 'useIdScanStore.getState().start(', 0, 500);
    expect(start).toContain('tabId');
    expect(start).toContain("side: 'FRONT'");
  });

  /**
   * 🔴 弾窓はもう無い。**覆っていない物で伝票の操作を止めない**
   * （裁定 2026-09-04「不耽误此时订单上的任何操作」）。
   */
  it('Ctrl+Z は本人確認の控えで止まらない（帯は覆っていない）', () => {
    const undo = sliceAround(code, 'const isUndo = k ===', 0, 700);
    // 肯定の対照 —— 本物のモーダルは今も止めている（この断言が空転していない証拠）
    expect(undo).toContain('confirmDialog');
    expect(undo).toContain('slipTypeConfirm');
    expect(undo).not.toContain('idDocDialog');
  });

  it('弾窓の実装が伝票画面から消えている（二重の入口を残さない）', () => {
    expect(code).not.toContain('<IdDocumentDialog');
    expect(code).not.toContain('setIdDocDialog');
  });

  /* BOARD #43・A 審査 #331: 「証件を見る」の窓は見るだけ。readOnly を落とすと ADMIN に削除が出る */
  it('「証明書を見る」の窓は readOnly で開く（削除・登録の入口を増やさない）', () => {
    const viewer = sliceAround(code, '<IdDocumentPanel', 0, 400);
    expect(viewer).toContain('allowImageView');   // 陽性対照: 窓そのものは在る
    expect(viewer).toContain('readOnly');
    expect(viewer).not.toContain('onOpenDialog');
  });
});

describe('④ 保存・印刷の経路には混ぜない', () => {
  const cases: ReadonlyArray<[string, () => string]> = [
    ['performSave', performSaveSlice],
    ['handlePrint', handlePrintSlice],
    ['handlePrintConfirmWithActions', printConfirmSlice],
  ];

  it.each(cases)('%s は本人確認の控えに一切触れない', (_name, slice) => {
    const s = slice();
    expect(s).not.toContain('IdDocument');
    expect(s).not.toContain('idDoc');
  });
});

describe('⑤ 新しい 3 部品は相机を直接起動しない', () => {
  it.each(NEW_COMPONENTS)('%s に capture 属性が無い', (_name, src) => {
    expect(codeOnly(src)).not.toContain('capture=');
  });
});

/* ══════════════════ ⑥ 複合機の 3 通り（V76）— hook の骨だけが残る ══════════════════ */

// 弾窓（IdDocumentDialog）は大王 2026-10-06（Q-20261006-04）に削除した（唯一の入口 markOnly が空壳）。
// 弾窓の中身を見ていた断言（入口の並びを純関数から受ける・mode を直書きしない・resolveScanDoneNext 等）は
// 見る先が無くなったので外した。骨（`useScanJob`）への断言だけを残す。
const hookCode = codeOnly(hookSrc);

describe('⑥ 依頼の骨（useScanJob）は生きている', () => {
  it('前提: 材料が空でなく、コメント除去がコードを食っていない', () => {
    expect(sourceMaterialProblems('useScanJob.ts', hookSrc)).toEqual([]);
    expect(hookCode).toContain('scanJobPrintsCopy');
  });

  it('🔴 輪詢の「紙を待つか」は printCopy を直接読まない', () => {
    // `printCopy` は「紙を出すか」しか言えないので、mode を持つ応答では
    // SCAN_ONLY を頼んだ便で 40 秒待ち続けることになる
    expect(hookCode).not.toContain('job.printCopy');
    expect(hookCode).toContain('scanJobPrintsCopy(job)');
  });

  it('依頼を出すときは mode を送る（printCopy は送らない）', () => {
    expect(hookCode).toContain('createScanJob(customerId, { side, mode })');
    expect(hookCode).not.toContain('printCopy: true');
  });
});

/* ══════════════════ ⑦ 焦点を奪わない（計画 §5.3b） ══════════════════ */

describe('⑦ 🔴 読み取りの都合で焦点・入力・画面を奪わない', () => {
  const ASYNC_PARTS: ReadonlyArray<[string, string]> = [
    ['IdScanLauncher.tsx', launcherSrc],
    ['IdScanBanner.tsx', bannerSrc],
    ['IdScanTray.tsx', traySrc],
  ];

  it('前提: 材料が空でなく、コメント除去がコードを食っていない', () => {
    for (const [name, src] of ASYNC_PARTS) {
      expect(sourceMaterialProblems(name, src)).toEqual([]);
    }
    // 肯定の対照 —— 帯が実在して面を持っている
    expect(codeOnly(bannerSrc)).toContain('resolveScanBannerFace');
  });

  /**
   * 伝票を打っている最中に焦点が飛ぶのは、この機能が防ごうとしている事故より
   * 高い頻度で実害を出す（計画 §5.3b）。動作テストでは「飛んでいない」を
   * 網羅できないので、飛ばす道具そのものを字面で禁じる。
   */
  it.each(ASYNC_PARTS)('%s は焦点を奪う道具を持たない', (_name, src) => {
    const body = codeOnly(src);
    for (const forbidden of ['autoFocus', 'scrollIntoView', 'window.confirm', 'window.alert', '.focus()']) {
      expect(body, forbidden).not.toContain(forbidden);
    }
  });

  it('帯は面（tone・文言・釦の出し分け）を純関数から受け取る', () => {
    const body = codeOnly(bannerSrc);
    expect(body).toContain('resolveScanBannerFace({ phase: entry.phase');
    // JSX に mode の直書きをしない（V76 の 3 通りを見分ける判断は 1 か所だけ）
    for (const literal of ["'COPY_ONLY'", "'SCAN_ONLY'", "'SCAN_AND_COPY'"]) {
      expect(body, literal).not.toContain(literal);
    }
  });

  it('一键と ▾ の割り振りも純関数から受け取る', () => {
    const body = codeOnly(launcherSrc);
    expect(body).toContain('resolveIdDocumentEntryMenu({ availability');
    // 「主役はスキャン」を画面に焼き込まない（複合機が居ない日は入れ替わる）
    expect(body).not.toContain("key === 'scan'");
  });
});

/* ══════════════════ ⑧ 預かりの紐付けは 1 か所（計画 §5.3） ══════════════════ */

describe('⑧ 🔴 顧客が決まったときの紐付け', () => {
  it('判断は純関数から受け取る（JSX にも effect にも条件を書かない）', () => {
    expect(code).toContain('resolveIntakeAttach({');
    // 1 か所だけ。増えたら「どのタブの顧客に法定記録が付くか」が描画順で決まり始める
    expect(code.match(/resolveIntakeAttach\(/g)?.length).toBe(1);
  });

  it('材料は「このタブの顧客」と「たったいま登録した顧客」の 2 つ', () => {
    const slice = sliceAround(code, 'resolveIntakeAttach({', 0, 260);
    expect(slice).toContain('tabCustomerId: tab?.customerId');
    expect(slice).toContain('justRegisteredCustomerId');
  });

  /**
   * 🔴 黙って紐付けてよいのは `auto` のときだけ。ここを緩めると
   * <b>別人の法定記録が黙って出来上がる</b>（誰も気づけない側の事故）。
   */
  it('自動で紐付けるのは auto のときだけ', () => {
    // ⚠️ 窓は効果の全体を覆う長さにする —— 縁判定（2026-09-19）で行が増えた。
    //    窓が短いと、断言している語が窓の外へ押し出されて<b>偽の赤</b>になる
    const slice = sliceAround(code, "idDocAttach?.decision !== 'auto'", 120, 600);
    expect(slice).toContain('attachIntakeEntry');
  });

  it('「たったいま登録した」の証拠は、顧客を作る 2 経路の両方で残す', () => {
    // performSave の自動登録と、顧客登録ボタン。片方だけだと
    // 「よく通るほうの経路でだけ毎回確認を聞かれる」形になる
    expect(code.match(/setJustRegisteredCustomerId\(custRes\.data\.id\)/g)?.length).toBe(2);
  });

  it('保存の経路は身分証の API を 1 本も呼ばない（材料を置くだけ）', () => {
    const slice = performSaveSlice();
    expect(slice).toContain('setJustRegisteredCustomerId');
    expect(slice).not.toContain('idDocumentApi');
    expect(slice).not.toContain('attachIntake');
  });
});

/* ══════════════════ ⑨ 琥珀の「要確認」 ══════════════════ */

describe('⑨ 読み取り結果の判断待ちは、控えの有無より先に見える', () => {
  it('判断は純関数から受け取る（JSX に「DONE かつ未確認」を書かない）', () => {
    expect(code).toContain('idDocumentNeedsReview(idDoc.status)');
    expect(code).not.toContain("ocrStatus === 'DONE'");
    expect(code).not.toContain('ocrReviewedAt');
  });

  /**
   * 🔴 琥珀のとき一键は「確認する」。控えが在る客に対して一键が
   * 「もう一度スキャン」だと、押した人は毎回驚く（しかも原稿台は空）。
   */
  it('確認の入口は、その場で面を開くだけ（弾窓を出さない）', () => {
    const slice = sliceAround(code, "action.key === 'review'", 0, 260);
    expect(slice).toContain('setIdDocOcrAt');
  });

  /**
   * 🔴 見に行く面を「表」へ固定すると、裏だけ未確認のとき<b>警報が降りない</b>
   * （表の確認済みを取りに行って面が空で終わる）。
   */
  it('見に行く面は純関数が決める（FRONT に固定しない）', () => {
    const slice = sliceAround(code, "action.key === 'review'", 0, 260);
    expect(slice).toContain('firstUnreviewedSide(idDoc.status)');
    const mount = sliceAround(code, '<OcrApplyPanel', 0, 400);
    expect(mount).toContain('side={idDocOcrSide}');
    expect(mount).not.toContain('side="FRONT"');
  });
});

/* ══════════════════ ⑩ 顧客区分は 1 つの出どころから ══════════════════ */

describe('⑩ 🔴 区分の推定は後端の 1 か所から', () => {
  it('小札は合成済みの区分を受け取る（JSX で推定しない）', () => {
    const badge = sliceAround(code, '<IdScanLauncher', 200, 900);
    expect(badge).toContain('customerKind: resolveCustomerKind({');
    expect(badge).toContain('inferred: idDoc.status?.customerCategory');
  });

  /**
   * 🔴 前端で名前から推定し直すと、同じ客が<b>伝票では法人・小札では未指定</b>になる。
   * 推定は後端 `CustomerCategoryResolver` ただ 1 つ（`SlipService` も同じものを使う）。
   */
  it('伝票画面が法人の目印を直書きしていない', () => {
    for (const marker of ['株式会社', '有限会社', '合同会社', '㈱']) {
      expect(code, marker).not.toContain(marker);
    }
  });
});

/**
 * 🔴 <b>2026-09-05 に本番で出た欠陥を、同じ形で二度と出さないための守衛。</b>
 *
 * <p>1 巡目: 小札の下の常駐 1 行が「先に原稿台の左上へ証件を置き…」と出続けているのに、
 * 代理が事務所に未導入なので<b>押すとファイル選択ダイアログが開いていた</b>
 * （大王「你这设计的是什么狗东西？」）。</p>
 *
 * <p>2 巡目: 説明の行そのものを廃止し、<b>小札が名乗る</b>形にした
 * （大王「为什么把姓名往下移，不好看」—— 行が挟まると顧客名の枠だけ下がる）。
 * つまり<b>渡し忘れる先が「盆」から「小札」へ移った</b>だけで、危険は同じ。</p>
 *
 * <p><b>なぜ描画テストでは足りないか</b>: 1 巡目に変異試験で実測した ——
 * 呼び出し側で `availability` を定数へ焼き込んでも、純関数のテストも部品の描画テストも
 * <b>1 件も落ちなかった</b>。落ちるのは<b>結線を字面で見る</b>この守衛だけ。</p>
 */
describe('⑥ 🔴 小札は「機械の在否」を受け取って名乗る', () => {
  const badgeStateSlice = () => sliceAround(code, 'state={resolveIdDocumentBadge({', 0, 700);

  it('切り出しが小札の結線を掴んでいる（空の区間に否定断言を当てない）', () => {
    expect(badgeStateSlice()).toContain('customerId: tab.customerId');
  });

  /**
   * 🔴 ここが欠陥そのもの。渡し忘れると、機械が居ない日に小札が
   * <b>状態</b>（「読む」）を名乗り、押すと別のことが起きる。
   */
  it('機械の在否を実際に渡している（定数を焼き込まない）', () => {
    expect(badgeStateSlice()).toContain('availability: idDocAvailability');
  });

  /** 説明の行を盆へ戻さない —— 行が挟まると顧客名の枠だけ下がる */
  it('盆に説明の行を戻さない', () => {
    const traySlice = sliceAround(code, '<IdScanTray', 0, 700);
    expect(traySlice).toContain('entries={idScanEntries}');
    expect(traySlice).not.toContain('placeFirst');
    expect(traySlice).not.toContain('notice=');
  });

  /**
   * 🔴 <b>自動の紐付けが「描画のたびに」飛ぶ形へ戻ったら赤にする</b>（2026-09-19）。
   * 効果の依存 {@code attachIntakeEntry} は {@code idDoc} に連なり、その同一性は変わり得る。
   * 判断を純関数へ出しておかないと、状態の断言だけでは<b>二重送信が永久に緑</b>になる。
   */
  it('🔴 自動の紐付けは純関数の縁判定を通す', () => {
    const slice = sliceAround(code, "idDocAttach?.decision !== 'auto'", 200, 500);
    expect(slice, '陽性対照: 効果そのものが在る').toContain('attachIntakeEntry(');
    expect(slice).toContain('shouldFireAutoAttach(');
    expect(slice).toContain('autoAttachKey(');
    expect(slice, '撃った鍵を覚えないと毎回撃つ').toContain('lastAutoAttachRef.current');
  });

  it('🔴 鍵は顧客と控えの組（控えだけにすると 2 人目に付かない）', () => {
    const slice = sliceAround(code, 'autoAttachKey(', 0, 200);
    expect(slice).toContain('jobId:');
    expect(slice).toContain('customerId:');
  });
});
