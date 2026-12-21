/**
 * 開単の ☰ 菜単のショートカット（大王 2026-10-26 問答卡・D 草稿 RiwJKvWoKf9gwyCVurbp32）。
 *
 * <p>各自が自分で決め、アカウントに持つ（`/ui-prefs/orderPage.shortcuts`）。🔴 <b>本人の設定が最優先</b>:
 * 本頁にもとからある固定キー（F2・F8・Ctrl+S…）も上書きできる（録るときに「こちらが優先されます」と言う）。
 * 録れないのは 3 種だけ: ① ブラウザ・Windows が先に使い網頁が止められないキー ② 複製・貼付などの編集キー
 * ③ Ctrl/Alt の無い単独の字・数字（打字で誤って動く）。F1〜F12 は単独で使える。</p>
 *
 * <p>判定はすべてここ（画面の JSX に書かない・並行窓口の作法 6）。</p>
 */

import type { TranslateParams, TranslationKey } from '../i18n';

export const SHORTCUT_ACTIONS = [
  // 新しい伝票のタブを開く（タブの「＋」と同じ・大王 2026-11-23「这个很重要的功能」）。Ctrl+N はブラウザが先に取るので録れない。
  // 一番上に置く（設定窓の最初の行）。既定は持たない（裁定 234）
  'tabNew',
  'closeFinished', 'dailyLedger', 'cashRefill', 'allOrders', 'drafts', 'inputHistory', 'gomi', 'scaleGross', 'scaleTare', 'scaleSmall', 'ipadJump',
  // 伝票タブの右クリック菜単の 7 項（裁定 234〔仮番〕・大王 2026-11-07「这些选项都希望能自由的加快捷键」）。いま開いているタブに効く
  'tabClose', 'tabCloseOthers', 'tabCloseAll', 'tabSameCustomer', 'tabCopyFull', 'tabRefresh', 'tabClear',
  // ☰ の「表示」の明暗（品目明細の見出しから移した・裁定 237〔仮番〕。新しい操作には快捷键の設定を付ける＝裁定 234）
  'themeToggle',
  // ☰ の「表示」の配置の切り替え（元の配置⇄新しい配置・大王 2026-11-18 問答卡）。既定は持たない（裁定 234）
  'layoutToggle',
  // ☰ の「表示」の見た目（元のまま→票頭→複写伝票→表計算→枠なしを順に・大王 2026-11-19 問答卡）。既定は持たない（裁定 234）
  'skinCycle',
  // ☰ の「表示」の大秤の色（このパソコンで 6 色を順に・大王 2026-11-19 問答卡）。既定は持たない（裁定 234）
  'scaleMeterColor',
  // ☰ の大秤の色の「自選」（色板を開く・大王 2026-11-22・裁定 312）。新しい配置で描いているときだけ効き、既定は持たない（裁定 234）
  'scaleMeterPick',
  // 大秤の記録頁（車ごと／時刻順の絞り込みと並べ替え・裁定 248〔仮番〕）。記録頁の中だけで効き、既定は持たない（裁定 234）
  'shViewToggle', 'shFilterDiff', 'shFilterNoslip', 'shFilterLight', 'shFilterWait', 'shFilterOk', 'shFilterMore', 'shFilterClear', 'shSortTime', 'shSortWeight', 'shSortReverse',
  // 大秤の記録頁の精簡（裁定 347〔仮番〕・D 稿 HAU5）: 3 つの早見・上の 2 つの数・畳んだ読み・時間帯の帯。記録頁の中だけで効き、既定は持たない（裁定 234）
  'shQuickAll', 'shQuickNoslip', 'shQuickCamDiff', 'shOnlyDiff', 'shOnlyLight', 'shShowAll', 'shTimeline',
  // 来場カメラの預填（裁定 256〔仮番〕）: 入れる／次の車／この車は不要。開単の表のタブに効き、既定は持たない（裁定 234）
  'yardAdopt', 'yardNext', 'yardDismiss',
  // 来車を並べた札の 1〜3 枚目を選ぶ（大王 2026-11-24・D 稿 KiDWLsH5）。既定は持たない（裁定 234）
  'yardPick1', 'yardPick2', 'yardPick3',
  // 大秤の 2 台でナンバーを見る小窓（大王 2026-11-25「也得让我加一个快捷键设置」）。表に出ている伝票が受け、既定は持たない（裁定 234）
  'plateLook',
  // 保存した伝票の事後の訂正（裁定 266〔仮番〕）: 支払方法／仕入・販売。いま開いているタブの伝票に効き、既定は持たない（裁定 234）
  'afterPayment', 'afterType',
  // 顔で探す（大王 2026-11-23）: 始める／止める・候補の先頭を選ぶ・候補の窓を閉じる。開単の表のタブに効き、既定は持たない（裁定 234）
  'faceLookup', 'faceSearchOpen', 'faceSearchClose',
  // 商品選択の模板（裁定 201〔仮番〕第 2 期）: 1〜3 を当てる・いまの模板へ保存・錠・変更を元に戻す・違いを見る・全部のテンプレート。商品選択が開いている間だけ効き、既定は持たない（裁定 234）
  'psTpl1', 'psTpl2', 'psTpl3', 'psTplSave', 'psTplLock', 'psTplRevert', 'psTplDiff', 'psTplLibrary', 'psTplLog',
  // 受付のお客様が削除されたときの「取消して受付をやり直す」（大王 2026-11-18 卡答 C）。知らせが出ている伝票にだけ効き、既定は持たない（裁定 234）
  'counterGoneRestart',
  // 渡した後にお客様・区分・司機を選び直したとき、取り消さずに iPad を切り替える（大王 2026-12-21）。切替の釦が出ている伝票にだけ効き、既定は持たない（裁定 234）
  'counterSwapCustomer',
  // 新しい配置で取数が終わり灰に退いた大秤の格を、もう一度出す（大王 2026-11-19 問答卡「取数结束后退场」）。灰の間だけ効き、既定は持たない（裁定 234）
  'scaleWake',
  // 会社ロゴの席の小窓（新しい版の更新内容／更新済み／最近 30 日の更新）を開け閉めする（大王 2026-11-19）。既定は持たない（裁定 234）
  'updateNotes',
  // 価格敏感のお客様の提示（裁定 306〔仮番〕第②便）: 新栄との差の表を開く／閉じる。いま開いているタブに効き、既定は持たない（裁定 234）
  'retentionHint',
  // 客に見せる「相場のうごき」を新しいタブで開く（メニューと同じ行き先・大王 2026-11-20）。既定は持たない（裁定 234）
  'openTrend',
  // 法人のドライバーを顔で選ぶ窓を開く（大王 2026-11-24「看脸选人」）。表に出ている伝票の司機の行が受け、既定は持たない（裁定 234）
  'driverWallOpen',
  // 明細を iPad から下ろす（撤回・大王 2026-11-25 問答卡「D 确认前随时撤回」）。送ってあり客が確定する前だけ効き、既定は持たない（裁定 234）
  'withdrawDetails',
  // 記入済の買取の「この取引を取消」—— 確認の窓を開くだけ（裁定 234・既定は未設定）
  'voidTransaction',
  // 演示套件「仮スキャン（デモ）」（2026-12-09）。デモ環境・受付中の表のタブだけ効き、既定は持たない（裁定 234）
  'demoTestScan'] as const;
