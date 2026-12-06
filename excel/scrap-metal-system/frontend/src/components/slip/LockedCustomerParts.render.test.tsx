// @vitest-environment jsdom
//
// 記入済み（閲覧モード）の客区 A 版「名片式」（2026-10-11）の部品。見た目だけの変更なので、ここで見るのは
// ①出す字と DOM の形（重複していた「車号 4528」が消えた・印に状態と日付）②CSS の構造セレクタが
// 本物の小札（本人確認・発票）の DOM に当たる ③小札は押せば同じ作用を呼ぶ（見た目を変えても釦は差し替えていない）。
// ⚠️ jsdom は配置を計算しないので、高さ・並びは CSS の宣言を読んで固定する（実画面の検証は別途）。
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import css from '../../styles/locked-customer.css?raw';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { IdDocumentAction } from '../../utils/idDocument';
import IdScanLauncher from '../customer/IdScanLauncher';
import InvoiceRegistrationBadge from '../customer/InvoiceRegistrationBadge';
import { LockedAddress, LockedPlate, LockedSeal } from './LockedCustomerParts';

const L = '.entry-form .entry-form__customer--locked';
/** 本人確認の小札（IdScanLauncher の殻の最初の子）と発票の小札（殻の外の直下の子）を丸い札にするセレクタ */
const ID_PILL = `${L} .entry-form__identity-actions > span.relative > :first-child`;
const INV_PILLS = [`${L} .entry-form__identity-actions > button`, `${L} .entry-form__identity-actions > span:not(.relative)`];
/** 札の先頭の絵を色の点にするセレクタ */
const DOT = `${L} .entry-form__identity-actions svg:first-child`;

/** CSS の地の文（コメント除去・空白を 1 つに）。セレクタと宣言の存在を見る */
const flat = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
/** あるセレクタだけで始まる規則の宣言部を返す（同じセレクタの規則が複数あれば連結） */
function decl(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Array.from(flat.matchAll(new RegExp(`(?:^|[}{]) ?${esc} \\{([^}]*)\\}`, 'g'))).map((m) => m[1]).join(';');
}

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: width < 768, media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
  setViewport(1920);
});
afterEach(() => cleanup());

