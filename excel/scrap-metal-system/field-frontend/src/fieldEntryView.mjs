// 外場の平板の入場の画面の判断（D 草稿 v1・大王 2026-10-20 点頭 ⑤〜⑩）。画面は FieldEntryScreens.jsx が並べるだけ。
// 主前端 frontend/src/field/fieldPairing.ts の入場の部分（#982）と同じ読み方。
//
// 画面（view.kind）:
//   code        ⑥ 6 桁（notice: 'ended' ＝ 班次が閉じた・外された）
//   unregistered ⑤ 「この端末は登録されていません」
//   entering    鍵で入っている最中（retrying＝網で落ちた・10 秒ごとにやり直す）
//   waiting     営業開始を待つ（10 秒ごとに聞き直す）
//   choose      ⑦ 登録する／今日だけ
//   name        ⑧ 名前
//   registered  ⑨ 登録しました（6 秒・「つづける」）
//   joined      つながった（作業の画面）

/** 待っている間・網で落ちたときに聞き直す間隔 */
export const ENTRY_POLL_MS = 10_000;
/** ⑨「登録しました」を見せる時間（注意書きを読める長さ・「つづける」で先へ） */
export const REGISTERED_SHOW_MS = 6_000;
/** 後端 RegisteredTerminalService.NAME_MAX */
export const ENTRY_NAME_MAX = 32;
/** ⑧ の名前の候補（草稿のまま） */
export const ENTRY_NAME_CHIPS = Object.freeze(['外場 DT3', '外場 予備']);

/** 後端 normalizeName と同じ（前後の空白を落とし、続く空白を 1 つに） */
export function normalizeEntryName(raw) {
  return String(raw ?? '').trim().replace(/\s+/g, ' ');
}

export function canSubmitEntryName(raw) {
  const n = normalizeEntryName(raw);
  return n.length > 0 && n.length <= ENTRY_NAME_MAX;
}

/** 開いた最初の画面: 鍵のある固定端末は鍵で入る、鍵が無ければ ⑤ */
export function initialEntryView(hasKey) {
  return hasKey ? { kind: 'entering', retrying: false } : { kind: 'unregistered' };
}

/**
 * 入場の返事 → 次の画面。
 * req: {via:'key'} | {via:'code',code} | {via:'enroll',code,choice,name}
 * upgrade＝つながったまま「この端末を登録する」（⑩）: 今日だけのコード・班次のコードでは登録にならないので ⑥ へ戻して言う
 */
export function viewAfterEntry(outcome, req, { upgrade = false } = {}) {
  const code = req.via === 'key' ? '' : req.code;
  const nameView = (choice, notice) => ({ kind: 'name', code, choice, notice });
  switch (outcome.kind) {
    case 'joined':
      if (outcome.registered) return { kind: 'registered', name: outcome.registered, then: 'joined' };
      return upgrade ? { kind: 'code', notice: 'todayOnly' } : { kind: 'joined' };
    case 'waiting': {
      if (outcome.registered) return { kind: 'registered', name: outcome.registered, then: { waitingName: outcome.name } };
      const retry = req.via === 'enroll' && req.choice === 'TODAY' ? { kind: 'today', code: req.code, name: req.name } : { kind: 'key' };
      return { kind: 'waiting', name: retry.kind === 'today' ? retry.name : outcome.name, retry };
    }
    // 今日だけのコードは「登録する」を出さない（押しても断られるだけ）—— そのまま名前へ。⑩ では登録にならないと言う
    case 'choose':
      if (outcome.codeKind === 'TODAY') return upgrade ? { kind: 'code', notice: 'todayOnly' } : nameView('TODAY', null);
      return { kind: 'choose', code };
    case 'notRegistered': return { kind: 'unregistered' };
    case 'retry': return { kind: 'entering', retrying: true };
    case 'nameTaken': return nameView(req.via === 'enroll' ? req.choice : 'REGISTER', 'taken');
    case 'nameInvalid': return nameView(req.via === 'enroll' ? req.choice : 'REGISTER', 'invalid');
    case 'todayOnlyCode': return upgrade ? { kind: 'code', notice: 'todayOnly' } : nameView('TODAY', 'todayOnly');
    // 待っている間に今日だけのコードが切れた（10 分）・使われた → 6 桁から
    case 'bad': return { kind: 'code', notice: 'bad' };
    case 'locked': return { kind: 'code', notice: 'locked' };
    default: return { kind: 'code', notice: 'unknown' };
  }
}

/** ⑨ の後 */
export function viewAfterRegistered(view) {
  if (view.kind !== 'registered') return view;
  return view.then === 'joined' ? { kind: 'joined' } : { kind: 'waiting', name: view.then.waitingName, retry: { kind: 'key' } };
}

/** 聞き直しの時計を回す画面か（待ち・網で落ちた鍵の入場） */
export function entryPolls(view) {
  return view.kind === 'waiting' || (view.kind === 'entering' && view.retrying);
}

/** 6 桁の鍵盤（⑥）を出す画面か。それ以外の入場の画面は鍵盤を出さない */
export function showsCodePad(view) {
  return view.kind === 'code';
}
