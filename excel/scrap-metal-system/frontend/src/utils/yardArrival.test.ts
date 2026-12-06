import { describe, expect, it } from 'vitest';
import type { YardArrival } from '../api/yardArrivals';
import {
  arrivalsNotOpen, cameraMarkOf, cameraMarkState, clockOf, forgetDismissed, MAX_YARD_CARDS, minutesSince, nextYardSeatKey, plateKey, plateWriteOf, prefillFor, prefillView,
  prefillHint, pruneDismissed, rememberDismissed, sameArrivals, targetAcceptsPrefill, yardDotLit, yardSeats, type PrefillTarget,
} from './yardArrival';

const car = (id: number, plateNo: string, extra: Partial<YardArrival> = {}): YardArrival =>
  ({ id, plateNo, region: '湘南', classNo: '330', kana: 'す', full: true, ...extra });

const blank: PrefillTarget = { plateNo: '', hasPlateDetail: false, hasCustomer: false, locked: false };

describe('plateKey：車号の比べ方', () => {
  it('全角・ハイフン・空白を落とし、前ゼロは無いものとして比べる', () => {
    expect(plateKey('１２-３４')).toBe('1234');
    expect(plateKey(' 12 34 ')).toBe('1234');
    expect(plateKey('0012')).toBe('12');
    expect(plateKey('・・・1')).toBe('1');
  });

  it('数字が無ければ空', () => {
    expect(plateKey('')).toBe('');
    expect(plateKey(null)).toBe('');
    expect(plateKey(undefined)).toBe('');
    expect(plateKey('あ')).toBe('');
  });
});

describe('arrivalsNotOpen：開いているタブに在る車は勧めない', () => {
  it('保存前のタブの車号と同じ車を除き、順は変えない', () => {
    const out = arrivalsNotOpen([car(3, '3333'), car(2, '1234'), car(1, '1111')], ['12-34', '', '9999']);
    expect(out.map(a => a.id)).toEqual([3, 1]);
  });

  it('空のタブ（車号なし）は何も除かない', () => {
    expect(arrivalsNotOpen([car(1, '1111')], ['', '  ']).map(a => a.id)).toEqual([1]);
  });

  it('車号の読めていない来車は並べない', () => {
    expect(arrivalsNotOpen([car(1, ''), car(2, '22')], [])).toHaveLength(1);
  });
});

describe('prefillFor：このタブへ預填してよい 1 台', () => {
  const arrivals = [car(3, '3333'), car(2, '2222'), car(1, '1111')];

  it('待っている車が 1 台なら、その車（今までどおり）', () => {
    expect(prefillFor([car(3, '3333')], blank, [])?.id).toBe(3);
  });

  it('他のタブがもう開いている車を除いて 1 台なら、その車', () => {
    expect(prefillFor(arrivals, blank, ['3333', '2222'])?.id).toBe(1);
  });

  it('2 台以上待っていれば当てない（D 稿 KiDWLsH5「同時に来たら推測しない」）—— 並べて選ばせる', () => {
    expect(prefillFor(arrivals, blank, [])).toBeNull();
    expect(prefillFor(arrivals, blank, ['3333'])).toBeNull();
  });

  it('☰ で選んだ車がまだ待っていればそれ。もう居なければ当てない（並べ直す）', () => {
    expect(prefillFor(arrivals, blank, [], { chosenKey: '1111' })?.id).toBe(1);
    expect(prefillFor(arrivals, blank, ['1111'], { chosenKey: '1111' })).toBeNull();
    // 読み直しで id が変わっても、車号で同じ車を選び続ける
    expect(prefillFor([car(30, '3333'), car(20, '2222')], blank, [], { chosenKey: '2222' })?.id).toBe(20);
  });

  it('✕ の後は自分から出さない。☰ で選べば出る', () => {
    expect(prefillFor(arrivals, blank, [], { off: true })).toBeNull();
    expect(prefillFor(arrivals, blank, [], { off: true, chosenKey: '2222' })?.id).toBe(2);
    // 選んだ車が居なくなったら、✕ のまま（勝手に別の車を出さない）
    expect(prefillFor(arrivals, blank, ['2222'], { off: true, chosenKey: '2222' })).toBeNull();
  });

  it('全部ふさがっていれば null', () => {
    expect(prefillFor(arrivals, blank, ['3333', '2222', '1111'])).toBeNull();
    expect(prefillFor([], blank, [])).toBeNull();
  });

  it('車号をもう打ってあるタブには出さない（同じ車号でも・数字でない文字でも）', () => {
    expect(prefillFor(arrivals, { ...blank, plateNo: '5' }, [])).toBeNull();
    expect(prefillFor(arrivals, { ...blank, plateNo: '3333' }, [])).toBeNull();
    expect(prefillFor(arrivals, { ...blank, plateNo: 'あ' }, [])).toBeNull();
  });

  it('車牌詳細が入っているタブには出さない', () => {
    expect(prefillFor(arrivals, { ...blank, hasPlateDetail: true }, [])).toBeNull();
  });

  it('客が先に決まっているタブには出さない', () => {
    expect(prefillFor(arrivals, { ...blank, hasCustomer: true }, [])).toBeNull();
  });

  it('書いてはいけない状態のタブには出さない', () => {
    expect(prefillFor(arrivals, { ...blank, locked: true }, [])).toBeNull();
  });
});

