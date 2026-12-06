import { ENTRY_POLL_MS, REGISTERED_SHOW_MS, entryPolls, initialEntryView, normalizeEntryName, canSubmitEntryName, viewAfterEntry, viewAfterRegistered } from './fieldEntryView.mjs';

// 外場の平板の入場の流れ（D 草稿 v1・大王 2026-10-20 点頭 ⑤〜⑩）。React の外の小さな状態機械（画面は購読して並べるだけ）。
//
// state: { view, busy, upgrade }
//   view    いまの入場の画面（fieldEntryView）。null＝開いた直後で、本機の保存から戻している最中（まだ何も決めない）
//   upgrade ⑩ つながったまま「この端末を登録する」の画面（null＝閉じている）。作業の画面は下に残す（入力中の車番・明細は消さない）
//
// session（fieldPairingSession）の公開状態だけを見る:
//   paired              → joined（⑨ を見せている間はそのまま）
//   idle（最初・外した後） → 鍵があれば鍵で入る／無ければ ⑤。手で外した後は ⑥（鍵があれば「登録した端末としてもう一度つなぐ」）
//   error 資格の確かめが落ちた → 後端が 401（班次が閉じた・外された）と答えたときだけ外して入り直す。網が落ちただけなら今までの回復の画面
const failure = code => Object.assign(new Error(code), { code });
// 今までの面板が引き受ける session の失敗（回復・外せたか不明・送ったコードの結果不明）。それ以外の失敗（保存が読めない等）で
// 開いた直後に止まったら、入場の最初の画面を出す（「つないでいます…」のまま止めない・営業を止めない）
const PANEL_ERRORS = Object.freeze(['FIELD_QUALIFICATION_FAILED', 'FIELD_LEAVE_FAILED', 'FIELD_PAIRING_UNKNOWN']);

