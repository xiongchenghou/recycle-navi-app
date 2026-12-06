import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 伝票入力の顧客検索 —— 「欄が開いているか」の判断を字面で固定する。
 *
 * <p><b>何を守るか。</b> 車号欄と顧客名欄は、離れたときに即座には閉じない
 * （候補をクリックで選ぶ猶予が要る）。この猶予を素の `setTimeout` で書くと、
 * <b>猶予の中で戻ってきたときに前の予約が生き残って閉じる</b>。
 * 本番 2026-09-15 16:37 の実測では、同じ車号 7878（該当 4 件が実在）が
 * 22 秒で 11 回問い合わされ、応答はすべて 200 だったのに画面は空のままだった ——
 * 利用者から見ると「入力しても反応しない」。</p>
 *
 * <p><b>なぜ描画テストでは足りないか。</b> この壊れ方は<b>両方の欄に同じ形で</b>存在し、
 * 片方だけ直しても緑になる（実際そうなっていた）。守るべきは 1 つの画面の挙動ではなく
 * 「この形を二度と書かない」ことなので、字面で数える。</p>
 *
 * <p><b>なぜ型では足りないか。</b> `setTimeout` も `closeAfterDelay` も型は同じく通る。
 * 違うのは<b>予約を取り消す責任を誰が持つか</b>だけ。</p>
 */
const CODE = codeOnly(SlipFormSource);