describe('prefillView：2 台以上は並べた小さな札（D 稿 KiDWLsH5 情形 2〜5）', () => {
  const at = (id: number, no: string, hhmm: string) => car(id, no, { firstSeenAt: `2026-11-24T${hhmm}:00`, seenAt: `2026-11-24T${hhmm}:30` });

  it('1 台なら札は出さず、青の未確定 1 台（今までどおり）', () => {
    expect(prefillView([at(1, '1111', '10:00')], blank, [])).toEqual({ pending: expect.objectContaining({ id: 1 }), cards: [], more: 0 });
  });

  it('2 台以上は来た順（最初に写った時刻の古い順）で並べ、どれも当てない', () => {
    const v = prefillView([at(3, '3333', '10:05'), at(1, '1111', '10:00'), at(2, '2222', '10:02')], blank, []);
    expect(v.pending).toBeNull();
    expect(v.cards.map(c => c.id)).toEqual([1, 2, 3]);
    expect(v.more).toBe(0);
  });

  it('札は 3 枚まで。残りは数だけ（「ほか N 台は ☰」）', () => {
    const v = prefillView([at(5, '5555', '10:05'), at(4, '4444', '10:04'), at(3, '3333', '10:03'), at(2, '2222', '10:02'), at(1, '1111', '10:01')], blank, []);
    expect(v.cards).toHaveLength(MAX_YARD_CARDS);
    expect(v.cards.map(c => c.id)).toEqual([1, 2, 3]);
    expect(v.more).toBe(2);
  });

  it('選んだ車は札の中で「選択中」になる（pending）。札の並びは変えない', () => {
    const v = prefillView([at(2, '2222', '10:02'), at(1, '1111', '10:01')], blank, [], { chosenKey: '2222' });
    expect(v.pending?.id).toBe(2);
    expect(v.cards.map(c => c.id)).toEqual([1, 2]);
  });

  it('同じ時刻なら車号の順（読み直しで札が入れ替わらない）', () => {
    const v = prefillView([at(2, '2222', '10:00'), at(1, '1111', '10:00')], blank, []);
    expect(v.cards.map(c => c.id)).toEqual([1, 2]);
  });

  it('✕ の後・書けないタブには札も出さない', () => {
    const two = [at(2, '2222', '10:02'), at(1, '1111', '10:01')];
    expect(prefillView(two, blank, [], { off: true })).toEqual({ pending: null, cards: [], more: 0 });
    expect(prefillView(two, { ...blank, plateNo: '5' }, [])).toEqual({ pending: null, cards: [], more: 0 });
    expect(prefillView(two, { ...blank, locked: true }, [])).toEqual({ pending: null, cards: [], more: 0 });
  });
});

describe('plateWriteOf：確定したとき書く値', () => {
  it('四要素が揃っていれば全部', () => {
    expect(plateWriteOf(car(1, '1234'))).toEqual({ plateNo: '1234', region: '湘南', classNo: '330', kana: 'す' });
  });

  it('1 つでも欠けていれば車号だけ（半端な詳細を書かない）', () => {
    expect(plateWriteOf(car(1, '1234', { kana: undefined, full: false })))
      .toEqual({ plateNo: '1234', region: '', classNo: '', kana: '' });
    // full の印だけ真で中身が欠けている応答も信用しない
    expect(plateWriteOf(car(1, '1234', { region: null, full: true })))
      .toEqual({ plateNo: '1234', region: '', classNo: '', kana: '' });
    // 中身が揃っていても full の印が無ければ車号だけ（後端が「割れた」と判断した）
    expect(plateWriteOf(car(1, '1234', { full: undefined })).region).toBe('');
  });
});

