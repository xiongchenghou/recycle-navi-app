// @vitest-environment jsdom
//
// このファイルだけ jsdom で走らせる（ConfirmDialog.render.test.tsx と同じ理由）。
// PinGate の判定は「描画されるか否か」そのものが仕様なので、純関数テストでは代替できない。
//
// ⚠️ このテストが守る性質は「隠す」ではなく「作らない」。モーダルで覆うだけでは
// 下の画面が API を叩いてデータを描画してしまい、DevTools やスクリーンショットから
// 読める。詳しくは PinGate.tsx のコメントを参照。
//
// V51: 免除（一度通せば N 時間は聞かない）を廃止したので、ここで守る性質が変わった。
// 「通った」はメモリだけに在り、①別の受保護画面へ移る ②再 mount ③無操作 で消える。

import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import PinGate from './PinGate';
import { useAuthStore } from '../stores/useAuthStore';
import { usePinPolicyStore } from '../stores/usePinPolicyStore';

// vitest の jsdom 環境では localStorage が生えていないことがある
// （CustomerSearchDropdown.render.test.tsx と同じ理由・同じ最小実装）。
beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
      },
    });
  }
});

const Child = () => <div data-testid="protected-content">秘密</div>;

// 「/set-pin へ送る」の実際の遷移先を目視ではなく機械で確かめるための地点計。
// これが無いと children が出ていないことしか言えず、「本当に遷移したか」と
// 「PIN プロンプトが出ているだけ」を見分けられない。
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

// ⚠️ PinGate の<b>外側</b>に置く。中に置くと関所に阻まれて描画されず、
// 「別の受保護画面へ移る」という操作自体ができない。
function Mover() {
  const navigate = useNavigate();
  return (
    <>
      <button data-testid="go-ledger" onClick={() => navigate('/ledger')}>ledger</button>
      <button data-testid="go-newslip" onClick={() => navigate('/new-slip')}>newslip</button>
      <button data-testid="go-cash" onClick={() => navigate('/cash')}>cash</button>
      <button data-testid="go-root" onClick={() => navigate('/')}>root</button>
    </>
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PinGate><Child /></PinGate>
      <LocationProbe />
      <Mover />
    </MemoryRouter>
  );
}

const seen = () => screen.queryByTestId('protected-content') !== null;

/**
 * ⚠️ <b>`Object.keys(localStorage)` を使わないこと。</b>
 * 上の最小実装（本物の Storage ではなく素のオブジェクト）では、それが返すのは
 * `getItem` / `setItem` … という<b>メソッド名</b>で、保存された鍵は 1 つも出て来ない。
 * つまり「pin を含む鍵は無い」という断言が<b>常に真</b>になり、免除の書き戻しが
 * 復活しても赤くならない（変異テストで実際に素通りした）。
 * `length` と `key(i)` は実装してあるので、そちらで数える。
 */
function storageKeys(): string[] {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k !== null) out.push(k);
  }
  return out;
}