describe('顧客検索の欄の開閉（SlipForm の接線）', () => {
  it('材料が空でない（検出器が空振りしていないことを先に確かめる）', () => {
    expect(SlipFormSource.length).toBeGreaterThan(10000);
    expect(CODE).toContain('useSearchFieldFocus');
    // コメントを外しても残る＝本文に実在する語であることの陽性対照
    expect(CODE).toContain('plateFocus');
    expect(CODE).toContain('nameFocus');
  });

  it('両方の欄が useSearchFieldFocus を通る（素の useState で持たない）', () => {
    expect(CODE).toContain('const plateFocus = useSearchFieldFocus()');
    expect(CODE).toContain('const nameFocus = useSearchFieldFocus()');
    // 旧実装の名残（自前の setter）が復活していないこと
    expect(CODE).not.toMatch(/setPlateNoFocused|setNameSearchFocused/);
  });

  it('「閉じる」の予約は closeAfterDelay だけが持つ（欄ごとに素の setTimeout を書かない）', () => {
    // 猶予つきで閉じるのは 2 か所（車号・顧客名）のみ
    expect(CODE.match(/closeAfterDelay\(/g) ?? []).toHaveLength(2);
    // 顧客検索の開閉に素のタイマーが混ざっていないこと
    expect(CODE).not.toMatch(/setTimeout\([^)]*(plateFocus|nameFocus)/);
    // ⚠️ 品名オートコンプリートの `onBlur={() => setTimeout(() => setAcRow(...), 150)}`
    //    には同じ形の隠れた危うさが残っている（戻ってきても予約が取り消されない）。
    //    今回の範囲外なので触っていない —— 直すときはこの守衛の射程も広げること。
  });

  it('欄の中の釦へ焦点が移っただけでは閉じない（keepFieldOpen を必ず通す）', () => {
    // 実ブラウザの本物のクリックは mousedown の preventDefault だけでは焦点の移動を
    // 止めきれないことがある（実測）。止まらないと入力欄が blur し、
    // **釦が自分で自分の結果を消す**（押しても何も起きないように見える）。
    expect(CODE).toContain('plateFocus.closeAfterDelay(() => keepFieldOpen(plateFieldRef.current, plateDropdownEditingRef))');
    expect(CODE).toContain('nameFocus.closeAfterDelay(() => keepFieldOpen(nameFieldRef.current, nameDropdownEditingRef))');
    // 判断の実体が 1 か所にあること（欄ごとに書き写すと片方だけ直る）
    expect(CODE.match(/const keepFieldOpen = useCallback/g) ?? []).toHaveLength(1);
    expect(CODE).toContain('container?.contains(document.activeElement)');
    // 下拉の「保持」は欄ごとの ref へ。共有すると後に描かれる顧客名の下拉が毎回 false で上書きし、
    // 車号の候補の「車牌で絞る」を押した瞬間に候補ごと消えていた（2026-10-14）
    expect(CODE.match(/onEditingChange=\{\(v\) => \{ plateDropdownEditingRef\.current = v; \}\}/g) ?? []).toHaveLength(1);
    expect(CODE.match(/onEditingChange=\{\(v\) => \{ nameDropdownEditingRef\.current = v; \}\}/g) ?? []).toHaveLength(1);
  });

  it('欄の容器 ref が実際に付いている（渡しただけで付け忘れると常に閉じる）', () => {
    expect(CODE).toContain('ref={plateFieldRef}');
    expect(CODE).toContain('ref={nameFieldRef}');
  });
});

describe('手動で引き直す入口', () => {
  it('両方の欄に検索釦がある', () => {
    expect(CODE).toContain('data-entry-action="search-plate"');
    expect(CODE).toContain('data-entry-action="search-name"');
    // 名乗らない釦は置かない（ui.customerSearch.searchNow が題と読み上げの両方）
    expect(CODE.match(/t\('ui\.customerSearch\.searchNow'\)/g) ?? []).toHaveLength(4);
  });

  it('手動の経路は必ず force を付ける（付けないと「押しても何も起きない釦」になる）', () => {
    // 同じ語での自動の引き直しは省くので、人が押した時だけは省略を外す必要がある。
    // 釦 2 つ + 下拉の「再検索」2 つ + Enter 2 つ + 証件と別人で止めた赤帯の「選び直す」1 つ（2026-09-26）
    // + 待ちの知らせを「別の伝票として打つ（Esc）」で閉じた後の車号の引き直し 1 つ（V179・2026-10-24）= 8 箇所
    expect(CODE.match(/\{\s*force:\s*true\s*\}/g) ?? []).toHaveLength(8);
  });

  it('候補が出ていないときの Enter が引き直しになる（出ているときは候補の確定のまま）', () => {
    expect(CODE).toContain("e.key === 'Enter' && dropdownVisible");
    expect(CODE).toContain("e.key === 'Enter' && tab.plateNo");
    expect(CODE).toContain("e.key === 'Enter' && tab.customerName");
  });
  it('焦点が来ただけでは検索しない（再読込でブラウザが戻した焦点で候補が勝手に開かない）', () => {
    // Chromium は F5 のあと直前に焦点のあった欄へ焦点を戻す。onFocus で検索すると
    // 再読込のたびに候補が開く（大王 2026-09-16）。検索を起こすのは click / 検索釦 / Enter だけ。
    const flat = CODE.replace(/\s+/g, ' ');
    // focus は「開く」だけ（両欄とも同じ形）。画面が自分で置いた焦点（タブを戻した・空白を押した）では開きもしない（大王 2026-11-22）
    expect(flat).toContain('onFocus={(e) => { if (!isQuietFocus(e.currentTarget)) plateFocus.open(); }}');
    expect(flat).toContain('onFocus={(e) => { if (!isQuietFocus(e.currentTarget)) nameFocus.open(); }}');
    // 打てば開く（静かな焦点の後でも候補は出る）
    expect(flat).toContain('onChange={(e) => { plateFocus.open(); handlePlateNoChange(e.target.value); }}');
    expect(flat).toContain('onChange={(e) => { nameFocus.open(); handleCustomerNameChange(e.target.value); }}');
    // 旧い形（focus で検索）が復活していないこと
    expect(flat).not.toMatch(/onFocus=\{[^}]*\b(searchCustomer|searchCustomerByName)\(/);
    // 検索は click が起こす（欄を叩けば候補が出る、という約束は保つ）
    expect(flat).toContain('onClick={() => { plateFocus.open(); if (tab.plateNo) searchCustomer(tab.plateNo); }}');
    expect(flat).toContain('onClick={() => { nameFocus.open(); if (tab.customerName) searchCustomerByName(tab.customerName); }}');
  });
});
