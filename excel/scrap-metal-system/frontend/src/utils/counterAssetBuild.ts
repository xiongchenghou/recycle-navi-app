/**
 * 受付 iPad が<b>古い JS を回し続ける</b>のを終わらせる（2026-09-19）。
 *
 * <h2>🔴 なぜ要るか —— 本番で実証された</h2>
 *
 * <p>2026-09-19、前端を 11:19 に配布した。その<b>後</b>（12:38）に立った受付を
 * 生産 DB で見たところ:</p>
 *
 * <pre>
 *   identity_confirmed_at  空        ← 本便で足した刻印が効いていない
 *   profile_confirmed_at   12:41     ← しかしこちらは書かれている
 *   submitted_json         無し      ← 本便で足した申告の相乗りも効いていない
 * </pre>
 *
 * <p>新しい JS では {@code advance('DETAILS', JSON.stringify({declared}))} が
 * <b>同じ 1 回の呼び出し</b>で両方を書く。片方だけ書かれたということは、
 * その呼び出しが申告を積んでいなかった ＝ <b>iPad は古い JS を回していた</b>。
 * （空の申告なら {@code '{"declared":{}}'} は非空なので後端は書く。だから
 * 「空だったから書かれなかった」ではない。）</p>
 *
 * <p>受付 iPad は<b>置きっぱなしの画面</b>で、開いた瞬間の JS を回し続ける。
 * 前端には版の確認も自動再読込も<b>一つも無かった</b>（`location.reload` は
 * 崩れた後の ErrorBoundary の手動釦 1 か所だけ）。
 * つまり<b>客の前の画面にだけ、直した物が永久に届かない</b>。
 * しかも画面は自分が古いとは言わないので、誰も気づけない。</p>
 *
 * <h2>🔴 いつ入れ替えてよいか</h2>
 *
 * <p><b>受付が 1 件も無いときだけ。</b>「段が待機に戻った」では<b>足りない</b>
 * （別窓の指摘・2026-09-19）:</p>
 * <ul>
 *   <li>新しい流れでは客が署名した後も明細の頁で操作員を待つ ——
 *       {@code step} は待機に戻らないまま数分経つ</li>
 *   <li>画面を閉じる時機は操作員が押すもので、自動ではない</li>
 *   <li>🔴 <b>客が打ちかけた字は浏览器の中にしか無い</b> ——
 *       iPad から PC へ返るのは頁を移る時と署名の時だけ。
 *       途中で読み込み直すと<b>客が入れた物が消える</b></li>
 * </ul>
 *
 * <p>だから条件は「受付そのものが無い」——<b>客が誰も居ない</b>状態に限る。
 * 待機画面には打ちかけの物が原理的に存在しないので、失う物が無い。
 * カウンターでは客と客の間に必ずこの瞬間が来る。</p>
 *
 * <h2>なぜ後端を通さないか</h2>
 *
 * <p>版の出どころは<b>配られた index.html そのもの</b>（Vite が入口の名前に
 * 中身のハッシュを入れる）。後端に版を持たせると、<b>前端だけ配った便で嘘をつく</b>
 * ——今日まさにそれが起きている（後端 11:07 / 前端 11:19 で別々に配った）。
 * {@code /counter-agent/poll} が運ぶのは PC の「いま更新」の依頼番号だけで（2026-10-27）、版は運ばない。</p>
 */

/** いま実際に動いている入口。{@code null} = 判らない（開発サーバ等）。 */
export function runningEntryAsset(doc: Pick<Document, 'querySelector'>): string | null {
  const el = doc.querySelector('script[type="module"][src*="/assets/index-"]');
  const src = el?.getAttribute('src') ?? null;
  return src ? entryAssetOf(src) : null;
}

/**
 * 文字列から入口の資産名を取り出す（`index.html` の中身でも `<script src>` でも同じ形）。
 *
 * <p>⚠️ <b>ハッシュだけを比べない。</b>同じハッシュが別の配布で再び現れることが実際に在る
 * （中身が同じなら Vite は同じ名前を出すので、間に他人の配布を挟んでも一致し得る）。
 * ここで見ているのは「<b>今動いている物と、いま配られている物が同じファイルか</b>」であって、
 * 「誰の版か」ではない。</p>
 */
export function entryAssetOf(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /index-[A-Za-z0-9_-]+\.js/.exec(text);
  return m ? m[0] : null;
}

