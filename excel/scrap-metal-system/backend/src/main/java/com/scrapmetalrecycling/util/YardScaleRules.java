package com.scrapmetalrecycling.util;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 「いま大秤の上に居る車」（大王 2026-11-24 問答卡「读得稳就直接填」・D 稿 KiDWLsH5 情形 8〜15）。
 *
 * <p>開単で F8（総重量）／F9（皮重）を押した瞬間、画面はここに聞く。答えは 5 つ:</p>
 * <ul>
 *   <li>{@link State#SOLID} —— 束の中の一連番号が<b>1 つだけ</b>で、地名・分類番号・かなも多数決（2 票から）で揃った。
 *       <b>カメラは 1 台でよい</b>（同じカメラの 2 枚で揃えばよい・大王 2026-11-24 問答卡「一台读全就填」）。
 *       詳細は 1 枚では決めない —— 11-24 の回放（伝票の車牌詳細と照合）で、1 枚だけの地名・かなは
 *       認めた 4 台中 3 台で食い違った。2 票の多数決なら食い違い 0（ただし 38 台中 1 台）。
 *       画面は車号が空（または青の未確定）なら<b>直接書く</b>（254「不自動写」の例外は F8／F9 のこの一押しだけ）</li>
 *   <li>{@link State#WEAK} —— 番号は読めたが詳細が揃わない。画面は青の未確定にするだけ（Enter で書く）</li>
 *   <li>{@link State#READING} —— 写ったばかりでまだ読んでいて、まだ番号が 2 票で揃っていない。画面は少し後に聞き直す。
 *       連写（2026-11-25）では車が居る間ずっと次の写りが来るので、<b>揃った後は残りを待たない</b></li>
 *   <li>{@link State#AMBIGUOUS} —— 違う一連番号が割れた（{@link YardSerialVote}）。どちらも採らない</li>
 *   <li>{@link State#NONE} —— 大秤のカメラに最近の車が無い・読めなかった。画面は車号に何もしない</li>
 * </ul>
 *
 * <p>判断の芯は {@link YardArrivalRules} と同じ: <b>迷ったら書かない</b>。</p>
 */
public final class YardScaleRules {

    /** 一度の乗り込みで写る読みの幅（秒）。この幅より前の読みは前の車。 */
    public static final int BURST_SECONDS = 90;

    /** 写ってからこれだけの間 PENDING なら「読んでいる最中」。過ぎたら読めなかったと見る。 */
    public static final int READING_FRESH_SECONDS = 30;

    public enum State { SOLID, WEAK, READING, AMBIGUOUS, NONE }

    private YardScaleRules() {}

    /**
     * 大秤のカメラの 1 枚（{@code yard_vehicle_events} の 1 行）。
     *
     * @param readStatus {@code PENDING}／{@code DONE}／{@code FAILED}／{@code SKIPPED}
     * @param serial     一連番号。読めなかったら null
     * @param partial    欠けた読み（{@link YardSerialVote#partial}）。無ければ null
     */
    public record Shot(long eventId, String cameraId, String readStatus, String serial,
                       String region, String classNo, String kana, LocalDateTime receivedAt, boolean hasImage,
                       LocalDateTime at, String partial) {
        public Shot(long eventId, String cameraId, String readStatus, String serial,
                    String region, String classNo, String kana, LocalDateTime receivedAt, boolean hasImage, LocalDateTime at) {
            this(eventId, cameraId, readStatus, serial, region, classNo, kana, receivedAt, hasImage, at, null);
        }

        /** 写った時刻が分からなければ受け取った時刻。 */
        public Shot(long eventId, String cameraId, String readStatus, String serial,
                    String region, String classNo, String kana, LocalDateTime receivedAt, boolean hasImage) {
            this(eventId, cameraId, readStatus, serial, region, classNo, kana, receivedAt, hasImage, receivedAt);
        }
    }

    /**
     * 大秤の一度の乗り降り（{@code scale_history_events} の {@code trip_started_at} が同じ行）。
     * この間に写った車が「量られた車」で、前後の写りは前の車・後の車。
     *
     * <p>2026-11-24 の本番の写りを伝票と突き合わせた実測（番号の読み・カメラ 3 台）: 乗っている間は 合 65・違 8、
     * 上秤の 30 秒前〜6 秒前は 合 0・違 5、降りた後は 合 6・違 10。だから余白は時計のずれぶん（5 秒）だけにする。</p>
     *
     * @param start     上秤の時刻
     * @param end       最後に止まった値が終わった時刻（降り始め）。分からなければ null
     * @param open      まだ秤の上に居る（止まった値が続いている）
     * @param nextStart 次の乗り降りの始まり。まだ無ければ null
     */
    public record Trip(LocalDateTime start, LocalDateTime end, boolean open, LocalDateTime nextStart) {
        /** 上秤の時刻だけ分かるとき。 */
        public static Trip startingAt(LocalDateTime start) {
            return new Trip(start, null, false, null);
        }

        public LocalDateTime from() {
            return start.minusSeconds(TRIP_MARGIN_SECONDS);
        }

        /** {@code at} に写った物がこの乗り降りの車か。{@code t}（量った時刻）までは必ず秤の上に居た。 */
        public boolean covers(LocalDateTime at, LocalDateTime t) {
            if (at.isBefore(from())) return false;
            if (nextStart != null && !at.isBefore(nextStart)) return false;
            if (open) return true;
            LocalDateTime last = end == null || (t != null && t.isAfter(end)) ? t : end;
            return last != null && !at.isAfter(last.plusSeconds(TRIP_MARGIN_SECONDS));
        }
    }

    /**
     * 答え。{@code plateNo} などは SOLID／WEAK のときだけ入る。
     *
     * @param cameras その一連番号を読んだカメラの台数
     * @param trip    どの乗り降りの答えか（{@code scale_history_events} の行）。画面は聞き直すときこれを返す ——
     *                待っている間に次の車が乗っても、押したときの車を聞き続けるため
     */
    public record ScaleNow(State state, Long eventId, String plateNo, String region, String classNo, String kana,
                           boolean full, Long imageEventId, LocalDateTime seenAt, int cameras, Long trip) {
        static ScaleNow of(State state) {
            return new ScaleNow(state, null, null, null, null, null, false, null, null, 0, null);
        }

        ScaleNow withState(State state) {
            return new ScaleNow(state, eventId, plateNo, region, classNo, kana, full, imageEventId, seenAt, cameras, trip);
        }

        public ScaleNow withTrip(Long trip) {
            return new ScaleNow(state, eventId, plateNo, region, classNo, kana, full, imageEventId, seenAt, cameras, trip);
        }
    }

    /**
     * 答えと、その元になった票。{@code region} などは揃わなかったときも、票の決まった物だけ入る
     * （過去の伝票で残りを補うため。画面へは {@link #answer} だけを返す）。
     *
     * @param agreed 一連番号が 2 票以上で揃った
     */
    public record Voted(ScaleNow answer, boolean agreed, String region, String classNo, String kana) {
        static Voted of(State state) {
            return new Voted(ScaleNow.of(state), false, null, null, null);
        }
    }

    /**
     * @param shots     大秤のカメラの最近の読み（順不同）
     * @param dismissed 操作員が「この車は不要」にした一連番号（居なかったことにする）
     * @param now       サーバの今
     */
    public static ScaleNow decide(List<Shot> shots, Set<String> dismissed, LocalDateTime now) {
        return decide(shots, dismissed, now, null);
    }

    /**
     * @param tripStartedAt 上秤の時刻。分かれば、SOLID には上秤<b>以後</b>の写りが 1 枚は要る
     *                      （余白の数秒に写った前の車だけでは確かと言わない）
     */
    public static ScaleNow decide(List<Shot> shots, Set<String> dismissed, LocalDateTime now, LocalDateTime tripStartedAt) {
        return decideVoted(shots, dismissed, now, tripStartedAt).answer();
    }

    /** {@link #decide} と同じ判断に、票を添えて返す。 */
    public static Voted decideVoted(List<Shot> shots, Set<String> dismissed, LocalDateTime now, LocalDateTime tripStartedAt) {
        List<Shot> live = new ArrayList<>();
        for (Shot s : shots) {
            if (s == null || s.receivedAt() == null) continue;
            if (s.serial() != null && dismissed != null && dismissed.contains(s.serial())) continue;
            if (YardSerialVote.belongsTo(s.partial(), dismissed)) continue;
            live.add(s);
        }
        if (live.isEmpty()) return Voted.of(State.NONE);
        live.sort(Comparator.comparing(Shot::receivedAt).thenComparingLong(Shot::eventId).reversed());
        LocalDateTime burstStart = live.get(0).receivedAt().minusSeconds(BURST_SECONDS);
        List<Shot> burst = live.stream().filter(s -> !s.receivedAt().isBefore(burstStart)).toList();

        boolean reading = burst.stream().anyMatch(s -> "PENDING".equals(s.readStatus())
                && now != null && !s.receivedAt().isBefore(now.minusSeconds(READING_FRESH_SECONDS)));
        List<Shot> done = burst.stream().filter(s -> "DONE".equals(s.readStatus())).toList();
        YardSerialVote.Result vote = YardSerialVote.decide(done.stream().map(Shot::serial).toList(),
                done.stream().map(Shot::partial).toList());
        // まだ揃っていないなら、読んでいる最中の写りを待つ（揃った後は待たない —— 連写では次々に来る）
        if (reading && vote.kind() != YardSerialVote.Kind.AGREED) return Voted.of(State.READING);
        if (vote.kind() == YardSerialVote.Kind.NONE) return Voted.of(State.NONE);
        if (vote.kind() == YardSerialVote.Kind.AMBIGUOUS) return Voted.of(State.AMBIGUOUS);

        String serial = vote.serial();
        List<Shot> read = done.stream().filter(s -> serial.equals(s.serial())).toList();
        List<YardArrivalRules.Sighting> votes = read.stream()
                .map(s -> new YardArrivalRules.Sighting(s.eventId(), s.serial(), s.region(), s.classNo(), s.kana(),
                        s.receivedAt(), s.hasImage(), s.cameraId()))
                .toList();
        String region = detail(votes, YardArrivalRules.Sighting::region);
        String classNo = detail(votes, YardArrivalRules.Sighting::classNo);
        String kana = detail(votes, YardArrivalRules.Sighting::kana);
        boolean full = region != null && classNo != null && kana != null;
        int cameras = (int) read.stream().map(Shot::cameraId).filter(c -> c != null && !c.isBlank()).distinct().count();
        Shot newest = read.get(0);
        Long imageEventId = read.stream().filter(Shot::hasImage).map(Shot::eventId).findFirst().orElse(null);
        boolean own = tripStartedAt == null || read.stream().anyMatch(s -> !s.at().isBefore(tripStartedAt));
        State state = full && own ? State.SOLID : State.WEAK;
        return new Voted(new ScaleNow(state, newest.eventId(), serial,
                full ? region : null, full ? classNo : null, full ? kana : null, full,
                imageEventId, newest.receivedAt(), cameras, null),
                vote.kind() == YardSerialVote.Kind.AGREED, region, classNo, kana);
    }

    /** 枚数が増えると、同じ読み違いが 2 票そろうこともある。番号を読めた枚数のこの割合（％）に届かない値は採らない。 */
    static final int DETAIL_SHARE_PERCENT = 40;

    /** 地名・分類番号・かなの多数決。{@link YardArrivalRules#majority} に、枚数に応じた下限を足す。 */
    private static String detail(List<YardArrivalRules.Sighting> votes,
                                 java.util.function.Function<YardArrivalRules.Sighting, String> field) {
        String best = YardArrivalRules.majority(votes, field);
        if (best == null) return null;
        long n = votes.stream().map(field).filter(best::equals).count();
        return n * 100 >= (long) votes.size() * DETAIL_SHARE_PERCENT ? best : null;
    }

    // ───────────────────── 過去の伝票で補う・突き合わせる ─────────────────────

    /** 車牌詳細（地名・分類番号・かな）。 */
    public record Detail(String region, String classNo, String kana) {}

    /**
     * 過去の伝票（同じ一連番号・詳細が全部ある物）で答えを補う（大王 2026-11-25 問答卡「车号＋假名查过去单子补全」）。
     * <ul>
     *   <li>番号が 2 票で揃い、<b>かなも票で決まり</b>、カメラの票と食い違わない過去の詳細が<b>ちょうど 1 通り</b>
     *       → その詳細を添えた WEAK（青の未確定・Enter で四つとも入る。自動では書かない）。
     *       30 日 1,853 枚の照合: 番号＋かなで 1 通りに決まるのは 60%、うち一致 97.9%。番号だけなら 88% なので補わない</li>
     *   <li>SOLID でも、その番号の過去の伝票が在るのに<b>どれとも詳細が違う</b> → WEAK に下げる（直接は書かず、人が見る）</li>
     * </ul>
     */
    public static ScaleNow withHistory(Voted voted, List<Detail> history) {
        ScaleNow a = voted.answer();
        if (history == null || history.isEmpty() || a.plateNo() == null) return a;
        Set<Detail> known = new LinkedHashSet<>(history);
        if (a.state() == State.SOLID) {
            return known.contains(new Detail(a.region(), a.classNo(), a.kana())) ? a : a.withState(State.WEAK);
        }
        if (a.state() != State.WEAK || a.full() || voted.kana() == null) return a;   // かなが票で決まる＝番号は 2 枚で揃っている
        List<Detail> fit = known.stream()
                .filter(d -> voted.kana().equals(d.kana()))
                .filter(d -> voted.region() == null || voted.region().equals(d.region()))
                .filter(d -> voted.classNo() == null || voted.classNo().equals(d.classNo()))
                .toList();
        if (fit.size() != 1) return a;
        Detail d = fit.get(0);
        return new ScaleNow(State.WEAK, a.eventId(), a.plateNo(), d.region(), d.classNo(), d.kana(), true,
                a.imageEventId(), a.seenAt(), a.cameras(), a.trip());
    }

    // ───────────────────── 量った時刻の車（scaleAt）─────────────────────

    /** 乗り降りの前後の余白（秒）。秤の時計とカメラの時計のずれぶんだけ（広げると前後の車を借りる・{@link Trip}）。 */
    public static final int TRIP_MARGIN_SECONDS = 5;

    /** 上秤の時刻が分からないとき、量った時刻より後に見る余白（秒）。 */
    public static final int AFTER_SECONDS = 30;

    /** 上秤の時刻が分からないときに遡る上限（秒）。 */
    public static final int LOOKBACK_SECONDS = 300;

    /** 車両として数える {@code vehicle_type}。{@code none}（人だけ・何も無い）は数えない。 */
    public static final Set<String> VEHICLE_TYPES = Set.of("truck", "forklift", "cart", "machine");

    /**
     * 量った時刻の車の答え（秤の記録が持つ・2.6 窓との約束 2026-11-24）。
     * <ul>
     *   <li>{@code SOLID}／{@code WEAK}／{@code AMBIGUOUS}／{@code NONE} は {@link #decide} と同じ意味</li>
     *   <li>{@code UNPLATED} —— 車両は写ったがナンバーが無い・読めない（フォークリフト・台車・重機、ナンバーの見えないトラック）</li>
     *   <li>{@code UNREAD} —— その時刻の写りがまだ読まれていない・読まなかった（PENDING／SKIPPED／FAILED）</li>
     * </ul>
     */
    public enum AtState { SOLID, WEAK, UNPLATED, UNREAD, AMBIGUOUS, NONE }

    /**
     * 大秤のカメラの 1 枚（量った時刻の判断用）。
     *
     * @param at          写った時刻（JST）。呼び出し側が captured_at か received_at を選んで入れる
     * @param vehicleType {@code truck}／{@code forklift}／{@code cart}／{@code machine}／{@code none}。旧い行は null
     */
    public record AtShot(long eventId, String cameraId, String readStatus, String serial,
                         String region, String classNo, String kana, String vehicleType,
                         LocalDateTime at, boolean hasImage, String partial) {
        public AtShot(long eventId, String cameraId, String readStatus, String serial,
                      String region, String classNo, String kana, String vehicleType, LocalDateTime at, boolean hasImage) {
            this(eventId, cameraId, readStatus, serial, region, classNo, kana, vehicleType, at, hasImage, null);
        }
    }

    /**
     * @param vehicleType 写った物の多数（UNPLATED のとき何だったか）。分からなければ null
     */
    public record ScaleAt(AtState state, Long eventId, String plateNo, String region, String classNo, String kana,
                          boolean full, Long imageEventId, LocalDateTime seenAt, int cameras, String vehicleType) {
        static ScaleAt of(AtState state) {
            return new ScaleAt(state, null, null, null, null, null, false, null, null, 0, null);
        }

        static ScaleAt of(AtState state, String vehicleType) {
            return new ScaleAt(state, null, null, null, null, null, false, null, null, 0, vehicleType);
        }
    }

    /** 上秤の時刻だけ分かるとき（降りた時刻は分からない）。 */
    public static ScaleAt decideAt(List<AtShot> shots, Set<String> dismissed, LocalDateTime t, LocalDateTime tripStartedAt) {
        return decideAt(shots, dismissed, t,
                t != null && tripStartedAt != null && !tripStartedAt.isAfter(t) ? Trip.startingAt(tripStartedAt) : null);
    }

    /**
     * 量った時刻 {@code t} に大秤の上に居た車。
     *
     * <p><b>乗り降りが分かるとき</b>は秤に乗っている間（前後 5 秒）の写りだけを見る（{@link Trip}）。
     * 前の車は上秤の前、後の車は降りた後なので借りてこない。まだ秤の上に居て確かと言えないなら UNREAD
     * （降りるまでに写りが増える）。SOLID には上秤以後の写りが 1 枚は要る。</p>
     *
     * <p><b>分からないとき</b>は t から 5 分まで遡り、いちばん新しい車の写りから 90 秒の束だけを見る
     * （後の車が前の車を消す）。t より前に写りが 1 枚も無いときだけ t の後 30 秒を見るが、後の車かもしれないので SOLID にはしない。</p>
     *
     * <p>どちらも<b>読んでいる最中（PENDING）の写りが残る間は確かめない</b>（UNREAD）。
     * 読めなかった・読まなかった（FAILED／SKIPPED）写りは、上秤以後の写りで揃っていれば妨げない。</p>
     *
     * @param shots     大秤のカメラの写り（順不同・窓より広くてよい）
     * @param dismissed 操作員が「この車は不要」にした一連番号
     * @param t         量った時刻（JST）
     * @param trip      乗り降り。分からなければ null
     */
    public static ScaleAt decideAt(List<AtShot> shots, Set<String> dismissed, LocalDateTime t, Trip trip) {
        if (t == null || shots == null) return ScaleAt.of(AtState.NONE);
        boolean known = trip != null && trip.start() != null && !trip.start().isAfter(t);
        List<AtShot> chosen = new ArrayList<>();
        for (AtShot s : shots) {
            if (s == null || s.at() == null) continue;
            if (known ? !trip.covers(s.at(), t)
                    : s.at().isBefore(t.minusSeconds(LOOKBACK_SECONDS)) || s.at().isAfter(t.plusSeconds(AFTER_SECONDS))) continue;
            if (s.serial() != null && dismissed != null && dismissed.contains(s.serial())) continue;
            if (YardSerialVote.belongsTo(s.partial(), dismissed)) continue;
            if (!countsAsVehicle(s)) continue;
            chosen.add(s);
        }
        boolean open = known && trip.open();
        if (chosen.isEmpty()) return ScaleAt.of(open ? AtState.UNREAD : AtState.NONE);

        boolean onlyAfter = false;
        if (!known) {
            // 上秤が分からない: 後の車が前の車を消す。t より前ならいちばん新しい写りから、後ならいちばん古い写りから 90 秒
            List<AtShot> before = chosen.stream().filter(s -> !s.at().isAfter(t)).toList();
            if (!before.isEmpty()) {
                chosen = new ArrayList<>(before);
                LocalDateTime last = chosen.stream().map(AtShot::at).max(Comparator.naturalOrder()).orElseThrow();
                chosen.removeIf(s -> s.at().isBefore(last.minusSeconds(BURST_SECONDS)));
            } else {
                onlyAfter = true;
                LocalDateTime first = chosen.stream().map(AtShot::at).min(Comparator.naturalOrder()).orElseThrow();
                chosen.removeIf(s -> s.at().isAfter(first.plusSeconds(BURST_SECONDS)));
            }
        }
        chosen.sort(Comparator.comparing(AtShot::at).thenComparingLong(AtShot::eventId).reversed());

        boolean unread = chosen.stream().anyMatch(s -> !"DONE".equals(s.readStatus()));
        boolean pending = chosen.stream().anyMatch(s -> "PENDING".equals(s.readStatus()));
        List<AtShot> done = chosen.stream().filter(s -> "DONE".equals(s.readStatus())).toList();
        YardSerialVote.Result vote = YardSerialVote.decide(done.stream().map(AtShot::serial).toList(),
                done.stream().map(AtShot::partial).toList());
        if (vote.kind() == YardSerialVote.Kind.AMBIGUOUS) {
            // 連写の途中では 1 対 1 に割れても、残りの写りで決まることがある。まだ来る・まだ読む間は確定にしない
            return ScaleAt.of(pending || open ? AtState.UNREAD : AtState.AMBIGUOUS);
        }
        if (vote.kind() == YardSerialVote.Kind.NONE) {
            if (unread || open) return ScaleAt.of(AtState.UNREAD);
            return ScaleAt.of(AtState.UNPLATED, majorityType(chosen));
        }

        String serial = vote.serial();
        List<AtShot> read = done.stream().filter(s -> serial.equals(s.serial())).toList();
        List<YardArrivalRules.Sighting> votes = read.stream()
                .map(s -> new YardArrivalRules.Sighting(s.eventId(), s.serial(), s.region(), s.classNo(), s.kana(),
                        s.at(), s.hasImage(), s.cameraId()))
                .toList();
        String region = detail(votes, YardArrivalRules.Sighting::region);
        String classNo = detail(votes, YardArrivalRules.Sighting::classNo);
        String kana = detail(votes, YardArrivalRules.Sighting::kana);
        boolean full = region != null && classNo != null && kana != null;
        int cameras = (int) read.stream().map(AtShot::cameraId).filter(c -> c != null && !c.isBlank()).distinct().count();
        boolean own = known ? read.stream().anyMatch(s -> !s.at().isBefore(trip.start())) : !onlyAfter;
        boolean solid = full && own && !pending;
        // 確かでないまま、まだ読んでいない写りが残っている・まだ秤の上に居る → 確かめられるまで UNREAD
        if (!solid && (unread || open)) return ScaleAt.of(AtState.UNREAD);
        AtShot newest = read.get(0);
        Long imageEventId = read.stream().filter(AtShot::hasImage).map(AtShot::eventId).findFirst().orElse(null);
        return new ScaleAt(solid ? AtState.SOLID : AtState.WEAK, newest.eventId(), serial,
                full ? region : null, full ? classNo : null, full ? kana : null, full,
                imageEventId, newest.at(), cameras, majorityType(read));
    }

    /**
     * 読み終えて一連番号も無い写りは、車両が写っていたと分かるときだけ数える。
     * 人だけ（{@code none}）と、車両の種類を持たない旧い行は数えない —— 「ナンバーの無い車が居た」と言い切れない。
     */
    private static boolean countsAsVehicle(AtShot s) {
        if (!"DONE".equals(s.readStatus())) return true;          // まだ分からない物は数える（迷ったら書かない側）
        if ((s.serial() != null && !s.serial().isBlank()) || s.partial() != null) return true;   // ナンバーが写った
        return s.vehicleType() != null && VEHICLE_TYPES.contains(s.vehicleType());
    }

    private static String majorityType(List<AtShot> shots) {
        java.util.Map<String, Integer> n = new java.util.HashMap<>();
        for (AtShot s : shots) {
            if (s.vehicleType() != null && VEHICLE_TYPES.contains(s.vehicleType())) n.merge(s.vehicleType(), 1, Integer::sum);
        }
        return n.entrySet().stream()
                .max(java.util.Map.Entry.<String, Integer>comparingByValue().thenComparing(java.util.Map.Entry.comparingByKey()))
                .map(java.util.Map.Entry::getKey).orElse(null);
    }
}