/** 閲覧モードの客区と同じ入れ子に置く（セレクタが本物の DOM に当たるかを見るため） */
function InLockedZone({ children }: { children: ReactNode }) {
  return (
    <div className="entry-form">
      <div className="entry-form__customer entry-form__customer--locked slip-paper">
        <div className="entry-form__identity">
          <div className="entry-form__name">
            <div className="entry-form__identity-actions">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

describe('前提: CSS の材料が空でない（空だと否定断言が全部通る）', () => {
  it('locked-customer.css が読めている', () => {
    expect(css.length).toBeGreaterThan(3000);
    expect(flat).toContain('.lc-plate {');
  });
});

describe('車牌: 台に載せた日本の車牌。横に重ねていた「车号 727」は出さない', () => {
  it('地名・分類・かな・番号は車牌の中にだけ在り、番号の素の字と「车号」の見出しは無い', () => {
    const { getByTestId, container } = render(<LockedPlate plateNo="727" plateRegion="湘南" plateClass="130" plateKana="も" />);
    const plate = getByTestId('locked-plate').textContent ?? '';
    expect(plate).toContain('湘南');
    expect(plate).toContain('130');
    expect(plate).toContain('も');
    expect(plate).toContain('・7-27');
    const vehicle = getByTestId('locked-vehicle');
    expect(vehicle.textContent).toBe(plate);                       // 台の中は車牌だけ
    expect(vehicle.textContent).not.toMatch(/车号|車号|Plate no/);
    expect(vehicle.textContent).not.toContain('727');              // 「・7-27」とは別に素の番号を書かない
    expect(container.querySelector('.lc-vmeta')).toBeNull();
    expect(getByTestId('locked-plate').parentElement).toBe(vehicle);
  });
});

describe('右端: 操作員・車牌詳細の 2 行と、状態＋取引日の丸い印', () => {
  it('印に状態の字（3 字は 1 行）と取引日「YYYY.MM.DD」。色は渡された状態色を --lc-seal で持つ', () => {
    const { getByTestId } = render(
      <LockedSeal label="記入済" operator="四本松 里佳" date="2026-10-11" color="#16a34a" plateRegion="八王子" plateClass="581" plateKana="さ" />,
    );
    const mark = getByTestId('locked-seal-mark');
    expect(mark.querySelector('.lc-seal__label')?.textContent).toBe('記入済');
    expect(mark.getAttribute('data-lines')).toBe('1');
    expect(mark.querySelector('.lc-seal__date')?.textContent).toBe('2026.10.11');
    expect(mark.querySelector('.lc-seal__rule')).not.toBeNull();
    expect(mark.style.getPropertyValue('--lc-seal')).toBe('#16a34a');
    const meta = getByTestId('locked-meta');
    expect(meta.textContent).toContain('操作员');
    expect(meta.querySelector('b')?.textContent).toBe('四本松 里佳');
    expect(meta.textContent).toContain('车牌详情');
    expect(meta.textContent).toContain('有记录');
    expect(getByTestId('locked-seal').contains(mark)).toBe(true);
  });

  it('取引日が無い伝票は日付の段を出さない（今日で埋めない）。長い状態は 2 行・車牌詳細が無ければ「无记录」', () => {
    const { getByTestId } = render(<LockedSeal label="印刷済・未計上" operator="" />);
    const mark = getByTestId('locked-seal-mark');
    expect(mark.querySelector('.lc-seal__date')).toBeNull();
    expect(mark.querySelector('.lc-seal__rule')).toBeNull();
    expect(mark.getAttribute('data-lines')).toBe('2');
    expect(Array.from(mark.querySelectorAll('.lc-seal__label > span')).map((s) => s.textContent)).toEqual(['印刷済・', '未計上']);
    expect(getByTestId('locked-meta').textContent).not.toContain('操作员');   // 操作員が空なら行ごと出さない
    expect(getByTestId('locked-meta').textContent).toContain('无记录');
  });
});

describe('住所の札', () => {
  it('無ければ灰の点＋「这张单据没有记录住址」（「未登録」とは言わない）、在れば定位アイコン＋住所（全文は title）', () => {
    const none = render(<LockedAddress address={undefined} />);
    const a = none.getByTestId('locked-address');
    expect(a.className).toContain('lc-address--none');
    expect(a.querySelector('.lc-dot')).not.toBeNull();
    expect(a.textContent).toMatch(/这张单据/);
    expect(a.textContent).not.toMatch(/未登/);
    none.unmount();
    const has = render(<LockedAddress address="神奈川県平塚市東中原1-17-26" />);
    const b = has.getByTestId('locked-address');
    expect(b.querySelector('svg')).not.toBeNull();
    expect(b.querySelector('.lc-address__text')?.textContent).toBe('神奈川県平塚市東中原1-17-26');
    expect(b.getAttribute('title')).toBe('神奈川県平塚市東中原1-17-26');
    expect(b.querySelector('.lc-address__tag')).toBeNull();
    has.unmount();
    // 伝票に控えが在れば、マスタが別の住所でも伝票の控えを出す（印も付けない）
    const own = render(<LockedAddress address="神奈川県平塚市東中原1-17-26" masterAddress="東京都港区1-1" />);
    expect(own.getByTestId('locked-address').textContent).toBe('神奈川県平塚市東中原1-17-26');
    own.unmount();
  });
  it('🔴 伝票に控えが無くマスタに在れば、マスタの住所＋「（档案住址）」（2026-10-13 大王: 新規客が証明書を読んだのに「记录なし」と出ていた）', () => {
    const m = render(<LockedAddress address={null} masterAddress=" 愛知県尾張旭市瀬戸川町二丁目156番地 " />);
    const a = m.getByTestId('locked-address');
    expect(a.className).not.toContain('lc-address--none');
    expect(a.querySelector('svg')).not.toBeNull();
    expect(a.querySelector('.lc-address__text')?.textContent).toBe('愛知県尾張旭市瀬戸川町二丁目156番地');
    expect(a.querySelector('.lc-address__tag')?.textContent).toBe('（档案住址）');
    expect(a.textContent).not.toMatch(/这张单据/);
    m.unmount();
    const blank = render(<LockedAddress address="  " masterAddress="" />);
    expect(blank.getByTestId('locked-address').className).toContain('lc-address--none');
  });
});

describe('名前の下の丸い札: CSS の構造セレクタが本物の小札に当たり、押せば同じ作用を呼ぶ', () => {
  it('セレクタは CSS に在る（ここで書いた物と CSS が食い違えば赤）', () => {
    for (const s of [ID_PILL, ...INV_PILLS, DOT]) expect(flat, s).toContain(s);
    expect(decl(`${ID_PILL}, ${INV_PILLS.join(', ')}`)).toMatch(/border-radius: 14px/);
  });

  it.each([
    ['▾ 付き（確認待ち＋画像あり）', { kind: 'unconfirmed' }, true, true],
    ['押せる札（画像あり）', { kind: 'copied', dateText: '10/11' }, false, true],
    ['押せない札（入口なし）', { kind: 'copied', dateText: '10/11' }, false, false],
  ] as const)('本人確認 %s: 札そのものに丸い形、先頭の絵に点が当たる', (_n, state, needsReview, hasImages) => {
    const onAction = vi.fn<(a: IdDocumentAction) => void>();
    const { container, getByText } = render(
      <InLockedZone>
        <IdScanLauncher className="pointer-events-auto" state={state as never} availability="online" customerKnown
          needsReview={needsReview} hasImages={hasImages} onAction={onAction} />
      </InLockedZone>,
    );
    const pill = container.querySelector(ID_PILL)!;
    expect(pill).not.toBeNull();
    expect(pill.textContent).toContain('本人确认');
    // 札の中の文字を持つ要素（▾ 付きなら左の釦、それ以外は札そのもの）の先頭の絵が点になる
    const dots = Array.from(container.querySelectorAll(DOT)).filter((d) => pill.contains(d));
    expect(dots).toHaveLength(1);
    // ▾ は点にしない
    const more = container.querySelector('[data-testid="id-scan-more"]');
    if (more) expect(more.querySelector('svg')).toBeNull();
    // 押せる札は押すと同じ作用（onAction）を呼ぶ
    if (hasImages) {
      fireEvent.click(getByText(/本人确认/).closest('button')!);
      expect(onAction).toHaveBeenCalledTimes(1);
    }
  });

  it('発票: 札そのものに丸い形と点、押すと onClick を呼ぶ', () => {
    const onClick = vi.fn();
    const { container } = render(
      <InLockedZone>
        <InvoiceRegistrationBadge state={{ kind: 'none' }} onClick={onClick} className="shrink-0" />
      </InLockedZone>,
    );
    const pills = INV_PILLS.flatMap((s) => Array.from(container.querySelectorAll(s)));
    expect(pills).toHaveLength(1);
    expect(pills[0].textContent).toContain('发票');
    expect(pills[0].querySelector(':scope > svg:first-child')?.matches(DOT)).toBe(true);
    fireEvent.click(pills[0]);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('並び（jsdom は配置を計算しないので CSS の宣言で固定）', () => {
  it('名刺の 1 段目は氏名の行（全幅）、札は入れ物を消して 2 段目へ、住所の札はその後ろ', () => {
    expect(decl(`${L} .entry-form__name > .entry-form__name-row`)).toMatch(/order: -1; flex: 0 0 100%/);
    expect(decl(`${L} .entry-form__identity-actions`)).toMatch(/display: contents/);
    expect(decl(`${L} .entry-form__name > .lc-address`)).toMatch(/order: 1/);
  });

  it('🔴 客カードの高さは v2 の 164px を超えない（枠 1＋上下の余白＋行の最小高さ）', () => {
    const row = Number(/min-height: (\d+)px/.exec(decl(`${L} .entry-form__identity`))?.[1]);
    const pad = /padding: (\d+)px \d+px/.exec(decl(`${L}.slip-paper`));
    expect(row).toBeGreaterThan(100);
    expect(pad).not.toBeNull();
    expect(1 + Number(pad![1]) * 2 + row + 1).toBeLessThanOrEqual(164);
  });

  it('右端は右へ寄せ（margin-left:auto）、使える項の無い「更多」は元の配置では場所も取らない', () => {
    expect(decl(`${L} .entry-zone-c`)).toMatch(/margin: 0 0 0 auto/);
    // 新しい配置（右栏）は席を残す（記入すると「取消」が入るので・裁定 333）。残す側は lockedCustomer.guard.test.ts
    expect(decl(".entry-form:not(.entry-form--rail) .entry-form__customer--locked .entry-zone-c > .entry-zone-more[data-empty='true']")).toMatch(/display: none/);
  });
});
