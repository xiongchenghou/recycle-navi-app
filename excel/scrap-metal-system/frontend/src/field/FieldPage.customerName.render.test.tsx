// @vitest-environment jsdom
//
// 外場に見せる客の名（任務 3・大王 11-08「外場は名前か会社名を出す。電話・住所は出さない」・後端と PC は #1567）:
// 車の段の「車両詳細」の右に格がいつも在り、内場（PC）が客を付けたら名が出る。名が無ければ「—」（裁定 111＝他を動かさない）。
// v2（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）: 差し戻しの帯は大秤の格に入るので、客の格は差し戻しの間も残る。
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { FIELD_COPY } from './fieldCopy';
import type { FakeScenario } from './fakeFieldPort';
import type { FieldPortEvent } from './fieldPort';
import type { FieldTab } from './fieldModel';
import fieldCss from './field.css?raw';

afterEach(cleanup);

const slot = () => screen.queryByTestId('field-customer');
const name = () => screen.queryByTestId('field-customer-name');

/** 来場ごとの客の名を付けて開く（key → 名・null＝内場が客を付けていない）。見本の 1234 と 56 には元から名が在る */
async function start(labels: Record<string, string | null>, scenario: FakeScenario = 'input', lang: 'ja' | 'zh' | 'en' | 'vi' = 'ja') {
  const port = createFakeFieldPort(scenario);
  const open = port.openTabs.bind(port);
  const withLabels = (tabs: FieldTab[]) => tabs.map((t) => (t.key in labels ? { ...t, customerLabel: labels[t.key] } : t));
  port.openTabs = async () => withLabels(await open());
  let push: ((e: FieldPortEvent) => void) | null = null;
  const sub = port.subscribe.bind(port);
  port.subscribe = (l, o) => { push = l; return sub(l, o); };
  render(<FieldPage port={port} initialLang={lang} />);
  await screen.findByDisplayValue('120.0');
  const relabel = async (next: Record<string, string | null>) => {
    const tabs = (await open()).map((t) => (t.key in next ? { ...t, customerLabel: next[t.key] } : t));
    act(() => push!({ kind: 'tabs', tabs }));
  };
  return { relabel };
}

describe('外場の客の名の枠', () => {
  it('🔴 内場が客を付けた来場は、車の行に「お客様」と名が出る（車両詳細の右・＋ ゴミの左）', async () => {
    await start({ w1234: '山田 太郎' });
    expect(slot()).toBeTruthy();
    expect(name()!.textContent).toBe('山田 太郎');
    expect(slot()!.querySelector('.fm-lab')!.textContent).toBe('お客様');
    // 並び（v2 の 5 格）: 車番｜車両詳細｜お客様｜大秤｜＋ ゴミ
    const veh = slot()!.parentElement!;
    expect(veh.classList.contains('fm-veh')).toBe(true);
    expect([...veh.children].map((c) => c.getAttribute('data-vcell'))).toEqual(['no', 'plate', 'cust', 'scale', 'gomi']);
  });

  it('🔴 名が無い来場でも格は在り、見出しの下は「—」（v2）—— 名が来ても他が動かないよう場所を取っておく', async () => {
    await start({ w1234: null });
    expect(slot()).toBeTruthy();
    expect(name()).toBeNull();
    expect(slot()!.textContent).toBe('お客様—');
  });

  it('🔴 内場が後から客を付ける・替える・消すと、枠の中だけが替わる（枠は同じ要素のまま）', async () => {
    const { relabel } = await start({ w1234: null });
    const el = slot();
    expect(name()).toBeNull();
    await relabel({ w1234: '株式会社サンプル金属' });
    expect(name()!.textContent).toBe('株式会社サンプル金属');
    expect(slot()).toBe(el);
    await relabel({ w1234: '佐藤 花子' });
    expect(name()!.textContent).toBe('佐藤 花子');
    await relabel({ w1234: null });
    expect(name()).toBeNull();
    expect(slot()).toBe(el);
  });

  it('見ている来場の名を出す（札を替えると名も替わる・名の無い来場は空）', async () => {
    await start({ w1234: '山田 太郎', w56: '有限会社みほん商会' });
    expect(name()!.textContent).toBe('山田 太郎');
    const tabs = screen.getAllByTestId('field-tab');
    fireEvent.click(tabs[1]);
    expect(name()!.textContent).toBe('有限会社みほん商会');
    fireEvent.click(tabs[2]);
    expect(slot()).toBeTruthy();
    expect(name()).toBeNull();
  });

  it('🔴 差し戻しの間も客の格は残り、「内場から戻ってきました」の帯は大秤の格に入る（v2）', async () => {
    const port = createFakeFieldPort('back');
    const open = port.openTabs.bind(port);
    port.openTabs = async () => (await open()).map((t) => (t.key === 'w1234' ? { ...t, customerLabel: '山田 太郎' } : t));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(document.querySelector('[data-vcell="scale"] .fm-alert')!.textContent).toContain('内場から戻ってきました');
    expect(name()!.textContent).toBe('山田 太郎');
  });

  it('長い会社名もそのまま入れる（切るのは CSS の 2 行・字は削らない）', async () => {
    const long = '株式会社サンプル金属リサイクル 姫路営業所 資源部';
    await start({ w1234: long });
    expect(name()!.textContent).toBe(long);
  });

  it('四語とも見出しが在る', async () => {
    const all = (['ja', 'zh', 'en', 'vi'] as const).map((l) => FIELD_COPY[l].customer);
    expect(all).toEqual(['お客様', '客户', 'Customer', 'Khách hàng']);
    await start({ w1234: '山田 太郎' }, 'input', 'zh');
    expect(slot()!.querySelector('.fm-lab')!.textContent).toBe('客户');
    expect(name()!.textContent).toBe('山田 太郎');
  });
});

describe('客の名の枠: 幅は中身で変わらない（CSS）', () => {
  const css = fieldCss.replace(/\s+/g, '');

  it('🔴 枠の幅は名の長さに依らない（flex-basis 固定・min-width 0）・名は 2 行で切る', () => {
    expect(css).toContain('.fm-cust{flex:01300px;min-width:0}');
    expect(css).toContain('.fm-cust.nm{height:53px;display:flex;align-items:center;');
    // 2 行で切るのは名の字そのもの（別の規則の line-clamp では通らないよう、この規則の頭から照らす）
    expect(css).toContain('.fm-cust.nm.t{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;');
    expect(css).toContain('.fm-app.cmp.fm-cust.nm{height:44px;');
  });

  it('🔴 大秤の札が出ている行でも枠は中身に依らない幅（車両詳細と空きを半分ずつ・基準 0）', () => {
    expect(css).toContain('.fm-veh.trk.fm-cust{flex:110}');
  });
});
