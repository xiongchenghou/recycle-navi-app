import { counterAgentClient } from './counterAgent';

/** ボタンで依頼した氏名の筆跡だけを送る。操作員JWTの通路を使わない。 */
export async function recognizeHandwrittenName(sessionId: string, imageDataUrl: string, signal?: AbortSignal): Promise<string> {
  const requestId = crypto.randomUUID();
  const { data } = await counterAgentClient.post<{ requestId: string; text: string }>('/counter-agent/handwriting-name',
    { sessionId, requestId, imageDataUrl }, { signal, timeout: 65_000 });
  if (data.requestId !== requestId || typeof data.text !== 'string' || !data.text.trim() || data.text.length > 100) {
    throw new Error('Invalid handwriting result');
  }
  return data.text.trim();
}