export interface CounterBuildSwapInput {
  /** いま動いている入口。判らなければ null */
  running: string | null;
  /** いま配られている入口。取れなければ null */
  latest: string | null;
  /** この端末がいま受付を抱えているか。<b>抱えていれば絶対に入れ替えない</b> */
  hasSession: boolean;
  /**
   * この iPad が<b>いま音を鳴らせるか</b>（人が一度画面に触れた）。
   * 読み込み直すと iOS の錠が掛かり直し、次に誰かが触るまで頁の声が一声も出ない。
   */
  soundArmed: boolean;
  /** いまの時刻（日本時間の「時」だけを見る） */
  now: Date;
  /** PC の「いま更新」で頼まれたか（版が同じでも読み込み直す） */
  forced?: boolean;
}

/**
 * 🔴 <b>音の鳴る iPad を営業中に読み込み直さない</b>（大王 2026-10-27 問答卡「营业中不换版」）。
 *
 * <p>本番 2026-10-26 実測: 前端を 9 回配った日、iPad は配るたびに待機中に読み込み直し、
 * <b>その後の最初の客は毎回 P03「証明書を…置いてください」が鳴らなかった</b>
 * （iOS は読み込み直した頁では人が触れるまで音を出せない。客が「読み取る」を押した瞬間に
 * 錠が外れ、P03 は鳴りかけて P04 に切られる）。</p>
 *
 * <p>だから入れ替えは「鳴らせない端末（失う物が無い）」「夜（{@link COUNTER_BUILD_SWAP_NIGHT}）」
 * 「PC の受付端末頁の『いま更新』」の 3 つだけ。昼に配った OCR の直しは夜か手動で届く。</p>
 */
export const COUNTER_BUILD_SWAP_NIGHT = { fromHour: 20, toHour: 6 } as const;

const JST_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', hour: 'numeric', hourCycle: 'h23' });

/** 日本時間で夜（入れ替えてよい時間帯）か。端末の時区設定に頼らない */
export function isCounterBuildSwapNight(now: Date): boolean {
  const hour = Number(JST_HOUR.format(now)) % 24;
  return hour >= COUNTER_BUILD_SWAP_NIGHT.fromHour || hour < COUNTER_BUILD_SWAP_NIGHT.toHour;
}

/**
 * いま読み込み直してよいか。
 *
 * <p>🔴 <b>迷ったら「入れ替えない」へ倒す。</b>読み込み直しの代価は
 * <b>客が入れた物が消える</b>ことで、古い版で 1 人ぶん接客する代価より遥かに高い。</p>
 */
export function shouldSwapCounterBuild(input: CounterBuildSwapInput): boolean {
  if (input.hasSession) return false;            // 客が居る。何があっても触らない
  if (input.forced) return true;                 // 管理者が頼んだ（版が同じでも）
  if (!newerBuildAvailable(input.running, input.latest)) return false;
  if (!input.soundArmed) return true;            // まだ鳴らせない端末は読み込み直しても失う物が無い
  return isCounterBuildSwapNight(input.now);     // 🔴 鳴る端末は夜だけ（営業中の最初の客が無音になる）
}

/** sessionStorage に「この依頼はもう読み込み直した」を残す鍵（読み込み直しても同じタブなら残る） */
export const COUNTER_FORCED_RELOAD_DONE_KEY = 'counter.forcedReloadDone';

/**
 * PC の「いま更新」の依頼をまだ果たしていないか。
 * 後端は依頼を 10 分持ち続けるので、読み込み直した後の輪詢でも同じ番号が届く —— 果たした番号と同じなら無視する。
 */
export function forcedReloadPending(requestId: string | null | undefined, doneId: string | null | undefined): boolean {
  return typeof requestId === 'string' && requestId !== '' && requestId !== doneId;
}

/**
 * <b>いま配られている物が、いま動いている物と違うか</b>だけを言う。
 *
 * <p>🔴 {@link shouldSwapCounterBuild} と<b>意味が違う</b>ので分けてある ——
 * あちらは「読み込み直してよいか」（客が居れば false）。こちらは「新しい版が在るか」。
 * PC の開単頁は<b>自動では読み込み直さない</b>（下の注記）ので、要るのはこちらだけ。
 * 比較そのものは 1 か所（この関数）にしか無い。</p>
 *
 * <h2>🔴 なぜ PC は自動で読み込み直さないのか</h2>
 *
 * <p>{@code NewSlip.tsx} には {@code beforeunload} が在り、<b>プログラムから呼んだ
 * {@code location.reload()} でも浏览器の確認框が出る</b>（操作員が押した覚えのない框）。
 * しかも開単頁は iPad と違って「客が居ない瞬間」が構造的に存在しない ——
 * 伝票のタブは何枚も開いたまま一日中続く。だから<b>報せるだけ</b>にして、
 * 押す時機は操作員が決める（草稿は 1 秒防抖で端末に入るので、押しても入力は消えない）。</p>
 */
export function newerBuildAvailable(running: string | null, latest: string | null): boolean {
  if (!running || !latest) return false;   // 判らない＝何も言わない（開発サーバ等）
  return running !== latest;
}