export function createFieldEntryFlow({ entry, session, timers = globalThis }) {
  let state = Object.freeze({ view: null, busy: false, upgrade: null });
  const listeners = new Set();
  const set = next => {
    state = Object.freeze({ ...state, ...next });
    sync();
    for (const l of [...listeners]) { try { l(); } catch { /* 画面の失敗で流れを止めない */ } }
  };
  let unsubscribe = null, pollId = null, registeredId = null, flight = false, stopped = false;
  let recovering = false, lastStatus = null, lastError = '';

  // ── 時計（聞き直し・⑨ の 6 秒）──
  function sync() {
    const polls = entryPolls(state.view ?? { kind: 'none' });
    if (polls && pollId === null) pollId = timers.setInterval(poll, ENTRY_POLL_MS);
    if (!polls && pollId !== null) { timers.clearInterval(pollId); pollId = null; }
    const shown = state.upgrade?.view?.kind === 'registered' ? 'upgrade' : state.view?.kind === 'registered' ? 'main' : null;
    if (shown && registeredId === null) registeredId = timers.setTimeout(() => { registeredId = null; next(); }, REGISTERED_SHOW_MS);
    if (!shown && registeredId !== null) { timers.clearTimeout(registeredId); registeredId = null; }
  }
  function poll() {
    const v = state.view;
    if (!v || !entryPolls(v)) return;
    if (v.kind === 'waiting' && v.retry.kind === 'today') {
      const { code, name } = v.retry;
      void run({ via: 'enroll', code, choice: 'TODAY', name }, () => entry.enroll(code, 'TODAY', name), { quiet: true });
    } else void run({ via: 'key' }, () => entry.enterWithKey(), { quiet: true });
  }

  /** 入場の口へ送って画面を進める。quiet＝聞き直し（網で落ちても今の画面のまま・busy を出さない） */
  async function run(req, call, { quiet = false, upgrade = false } = {}) {
    if (flight || stopped) return null;
    flight = true;
    if (!quiet) set(upgrade ? { upgrade: { ...state.upgrade, busy: true } } : { busy: true });
    let out;
    try { out = await call(); } catch { out = req.via === 'key' ? { kind: 'retry' } : { kind: 'unknown' }; }
    flight = false;
    if (stopped) return null;
    if (quiet && out.kind === 'retry') return null;
    const next = viewAfterEntry(out, req, { upgrade });
    if (upgrade) {
      if (!state.upgrade) return next; // 待っている間に閉じた
      set({ upgrade: next.kind === 'joined' ? null : { view: next, busy: false } });
    } else set({ view: next, busy: false });
    return next;
  }
  // 網で落ちたら retrying（10 秒ごとに聞き直す）。最初の 1 回は quiet にしない（quiet だと retry で時計が回らない）
  const enterWithKey = () => { set({ view: { kind: 'entering', retrying: false } }); void run({ via: 'key' }, () => entry.enterWithKey()); };
  /** 班次が閉じた・外されたと分かって外し終えた: 鍵があれば鍵で入り直す、無ければ ⑥ に「班が終わったか…」 */
  function afterEnded() {
    if (entry.hasKey()) enterWithKey(); else set({ view: { kind: 'code', notice: 'ended' } });
  }
  /** 資格が 401 かを確かめて外す。その間の session の動き（leaving → idle）では画面を変えない */
  async function recover(options) {
    recovering = true;
    let done = false;
    try { done = await entry.recoverEnded(options); } catch { done = false; }
    recovering = false;
    if (stopped) return false;
    if (done) afterEnded(); else onSession();
    return done;
  }

  // ── session を見る ──
  function onSession() {
    const s = session.getSnapshot();
    const prev = lastStatus, prevError = lastError; lastStatus = s.status; lastError = s.error;
    if (s.status === 'paired') {
      if (state.view?.kind !== 'registered' && state.view?.kind !== 'joined') set({ view: { kind: 'joined' } });
      return;
    }
    if (state.upgrade) set({ upgrade: null });
    if (recovering) return;
    // 資格の確かめが落ちた「その時」に 1 回だけ（「結果を確認」でもう一度落ちたらまた確かめる）
    if (s.status === 'error' && s.error === 'FIELD_QUALIFICATION_FAILED' && !(prev === 'error' && prevError === s.error)) {
      void recover({ fromRestore: true });
      return;
    }
    // 入場の最中（admit の invalidate など）・入場の画面にいる間は session の idle で画面を変えない
    const v = state.view;
    if (flight) return;
    if (v === null && (s.status === 'idle' || (s.status === 'error' && !PANEL_ERRORS.includes(s.error)))) {
      const first = initialEntryView(entry.hasKey());
      if (first.kind === 'entering') enterWithKey(); else set({ view: first });
      return;
    }
    if (s.status !== 'idle') return;
    // 手で外した（この接続を終了）・接続をやめた → ⑥。鍵で自動では入り直さない（押せば入れる）
    if (v.kind === 'joined' && prev !== 'idle') set({ view: { kind: 'code', notice: null } });
  }

  // ── 画面からの操作 ──
  /** ⑥ の「接続」。FieldPairing へは常に {status:'entry'} を返し、結果は flow の画面・お知らせで出す */
  async function submitCode(code) {
    const upgrade = !!state.upgrade;
    const next = await run({ via: 'code', code }, () => entry.code(code), { upgrade, quiet: false });
    if (next === null) throw failure('FIELD_OPERATION_BUSY');
    return { status: 'entry' };
  }
  function current() { return state.upgrade ? state.upgrade.view : state.view; }
  function put(view) { if (state.upgrade) set({ upgrade: { view, busy: false } }); else set({ view }); }
  function choose(choice) {
    const v = current();
    if (v?.kind !== 'choose') return;
    put({ kind: 'name', code: v.code, choice, notice: null });
  }
  function submitName(raw) {
    const v = current();
    if (v?.kind !== 'name' || !canSubmitEntryName(raw)) return;
    const name = normalizeEntryName(raw), { code, choice } = v;
    void run({ via: 'enroll', code, choice, name }, () => entry.enroll(code, choice, name), { upgrade: !!state.upgrade });
  }
  function next() {
    if (state.upgrade) { if (state.upgrade.view.kind === 'registered') set({ upgrade: null }); return; }
    if (state.view?.kind === 'registered') set({ view: viewAfterRegistered(state.view) });
  }
  function back() {
    if (state.upgrade) { set({ upgrade: state.upgrade.view.kind === 'code' ? null : { view: { kind: 'code', notice: null }, busy: false } }); return; }
    if (['choose', 'name'].includes(state.view?.kind)) set({ view: { kind: 'code', notice: null } });
  }
  function toCode() { if (state.view?.kind === 'unregistered') set({ view: { kind: 'code', notice: null } }); }
  function reconnect() { if (entry.hasKey() && state.view?.kind === 'code' && !flight) enterWithKey(); }
  /** ⑩ 今日だけでつながっている端末（鍵なし）だけ */
  const canUpgrade = () => session.getSnapshot().status === 'paired' && !entry.hasKey();
  function openUpgrade() { if (canUpgrade() && !state.upgrade) set({ upgrade: { view: { kind: 'code', notice: null }, busy: false } }); }
  /** 作業中に一覧が後端へ届かなくなった: 資格が 401（班次が閉じた・外された）なら外して入り直す。網が落ちただけなら何もしない */
  async function checkEnded() {
    if (recovering || session.getSnapshot().status !== 'paired') return false;
    return recover({});
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    start() {
      stopped = false;
      unsubscribe = session.subscribe(onSession);
      onSession();
      return () => this.stop();
    },
    stop() {
      stopped = true; unsubscribe?.(); unsubscribe = null;
      if (pollId !== null) { timers.clearInterval(pollId); pollId = null; }
      if (registeredId !== null) { timers.clearTimeout(registeredId); registeredId = null; }
    },
    submitCode, choose, submitName, next, back, toCode, reconnect, canUpgrade, openUpgrade, checkEnded,
  };
}
