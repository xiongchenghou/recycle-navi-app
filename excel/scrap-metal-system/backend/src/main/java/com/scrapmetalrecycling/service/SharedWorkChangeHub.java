package com.scrapmetalrecycling.service;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 外場の共有作業（{@code shared_work_events}）が書かれたことを、待っている PC／外場へ<b>すぐ</b>知らせる合図。
 *
 * <p>大王 10-17「同じ伝票を 2 つの画面で、こちらで直せば向こうがすぐ変わる」。これまで PC は 3 秒、外場は 1 秒ごとに
 * 読みに来ていたので、変わってから映るまで最大その分だけ空待ちが入った。ここは<b>中身を運ばない</b> —— 「何かが変わった」
 * という番号だけを進め、受け取った側がいつもの読み（一覧・snapshot・events の游標）で中身を取りに行く。だから
 * 合図を取りこぼしても、待ちの期限（{@link #MAX_WAIT_MS}）で必ず読み直し、データの正しさは游標側だけで守られる。</p>
 *
 * <p>🔴 番号を進めるのは<b>書いた取引が確定した後</b>（afterCommit）。確定前に起こすと、起きた側が読んでも
 * まだ見えず、そのまま次の合図まで眠ってしまう。取引の外から呼ばれたら（試験など）その場で進める。</p>
 *
 * <p>11-09（外場実時同期 ①）: 答えに<b>「どの作業が変わったか」</b>（{@code changes}・作業 id だけ）を載せる。
 * 中身は今までどおり各自の資格で読みに行く（運ばないので資格の設計は変わらない）。受け取った側は
 * その作業だけを読み直せばよく、一覧の巡回をしなくて済む。<b>分からないとき</b>（初回・別の起動・覚えている
 * {@link #REMEMBERED} 個より古い・作業を言わない合図・班次が引けない）は {@code changes} を出さない＝全部読み直す。
 * 外場の待ち手には<b>自分の班次の作業だけ</b>を答え、他の班次の変化では起こさない（作業 id も漏らさない）。</p>
 *
 * <p>番号は起動ごとに作り直す（{@link #token()} に起動の印を含める）。再起動の前の番号で待ちに来た相手には即答し、
 * 読み直させる。EC2 は 1 台なのでメモリの中だけで足りる（2 台にするときは Postgres の LISTEN/NOTIFY へ替える）。</p>
 */
@Component
public class SharedWorkChangeHub {
    /** 待ちの上限。柜台の長ポーリング（{@code CounterSessionService#maxLongPollMillis}）と同じく nginx の 60 秒より十分短く。 */
    public static final long MAX_WAIT_MS = 25_000;
    /** 何番前までの「どの作業が変わったか」を覚えるか。これより古い番号で来た相手は全部読み直す */
    public static final int REMEMBERED = 1024;
    /** 1 回の答えに並べる作業の上限（作業 id 1 件 ≒ 39 バイト → 答えは 2.6KB ほどで頭打ち）。超えたら並べず全部読み直させる */
    public static final int MAX_CHANGES = 64;

    private final String boot = UUID.randomUUID().toString().substring(0, 8);
    private final AtomicLong version = new AtomicLong();
    private final CopyOnWriteArrayList<Runnable> waiters = new CopyOnWriteArrayList<>();
    /** 番号 n の変化 = changed[n % REMEMBERED]（作業 id・作業を言わない合図は null）。{@link #version} と同じ錠で書く */
    private final UUID[] changed = new UUID[REMEMBERED];
    /** 作業 → 班次（作業の班次は変わらないので覚えておく）。引けなければ入れない */
    private final Map<UUID, UUID> shiftCache = new ConcurrentHashMap<>();
    private Function<UUID, UUID> shiftOf;

    public SharedWorkChangeHub() {
        this(null);
    }

    /** 試験用: 作業 → 班次を直接渡す */
    SharedWorkChangeHub(Function<UUID, UUID> shiftOf) {
        this.shiftOf = shiftOf;
    }

    @Autowired(required = false)
    void setJdbc(JdbcTemplate jdbc) {
        if (shiftOf == null && jdbc != null) shiftOf = work -> {
            List<UUID> rows = jdbc.queryForList("SELECT scope_shift_id FROM shared_works WHERE id=?", UUID.class, work);
            return rows.isEmpty() ? null : rows.get(0);
        };
    }

    /** いまの番号（{@code 起動の印:番号}）。 */
    public String token() {
        return boot + ":" + version.get();
    }

    /** {@code known} が今の番号と違えば（再起動・知らない・空を含む）待たずに答えてよい。 */
    public boolean changedSince(String known) {
        return known == null || !known.equals(token());
    }

    /** 作業を言わない旧い呼び方。受け取った側は全部読み直す（作業が分かる所では {@link #afterCommit(UUID)} を使う）。 */
    public void afterCommit() {
        afterCommit(null);
    }

    /**
     * 共有作業を書いた取引の中から呼ぶ。確定した後で番号を進め、待ち手を起こす。
     * 班次は取引の中で引いておく（確定後の後片付けの中で DB を読まない）。
     */
    public void afterCommit(UUID work) {
        if (work != null) shiftFor(work);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    bump(work);
                }
            });
        } else {
            bump(work);
        }
    }

    /**
     * 待ちの応答。{@code token} は次の待ちにそのまま渡す。{@code changes} は前の番号から後に変わった作業の id
     * （空＝何も変わっていない・null＝分からないので全部読み直す。null は Jackson の non_null で消える）。
     */
    public record WaitReply(String token, List<String> changes) {
        public WaitReply(String token) {
            this(token, null);
        }
    }

    /** 職員（PC）の待ち。全部の班次の変化を聞く。 */
    public DeferredResult<ResponseEntity<WaitReply>> await(String known) {
        return await(known, null);
    }

    /**
     * {@code known} から番号が進むまで最大 {@link #MAX_WAIT_MS} 待つ。進んでいれば（再起動・初回を含む）即答、
     * 期限まで何も無ければ同じ番号で答える（呼んだ側はいつもの読みを 1 回して、また待ちに来る）。
     * {@code shift} を渡すと（外場）その班次の作業の変化だけで起き、その作業だけを答える。
     */
    public DeferredResult<ResponseEntity<WaitReply>> await(String known, UUID shift) {
        DeferredResult<ResponseEntity<WaitReply>> deferred =
                new DeferredResult<>(MAX_WAIT_MS, () -> ResponseEntity.ok(timeoutReply(known, shift)));
        WaitReply now = answer(known, shift);
        if (now != null) {
            deferred.setResult(ResponseEntity.ok(now));
            return deferred;
        }
        Runnable waiter = () -> {
            WaitReply r = answer(known, shift);
            if (r != null) deferred.setResult(ResponseEntity.ok(r));
        };
        deferred.onCompletion(() -> waiters.remove(waiter));
        waiters.add(waiter);
        // 判定と登録の隙に進んだ番号を取りこぼさない一度きりの再確認（柜台 /poll と同じ形）
        waiter.run();
        return deferred;
    }

    /** 期限の答え。待っている間に自分に関わる変化が無かったなら changes=[]（その間の他の班次の変化は飛ばしてよい） */
    WaitReply timeoutReply(String known, UUID shift) {
        WaitReply r = answer(known, shift);
        return r != null ? r : new WaitReply(token(), List.of());
    }

    int waiterCount() {
        return waiters.size();
    }

    /**
     * 今すぐ答えるべきなら答え、待つべきなら null。答える＝番号が分からない（初回・別の起動）か、
     * {@code known} より後に自分に関わる変化がある。外場が他の班次の変化だけを見送った場合も、
     * 返す番号は今の番号（次の待ちで同じ変化を数え直さない）。
     */
    private synchronized WaitReply answer(String known, UUID shift) {
        long current = version.get();
        String token = boot + ":" + current;
        Long from = parse(known);
        if (from == null || from > current) return new WaitReply(token, null);
        if (from == current) return null;
        if (current - from > REMEMBERED) return new WaitReply(token, null);
        Set<String> works = new LinkedHashSet<>();
        for (long n = from + 1; n <= current; n++) {
            UUID work = changed[(int) (n % REMEMBERED)];
            if (work == null) return new WaitReply(token, null);
            if (shift != null) {
                UUID s = shiftCache.get(work);   // 引くのは書いた取引の中だけ（ここは確定後の後片付けの中かもしれない）
                if (s == null) return new WaitReply(token, null);
                if (!s.equals(shift)) continue;
            }
            works.add(work.toString());
            if (works.size() > MAX_CHANGES) return new WaitReply(token, null);
        }
        // 外場で自分に関わる変化が無かった: 番号だけ進めた答えは返さず待ち続ける（他の班次の書き込みで起こさない）
        if (works.isEmpty()) return null;
        return new WaitReply(token, new ArrayList<>(works));
    }

    private Long parse(String known) {
        if (known == null) return null;
        int colon = known.lastIndexOf(':');
        if (colon < 0 || !known.substring(0, colon).equals(boot)) return null;
        try {
            return Long.parseLong(known.substring(colon + 1));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private UUID shiftFor(UUID work) {
        UUID cached = shiftCache.get(work);
        if (cached != null || shiftOf == null) return cached;
        UUID s;
        try {
            s = shiftOf.apply(work);
        } catch (RuntimeException e) {
            return null;   // 引けなければ相手に全部読み直させる（合図そのものは落とさない）
        }
        if (s != null) shiftCache.put(work, s);
        return s;
    }

    private void bump(UUID work) {
        synchronized (this) {
            long n = version.incrementAndGet();
            changed[(int) (n % REMEMBERED)] = work;
        }
        for (Runnable waiter : waiters) {
            try {
                waiter.run();
            } catch (RuntimeException ignored) {
                // 1 つの待ち手の失敗で他を起こし損ねない（待ち手は期限で必ず終わる）
            }
        }
    }
}
