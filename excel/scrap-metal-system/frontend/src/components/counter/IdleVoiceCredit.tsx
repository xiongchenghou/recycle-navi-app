import { useSyncExternalStore } from 'react';
import { getCounterVoiceCredits, idleCreditText, subscribeCounterVoiceCredits } from '../../utils/counterVoiceSet';

/**
 * 待機画面の右下の「VOICEVOX:キャラ名」（VOICEVOX の規約が求める表記・D 草稿 v1・大王「照 v1 做，只放待机画面」）。
 *
 * <p>🔴 席はいつも在る（右下に浮いた固定の枠）。VOICEVOX の声を選んでいないときは字が空なだけで、
 * 出ても消えても他の物を 1px も動かさない（裁定 111）。待機画面の 2 つの顔（字・説明の短片）のどちらの上にも乗る。</p>
 */
export function IdleVoiceCredit() {
  const credits = useSyncExternalStore(subscribeCounterVoiceCredits, getCounterVoiceCredits);
  const text = idleCreditText(credits);
  return (
    <span data-testid="counter-idle-voice-credit" data-credit={text ? 'yes' : 'no'} aria-hidden={text ? undefined : true}
      className="pointer-events-none absolute bottom-3 right-4 z-10 block h-5 max-w-[50%] truncate text-right text-sm leading-5 text-neutral-400">
      {text ?? ''}
    </span>
  );
}