describe('minutesSince：何分前に写ったか', () => {
  it('分に切り捨てる', () => {
    expect(minutesSince('2026-11-10T10:00:00', '2026-11-10T10:07:59')).toBe(7);
    expect(minutesSince('2026-11-10T10:00:00', '2026-11-10T10:00:30')).toBe(0);
  });

  it('時計のずれで未来になっても負にしない', () => {
    expect(minutesSince('2026-11-10T10:05:00', '2026-11-10T10:00:00')).toBe(0);
  });

  it('時刻が無い・読めないなら null', () => {
    expect(minutesSince(null, '2026-11-10T10:00:00')).toBeNull();
    expect(minutesSince('2026-11-10T10:00:00', undefined)).toBeNull();
    expect(minutesSince('x', '2026-11-10T10:00:00')).toBeNull();
  });
});

describe('sameArrivals：並びの中身が同じか', () => {
  const a = [car(2, '2222', { seenAt: '2026-11-10T10:05:00', imageEventId: 2 }), car(1, '1111')];

  it('別の配列でも中身が同じなら同じ（鍵が無いのと null は同じ）', () => {
    expect(sameArrivals(a, a.map(x => ({ ...x })))).toBe(true);
    expect(sameArrivals([car(1, '1', { kana: undefined })], [car(1, '1', { kana: null })])).toBe(true);
    expect(sameArrivals([], [])).toBe(true);
  });

  it.each([
    ['台数', (x: YardArrival[]) => x.slice(0, 1)],
    ['順', (x: YardArrival[]) => [x[1], x[0]]],
    ['読みの id', (x: YardArrival[]) => [{ ...x[0], id: 9 }, x[1]]],
    ['車号', (x: YardArrival[]) => [{ ...x[0], plateNo: '2223' }, x[1]]],
    ['地名', (x: YardArrival[]) => [{ ...x[0], region: '横浜' }, x[1]]],
    ['分類番号', (x: YardArrival[]) => [{ ...x[0], classNo: '331' }, x[1]]],
    ['かな', (x: YardArrival[]) => [{ ...x[0], kana: 'あ' }, x[1]]],
    ['揃いの印', (x: YardArrival[]) => [{ ...x[0], full: false }, x[1]]],
    ['最初の時刻', (x: YardArrival[]) => [{ ...x[0], firstSeenAt: '2026-11-10T09:00:00' }, x[1]]],
    ['最後の時刻', (x: YardArrival[]) => [{ ...x[0], seenAt: '2026-11-10T10:06:00' }, x[1]]],
    ['小図', (x: YardArrival[]) => [{ ...x[0], imageEventId: 3 }, x[1]]],
  ])('%s が違えば違う', (_name, change) => {
    expect(sameArrivals(a, change(a.map(x => ({ ...x }))))).toBe(false);
  });
});

describe('targetAcceptsPrefill：☰ の行を押せるタブか', () => {
  it('空のタブだけ', () => {
    expect(targetAcceptsPrefill(blank)).toBe(true);
    expect(targetAcceptsPrefill({ ...blank, plateNo: '7777' })).toBe(false);
    expect(targetAcceptsPrefill({ ...blank, hasPlateDetail: true })).toBe(false);
    expect(targetAcceptsPrefill({ ...blank, hasCustomer: true })).toBe(false);
    expect(targetAcceptsPrefill({ ...blank, locked: true })).toBe(false);
  });
});