beforeEach(() => {
  useAuthStore.setState({ hasPin: true, pinExpired: false, operatorId: 7 });
  // 方針の取得はこのテストの主題ではないので固定する（loaded=true で load() が空振り）
  usePinPolicyStore.setState({
    loaded: true,
    loading: false,
    policy: { protectedPaths: ['/cash', '/ledger'], idleLockSeconds: 180, pinMaxAgeDays: 10, pausedUntil: null, pausedBy: null },
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

describe('PinGate — 守らない画面', () => {
  it('保護対象でなければそのまま描画する', () => {
    renderAt('/new-slip');
    expect(seen()).toBe(true);
  });
});

describe('PinGate — 実時間の関所（V51 の核心）', () => {
  it('🔴 受保護画面は「毎回」聞く。免除は残らない', () => {
    renderAt('/cash');
    expect(seen()).toBe(false);
  });

  it('🔴 未検証のとき children を描画しない（覆うだけにしない）', () => {
    renderAt('/ledger');
    // モーダルは出るが、下の中身は DOM に存在してはいけない
    expect(screen.queryByTestId('protected-content')).toBeNull();
  });

  it('🔴 PIN を通した「あと」も localStorage に何も書かない（V49 の免除キーが復活していない）', () => {
    // ⚠️ 変異テストで判明: 通す前だけ見ても意味が無い（そもそもまだ何も起きていない）。
    // 免除の書き込みが復活するとしたら onSuccess の中なので、通した後を見る。
    renderAt('/cash');
    expect(storageKeys()).toEqual([]);

    act(() => { screen.getByTestId('fake-pin-ok').click(); });
    expect(seen()).toBe(true);   // 通ったことの確認（恒真テストにしない）

    expect(storageKeys()).toEqual([]);
  });

  it('🔴 再 mount すると鍵は閉じている（再読み込み＝また聞く）', () => {
    const { unmount } = renderAt('/cash');
    expect(seen()).toBe(false);
    unmount();
    renderAt('/cash');
    expect(seen()).toBe(false);
  });
});

describe('PinGate — PIN 未設定・期限切れ', () => {
  it('PIN 未設定なら /set-pin へ送る（ADMIN も例外にしない）', () => {
    useAuthStore.setState({ hasPin: false, role: 'ADMIN' });
    renderAt('/new-slip');
    expect(screen.getByTestId('location-probe').textContent).toBe('/set-pin');
    expect(seen()).toBe(false);
  });

  it('🔴 期限切れなら、保護対象でない画面でも PIN 設定画面へ送る', () => {
    useAuthStore.setState({ pinExpired: true });
    renderAt('/new-slip');
    expect(screen.getByTestId('location-probe').textContent).toBe('/settings/pin');
  });

  it('⚠️ PIN 設定画面自身へは送り返さない（無限ループにしない）', () => {
    useAuthStore.setState({ pinExpired: true });
    renderAt('/settings/pin');
    expect(seen()).toBe(true);
  });
});

describe('PinGate — 方針で守る対象が決まる', () => {
  it('方針に無い画面は素通し', () => {
    usePinPolicyStore.setState({
      loaded: true, loading: false,
      policy: { protectedPaths: ['/payables'], idleLockSeconds: 180, pinMaxAgeDays: 10, pausedUntil: null, pausedBy: null },
    });
    renderAt('/cash');
    expect(seen()).toBe(true);
  });

  it('🔴 方針が空でも PIN 方針の設定画面だけは守る（保護を切りに来られない）', () => {
    usePinPolicyStore.setState({
      loaded: true, loading: false,
      policy: { protectedPaths: [], idleLockSeconds: 180, pinMaxAgeDays: 10, pausedUntil: null, pausedBy: null },
    });
    renderAt('/settings/pin-policy');
    expect(seen()).toBe(false);
  });

  it('大文字の URL でも守る（React Router は大小を区別しない）', () => {
    renderAt('/CASH');
    expect(seen()).toBe(false);
  });
});

/**
 * 無操作の自動施錠（大王裁定: 既定 3 分）。
 *
 * <p>これが無いと「PIN を入れたあと席を離れる」で保護が事実上消える —— 大王が
 * 挙げた「悪い人がこのパソコンを触る」場面そのもの。ここを守るテストが無いまま
 * 実装だけ在るのは「作ったつもり」なので、必ず時計を進めて赤を確かめる。</p>
 *
 * ⚠️ PIN 入力を通す代わりに、モーダルの onSuccess 相当を直接起こせないので、
 * PinPromptModal を差し替えて「通った」を作る。判定したいのは
 * 「通ったあと時間が経つと閉まるか」であって、PIN 照合そのものではない。
 */
// デモか否かの答えは本番と同じ「デモではない」に固定する（ここは本番の関所の振る舞いを守るテスト。
// 素の hook だと fetch の答え待ち＝'wait' の間は何も描かず、/set-pin への遷移が遅れる）。
vi.mock('../hooks/useDemoMode', () => ({ useDemoModeKnown: () => false, useDemoMode: () => false }));

vi.mock('./PinPromptModal', () => ({
  default: ({ onSuccess, onCancel }: { onSuccess: () => void; onCancel: () => void }) => (
    <>
      <button data-testid="fake-pin-ok" onClick={onSuccess}>PIN を入力</button>
      <button data-testid="fake-pin-cancel" onClick={onCancel}>入力せずに戻る</button>
    </>
  ),
}));

describe('PinGate — 無操作で施錠し直す', () => {
  const unlock = () => act(() => { screen.getByTestId('fake-pin-ok').click(); });

  it('PIN を通すと中身が出る（前提の確認）', () => {
    renderAt('/cash');
    expect(seen()).toBe(false);
    unlock();
    expect(seen()).toBe(true);
  });

  it('🔴 無操作が既定の3分を超えると閉まる', () => {
    vi.useFakeTimers();
    renderAt('/cash');
    unlock();
    expect(seen()).toBe(true);

    act(() => { vi.advanceTimersByTime(180_000 + 1000); });
    expect(seen()).toBe(false);
  });

  it('3分に満たなければ開いたまま（すぐ閉じない対照）', () => {
    vi.useFakeTimers();
    renderAt('/cash');
    unlock();

    act(() => { vi.advanceTimersByTime(179_000); });
    expect(seen()).toBe(true);
  });

  it('🔴 操作があれば数え直す（作業中に閉められない）', () => {
    vi.useFakeTimers();
    renderAt('/cash');
    unlock();

    act(() => { vi.advanceTimersByTime(170_000); });
    act(() => { fireEvent.keyDown(window, { key: 'a' }); });   // ここで数え直し
    act(() => { vi.advanceTimersByTime(170_000); });           // 通算 340 秒だが無操作は 170 秒
    expect(seen()).toBe(true);

    act(() => { vi.advanceTimersByTime(20_000); });            // 無操作 190 秒 → 閉まる
    expect(seen()).toBe(false);
  });

  it('🔴 施錠の秒数は方針から来る（180 に焼き付いていない）', () => {
    usePinPolicyStore.setState({
      loaded: true, loading: false,
      policy: { protectedPaths: ['/cash'], idleLockSeconds: 30, pinMaxAgeDays: 10, pausedUntil: null, pausedBy: null },
    });
    vi.useFakeTimers();
    renderAt('/cash');
    unlock();

    act(() => { vi.advanceTimersByTime(31_000); });
    expect(seen()).toBe(false);
  });
});

/**
 * 🔴 大王裁定の核心:「无论何时，只要点击我设置的相关页面，都需要输入 pin」。
 *
 * <p>⚠️ この describe は<b>変異テストで穴が見つかって後から足した</b>。
 * 「通った状態」を持つ条件を `unlockedPath !== null` に緩める変異（＝1画面通せば
 * 全受保護画面が素通しになる＝V49 の免除が別の形で復活する）が、
 * 元のテスト群では<b>1 つも赤くならなかった</b>。
 * 単一画面の出入りしか見ていなかったため。画面をまたぐ動きを実際にやらないと守れない。</p>
 */
describe('PinGate — 画面をまたぐと必ず聞き直す', () => {
  const unlock = () => act(() => { screen.getByTestId('fake-pin-ok').click(); });
  const go = (id: string) => act(() => { screen.getByTestId(id).click(); });

  it('🔴 /cash を通しても、/ledger では改めて聞く', () => {
    renderAt('/cash');
    unlock();
    expect(seen()).toBe(true);

    go('go-ledger');
    expect(screen.getByTestId('location-probe').textContent).toBe('/ledger');
    expect(seen()).toBe(false);            // ← 変異1 を殺すのはこの行
  });

  it('🔴 保護外の画面を経由して戻ってきても、また聞く', () => {
    renderAt('/cash');
    unlock();
    go('go-newslip');
    expect(seen()).toBe(true);             // /new-slip は保護対象外なので出る

    go('go-cash');
    expect(seen()).toBe(false);            // 戻ってきたら閉まっている
  });

  it('同じ画面に留まっている間は聞き直さない（過剰に閉めない対照）', () => {
    renderAt('/cash');
    unlock();
    expect(seen()).toBe(true);
    expect(seen()).toBe(true);
  });
});

/**
 * 🔴 <b>本番で実際に破れていた穴。</b>
 *
 * <p>最初の実装は `visibilitychange` で<b>数え直し</b>ていた。裏に回った瞬間にも
 * このイベントは起きるので、「席を離れて別のアプリへ切り替えた」＝守りたい場面そのもので
 * タイマーがリセットされ、<b>本番で 205 秒経っても施錠されなかった</b>
 * （現金画面の中身も出たままだった）。裏に回ったタブの setTimeout が
 * ブラウザに絞られることも重なる。</p>
 *
 * <p>正しい振る舞いは「見えなくなったら待たずに施錠」。ここで固定する。</p>
 */
describe('PinGate — タブが見えなくなったら即施錠', () => {
  const unlock = () => act(() => { screen.getByTestId('fake-pin-ok').click(); });
  const setHidden = (v: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };

  afterEach(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });

  it('🔴 裏に回ったら、施錠までの時間を待たずにその場で閉まる', () => {
    vi.useFakeTimers();
    renderAt('/cash');
    unlock();
    expect(seen()).toBe(true);

    setHidden(true);                       // 別アプリへ切り替えた
    expect(seen()).toBe(false);            // ← 1 秒も進めていない
  });

  it('⚠️ 裏に回った瞬間にタイマーを数え直していない（それが本番で破れた形）', () => {
    vi.useFakeTimers();
    renderAt('/cash');
    unlock();

    act(() => { vi.advanceTimersByTime(170_000); });
    setHidden(true);
    setHidden(false);                      // 戻ってきた
    // 数え直していれば、ここから更に 180 秒開いたままになるはず。閉まっているのが正解
    expect(seen()).toBe(false);
  });

  it('表に居るあいだは、施錠までの時間まで開いたまま（過剰に閉めない対照）', () => {
    vi.useFakeTimers();
    renderAt('/cash');
    unlock();
    setHidden(false);                      // 表のままの visibilitychange
    act(() => { vi.advanceTimersByTime(179_000); });
    expect(seen()).toBe(true);
  });
});

/**
 * 🔴 <b>閉じられること。</b>（大王 2026-08-22）
 * 「假设我不想输入密码想返回上一个页面呢，怎么连个返回或关闭按钮都没有呢…
 *   哪怕是忘了密码，大不了我关掉不进入这些需要输入 pin 码的页面就得了呗」
 *
 * <p>以前の出口は「PIN を再設定する」か「ログアウトする」の 2 つだけで、
 * <b>間違って現金画面に入っただけで自分を丸ごとログアウトさせるしかなかった</b>。</p>
 */
describe('PinGate — PIN を入れずに閉じられる', () => {
  const cancel = () => act(() => { screen.getByTestId('fake-pin-cancel').click(); });
  const go = (id: string) => act(() => { screen.getByTestId(id).click(); });
  const at = () => screen.getByTestId('location-probe').textContent;

  it('🔴 直前に開けていた画面へ戻る（そこが「上一个页面」）', () => {
    // ⚠️ 出発点は<b>fallback と違う画面</b>にすること。最初 '/new-slip' から始めていたが、
    // そこは safeExitPath の第一候補（CTA）でもあるので、「覚えて戻る」実装と
    // 「毎回 fallback へ送る」実装が<b>同じ結果になり、変異が素通りした</b>。
    // '/history' は保護対象外だが fallback ではないので、二つを区別できる。
    renderAt('/history');
    expect(seen()).toBe(true);
    go('go-cash');                    // 現金へ行ってしまった
    expect(seen()).toBe(false);

    cancel();
    expect(at()).toBe('/history');    // ← 覚えていないと '/new-slip' へ飛ぶ
    expect(seen()).toBe(true);
  });

  it('🔴 開けていた画面が無いとき（ログイン直後にいきなり関所）でも閉じられる', () => {
    // 本番の ADMIN はこの形（着地先 /dashboard が保護対象なので、開けた画面を一度も持たない）
    renderAt('/cash');
    expect(seen()).toBe(false);

    cancel();
    expect(at()).not.toBe('/cash');   // 関所に留まらない
    expect(seen()).toBe(true);        // 行った先はちゃんと開ける
  });

  it('🔴 閉じた先がまた保護対象、にならない（押しても閉じられない状態を作らない）', () => {
    usePinPolicyStore.setState({
      loaded: true, loading: false,
      // 伝票入力まで保護しても、閉じる先は開けるものが選ばれる
      policy: { protectedPaths: ['/cash', '/ledger', '/dashboard', '/new-slip'],
                idleLockSeconds: 180, pinMaxAgeDays: 10, pausedUntil: null, pausedBy: null },
    });
    renderAt('/dashboard');
    expect(seen()).toBe(false);       // まず関所に居ることの確認（恒真テストにしない）
    cancel();
    expect(seen()).toBe(true);
  });

  it('🔴 「/」を「開けていた画面」として覚えない（転送器なので関所に帰ってくる）', () => {
    // 本番実測でこれに嵌った: ログイン直後は navigate('/') を通るので、その一瞬 PinGate は
    // `/` に居る。`/` は保護対象ではないので素通しの条件は満たすが、閉じたときにそこへ帰すと
    // RoleLanding が ADMIN を /dashboard（保護対象）へ送り返し、関所に戻ってくる。
    // 「閉じるボタンを押しても何も起きない」に見えた。
    renderAt('/history');
    go('go-root');                    // 転送器を踏む
    go('go-cash');
    expect(seen()).toBe(false);

    cancel();
    expect(at()).not.toBe('/');       // ← 「/」へ帰さない
    expect(seen()).toBe(true);
  });

  it('閉じても PIN は通っていない（閉じる＝諦める であって素通りではない）', () => {
    renderAt('/new-slip');
    go('go-cash');
    cancel();
    go('go-cash');                    // もう一度入ろうとすると
    expect(seen()).toBe(false);       // やはり聞かれる
  });
});

/**
 * 関所の一時停止（V52・大王「如果有一个全局设置可以一键停止 Pin 码验证的话」）。
 *
 * <p>🔴 守るべき性質は 2 つ:
 * ①停止中は守る画面も素通しになる（そうでないと止めた意味が無い）
 * ②<b>停止中でも方針画面だけは必ず聞く</b>（そこが停止スイッチの置き場所だから。
 *   停止中に誰でも入れると「もっと長く止める」を押せて、期限つきにした意味が消える）</p>
 */
describe('PinGate — 一時停止', () => {
  const pausedPolicy = (untilMinutes: number) => ({
    loaded: true, loading: false,
    policy: {
      protectedPaths: ['/cash', '/ledger'], idleLockSeconds: 180, pinMaxAgeDays: 10,
      pausedUntil: new Date(Date.now() + untilMinutes * 60000).toISOString(),
      pausedBy: 'makoto',
    },
  });

  it('🔴 停止中は守る画面も PIN 無しで開く', () => {
    usePinPolicyStore.setState(pausedPolicy(60));
    renderAt('/cash');
    expect(seen()).toBe(true);
  });

  it('🔴 停止中でも「PIN の方針」画面だけは聞く（スイッチの置き場所だから）', () => {
    usePinPolicyStore.setState(pausedPolicy(60));
    renderAt('/settings/pin-policy');
    expect(seen()).toBe(false);
  });

  it('🔴 期限が過ぎていれば、誰も触らなくても守りが戻る', () => {
    usePinPolicyStore.setState(pausedPolicy(-1));
    renderAt('/cash');
    expect(seen()).toBe(false);
  });

  it('🔴 停止中は PIN 未設定でも設定画面へ飛ばさない（検証の足止めをしない）', () => {
    useAuthStore.setState({ hasPin: false });
    usePinPolicyStore.setState(pausedPolicy(60));
    renderAt('/new-slip');
    expect(screen.getByTestId('location-probe').textContent).toBe('/new-slip');
    expect(seen()).toBe(true);
  });

  it('停止していなければ PIN 未設定は今まで通り設定画面へ', () => {
    useAuthStore.setState({ hasPin: false });
    renderAt('/new-slip');
    expect(screen.getByTestId('location-probe').textContent).toBe('/set-pin');
  });

  it('🔴 停止中は期限切れでも変更画面へ飛ばさない', () => {
    useAuthStore.setState({ pinExpired: true });
    usePinPolicyStore.setState(pausedPolicy(60));
    renderAt('/new-slip');
    expect(screen.getByTestId('location-probe').textContent).toBe('/new-slip');
  });
});

/**
 * 🔴 実機で踏んだ欠陥の回帰。
 *
 * <p>store の `load()` は一度成功すると `loaded` を立てて以後は空振りする。
 * PinGate が force 無しで呼んでいたため、<b>方針がこのタブで二度と更新されなかった</b>。
 * 症状: 一時停止の期限が過ぎてサーバは `paused=false` を返しているのに、
 * タブは停止中の方針を握り続け、<b>保護が自動復帰しない</b>。</p>
 */
describe('PinGate — 方針は画面が変わるたびに取り直す', () => {
  it('🔴 load を force で呼ぶ（loaded 済みでも空振りさせない）', () => {
    const loadSpy = vi.fn(async () => {});
    usePinPolicyStore.setState({
      loaded: true, loading: false, load: loadSpy,
      policy: { protectedPaths: ['/cash'], idleLockSeconds: 180, pinMaxAgeDays: 10,
                pausedUntil: null, pausedBy: null },
    });

    renderAt('/cash');

    expect(loadSpy).toHaveBeenCalled();
    // ⚠️ 引数まで見る。呼ばれていること自体は force 無しでも成立するので、
    //    それだけだと「二度と更新されない」欠陥を素通りさせる。
    expect(loadSpy).toHaveBeenCalledWith(true);
  });

  it('画面を移るたびに取り直す（1回きりにしない）', () => {
    const loadSpy = vi.fn(async () => {});
    usePinPolicyStore.setState({
      loaded: true, loading: false, load: loadSpy,
      policy: { protectedPaths: ['/cash'], idleLockSeconds: 180, pinMaxAgeDays: 10,
                pausedUntil: null, pausedBy: null },
    });

    renderAt('/history');
    const first = loadSpy.mock.calls.length;
    act(() => { screen.getByTestId('go-cash').click(); });

    expect(loadSpy.mock.calls.length).toBeGreaterThan(first);
  });
});
