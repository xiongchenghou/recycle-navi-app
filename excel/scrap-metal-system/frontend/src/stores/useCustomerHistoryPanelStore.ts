import { create } from 'zustand';
import type { CustomerHistoryCustomer } from '../types';

/**
 * 顧客履歴パネルの<b>開閉だけ</b>を持つ帳簿。
 *
 * <h2>なぜ store なのか</h2>
 *
 * <p>`pages/NewSlip.tsx` は<b>全部のタブの `SlipForm` を同時に mount している</b>
 * （実測 L688-699）。だから「候補行の ¥累計 を押したら履歴を出す」を SlipForm の
 * 内側の state で持つと、<b>タブの数だけパネルが生える</b>。
 * パネルは画面に 1 つ・引き金はいくつも、なので開閉は外へ出す。</p>
 *
 * <h2>永続化しない</h2>
 *
 * <p>「前回どの客の履歴を開いていたか」を憶えて起動時に開くと、
 * 朝いちばんに開いた伝票入力の上へ<b>昨日の客</b>が乗る。
 * 位置・大きさ・絞り込みは憶える（`utils/customerHistoryView`）が、
 * <b>開いているかどうかは憶えない</b>。</p>
 *
 * <h2>接線する側が使うのはこれだけ</h2>
 *
 * <pre>useCustomerHistoryPanelStore.getState().toggleFor(customerId)</pre>
 *
 * <p>引き金（候補行の「¥累計」・顧客名の横の「N 回」）は
 * <b>これ 1 本だけ</b>を呼ぶ。パネルの中身・取得・描画は一切知らなくてよい。
 * 押すたびに出し入れが入れ替わるので、<b>開けた釦がそのまま閉じる釦になる</b>。</p>
 */
export interface CustomerHistoryPanelState {
  /** 表示中の顧客。null = まだ誰も選ばれていない */
  customerId: number | null;
  open: boolean;
  /** 畳んである（右下の小札だけが見えている）。閉じるとは別 */
  collapsed: boolean;
  /**
   * 主档が画面のどこかで直されたときの差し替え。
   * <b>取り直さずに見出しだけ追従させる</b>ための物で、履歴の中身は触らない。
   */
  customerPatch: Partial<CustomerHistoryCustomer> | null;

  /**
   * この客の履歴を出す。<b>開く方向にしか動かない</b>（畳んであれば広げる）。
   * 小札・「掛かっているタブに合わせる」のように<b>出すことしか意味しない</b>入口が使う。
   *
   * <p>別の客なら客を入れ替える（前の客の差し替えは捨てる）。</p>
   */
  openFor: (customerId: number) => void;
  /**
   * 引き金を押した。<b>同じ客が広がっていたら閉じる</b>（大王裁定 2026-09-18）。
   *
   * <ul>
   *   <li>同じ客が広がっている → <b>閉じる</b>。開けた釦をもう一度押せば戻る、が
   *       画面の道理 —— これが無いと題字の × まで鼠標を運ぶ以外に消す道が無い</li>
   *   <li>同じ客だが畳んである／閉じている → 広げる</li>
   *   <li>別の客 → 客を入れ替えて広げる（閉じない —— 押した人は別人を見たいのであって、
   *       前の客を消したいのではない）</li>
   * </ul>
   */
  toggleFor: (customerId: number) => void;
  close: () => void;
  toggleCollapsed: () => void;
  /**
   * 主档がどこかで直された。<b>宛先の id を必ず渡す</b> ——
   * 候補一覧では掛かっていない客も直せるので、id を見ないと
   * 「A を直したら B の見出しが A になる」が作れてしまう。
   */
  noteCustomerUpdated: (customerId: number, patch: Partial<CustomerHistoryCustomer>) => void;
  /**
   * 顧客の候補一覧が開いた。<b>畳んで道を譲る</b>（大王裁定 2026-09-16）。
   *
   * <p>パネルは一覧より手前（z-45 ＞ z-40）に居るので、開いたままだと
   * 一覧の右側を覆う —— 実測で 1366 幅は 177px、1440 幅でも 103px。そこに居るのは
   * 「¥累計／N 回」と hover の鉛筆・削除、つまり<b>いま入力している人がこれから押す物</b>。</p>
   *
   * <p><b>閉じない</b>のは、客と絞り込みを捨てると見終わっていない人の作業が消えるから。
   * 畳めば右下に小札が残り「どこへ行ったか」が画面に出る。
   * <b>一覧が閉じても自動では広げ直さない</b> —— 広げるのは人の操作。</p>
   */
  yieldToSearch: () => void;
}

type PanelData = Pick<CustomerHistoryPanelState, 'customerId' | 'open' | 'collapsed' | 'customerPatch'>;

/** テストと初期化で使う素の状態（関数を含まない） */
export function initialCustomerHistoryPanelState(): PanelData {
  return { customerId: null, open: false, collapsed: false, customerPatch: null };
}

export const useCustomerHistoryPanelStore = create<CustomerHistoryPanelState>((set) => ({
  ...initialCustomerHistoryPanelState(),

  openFor: (customerId) =>
    set((state) =>
      state.customerId === customerId
        ? { open: true, collapsed: false }
        : { customerId, open: true, collapsed: false, customerPatch: null }
    ),

  toggleFor: (customerId) =>
    set((state) => {
      if (state.customerId !== customerId) {
        return { customerId, open: true, collapsed: false, customerPatch: null };
      }
      // 広がっているものだけを閉じる。畳んである小札から押したときは広げる
      return state.open && !state.collapsed
        ? { open: false, collapsed: false, customerPatch: null }
        : { open: true, collapsed: false };
    }),

  close: () => set({ open: false, collapsed: false, customerPatch: null }),

  // 閉じている間の呼び出しで勝手に開かない（畳む／広げるは開いている人の操作）
  toggleCollapsed: () => set((state) => (state.open ? { collapsed: !state.collapsed } : {})),

  yieldToSearch: () => set((state) => (state.open && !state.collapsed ? { collapsed: true } : {})),

  noteCustomerUpdated: (customerId, patch) =>
    set((state) =>
      state.customerId == null || state.customerId !== customerId
        ? {}
        : { customerPatch: { ...(state.customerPatch ?? {}), ...patch } }
    ),
}));