describe('yardSeats：☰ の来車の席', () => {
  const at = (h: string) => `2026-11-10T${h}:00`;
  const a = car(31, '5555', { firstSeenAt: at('14:32'), seenAt: at('14:33') });
  const b = car(29, '8080', { firstSeenAt: at('14:29'), seenAt: at('14:35') });
  const c = car(25, '2468', { firstSeenAt: at('14:25'), seenAt: at('14:25'), full: false, region: null });

  it('最初に写った時刻の新しい順（後から読み直されても順は動かない）', () => {
    expect(yardSeats([b, a, c], [], [], null).map(s => s.key)).toEqual(['5555', '8080', '2468']);
  });

  it('伝票へ入った車（どのタブでも）は並べない', () => {
    expect(yardSeats([a, b, c], ['80-80', ''], [], null).map(s => s.key)).toEqual(['5555', '2468']);
  });

  it('預填中の車に印', () => {
    expect(yardSeats([a, b], [], [], '8080').map(s => s.state)).toEqual(['waiting', 'prefill']);
  });

  it('「不要」にした車は後端から消えても同じ席に灰で残る', () => {
    const seats = yardSeats([a, c], [], [b], '5555');
    expect(seats.map(s => [s.key, s.state])).toEqual([['5555', 'prefill'], ['8080', 'dismissed'], ['2468', 'waiting']]);
  });

  it('後端が戻した「不要」は待ちへ戻る・伝票へ入った「不要」は消える', () => {
    expect(yardSeats([a, b], [], [b], null).find(s => s.key === '8080')?.state).toBe('waiting');
    expect(yardSeats([a], ['8080'], [b], null).map(s => s.key)).toEqual(['5555']);
  });

  it('大秤が詳細を足した同じ車は、同じ席で中身だけ変わる', () => {
    const filled = { ...c, id: 40, region: '相模', classNo: '100', kana: 'あ', full: true, seenAt: at('14:40') };
    const before = yardSeats([a, c], [], [], null);
    const after = yardSeats([filled, a], [], [], null);
    expect(after.map(s => s.key)).toEqual(before.map(s => s.key));
    expect(after[1].arrival.id).toBe(40);
  });
});

describe('yardDotLit：☰ の青い点', () => {
  const seat = (state: 'prefill' | 'waiting' | 'dismissed') => ({ key: '1', arrival: car(1, '1'), state });
  it('待っている車が在って、画面に預填が出ていない時だけ', () => {
    expect(yardDotLit([seat('waiting')], false)).toBe(true);
    expect(yardDotLit([seat('waiting')], true)).toBe(false);
    expect(yardDotLit([seat('dismissed')], false)).toBe(false);
    expect(yardDotLit([], false)).toBe(false);
  });
});

describe('「不要」の覚え方', () => {
  it('同じ車号は新しい方で置き換え・取り消しで忘れる', () => {
    const list = rememberDismissed(rememberDismissed([], car(1, '1234')), car(2, '12-34'));
    expect(list.map(a => a.id)).toEqual([2]);
    expect(forgetDismissed(list, '1234')).toEqual([]);
  });

  it('窓（90 分）を過ぎたら忘れる・時刻が読めなければ残す・変わらなければ同じ配列', () => {
    const old = car(1, '1111', { seenAt: '2026-11-10T12:00:00' });
    const fresh = car(2, '2222', { seenAt: '2026-11-10T13:00:00' });
    const unknown = car(3, '3333', { seenAt: null, firstSeenAt: null });
    expect(pruneDismissed([old, fresh, unknown], '2026-11-10T13:31:00').map(a => a.id)).toEqual([2, 3]);
    const same = [fresh];
    expect(pruneDismissed(same, '2026-11-10T13:10:00')).toBe(same);
    expect(pruneDismissed([old], null)).toHaveLength(1);
  });
});

describe('prefillHint：浮き札の一言', () => {
  it('詳細が無ければ「車号だけ」・他に待つ車が在ればその数・それ以外は Enter の案内', () => {
    expect(prefillHint(car(1, '2468', { full: false }), 2)).toEqual({ key: 'serialOnly' });
    expect(prefillHint(car(1, '5555'), 2)).toEqual({ key: 'others', count: 2 });
    expect(prefillHint(car(1, '5555'), 0)).toEqual({ key: 'enter' });
  });
});

describe('cameraMarkState：カメラの読みのままか', () => {
  const mark = cameraMarkOf(car(7, '5555', { seenAt: '2026-11-10T14:32:10', imageEventId: 7 }));
  const tab = { plateNo: '5555', region: '湘南', classNo: '330', kana: 'す' };

  it('車号も詳細もカメラのまま＝小図を出し、「カメラ一致」', () => {
    expect(cameraMarkState(mark, tab)).toEqual({ peek: mark, detailFromCamera: true });
  });

  it('人が詳細を 1 つ直したら「カメラ一致」は外れる（小図は残る）', () => {
    expect(cameraMarkState(mark, { ...tab, kana: 'あ' })).toEqual({ peek: mark, detailFromCamera: false });
  });

  it('車号を打ち替えたら何も出さない', () => {
    expect(cameraMarkState(mark, { ...tab, plateNo: '5556' })).toEqual({ peek: null, detailFromCamera: false });
    expect(cameraMarkState(null, tab)).toEqual({ peek: null, detailFromCamera: false });
  });

  it('車号だけ読めた車は「カメラ一致」にしない（詳細は人が入れた物）', () => {
    const serial = cameraMarkOf(car(8, '2468', { full: false }));
    expect(cameraMarkState(serial, { plateNo: '2468', region: '湘南', classNo: '330', kana: 'す' }).detailFromCamera).toBe(false);
    expect(cameraMarkState(serial, { plateNo: '2468' })).toEqual({ peek: serial, detailFromCamera: false });
  });
});

