import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_PAGE_TRANSITION } from '../utils/pageTransition';
import { DEFAULT_LOCALE, type Locale } from '../i18n/types';

export type SidebarPosition = 'left' | 'right' | 'top' | 'bottom';
/**
 * テーマの<b>希望</b>。`'system'` = 端末（OS/ブラウザ）の設定に従う。
 *
 * <p>大王裁定 2026-08-22 夜:「要跟手机系统设置」。それまでは画面で手動に切り替える
 * しかなく、手機が暗色でもこのシステムだけ白いままだった。</p>
 *
 * ⚠️ <b>画面の色を決めるのはこの値ではなく {@link LayoutState.resolvedTheme}</b>。
 * `'system'` のときに実際どちらで描くかは端末次第なので、色を読む側は必ず
 * resolved のほうを見る（`'system'` を色として扱うと文字が消える）。
 */
export type ThemeMode = 'system' | 'light' | 'dark';

interface LayoutState {
  /** **横バー専用**の開閉。縦サイドバーは `pinned` を使う（混ぜると回すたびに勝手に変わる） */
  collapsed: boolean;
  /** **縦サイドバー専用**の開閉（ピン留め＝常に展開） */
  pinned: boolean;
  position: SidebarPosition;
  /** 希望（system/light/dark）。**色を読む側はこれではなく resolvedTheme を見る** */
  theme: ThemeMode;
  /** 実際に描いている色。`theme==='system'` のとき端末の設定から決まる */
  resolvedTheme: 'light' | 'dark';
  slipBgColor: string;
  /** ページ遷移エフェクト。生値のまま持ち、読み出し側で消毒する（utils/pageTransition.ts） */
  pageTransition: string;
  /**
   * クリアの確認を省略するか。**生値のまま持ち、読み出し側で消毒する**
   * （utils/clearConfirm.ts）。persist に version/migrate が無いので、
   * 古い値・壊れた値は必ず「確認を出す」側へ倒すこと。
   */
  skipClearConfirm: unknown;
  /** 手動の取引区分切替だけ確認を省略する。未知値は必ず確認側へ倒す */
  skipSlipTypeSwitchConfirm: unknown;
  /**
   * 縦サイドバーで畳んである見出し（`NavArea` の配列）。
   * **生値のまま持ち、読み出し側で消毒する**（`utils/navGroups.ts`）。
   * 壊れた値は「全部開いた状態」へ倒すこと — 畳むのはナビを隠す方向なので、
   * 壊れた値のせいでメニューが消えてはいけない。
   */
  collapsedNavAreas: unknown;
  setCollapsedNavAreas: (v: string[]) => void;
  /**
   * ナビの並び（PC と手機の2本）。**生値のまま持ち、読み出し側で消毒する**
   * （`navPrefs.ts` の `resolveNavPrefs`）。
   * 壊れた値は既定へ倒す — ここでの安全側は「全部見える側」。
   */
  navPrefs: unknown;
  setNavPrefs: (v: unknown) => void;
  /**
   * 画面の表示言語の<b>希望</b>。**生値のまま持ち、読み出し側で消毒する**
   * （`i18n/index.ts` の `resolveLocale`）。テーマ・ナビ並びと同じ作法。
   *
   * <p>壊れた値・未知の値・古い版の残骸は<b>既定（中文）へ倒す</b>。
   * ここでの安全側は「文字が出る」側 —— 言語設定が壊れているだけで
   * 画面が空になってはいけない。</p>
   *
   * <p>⚠️ これは<b>画面の文言だけ</b>を切り替える。伝票印刷・CSV・PDF・
   * 税理士向けの出力と、API へ送る値は<b>この設定を一切見ない</b>。</p>
   */
  locale: unknown;
  setLocale: (v: Locale) => void;
  toggleCollapsed: () => void;
  togglePinned: () => void;
  setCollapsed: (v: boolean) => void;
  setPosition: (pos: SidebarPosition) => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setSlipBgColor: (color: string) => void;
  setPageTransition: (id: string) => void;
  setSkipClearConfirm: (v: boolean) => void;
  setSkipSlipTypeSwitchConfirm: (v: boolean) => void;
}

/** 端末（OS/ブラウザ）が暗色を望んでいるか。matchMedia が無い環境では明色に倒す */
function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

let themeSwitchEpoch = 0;

/**
 * テーマに追随する面ごとに transition の長さが違うと、切替直後だけ
 * 「白い背景に暗色の文字」「暗いカードに白いナビ」が混在する。
 * 2 frame だけ全 transition を止め、同じ描画で一斉に配色を替える。
 * ナビの開閉や通常の hover は直後から元どおり使える。
 */
function suppressTransitionsForThemeSwitch(root: HTMLElement): void {
  const epoch = ++themeSwitchEpoch;
  root.classList.add('theme-switching');

  const release = () => {
    if (epoch === themeSwitchEpoch) root.classList.remove('theme-switching');
  };
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => window.requestAnimationFrame(release));
  } else {
    setTimeout(release, 0);
  }
}

