import { describe, expect, it } from 'vitest';
import { findCounterNameMismatch, readDeclaredName } from './counterDeclaredDiff';

describe('客が名乗った名前と、PC で選んだ顧客の食い違い', () => {
  it('🔴 本番で通してしまった形 —— PC は「小林」、iPad は「試験 太郎」', () => {
    // 2026-09-19 実測: この便は受付から伝票の保存まで、どの画面も一言も言わなかった。
    expect(findCounterNameMismatch({ chosenCustomerName: '小林', declaredName: '試験 太郎' }))
      .toEqual({ chosen: '小林', declared: '試験 太郎' });
  });

  it('同じ相手なら黙る（空白の入り方だけが違う）', () => {
    expect(findCounterNameMismatch({ chosenCustomerName: '試験太郎', declaredName: '試験 太郎' })).toBeNull();
    expect(findCounterNameMismatch({ chosenCustomerName: '試験　太郎', declaredName: '試験太郎' })).toBeNull();
  });

  it('🔴 片方がもう片方を含むなら黙る —— 鳴りっぱなしにすると誰も読まなくなる', () => {
    expect(findCounterNameMismatch({ chosenCustomerName: '小林', declaredName: '小林 太郎' })).toBeNull();
    expect(findCounterNameMismatch({ chosenCustomerName: '（株）橘建', declaredName: '橘建' })).toBeNull();
  });

  it('どちらかが空なら黙る（人違いの証拠ではない）', () => {
    expect(findCounterNameMismatch({ chosenCustomerName: '', declaredName: '試験 太郎' })).toBeNull();
    expect(findCounterNameMismatch({ chosenCustomerName: '小林', declaredName: null })).toBeNull();
  });
});

describe('受付の返事から「客が名乗った名前」を取り出す', () => {
  it('個人は declared.name', () => {
    expect(readDeclaredName('{"declared":{"name":"試験 太郎","address":"東京都…"}}')).toBe('試験 太郎');
  });

  it('🔴 法人は<b>会社名</b>を見る —— PC で選んでいるのは会社なので、担当者と比べると毎回鳴る', () => {
    const json = '{"declared":{"party":"CORPORATE","name":"試験 太郎",'
      + '"company":{"name":"（株）橘建"},"contact":{"name":"試験 太郎"}}}';
    expect(readDeclaredName(json)).toBe('（株）橘建');
  });

  it('壊れた JSON・空・鍵が無い便は null（推測で埋めない）', () => {
    expect(readDeclaredName('{壊れている')).toBeNull();
    expect(readDeclaredName('')).toBeNull();
    expect(readDeclaredName('{"declared":{}}')).toBeNull();
    expect(readDeclaredName(null)).toBeNull();
  });
});
