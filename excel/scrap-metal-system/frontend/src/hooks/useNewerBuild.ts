import { useEffect, useState } from 'react';
import { entryAssetOf, newerBuildAvailable, runningEntryAsset } from '../utils/counterAssetBuild';

/** 見に行く間隔。iPad 側（`CounterTabletPage`）と揃えてある。 */
export const BUILD_LOOK_MS = 120_000;

/**
 * 「いま配られている前端が、この画面が回している物と違うか」を見張る。
 *
 * <p>版の出どころは<b>配られた `index.html` そのもの</b>（Vite が入口名に中身の
 * ハッシュを入れる）。後端に版を持たせると<b>前端だけ配った便で嘘をつく</b> ——
 * 2026-09-19 に実際に後端 11:07 / 前端 11:19 と別々に配っている。</p>
 *
 * <p>🔴 <b>ここは読み込み直さない。</b>返すのは真偽だけで、どうするかは呼ぶ側が決める。
 * PC は報せるだけ（`NewBuildBanner`）、iPad は客が居ないときだけ自分で入れ替える。</p>
 *
 * <p>⚠️ 取れなかった回は<b>黙って次を待つ</b>。ここで騒ぐと、回線が細い日に
 * 画面が赤くなり続ける。</p>
 */
export function useNewerBuild(): boolean {
  return useNewerBuildAsset() != null;
}

/**
 * 同じ見張りで、<b>いま配られている入口の名前</b>を返す（違わない間は null）。
 *
 * <p>「今回の更新内容」（`utils/releaseNotes.ts`）は、この名前が変わるたびに一覧を取り直す ——
 * 知らせが出たまま次の便が配られても、中身が古い便のままにならない。</p>
 */
export function useNewerBuildAsset(): string | null {
  const [latestAsset, setLatestAsset] = useState<string | null>(null);

  useEffect(() => {
    const running = runningEntryAsset(document);
    if (!running) return;   // 開発サーバ等。判らないなら何も言わない
    let stop = false;
    const look = async () => {
      if (stop) return;
      try {
        const res = await fetch(`/?t=${Date.now()}`, { cache: 'no-store' });
        const latest = entryAssetOf(await res.text());
        // 一度「新しい版が在る」と言ったら引っ込めない（今までどおり）。名前が同じなら state は変わらない
        if (!stop && newerBuildAvailable(running, latest)) setLatestAsset(latest);
      } catch {
        // 取れなかっただけ。次の刻みで見る
      }
    };
    const id = setInterval(() => { void look(); }, BUILD_LOOK_MS);
    return () => { stop = true; clearInterval(id); };
  }, []);

  return latestAsset;
}