export type ShortcutActionId = typeof SHORTCUT_ACTIONS[number];
export type ShortcutBindings = Record<ShortcutActionId, string | null>;

/** 既定は今までもあった 2 つ（裁定②）＋「＋ ゴミ」の Ctrl+G（裁定 151〔仮番〕・D 草稿 v3 ②）。他は各自が決める */
export const DEFAULT_SHORTCUTS: ShortcutBindings = {
  tabNew: null,
  closeFinished: null,
  dailyLedger: null,
  cashRefill: 'F4',
  allOrders: 'Ctrl+Shift+O',
  drafts: null,
  inputHistory: null,
  gomi: 'Ctrl+G',
  // 大秤の読み取り（裁定 228）。F8＝総重量・F9＝皮重。開関 OFF の間は奪わない（F8 は iPad・F9 は小秤のまま）
  scaleGross: 'F8',
  scaleTare: 'F9',
  // 大秤 ON で F8・F9 を譲った先。各自が決める
  scaleSmall: null,
  ipadJump: null,
  // タブの右クリック菜単。既定は持たない（同じ客で新規の Ctrl+D・クリアの Ctrl+Shift+⌫ は固定キーとして今までどおり効く）
  tabClose: null,
  tabCloseOthers: null,
  tabCloseAll: null,
  tabSameCustomer: null,
  tabCopyFull: null,
  tabRefresh: null,
  tabClear: null,
  themeToggle: null,
  layoutToggle: null,
  skinCycle: null,
  scaleMeterColor: null,
  scaleMeterPick: null,
  shViewToggle: null,
  shFilterDiff: null,
  shFilterNoslip: null,
  shFilterLight: null,
  shFilterWait: null,
  shFilterOk: null,
  shFilterMore: null,
  shFilterClear: null,
  shSortTime: null,
  shSortWeight: null,
  shSortReverse: null,
  shQuickAll: null,
  shQuickNoslip: null,
  shQuickCamDiff: null,
  shOnlyDiff: null,
  shOnlyLight: null,
  shShowAll: null,
  shTimeline: null,
  yardAdopt: null,
  yardNext: null,
  yardDismiss: null,
  yardPick1: null,
  yardPick2: null,
  yardPick3: null,
  plateLook: null,
  afterPayment: null,
  afterType: null,
  faceLookup: null,
  faceSearchOpen: null,
  faceSearchClose: null,
  psTpl1: null,
  psTpl2: null,
  psTpl3: null,
  psTplSave: null,
  psTplLock: null,
  psTplRevert: null,
  psTplDiff: null,
  psTplLibrary: null,
  psTplLog: null,
  counterGoneRestart: null,
  counterSwapCustomer: null,
  withdrawDetails: null,
  voidTransaction: null,
  demoTestScan: null,
  scaleWake: null,
  updateNotes: null,
  retentionHint: null,
  openTrend: null,
  driverWallOpen: null,
};

