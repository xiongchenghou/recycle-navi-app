import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 外場の札から作る伝票は 1 枚目だけ来場 id を載せる（裁定 145〔仮番〕・後端 V182〔仮番〕で来場と結ぶ）。
 * 交易履歴でその伝票を作廃すると来場も終わる。続きの伝票（2 枚目以降）に載せると、
 * 続きの自動作廃で来場ごと終わってしまうので載せない。SlipForm の保存は描画テストで通せないので字面で守る。
 */
const src = codeOnly(SlipFormSource);

describe('外場の来場と伝票の結び', () => {
  it('1 枚目の作成に来場 id を載せる', () => {
    expect(src).toMatch(/slipApi\.create\(\{[\s\S]{0,400}\.\.\.\(currentTab\.fieldWork \? \{ fieldWorkId: currentTab\.fieldWork\.workId \} : \{\}\)/);
  });
  it('来場 id を載せるのは 1 か所だけ（続きの伝票の base は request から作るので載らない）', () => {
    expect(src.match(/fieldWorkId: currentTab\.fieldWork\.workId/g)?.length).toBe(1);
    expect(src).not.toMatch(/request\.fieldWorkId|fieldWorkId:[^,}]*\n[\s\S]{0,40}saveContinuationSlips/);
  });
});