export function resolveTheme(theme: ThemeMode): 'light' | 'dark' {
  if (theme === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return theme;
}

function applyTheme(theme: ThemeMode): 'light' | 'dark' {
  const resolved = resolveTheme(theme);
  const root = document.documentElement;
  suppressTransitionsForThemeSwitch(root);
  if (resolved === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  // Keep the browser chrome in the same palette as the page. A permanently
  // graphite theme-color made daylight mode look half dark on mobile Safari/Chrome.
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  themeColor?.setAttribute('content', resolved === 'dark' ? '#111827' : '#ffffff');
  return resolved;
}

const memoryOnlyStorage: Storage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
  clear: () => undefined,
  key: () => null,
  get length() { return 0; },
};

function layoutStorage(): Storage {
  try {
    return globalThis.localStorage ?? memoryOnlyStorage;
  } catch {
    return memoryOnlyStorage;
  }
}

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set, get) => ({
      collapsed: false,
      pinned: false,
      position: 'left',
      theme: 'system',        // 既定は端末に従う（大王裁定 2026-08-22）
      resolvedTheme: 'light',  // 起動直後の仮置き。下の初期化で端末の設定に合わせる
      slipBgColor: '',
      pageTransition: DEFAULT_PAGE_TRANSITION,
      skipClearConfirm: false,   // 既定は確認を出す（クリアは取り消せないため）
      skipSlipTypeSwitchConfirm: false,
      collapsedNavAreas: [],     // 既定は全部開いた状態
      setCollapsedNavAreas: (collapsedNavAreas) => set({ collapsedNavAreas }),
      navPrefs: null,            // null = 既定の並び
      setNavPrefs: (navPrefs) => set({ navPrefs }),
      locale: DEFAULT_LOCALE,   // 既定は中文（大王の指示 2026-09-01）
      setLocale: (locale) => set({ locale }),
      toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
      // ⚠️ **横バーの `collapsed` を書かない。** ここが縦横の混線の第2の経路だった
      //    （もう1つは Layout.tsx の useEffect）。片方だけ直しても混線は残る。
      //    縦の開閉は `pinned`、横の開閉は `collapsed` と、正本を分ける。
      togglePinned: () => set((s) => ({ pinned: !s.pinned })),
      setCollapsed: (v) => set({ collapsed: v }),
      setPosition: (position) => set({ position }),
      setTheme: (theme) => {
        set({ theme, resolvedTheme: applyTheme(theme) });
      },
      setSlipBgColor: (slipBgColor) => set({ slipBgColor }),
      setPageTransition: (pageTransition) => set({ pageTransition }),
      setSkipClearConfirm: (skipClearConfirm) => set({ skipClearConfirm }),
      setSkipSlipTypeSwitchConfirm: (skipSlipTypeSwitchConfirm) => set({ skipSlipTypeSwitchConfirm }),
      /**
       * 明暗のトグル（ヘッダのボタン）。押した時点で<b>明示の指定</b>になる
       * （`'system'` から抜ける）。端末に従う状態へ戻すのは外観設定から。
       *
       * ⚠️ 反転の基準は希望（theme）ではなく<b>いま出ている色</b>（resolvedTheme）。
       * `'system'` で暗色が出ているときに `theme` を見て反転すると、
       * 押しても暗色のまま（system→dark）で「効かない」ように見える。
       */
      toggleTheme: () => {
        const next: ThemeMode = get().resolvedTheme === 'dark' ? 'light' : 'dark';
        set({ theme: next, resolvedTheme: applyTheme(next) });
      },
    }),
    {
      name: 'layout-settings',
      storage: createJSONStorage(layoutStorage),
      /**
       * ⚠️ version 1 で theme を一度だけ `'system'` へ戻す。
       *
       * <p>それ以前は既定が `'light'` で、その値がそのまま persist されている。
       * 移行しないと「端末に従う」を入れても<b>既存の全員に効かない</b>
       * （みんな明示の light を持っているように見えるため）。
       * 明示で選び直したい人は外観設定から。他の設定は触らない。</p>
       */
      version: 1,
      migrate: (persisted: unknown, from: number) => {
        const s = (persisted ?? {}) as Record<string, unknown>;
        if (from < 1) return { ...s, theme: 'system' };
        return s;
      },
      /**
       * ⚠️ 復元が終わった<b>その時点</b>で当てる。以前は `setTimeout(0)` に頼っていたが、
       * 復元との順序が保証されず、当たらないことがあった（実機で踏んだ）。
       */
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        useLayoutStore.setState({ resolvedTheme: applyTheme(state.theme) });
      },
    }
  )
);

// 初期適用と、端末の設定が変わったときの追随
if (typeof window !== 'undefined') {
  // 復元そのものは onRehydrateStorage が拾う。ここは persist を使わない
  // （storage が空の）初回のための保険。
  setTimeout(() => {
    const { theme } = useLayoutStore.getState();
    useLayoutStore.setState({ resolvedTheme: applyTheme(theme) });
  }, 0);

  // ⚠️ `'system'` のときだけ追随する。明示で light/dark を選んだ人の画面を
  // 端末の設定（夜間の自動切替など）で勝手に変えない。
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (useLayoutStore.getState().theme !== 'system') return;
      useLayoutStore.setState({ resolvedTheme: applyTheme('system') });
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);   // 古い Safari
  }
}
