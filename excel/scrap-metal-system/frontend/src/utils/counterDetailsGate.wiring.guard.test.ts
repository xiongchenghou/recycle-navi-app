import { describe, expect, it } from 'vitest';
import clientSrc from '../api/client.ts?raw';
import layoutSrc from '../components/Layout.tsx?raw';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/**
 * 🔴 門（お客様が確認した明細と伝票が合わない・大王 2026-09-27）の出口の繋ぎ目。
 * どの入口（印刷・出納帳へ記入・実行）で止められても窓が出るのは、HTTP の窓口が 1 か所で見つけるから。
 * 1 つ落ちると例外も赤も出ず、出口の無い 409 のトーストだけが残る（営業が詰まる形）。
 */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('門の出口の繋ぎ目', () => {
  it('母数', () => {
    expect(clientSrc.length).toBeGreaterThan(2_000);
    expect(slipFormSrc.length).toBeGreaterThan(100_000);
  });
  it('HTTP の窓口が門の応答を見つけて出来事を投げる', () => {
    expect(code(clientSrc)).toContain('readCounterGate(');
    expect(code(clientSrc)).toContain('new CustomEvent(COUNTER_GATE_EVENT');
  });
  it('窓は画面に 1 つだけ置く', () => {
    expect(code(layoutSrc).split('<CounterDetailsGateDialog />').length - 1).toBe(1);
  });
  it('伝票入力の画面が「明細を送る」の頼みを受け取る', () => {
    expect(code(slipFormSrc)).toContain('window.addEventListener(COUNTER_PUSH_DETAILS_EVENT, onPush)');
  });
});