/** 操作の名前（設定窓・? 一覧で共用の i18n キー） */
export const SHORTCUT_LABEL_KEY: Record<ShortcutActionId, TranslationKey> = {
  tabNew: 'shortcutSettings.action.tabNew',
  themeToggle: 'shortcutSettings.action.themeToggle',
  layoutToggle: 'shortcutSettings.action.layoutToggle',
  skinCycle: 'shortcutSettings.action.skinCycle',
  scaleMeterColor: 'shortcutSettings.action.scaleMeterColor',
  scaleMeterPick: 'shortcutSettings.action.scaleMeterPick',
  closeFinished: 'ui.tab.closeFinished',
  dailyLedger: 'ui.tab.dailyLedger',
  cashRefill: 'ui.tab.cashRefill',
  allOrders: 'shortcutSettings.action.allOrders',
  drafts: 'ui.tab.draftList',
  inputHistory: 'ui.history.title',
  gomi: 'shortcutSettings.action.gomi',
  scaleGross: 'shortcutSettings.action.scaleGross',
  scaleTare: 'shortcutSettings.action.scaleTare',
  scaleSmall: 'shortcutSettings.action.scaleSmall',
  ipadJump: 'shortcutSettings.action.ipadJump',
  tabClose: 'shortcutSettings.action.tabClose',
  tabCloseOthers: 'shortcutSettings.action.tabCloseOthers',
  tabCloseAll: 'shortcutSettings.action.tabCloseAll',
  tabSameCustomer: 'shortcutSettings.action.tabSameCustomer',
  tabCopyFull: 'shortcutSettings.action.tabCopyFull',
  tabRefresh: 'shortcutSettings.action.tabRefresh',
  tabClear: 'shortcutSettings.action.tabClear',
  shViewToggle: 'shortcutSettings.action.shViewToggle',
  shFilterDiff: 'shortcutSettings.action.shFilterDiff',
  shFilterNoslip: 'shortcutSettings.action.shFilterNoslip',
  shFilterLight: 'shortcutSettings.action.shFilterLight',
  shFilterWait: 'shortcutSettings.action.shFilterWait',
  shFilterOk: 'shortcutSettings.action.shFilterOk',
  shFilterMore: 'shortcutSettings.action.shFilterMore',
  shFilterClear: 'shortcutSettings.action.shFilterClear',
  shSortTime: 'shortcutSettings.action.shSortTime',
  shSortWeight: 'shortcutSettings.action.shSortWeight',
  shSortReverse: 'shortcutSettings.action.shSortReverse',
  shQuickAll: 'shortcutSettings.action.shQuickAll',
  shQuickNoslip: 'shortcutSettings.action.shQuickNoslip',
  shQuickCamDiff: 'shortcutSettings.action.shQuickCamDiff',
  shOnlyDiff: 'shortcutSettings.action.shOnlyDiff',
  shOnlyLight: 'shortcutSettings.action.shOnlyLight',
  shShowAll: 'shortcutSettings.action.shShowAll',
  shTimeline: 'shortcutSettings.action.shTimeline',
  yardAdopt: 'shortcutSettings.action.yardAdopt',
  yardNext: 'shortcutSettings.action.yardNext',
  yardDismiss: 'shortcutSettings.action.yardDismiss',
  yardPick1: 'shortcutSettings.action.yardPick1',
  yardPick2: 'shortcutSettings.action.yardPick2',
  yardPick3: 'shortcutSettings.action.yardPick3',
  plateLook: 'shortcutSettings.action.plateLook',
  afterPayment: 'shortcutSettings.action.afterPayment',
  afterType: 'shortcutSettings.action.afterType',
  faceLookup: 'shortcutSettings.action.faceLookup',
  faceSearchOpen: 'shortcutSettings.action.faceSearchOpen',
  faceSearchClose: 'shortcutSettings.action.faceSearchClose',
  psTpl1: 'shortcutSettings.action.psTpl1',
  psTpl2: 'shortcutSettings.action.psTpl2',
  psTpl3: 'shortcutSettings.action.psTpl3',
  psTplSave: 'shortcutSettings.action.psTplSave',
  psTplLock: 'shortcutSettings.action.psTplLock',
  psTplRevert: 'shortcutSettings.action.psTplRevert',
  psTplDiff: 'shortcutSettings.action.psTplDiff',
  psTplLibrary: 'shortcutSettings.action.psTplLibrary',
  psTplLog: 'shortcutSettings.action.psTplLog',
  counterGoneRestart: 'shortcutSettings.action.counterGoneRestart',
  counterSwapCustomer: 'shortcutSettings.action.counterSwapCustomer',
  withdrawDetails: 'shortcutSettings.action.withdrawDetails',
  voidTransaction: 'shortcutSettings.action.voidTransaction',
  demoTestScan: 'shortcutSettings.action.demoTestScan',
  scaleWake: 'shortcutSettings.action.scaleWake',
  updateNotes: 'shortcutSettings.action.updateNotes',
  retentionHint: 'shortcutSettings.action.retentionHint',
  openTrend: 'shortcutSettings.action.openTrend',
  driverWallOpen: 'shortcutSettings.action.driverWallOpen',
};

