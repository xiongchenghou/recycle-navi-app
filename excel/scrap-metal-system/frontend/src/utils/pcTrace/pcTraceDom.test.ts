// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { apiPathTemplate, clickOffset, createRageDetector, describeTarget, entryLayoutOf, fieldNameOf, isPcTracePath, measureLayout, shouldRecordApi, API_SLOW_MS, traceKeyName } from './pcTraceDom';

function html(s: string): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = s;
  document.body.appendChild(d);
  return d;
}

describe('describeTarget', () => {
  it('data-testid を最優先で名前にする', () => {
    const d = html('<button data-testid="slip-save" aria-label="保存">保存する</button>');
    expect(describeTarget(d.querySelector('button')!)).toEqual({ target: 'slip-save', interactive: true });
  });
  it('testid が無ければ aria-label、次に見える文字（40 字まで）、最後にタグ名', () => {
    const d = html('<button aria-label="閉じる">x</button><button>' + 'あ'.repeat(60) + '</button><p></p>');
    const [a, b] = Array.from(d.querySelectorAll('button'));
    expect(describeTarget(a).target).toBe('閉じる');
    expect(describeTarget(b).target).toBe('あ'.repeat(40));
    expect(describeTarget(d.querySelector('p')!).target).toBe('p');
  });
  it('div をクリックしたら interactive=false（死点击）', () => {
    const d = html('<div><span>ただの文字</span></div>');
    expect(describeTarget(d.querySelector('span')!).interactive).toBe(false);
  });
  it('祖先が button / role=button / tabindex>=0 なら interactive=true、tabindex=-1 は違う', () => {
    const d = html('<button><i id="a"></i></button><div role="button"><i id="b"></i></div><div tabindex="0"><i id="c"></i></div><div tabindex="-1"><i id="d"></i></div>');
    expect(describeTarget(d.querySelector('#a')!).interactive).toBe(true);
    expect(describeTarget(d.querySelector('#b')!).interactive).toBe(true);
    expect(describeTarget(d.querySelector('#c')!).interactive).toBe(true);
    expect(describeTarget(d.querySelector('#d')!).interactive).toBe(false);
  });
});

describe('apiPathTemplate', () => {
  it('API のパスは /slips/123?x=1 → /slips/{id}', () => {
    expect(apiPathTemplate('/slips/123?x=1')).toBe('/slips/{id}');
    expect(apiPathTemplate('/api/customers/9/id-document')).toBe('/api/customers/{id}/id-document');
    expect(apiPathTemplate('https://api.x.jp/api/a/3f2b8c1e-1111-4222-8333-444455556666/b#h')).toBe('/api/a/{id}/b');
    expect(apiPathTemplate('/slips/abc1')).toBe('/slips/abc1');
  });
  it('pc-trace の通信を見分ける', () => {
    expect(isPcTracePath('/pc-trace/events')).toBe(true);
    expect(isPcTracePath('/api/pc-trace/settings')).toBe(true);
    expect(isPcTracePath('/slips/{id}')).toBe(false);
  });
});

