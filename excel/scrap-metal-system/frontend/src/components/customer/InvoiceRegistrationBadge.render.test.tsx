// @vitest-environment jsdom
//
// 小札そのものの描画。何を出すかの判断は utils/invoiceRegistration.test.ts が固定しているので、
// ここで見るのは「決まった state が、名乗る文言・押せる形・現場で押せる寸法で出るか」だけ。
//
// ⚠️ 既定ロケールは中文（DEFAULT_LOCALE='zh-CN'）。日本語の断言を書くなら明示的に切り替える。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import InvoiceRegistrationBadge from './InvoiceRegistrationBadge';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { InvoiceBadgeState } from '../../utils/invoiceRegistration';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(cleanup);

/** hidden 以外の全状態。新しい状態を足したらここに足す（足さないと下の全称断言が素通りする） */
const VISIBLE_STATES: InvoiceBadgeState[] = [
  { kind: 'loading' },
  { kind: 'unknown' },
  { kind: 'none' },
  { kind: 'registered', value: 'T1234567890123' },
];

describe('InvoiceRegistrationBadge', () => {
  it('hidden は何も描かない（DOM に痕跡を残さない）', () => {
    const { container } = render(<InvoiceRegistrationBadge state={{ kind: 'hidden' }} onClick={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  /**
   * 今回の依頼そのもの。大王「怎么也得说一下这个是インボイス番号这个字眼吧」——
   * 以前は名目が無く `登録なし` / `T…` とだけ出ていて、押すまで何の番号か判らなかった。
   */
  it.each(VISIBLE_STATES.map((s) => [s.kind, s] as const))(
    '%s — どの状態でも「インボイス」と名乗る',
    (_kind, state) => {
      const { container } = render(<InvoiceRegistrationBadge state={state} />);
      expect(container.textContent).toContain('インボイス');
      expect(container.textContent).not.toContain('{value}'); // 差し込みの取りこぼし
    }
  );

  it('番号があるだけの旧数据は未确认として表示する', () => {
    render(<InvoiceRegistrationBadge state={{ kind: 'registered', value: 'T1234567890123' }} />);
    const el = screen.getByText('インボイス 申告・未確認');
    expect(el.className).toContain('slate');
    expect(el.className).not.toContain('accent-amber');
  });

  /**
   * 🔴 <b>番号を札へ出さない</b>（大王裁定 2026-09-20）。出していた頃は札だけで 218px あり、
   * 隣の `本人確認` の札と見出しを足すと容器 373px を必ず越えて見出し行が 2 行になり、
   * <b>顧客欄が 32px 伸びていた</b>（実測: 有番号 131px / 無番号 99px）。
   * 番号は説明（title）に残す ＝「隠した」のではなく「札から降ろした」。
   * この断言が落ちたら、幅が客ごとに変わる形へ戻っている。
   */
  it('番号は札に出さず、説明には残す（幅を客ごとに変えない）', () => {
    render(
      <InvoiceRegistrationBadge
        state={{ kind: 'registered', value: 'T1234567890123' }}
        verificationStatus="VERIFIED_REGISTERED"
      />
    );
    const el = screen.getByText('インボイス ✓');
    expect(el.textContent).not.toContain('T1234567890123');
    expect(el.getAttribute('title')).toContain('T1234567890123');
  });

  /**
   * 🔴 2026-10-07（大王 Q-07「客户坚持就让这么记录，我们没有就位查他到底是不是真的」・D の N49 小図）:
   * 番号が在るのに国税庁に無い ＝ 間違いではなく事実の表示。赤・琥珀（警告色）にしない。
   * 2026-10-23（大王「写清楚」）: 文言は「登録なし」（国税庁で確かめた結果。旧「申告・未確認」は未確認と紛れた）。
   */
  it('国税庁に無い番号は警告色にしない（青灰の中性色・「登録なし」）', () => {
    render(
      <InvoiceRegistrationBadge
        state={{ kind: 'registered', value: 'T9999999999999' }}
        verificationStatus="VERIFIED_NOT_FOUND"
      />
    );
    const el = screen.getByText('インボイス 登録なし');
    expect(el.className).toContain('slate');
    expect(el.className).not.toContain('accent-red');
    expect(el.className).not.toContain('accent-amber');
    expect(el.getAttribute('title')).toContain('T9999999999999');
    expect(el.getAttribute('title')).toContain('伝票には印刷しません');
  });

  it('🔴 個人事業主（主档に明示）の国税庁に無い番号は「申告どおり印刷します」（裁定 158〔仮番〕・伝票の実際と同じ）', () => {
    render(
      <InvoiceRegistrationBadge
        state={{ kind: 'registered', value: 'T2810754663577' }}
        verificationStatus="VERIFIED_NOT_FOUND"
        customerKind="SOLE_PROPRIETOR"
      />
    );
    const title = screen.getByText('インボイス 登録なし').getAttribute('title') ?? '';
    expect(title).toContain('申告どおり印刷します');
    expect(title).not.toContain('伝票には印刷しません');
  });

  it('国税庁で登録确认済みの番号は緑にする', () => {
    render(
      <InvoiceRegistrationBadge
        state={{ kind: 'registered', value: 'T1234567890123' }}
        verificationStatus="VERIFIED_REGISTERED"
        verificationSource="NTA_API"
      />
    );
    const el = screen.getByText('インボイス ✓');
    // 緑（大王裁定 2026-09-20）。隣の「本人確認 ✓」と同じ語彙で揃えた。
    // 2026-09-17 の「済んだ印は中性へ」を、この 2 つの札についてだけ上書きしている。
    expect(el.className).toContain('accent-green');
    expect(el.className).not.toContain('text-content-secondary');
  });

  /**
   * 個人客が登録番号を持たないのは普通のこと。ここを赤にすると、隣の
   * `本人確認 未取得`（法定の控えの欠落＝本当の欠陥）の赤が埋もれる。
   */
  it('「なし」は中性の灰。警告色にしない', () => {
    render(<InvoiceRegistrationBadge state={{ kind: 'none' }} />);
    const el = screen.getByText('インボイス 未入力');
    expect(el.className).toContain('border-dashed');
    expect(el.className).not.toContain('accent-red');
    expect(el.className).not.toContain('accent-amber');
  });

  it('「なし」の説明に、法人名から探せることを書く（押すまで判らなかった当の情報）', () => {
    render(<InvoiceRegistrationBadge state={{ kind: 'none' }} onClick={() => {}} />);
    expect(screen.getByRole('button').getAttribute('title')).toContain('法人名');
  });

  it('取得できなかったときは「なし」と言わず、押す道は残す', () => {
    const onClick = vi.fn();
    render(<InvoiceRegistrationBadge state={{ kind: 'unknown' }} onClick={onClick} />);
    const btn = screen.getByRole('button', { name: 'インボイス 未取得' });
    expect(btn.textContent).not.toContain('なし');
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('確認中は中立色（「なし」の顔をしない）', () => {
    render(<InvoiceRegistrationBadge state={{ kind: 'loading' }} />);
    const el = screen.getByText('インボイス 確認中…');
    expect(el.className).toContain('text-content-tertiary');
    expect(el.className).not.toContain('bg-surface-badge');
  });

  it('onClick が無ければ釦にしない（押しても何も起きない物を tab 順へ混ぜない）', () => {
    render(<InvoiceRegistrationBadge state={{ kind: 'none' }} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('インボイス 未入力')).toBeTruthy();
  });

  it('手機の押下寸法 48px（`md:min-h-0` ではなく `max-md:` で足す）', () => {
    render(<InvoiceRegistrationBadge state={{ kind: 'none' }} onClick={() => {}} />);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('max-md:min-h-touch');
    // `md:min-h-0` は呼び出し側の寸法指定を後勝ちで打ち消す（実測で 2 件事故った形）。
    // PC に宣言が 1 行も出ないことが「行の高さを増やさない」契約の担保
    expect(btn.className).not.toContain('md:min-h-0');
  });

  it('呼び出し側の className を潰さない（右端へ寄せる指定が乗る）', () => {
    render(<InvoiceRegistrationBadge state={{ kind: 'none' }} onClick={() => {}} className="ml-auto shrink-0" />);
    const cls = screen.getByRole('button').className;
    expect(cls).toContain('ml-auto');
    expect(cls).toContain('shrink-0');
  });

  it('言語を切り替えると文言も切り替わる（番号は説明の中で動かさない）', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<InvoiceRegistrationBadge state={{ kind: 'registered', value: 'T1234567890123' }} />);
    // 札の文言は訳されるが、番号は訳さずそのまま説明に残る
    const el = screen.getByText('发票 申报，未确认');
    expect(el.getAttribute('title')).toContain('T1234567890123');
  });
});