/** 右クリック菜単の項 → 本人の設定の操作。菜単の右に出すキーもここから引く */
export type TabMenuItemId = 'close' | 'closeOthers' | 'closeAll' | 'sameCustomer' | 'copyFull' | 'refresh' | 'clear';
export const TAB_MENU_ACTION: Record<TabMenuItemId, ShortcutActionId> = {
  close: 'tabClose',
  closeOthers: 'tabCloseOthers',
  closeAll: 'tabCloseAll',
  sameCustomer: 'tabSameCustomer',
  copyFull: 'tabCopyFull',
  refresh: 'tabRefresh',
  clear: 'tabClear',
};
/** 本頁にもとからある固定キー（右クリック菜単に出す表記） */
const TAB_MENU_FIXED: Partial<Record<TabMenuItemId, string>> = {
  sameCustomer: 'Ctrl+D',
  clear: 'Ctrl+Shift+Backspace',
};

/**
 * 右クリック菜単の右に出すキー。本人のキー → 固定キーの順で、いま効く物だけ（無ければ null）。
 * 固定キーを本人が別の操作へ録っていれば、固定キーは出さない（その操作の物になっているので）。
 */
export function tabMenuShortcutLabel(bindings: ShortcutBindings, item: TabMenuItemId): string | null {
  const own = bindings[TAB_MENU_ACTION[item]];
  const fixed = TAB_MENU_FIXED[item];
  const fixedFree = fixed != null && holderOf(bindings, fixed) == null;
  const keys = [own, fixedFree ? fixed : null].filter((k): k is string => !!k);
  return keys.length ? keys.map(menuKeyLabel).join(' / ') : null;
}