describe('その他の純関数', () => {
  it('連打は同じ target の 1 秒内 3 回目から', () => {
    const rage = createRageDetector();
    expect([rage('a', 0), rage('a', 300), rage('a', 600), rage('a', 700)]).toEqual([false, false, true, true]);
    expect(rage('b', 800)).toBe(false);
    expect(rage('a', 5000)).toBe(false);
  });
  it('KEY にする物は F1〜F12 / Enter / Escape だけ', () => {
    expect(traceKeyName('F8')).toBe('F8');
    expect(traceKeyName('F12')).toBe('F12');
    expect(traceKeyName('F13')).toBeNull();
    expect(traceKeyName('a')).toBeNull();
    expect(traceKeyName('Enter')).toBe('Enter');
  });
  it('欄名は data-entry-field → testid → name → id の順', () => {
    const d = html('<input data-entry-field="weight" name="n"><input name="memo"><input id="zz">');
    const [a, b, c] = Array.from(d.querySelectorAll('input'));
    expect([fieldNameOf(a), fieldNameOf(b), fieldNameOf(c)]).toEqual(['weight', 'memo', 'zz']);
  });
  it('React の自動 id（useId）は欄名にしない。placeholder・aria-label を先に使い、最後に tag 名', () => {
    const d = html('<input id="_r_1s_" placeholder="0000"><input id=":r5:" aria-label="総重量"><input id="_r_a_"><input id="plateNo">');
    const [a, b, c, e] = Array.from(d.querySelectorAll('input'));
    expect([fieldNameOf(a), fieldNameOf(b), fieldNameOf(c), fieldNameOf(e)]).toEqual(['0000', '総重量', 'input', 'plateNo']);
  });
  it('measureLayout は視口を出た区画の名前を返す', () => {
    const d = html('<div data-trace-region="customer"></div><div data-trace-region="totals"></div>');
    const [a, b] = Array.from(d.querySelectorAll<HTMLElement>('[data-trace-region]'));
    a.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 50, width: 100, height: 50 } as DOMRect);
    b.getBoundingClientRect = () => ({ left: 0, top: 0, right: window.innerWidth + 400, bottom: 50, width: 900, height: 50 } as DOMRect);
    const snap = measureLayout(d);
    expect(snap.clipped).toEqual(['totals']);
    expect(snap.vw).toBe(window.innerWidth);
  });
  it('measureLayout は出た辺と px（整数）も返す・名前以外の内容は持たない（UX-002 観察用）', () => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const d = html('<div data-trace-region="footer"></div><div data-trace-region="side"></div><div data-trace-region="ok"></div>');
    const [a, b, c] = Array.from(d.querySelectorAll<HTMLElement>('[data-trace-region]'));
    a.getBoundingClientRect = () => ({ left: 0, top: vh - 10, right: vw + 12.4, bottom: vh + 37.6, width: vw + 12, height: 48 } as DOMRect);
    b.getBoundingClientRect = () => ({ left: -30, top: 0, right: 100, bottom: 50, width: 130, height: 50 } as DOMRect);
    c.getBoundingClientRect = () => ({ left: 0, top: 0, right: vw + 1, bottom: 50, width: vw, height: 50 } as DOMRect);
    const snap = measureLayout(d);
    expect(snap.clipped).toEqual(['footer', 'side']);
    expect(snap.overflow).toEqual([
      { region: 'footer', side: 'right', px: 12 },
      { region: 'footer', side: 'bottom', px: 38 },
      { region: 'side', side: 'left', px: 30 },
    ]);
  });
  it('entryLayoutOf は見えている開単頁が右栏かを返す（隠れた別タブの右栏は数えない）', () => {
    const d = html('<form class="entry-form entry-form--rail"></form><form class="entry-form"></form>');
    const rail = d.querySelector<HTMLElement>('.entry-form--rail')!;
    rail.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } as DOMRect);
    expect(entryLayoutOf(d)).toBe('classic');
    rail.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1800, bottom: 900, width: 1800, height: 900 } as DOMRect);
    expect(entryLayoutOf(d)).toBe('rail');
    expect(measureLayout(d).entryLayout).toBe('rail');
    expect(measureLayout(html('<form class="entry-form"></form>')).entryLayout).toBe('classic');
  });
});

describe('clickOffset（名前の付いた要素の中での相対位置・UX-001 観察用）', () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    () => ({ left, top, right: left + width, bottom: top + height, width, height } as DOMRect);
  it('名前の付いた祖先の矩形に対する %（整数）を返す・文字や内容は持たない', () => {
    const d = html('<label data-testid="pay-label"><span>現金</span></label>');
    d.querySelector('label')!.getBoundingClientRect = rect(100, 200, 200, 40);
    const off = clickOffset(d.querySelector('span')!, 150, 230);
    expect(off).toEqual({ rx: 25, ry: 75 });
  });
  it('矩形の外（境界のはみ出し）は 0〜100 に丸める', () => {
    const d = html('<button data-testid="b"></button>');
    d.querySelector('button')!.getBoundingClientRect = rect(0, 0, 100, 10);
    expect(clickOffset(d.querySelector('button')!, -5, 30)).toEqual({ rx: 0, ry: 100 });
  });
  it('幅か高さが 0・矩形が取れない（例外）なら null で黙る', () => {
    const d = html('<button data-testid="z"></button><button data-testid="e"></button>');
    const [z, e] = Array.from(d.querySelectorAll('button'));
    z.getBoundingClientRect = rect(0, 0, 0, 10);
    e.getBoundingClientRect = () => { throw new Error('boom'); };
    expect(clickOffset(z, 1, 1)).toBeNull();
    expect(clickOffset(e, 1, 1)).toBeNull();
  });
});

describe('shouldRecordApi（成功した速い GET は記録しない）', () => {
  it('閾値は 1000ms', () => { expect(API_SLOW_MS).toBe(1000); });
  it('GET 200 で速い → 記録しない', () => { expect(shouldRecordApi('GET', 200, 120)).toBe(false); });
  it('GET 200 でも 1000ms 以上 → 記録する（999 は記録しない）', () => {
    expect(shouldRecordApi('GET', 200, 1000)).toBe(true);
    expect(shouldRecordApi('GET', 200, 999)).toBe(false);
  });
  it('GET で 4xx/5xx・通信失敗(0) → 記録する', () => {
    expect(shouldRecordApi('GET', 404, 5)).toBe(true);
    expect(shouldRecordApi('GET', 500, 5)).toBe(true);
    expect(shouldRecordApi('GET', 0, undefined)).toBe(true);
  });
  it('GET 以外は速くて成功でも記録する', () => {
    expect(shouldRecordApi('POST', 200, 5)).toBe(true);
    expect(shouldRecordApi('PUT', 204, 5)).toBe(true);
  });
});
