import { beforeEach, describe, expect, it } from 'vitest';
import {
  useCustomerHistoryPanelStore,
  initialCustomerHistoryPanelState,
} from './useCustomerHistoryPanelStore';

const store = () => useCustomerHistoryPanelStore.getState();

beforeEach(() => {
  useCustomerHistoryPanelStore.setState(initialCustomerHistoryPanelState());
});

describe('顧客履歴パネルの開閉', () => {
  it('最初は閉じている（伝票入力の邪魔をしない）', () => {
    expect(store().open).toBe(false);
    expect(store().customerId).toBeNull();
    expect(store().collapsed).toBe(false);
  });

  it('openFor で開く', () => {
    store().openFor(7);
    expect(store().open).toBe(true);
    expect(store().customerId).toBe(7);
    expect(store().collapsed).toBe(false);
  });

  it('畳んだ状態で同じ客を押すと「開く」になる（閉じない）', () => {
    store().openFor(7);
    store().toggleCollapsed();
    expect(store().collapsed).toBe(true);

    store().openFor(7);
    expect(store().open).toBe(true);
    expect(store().collapsed).toBe(false);
    expect(store().customerId).toBe(7);
  });

  it('別の客を押すと客が入れ替わる', () => {
    store().openFor(7);
    store().toggleCollapsed();
    store().openFor(9);
    expect(store().customerId).toBe(9);
    expect(store().open).toBe(true);
    expect(store().collapsed).toBe(false);
  });

  it('close で閉じる。畳んだ印も戻す', () => {
    store().openFor(7);
    store().toggleCollapsed();
    store().close();
    expect(store().open).toBe(false);
    expect(store().collapsed).toBe(false);
  });

  it('toggleCollapsed は開いていないときに勝手に開かない', () => {
    store().toggleCollapsed();
    expect(store().open).toBe(false);
  });
});

// 引き金（「N 回」札・候補行の ¥累計）が押されたときだけの作法。
// 「開けた釦がそのまま閉じる釦になる」が無いと、題字の × へ鼠標を運ぶ以外に消す道が無い
describe('引き金を押したとき（大王裁定 2026-09-18）', () => {
  it('同じ客をもう一度押すと閉じる', () => {
    store().toggleFor(7);
    expect(store().open).toBe(true);

    store().toggleFor(7);
    expect(store().open).toBe(false);
    expect(store().collapsed).toBe(false);
  });

  it('閉じたあともう一度押せば開き直す', () => {
    store().toggleFor(7);
    store().toggleFor(7);
    store().toggleFor(7);
    expect(store().open).toBe(true);
    expect(store().customerId).toBe(7);
  });

  // 小札は「畳んである」＝もう場所を譲っている。ここで閉じたら小札が消える道理が無い
  it('畳んである同じ客は広げる（閉じない）', () => {
    store().toggleFor(7);
    store().toggleCollapsed();
    store().toggleFor(7);
    expect(store().open).toBe(true);
    expect(store().collapsed).toBe(false);
  });

  it('別の客は入れ替えて開く（前の客を閉じるためではない）', () => {
    store().toggleFor(7);
    store().toggleFor(9);
    expect(store().open).toBe(true);
    expect(store().customerId).toBe(9);
    expect(store().collapsed).toBe(false);
  });

  it('閉じたら前の客の差し替えも捨てる', () => {
    store().toggleFor(7);
    store().noteCustomerUpdated(7, { name: '新しい名前' });
    store().toggleFor(7);
    expect(store().customerPatch).toBeNull();
  });

  // openFor は「出す」しか意味しない入口（小札・タブ合わせ）が使う。閉じてはいけない
  it('openFor は同じ客でも閉じない', () => {
    store().openFor(7);
    store().openFor(7);
    expect(store().open).toBe(true);
  });
});

describe('主档が更新されたときの見出し', () => {
  it('noteCustomerUpdated で名前や車号の差し替えを受け取る', () => {
    store().openFor(7);
    store().noteCustomerUpdated(7, { name: '新しい名前', plateNo: '1234' });
    expect(store().customerPatch).toEqual({ name: '新しい名前', plateNo: '1234' });
  });

  it('差し替えは重ねられる', () => {
    store().openFor(7);
    store().noteCustomerUpdated(7, { name: '新しい名前' });
    store().noteCustomerUpdated(7, { plateNo: '1234' });
    expect(store().customerPatch).toEqual({ name: '新しい名前', plateNo: '1234' });
  });

  it('客が変わったら前の客の差し替えは消える（他人の名前を出さない）', () => {
    store().openFor(7);
    store().noteCustomerUpdated(7, { name: '新しい名前' });
    store().openFor(9);
    expect(store().customerPatch).toBeNull();
  });

  it('同じ客を開き直しただけなら差し替えは残る', () => {
    store().openFor(7);
    store().noteCustomerUpdated(7, { name: '新しい名前' });
    store().toggleCollapsed();
    store().openFor(7);
    expect(store().customerPatch).toEqual({ name: '新しい名前' });
  });

  it('閉じたら差し替えも捨てる', () => {
    store().openFor(7);
    store().noteCustomerUpdated(7, { name: '新しい名前' });
    store().close();
    expect(store().customerPatch).toBeNull();
  });

  it('客が決まっていないときは何も憶えない', () => {
    store().noteCustomerUpdated(7, { name: '宛先の無い名前' });
    expect(store().customerPatch).toBeNull();
  });

  // 候補一覧では「掛かっていない客」も鉛筆で直せる。宛先を見ないと
  // A を直した値が B の見出しに乗る（実在の客の名前が別人の画面に出る）
  it('別の客の更新は取らない', () => {
    store().openFor(7);
    store().noteCustomerUpdated(8, { name: '別人の名前' });
    expect(store().customerPatch).toBeNull();
  });

  it('同じ客の更新だけ取る', () => {
    store().openFor(7);
    store().noteCustomerUpdated(7, { plateNo: '8887' });
    expect(store().customerPatch).toEqual({ plateNo: '8887' });
  });
});

describe('候補一覧が開いたら道を譲る（大王裁定 2026-09-16）', () => {
  // 実測: 1366 幅でパネルは候補一覧の右 177px を覆う（1440 でも 103px）。
  // そこには「¥累計／N 回」と hover で出る鉛筆・削除が居る＝<b>いま入力している人の手元</b>。
  it('開いているパネルは畳む（閉じない）', () => {
    store().openFor(7);
    store().yieldToSearch();
    expect(store().open).toBe(true);
    expect(store().collapsed).toBe(true);
    expect(store().customerId).toBe(7);
  });

  it('畳んであるものはそのまま', () => {
    store().openFor(7);
    store().toggleCollapsed();
    store().yieldToSearch();
    expect(store().collapsed).toBe(true);
  });

  // 閉じているのに畳んだ状態を作ると、次に開いたとき小札から始まる
  it('閉じているときは何も起こさない', () => {
    store().yieldToSearch();
    expect(store().open).toBe(false);
    expect(store().collapsed).toBe(false);
  });

  // 一覧が閉じても勝手には戻さない —— 戻すと「閉じた瞬間にまた覆う」になる
  it('自動では広げ直さない（広げるのは人の操作）', () => {
    store().openFor(7);
    store().yieldToSearch();
    expect(store().collapsed).toBe(true);
  });
});