const menuKeyLabel = (combo: string) => combo.replace('Backspace', '⌫');

/**
 * タブの「＋」の hover 文言。本人が「新しい伝票のタブ」に録ったキーがあればそれを添え、無ければ名前だけ。
 * Ctrl+N はブラウザが先に取る（RESERVED）ので出さない（大王 2026-11-24「改成显示我自己录的键」）。
 */
export function newTabButtonTitle(
  bindings: ShortcutBindings,
  t: (key: TranslationKey, params?: TranslateParams) => string,
): string {
  const combo = bindings.tabNew;
  return combo ? t('ui.tab.newSlipShortcut', { key: combo }) : t('ui.tab.newSlip');
}

export const SHORTCUT_PREF_KEY = 'orderPage.shortcuts';
/** 押された操作を札（現金補充など）へ届ける窓の事件。detail は ShortcutActionId */
export const ORDER_SHORTCUT_EVENT = 'order-shortcut';

/** ブラウザ・Windows が網頁より先に取る（preventDefault が効かない）組み合わせ */
const RESERVED = new Set([
  'Ctrl+W', 'Ctrl+Shift+W', 'Ctrl+T', 'Ctrl+Shift+T', 'Ctrl+N', 'Ctrl+Shift+N',
  'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Alt+F4', 'Alt+Tab', 'Alt+Shift+Tab', 'Ctrl+Alt+Delete',
]);
/** 複製・貼付・全選択・取消・やり直し。取れば表の中で貼り付けられなくなる（裁定④） */
const EDITING_LETTERS = new Set(['C', 'V', 'X', 'A', 'Z', 'Y']);
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph', 'Hyper', 'Super']);

/** 本頁にもとからある固定キー（上書きはできる・その時は録る場で言う） */
export const PAGE_FIXED_KEYS: readonly { combo: string; labelKey: TranslationKey }[] = [
  { combo: 'F2', labelKey: 'shortcutSettings.fixed.productList' },
  { combo: 'F8', labelKey: 'shortcutSettings.fixed.ipad' },
  { combo: 'F9', labelKey: 'shortcutSettings.fixed.scale' },
  { combo: 'Shift+F9', labelKey: 'shortcutSettings.fixed.scaleTruck' },
  { combo: 'Ctrl+S', labelKey: 'shortcutSettings.fixed.save' },
  { combo: 'Ctrl+D', labelKey: 'shortcutSettings.fixed.duplicate' },
  { combo: 'Ctrl+Shift+D', labelKey: 'shortcuts.scaleCopy' },
  { combo: 'Ctrl+Shift+Backspace', labelKey: 'shortcutSettings.fixed.clear' },
];

interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** 字・数字は物理位置（code）で取る —— Shift や配列で key が変わっても同じキーになる */
function baseKey(e: KeyLike): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  if (/^F([1-9]|1[0-2])$/.test(e.key)) return e.key;
  const code = e.code ?? '';
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^Digit([0-9])$/.exec(code);
  if (m) return m[1];
  m = /^Numpad([0-9])$/.exec(code);
  if (m) return `Num${m[1]}`;
  if (e.key === ' ') return 'Space';
  if (e.key === '+') return 'Plus';   // 「Ctrl+Shift++」は + で分けられない
  if (e.key.length === 1) return e.key.toUpperCase();
  return e.key;
}

/** 押されたキーを「Ctrl+Alt+Shift+X」の形へ。修飾キーだけのときは null（まだ録り続ける） */
export function comboFromEvent(e: KeyLike): string | null {
  const base = baseKey(e);
  if (!base) return null;
  const parts: string[] = [];
  if (e.metaKey) parts.push('Win');
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(base);
  return parts.join('+');
}

export type ComboRejection = 'reserved' | 'editing' | 'needsModifier';

/** 録れないキーなら理由、録れるなら null */
export function rejectionOf(combo: string): ComboRejection | null {
  const parts = combo.split('+');
  const base = parts[parts.length - 1];
  const has = (m: string) => parts.slice(0, -1).includes(m);
  if (has('Win') || RESERVED.has(combo)) return 'reserved';
  if (has('Ctrl') && !has('Alt') && EDITING_LETTERS.has(base)) return 'editing';
  if (!has('Ctrl') && !has('Alt') && !/^F([1-9]|1[0-2])$/.test(base)) return 'needsModifier';
  return null;
}

/** 本頁の固定キーと同じなら、その説明の i18n キー */
export function fixedKeyOverriddenBy(combo: string): TranslationKey | null {
  return PAGE_FIXED_KEYS.find(f => f.combo === combo)?.labelKey ?? null;
}

/** 同じキーを持つ別の操作（自分は除く） */
export function holderOf(bindings: ShortcutBindings, combo: string, except?: ShortcutActionId): ShortcutActionId | null {
  return SHORTCUT_ACTIONS.find(id => id !== except && bindings[id] === combo) ?? null;
}

/** 録る: 別の操作が同じキーを持っていれば、キーはこちらへ移り向こうは未設定になる（裁定①） */
export function assignCombo(bindings: ShortcutBindings, id: ShortcutActionId, combo: string): ShortcutBindings {
  const next = { ...bindings };
  for (const other of SHORTCUT_ACTIONS) if (other !== id && next[other] === combo) next[other] = null;
  next[id] = combo;
  return next;
}

/** 最初の版（6 つ）の後に足した操作。保存値にキーが無ければ既定を付ける（最初の 6 つは無ければ未設定のまま） */
const ADDED_AFTER_V1: ReadonlySet<ShortcutActionId> = new Set(['gomi', 'scaleGross', 'scaleTare']);

/**
 * 保存値を読む。形の崩れ・録れないキー・重複は捨て、未設定（null）と保存した操作はそのまま（既定は値が丸ごと無いときだけ）。
 * 保存した後に足された操作（キー自体が無い・例「＋ ゴミ」）は既定を付ける —— ただしそのキーを本人が他で使っていれば未設定。
 */
export function parseBindings(value: unknown): ShortcutBindings {
  const raw = value && typeof value === 'object' ? (value as { bindings?: unknown }).bindings : null;
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SHORTCUTS };
  const out = {} as ShortcutBindings;
  const seen = new Set<string>();
  for (const id of SHORTCUT_ACTIONS) {
    const combo = !(id in raw) && ADDED_AFTER_V1.has(id) ? DEFAULT_SHORTCUTS[id] : (raw as Record<string, unknown>)[id];
    if (typeof combo === 'string' && rejectionOf(combo) == null && !seen.has(combo)) {
      out[id] = combo;
      seen.add(combo);
    } else {
      out[id] = null;
    }
  }
  return out;
}

