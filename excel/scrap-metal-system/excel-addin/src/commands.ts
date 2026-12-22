/**
 * タブのボタン・近道（ExecuteFunction）の受け口。面板の JS が読み込まれたらすぐ登録し、ブックの種類が判るまでの押下は預かる。
 * office.js は登録の無い命令を待たせずに捨てるので、判ってから登録すると、面板を起こした最初の一押しが消える（12-22 店の売鉄記録）。
 * どの押下も必ず completed（呼ばないと Excel がボタンを固める）。
 */
export const COMMANDS = ['openBig', 'fixSelected'] as const;
export type CommandName = (typeof COMMANDS)[number];
export type Handlers = Record<CommandName, () => Promise<unknown>>;
type Press = (event?: { completed?: () => void }) => void;

/** 種類が判るのをこれだけ待つ。過ぎたら理由を見せて放し、その押下は捨てる（後から勝手に動かさない） */
export const COMMAND_WAIT_MS = 10_000;

export function createCommands(onLate: () => Promise<unknown>) {
  let handlers: Handlers | undefined;
  let waiting: Array<{ name: CommandName; done: () => void }> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function run(fn: () => Promise<unknown>, dones: Array<() => void>) {
    try { await fn(); } catch { /* 理由は各処理が面板に出す */ }
    for (const done of dones) { try { done(); } catch { /* 次の押下は放す */ } }
  }
  function take() {
    clearTimeout(timer);
    timer = undefined;
    const w = waiting;
    waiting = [];
    return w;
  }
  const press = (name: CommandName): Press => (event) => {
    const done = () => event?.completed?.();
    if (handlers) { void run(handlers[name], [done]); return; }
    waiting.push({ name, done });
    timer ??= setTimeout(() => void run(onLate, take().map((w) => w.done)), COMMAND_WAIT_MS);
  };

  return {
    /** Office へ登録する（何度呼んでもよい） */
    register(O: any, g: any) {
      for (const name of COMMANDS) {
        const f = press(name);
        g[name] = f; // 共有ランタイムの無い Excel は名前で探す
        try { O?.actions?.associate?.(name, f); } catch { /* 古い Excel */ }
      }
    },
    /** ブックの種類が判った。預かった押下は同じ処理につき 1 回だけ（画面を出し終えてから） */
    ready(h: Handlers) {
      handlers = h;
      const byFn = new Map<() => Promise<unknown>, Array<() => void>>();
      for (const w of take()) byFn.set(h[w.name], [...(byFn.get(h[w.name]) ?? []), w.done]);
      if (byFn.size) setTimeout(() => { for (const [fn, dones] of byFn) void run(fn, dones); }, 0);
    },
  };
}
