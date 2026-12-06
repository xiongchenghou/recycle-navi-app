import type { FieldTab } from './fieldModel';

/**
 * 車の段の「お客様」の格に出す名（任務 3・大王 11-08「外場は名前か会社名を出す。電話・住所は出さない」・後端と PC は #1567）。
 *
 * <ul>
 *   <li>格はいつも在る（v2・裁定 278〔仮番〕）。名が無い・来場が無いときは null（格の中は「—」）</li>
 *   <li>差し戻しの間も名を出す: 「内場から戻ってきました」の帯は大秤の格に入る（D 定稿 J3TefZ9opoLLkNSu9gMsxq）</li>
 * </ul>
 */
export function customerNameOf(tab: Pick<FieldTab, 'customerLabel'> | null | undefined): string | null {
  const name = tab?.customerLabel?.trim();
  return name ? name : null;
}