/**
 * 保存する形。🔴 未設定は null ではなく false で書く —— 後端の Jackson（non_null）が null の鍵を落とすので、
 * null のままだと「外した」記録が消え、parseBindings が ADDED_AFTER_V1 の既定を付け直して Ctrl+G・F8・F9 が戻ってくる。
 * 読む側は文字列以外をすべて未設定として扱うので、false を読むために変える所は無い。
 */
export function serializeBindings(bindings: ShortcutBindings): { version: 1; bindings: Record<ShortcutActionId, string | false> } {
  const out = {} as Record<ShortcutActionId, string | false>;
  for (const id of SHORTCUT_ACTIONS) out[id] = bindings[id] ?? false;
  return { version: 1, bindings: out };
}

/** 押されたキーに当たる操作（無ければ null） */
export function actionForEvent(bindings: ShortcutBindings, e: KeyLike): ShortcutActionId | null {
  const combo = comboFromEvent(e);
  if (!combo) return null;
  return holderOf(bindings, combo);
}

const keyLabel = (combo: string) => combo.replace('Shift+', '⇧');

/** 帯・札に出す大秤のキー。行き先の格のキー。そのキーを外していれば固定の ⇧F9 */
export function scaleTruckKeyLabel(bindings: ShortcutBindings, field: 'gross' | 'tare' = 'gross'): string {
  const combo = field === 'tare' ? bindings.scaleTare : bindings.scaleGross;
  return combo ? keyLabel(combo) : '⇧F9';
}

/** 大秤の記録頁の操作（記録頁が自分の onKeyDown で受ける。開単頁はこのキーを奪わない） */
export function isScaleHistoryAction(id: ShortcutActionId): boolean {
  return /^sh[A-Z]/.test(id);
}

/** 大秤の 2 つは開関 ON の間だけ、小秤は小秤 ON の間だけキーを取る（OFF の間はもとの F8・F9 のまま）。記録頁の操作は開単頁では取らない */
export function shortcutLive(id: ShortcutActionId, gate: { truckOn: boolean; smallOn: boolean }): boolean {
  if (isScaleHistoryAction(id)) return false;
  if (id === 'scaleGross' || id === 'scaleTare') return gate.truckOn;
  if (id === 'scaleSmall') return gate.smallOn;
  return true;
}

/** 開単頁の外では ☰ のキーは効かない（F8・F9 はもとのまま） */
export interface ShortcutGate { pageMounted: boolean; truckOn: boolean; smallOn: boolean }

/** 固定キーがいま本人の設定に取られているか */
function fixedKeyFree(bindings: ShortcutBindings, combo: string, gate: ShortcutGate): boolean {
  const holder = holderOf(bindings, combo);
  return !gate.pageMounted || !holder || !shortcutLive(holder, gate);
}

/** 札に出す小秤のキー。無ければ null（札の釦は押せる） */
export function scaleSmallKeyLabel(bindings: ShortcutBindings, gate: ShortcutGate): string | null {
  if (bindings.scaleSmall) return keyLabel(bindings.scaleSmall);
  return fixedKeyFree(bindings, 'F9', gate) ? 'F9' : null;
}

/** iPad へ跳ぶキーの表示。F8 が大秤などに取られている間は本人の録ったキー、無ければ null（釦は押せる） */
export function ipadKeyLabel(bindings: ShortcutBindings, gate: ShortcutGate): string | null {
  if (fixedKeyFree(bindings, 'F8', gate) || bindings.ipadJump === 'F8') return 'F8';
  return bindings.ipadJump ? keyLabel(bindings.ipadJump) : null;
}

/** 表示用に分ける（「Ctrl+Shift+O」→ ["Ctrl","Shift","O"]） */
export function comboParts(combo: string): string[] {
  return combo.split('+');
}