describe('clockOf', () => {
  it('HH:mm だけ・読めなければ空', () => {
    expect(clockOf('2026-11-10T14:32:10')).toBe('14:32');
    expect(clockOf(null)).toBe('');
    expect(clockOf('x')).toBe('');
  });
});

describe('nextYardSeatKey：快捷键「次の車」', () => {
  const seat = (key: string, state: 'prefill' | 'waiting' | 'dismissed' = 'waiting') => ({ key, state, arrival: car(Number(key), key) });

  it('預填の次の席へ。最後まで行けば頭へ戻る', () => {
    const seats = [seat('11', 'prefill'), seat('22'), seat('33')];
    expect(nextYardSeatKey(seats, '11')).toBe('22');
    expect(nextYardSeatKey(seats, '33')).toBe('11');
  });

  it('不要にした灰の席は飛ばす', () => {
    expect(nextYardSeatKey([seat('11', 'prefill'), seat('22', 'dismissed'), seat('33')], '11')).toBe('33');
  });

  it('預填が無ければいちばん上。席が 1 つで既に出ていれば動かない（null）', () => {
    expect(nextYardSeatKey([seat('11'), seat('22')], null)).toBe('11');
    expect(nextYardSeatKey([seat('11', 'prefill')], '11')).toBeNull();
    expect(nextYardSeatKey([seat('11', 'dismissed')], null)).toBeNull();
    expect(nextYardSeatKey([], null)).toBeNull();
  });
});

// 2026-11-18 手で変異を入れて「壊しても緑のまま」だった所（どれも 1 度赤を見てから足した）
describe('変異検査で見つけた抜け', () => {
  const at = (h: string) => `2026-11-10T${h}:00`;

  it('yardSeats: 時刻の読めない車は一番下（NaN で並びを崩さない）', () => {
    const noTime = car(1, '1', { firstSeenAt: 'x', seenAt: null });
    const older = car(5, '5', { firstSeenAt: at('14:00') });
    const newer = car(6, '6', { firstSeenAt: at('14:10') });
    expect(yardSeats([noTime, older, newer], [], [], null).map(s => s.key)).toEqual(['6', '5', '1']);
  });

  it('yardSeats: 同じ時刻に写った車は車号の順（来た順で揺れない）', () => {
    const x = car(9, '9', { firstSeenAt: at('14:00') });
    const y = car(3, '3', { firstSeenAt: at('14:00') });
    expect(yardSeats([x, y], [], [], null).map(s => s.key)).toEqual(['3', '9']);
    expect(yardSeats([y, x], [], [], null).map(s => s.key)).toEqual(['3', '9']);
  });

  it('pruneDismissed: ちょうど 90 分で忘れる', () => {
    const edge = car(1, '1111', { seenAt: '2026-11-10T12:00:00' });
    expect(pruneDismissed([edge], '2026-11-10T13:30:00')).toEqual([]);
    expect(pruneDismissed([edge], '2026-11-10T13:29:00')).toHaveLength(1);
  });

  it('prefillHint: 他に待つ車が 1 台でも「others」', () => {
    expect(prefillHint(car(1, '5555'), 1)).toEqual({ key: 'others', count: 1 });
  });

  it('cameraMarkState: 車号の読めなかった印は、空のタブにも出さない', () => {
    const empty = cameraMarkOf(car(1, ''));
    expect(cameraMarkState(empty, { plateNo: '' })).toEqual({ peek: null, detailFromCamera: false });
  });

  it('cameraMarkOf: 写った時刻と小図の id を覚える（小図の「カメラ HH:mm」に使う）', () => {
    const m = cameraMarkOf(car(7, '5555', { seenAt: '2026-11-10T14:32:10', imageEventId: 70 }));
    expect(m.seenAt).toBe('2026-11-10T14:32:10');
    expect(m.imageEventId).toBe(70);
  });
});
