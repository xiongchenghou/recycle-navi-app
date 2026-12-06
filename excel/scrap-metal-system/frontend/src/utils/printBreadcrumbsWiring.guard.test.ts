import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/**
 * 面包屑（`printBreadcrumbs.ts`）を SlipForm へ結んだ形を固定する（2026-09-25 本番の固まり調査）。
 *
 * <p>🔴 <b>個人情報を残さない。</b> crumb の第 2 引数に置けるのは {@code tabId} と {@code slipId} だけ。
 * 型でも縛ってあるが、`as` や広い型を渡されると型は黙るので、呼び出しの字面でも見る。</p>
 *
 * <p>「印刷・出納帳へ記入」→ 保存 → 印刷 の要所に置いてあること（どれかが消えると、
 * 次に固まったとき「どこで止まったか」の区間が広がる）。</p>
 */
// 呼び出しを `);` まで丸ごと取る —— 第 2 引数の形（`{ ... } as never` 等）で取りこぼさないため
const calls = [...slipFormSrc.matchAll(/crumb\(\s*'([a-z.]+)'\s*(?:,\s*([^;]*?))?\s*\);/g)];

describe('SlipForm の面包屑', () => {
  it('呼び出しを字面で数えられる（0 件なら正規表現が外れている）', () => {
    expect(calls.length).toBeGreaterThanOrEqual(15);
  });

  it('第 2 引数は tabId / slipId だけの対象リテラル（顧客名・電話・住所を渡さない・型を外さない）', () => {
    for (const [, step, args] of calls) {
      if (!args) continue;
      // `{ ... }` 以外（`as never`・変数・関数呼び出し）は型の縛りを外せるので、それ自体を認めない
      const literal = /^\{([^{}]*)\}$/.exec(args.trim());
      expect(literal, `crumb('${step}') の第 2 引数が対象リテラルではない: ${args}`).not.toBeNull();
      const keys = literal![1].split(',').map((part) => part.split(':')[0].trim()).filter(Boolean);
      for (const k of keys) {
        expect(['tabId', 'slipId'], `crumb('${step}') に ${k} を渡している`).toContain(k);
      }
    }
  });

  it('保存と印刷の要所に置いてある', () => {
    const steps = new Set(calls.map(([, step]) => step));
    for (const s of ['exec.start', 'exec.save.begin', 'save.start', 'save.counter.read.begin',
      'save.counter.checked', 'save.validated', 'save.request.begin', 'save.request.end',
      'print.start', 'print.pdf.begin']) {
      expect(steps, `crumb('${s}') が無い`).toContain(s);
    }
  });
});
