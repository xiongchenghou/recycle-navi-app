package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 受付の「回」（V123・大王 2026-09-21 裁定・09-27 01:0x 草稿 G の 3 問・BOARD #66）。
 *
 * <p>🔴 2026-10-19 から登録した端末だけが営業の回へ入る（大王・Q 窓の問答卡・最終草稿 v2。{@link RegisteredTerminalService}）。
 * 朝「営業開始」で回が開き、登録端末は鍵で入る（{@link #enterWithKey}）。今日だけの端末は操作員が出す 6 桁で入る（{@link #enroll}）。
 * テストの回は今までどおりテストのコードを打った平板だけが動く（{@link CounterDeviceService#verify} が回の開閉を見る）。
 * 「営業終了」か 0 時の自動終了（Q2）で回が閉じ、その回の資格は止まる（登録の鍵は残り、翌日また入れる）。</p>
 *
 * <p>「テスト開始」は押した人だけの回（1 人 1 つ）。その人の「iPad へ渡す」だけがテストの iPad へ届き、
 * 受付に印が付く（{@link CounterSessionService#request}）。</p>
 */
@Slf4j
@Service
public class CounterShiftService {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final int NAME_MAX = 64;

    private final JdbcTemplate jdbc;
    private final CounterDeviceService devices;
    private final RegisteredTerminalService registry;

    public CounterShiftService(JdbcTemplate jdbc, CounterDeviceService devices, RegisteredTerminalService registry) {
        this.jdbc = jdbc;
        this.devices = devices;
        this.registry = registry;
    }

    /** 回に入った iPad（PC の「今日の受付」に並べる） */
    public record ShiftDevice(UUID id, String name, LocalDateTime joinedAt, LocalDateTime lastSeenAt,
                              UUID registeredTerminalId) {
        public boolean todayOnly() { return registeredTerminalId == null; }
    }

    /** 入れた結果。iPad はテストの回かどうかを右上に出す */
    public record Joined(CounterDeviceService.IssuedDevice issued, String mode) {
        public CounterDeviceService.DeviceRow device() { return issued.device(); }
        public String plainCode() { return issued.plainCode(); }
    }

    /** 開いている回。{@code code} は PC の「今日の受付」画面に営業中ずっと出す */
    public record Shift(UUID id, String mode, String code, String openedBy, Long openedByOperatorId,
                        LocalDateTime openedAt) {}

    /**
     * 回を開く。🔴 営業の回は同時に 1 つ、テストの回は 1 人 1 つ —— 既に開いていればそれを返す
     * （2 度押してもコードを増やさない。DB の部分一意索引も同じことを守る）。
     *
     * @param mode {@code LIVE}（営業開始）/ {@code TEST}（テスト開始）
     */
    @Transactional
    public Shift open(String mode, long operatorId, String operatorName) {
        if (!"LIVE".equals(mode) && !"TEST".equals(mode)) {
            throw new IllegalArgumentException("回の種類が不正です: " + mode);
        }
        if (operatorName == null || operatorName.isBlank()) {
            throw new IllegalArgumentException("開いた操作員が特定できません");
        }
        for (int attempt = 0; attempt < 3; attempt++) {
            Optional<Shift> existing = openOf(mode, operatorId);
            if (existing.isPresent()) return existing.get();

            UUID id = UUID.randomUUID();
            LocalDateTime now = LocalDateTime.now(JST);
            String code = freshCode();
            /* 🔴 ON CONFLICT DO NOTHING（A の査読 #361）: 2 人が同時に押すと、部分一意索引で片方の INSERT が落ち
               500 になっていた（しかも PostgreSQL では同じトランザクションで続けて読めない）。
               落ちた側は先に開いた回を読み直して返す。コードの偶然の重複なら作り直す */
            int inserted = jdbc.update("INSERT INTO counter_shifts (id, mode, code, opened_by, opened_by_operator_id, opened_at) "
                            + "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
                    id, mode, code, clip(operatorName), operatorId, now);
            if (inserted == 1) {
                log.info("counter shift opened id={} mode={} by={}", id, mode, operatorName);
                return new Shift(id, mode, code, clip(operatorName), operatorId, now);
            }
        }
        throw new IllegalStateException("今日の受付を開けませんでした。もう一度押してください");
    }

    private Optional<Shift> openOf(String mode, long operatorId) {
        return "LIVE".equals(mode)
                ? one("WHERE purpose = 'OCR' AND closed_at IS NULL AND mode = 'LIVE'")
                : one("WHERE purpose = 'OCR' AND closed_at IS NULL AND mode = 'TEST' AND opened_by_operator_id = ?", operatorId);
    }

    /** 回を閉じる（営業終了）。その回の iPad は次の問い合わせから止まる。閉じた回への再実行は素通り */
    @Transactional
    public void close(UUID shiftId, String actor) {
        if (actor == null || actor.isBlank()) throw new IllegalArgumentException("閉じた操作員が特定できません");
        jdbc.update("UPDATE counter_shifts SET closed_at = ?, closed_by = ? WHERE id = ? AND purpose = 'OCR' AND closed_at IS NULL",
                LocalDateTime.now(JST), clip(actor), shiftId);
    }

    /** 0 時の自動終了（Q2）。営業もテストも閉じる。閉じた数を返す */
    @Transactional
    public int closeAllOpen() {
        int n = jdbc.update("UPDATE counter_shifts SET closed_at = ?, closed_by = ? WHERE purpose = 'OCR' AND closed_at IS NULL",
                LocalDateTime.now(JST), "0時の自動終了");
        if (n > 0) log.info("counter shifts closed at midnight count={}", n);
        return n;
    }

    // 統合テストでは "-" で止める（0 時をまたいだ CI がテストの回を閉じて 401 になった）
    @Scheduled(cron = "${app.counter.shift-midnight-cron:0 0 0 * * *}", zone = "Asia/Tokyo")
    public void closeAtMidnight() {
        closeAllOpen();
    }

    /** PC に見せる回: 営業の回と、この操作員が開いたテストの回だけ */
    @Transactional(readOnly = true)
    public List<Shift> openShiftsFor(long operatorId) {
        return jdbc.query("SELECT id, mode, code, opened_by, opened_by_operator_id, opened_at FROM counter_shifts "
                        + "WHERE purpose = 'OCR' AND closed_at IS NULL AND (mode = 'LIVE' OR opened_by_operator_id = ?) "
                        + "ORDER BY mode, opened_at",
                (rs, n) -> row(rs), operatorId);
    }

    /**
     * 6 桁で回へ入る（名前は「N 台目」）。テストの回のコードはいつでも。
     * 営業の回のコードは<b>会社設定「未登録の端末を通さない」が切れている間だけ</b>（二段の上線の第 1 段・大王 2026-10-19）。
     * 当たらなければ empty（形の違う入力も同じ —— どちらかを言い分けない）。
     */
    @Transactional
    public Optional<Joined> join(String code) {
        if (code == null || !code.trim().matches("\\d{6}")) return Optional.empty();
        String mode = registry.requireRegistered() ? " AND mode = 'TEST'" : "";
        Optional<Shift> shift = one("WHERE purpose = 'OCR' AND closed_at IS NULL AND code = ?" + mode, code.trim());
        if (shift.isEmpty()) return Optional.empty();
        return enterByCode(shift.get(), "今日のコード", "台目");
    }

    /** コードで入れる平板の上限（1 回あたり）。店の外から叩き続けても行が増え続けない。登録端末は数えない（大王: 台数の上限なし） */
    public static final int MAX_DEVICES_PER_SHIFT = 30;

    /** 回が満員（{@link #MAX_DEVICES_PER_SHIFT}） */
    public static class ShiftFullException extends IllegalStateException {
        public ShiftFullException() { super("今日の受付に入れる端末が上限に達しました"); }
    }

    /** 入場の結果。{@code WAITING} は「まだ営業開始されていない」—— 誤りではない（平板は 10 秒ごとに聞き直す） */
    public enum EntryStatus { OPEN, WAITING, NOT_REGISTERED }

    /** {@code enrolled} は 6 桁を使ったときだけ（登録・鍵の作り直しなら新しい鍵を持つ） */
    public record Entry(EntryStatus status, Joined joined, RegisteredTerminalService.Enrolled enrolled) {}

    /**
     * 🔴 登録端末が鍵で入る（大王 2026-10-19・Q 窓の問答卡）。鍵は営業の回にだけ入れる ——
     * テストの回はテストのコードのまま（登録端末がテストの回へ紛れ込まない）。
     * 知らない鍵・作廃された鍵は {@code NOT_REGISTERED}（平板は鍵を消して未登録の顔に戻る）。
     */
    @Transactional
    public Entry enterWithKey(String plainKey) {
        Optional<RegisteredTerminalService.Registered> t = registry.verifyKey(RegisteredTerminalService.OCR, plainKey);
        if (t.isEmpty()) return new Entry(EntryStatus.NOT_REGISTERED, null, null);
        return enterRegistered(t.get(), null);
    }

    /**
     * 平板が 6 桁を使って登録・今日だけ・鍵の作り直しをする（草稿 v2 の B・C）。
     * 今日だけは<b>営業の回が開いていなければコードを使わずに</b> {@code WAITING} を返す（開いてから打ち直せばよい）。
     *
     * @throws RegisteredTerminalService.NoSuchCodeException  コードが違う・期限切れ
     * @throws RegisteredTerminalService.DuplicateNameException 同じ名前の端末がある（コードは使われずに残る）
     * @throws RegisteredTerminalService.NotAllowedException    今日だけのコードで登録しようとした
     * @throws IllegalArgumentException 今日だけなのに名前が無い・長すぎる
     */
    @Transactional
    public Entry enroll(String code, RegisteredTerminalService.Choice choice, String name) {
        Optional<RegisteredTerminalService.CodeKind> kind = registry.peekCode(RegisteredTerminalService.OCR, code);
        if (kind.isEmpty()) throw new RegisteredTerminalService.NoSuchCodeException();
        boolean today = kind.get() == RegisteredTerminalService.CodeKind.TODAY
                || (kind.get() == RegisteredTerminalService.CodeKind.REGISTER && choice != RegisteredTerminalService.Choice.REGISTER);
        if (today) {
            if (choice == RegisteredTerminalService.Choice.REGISTER) {
                throw new RegisteredTerminalService.NotAllowedException(
                        "このコードは今日だけ使えるコードです。登録するには管理者に登録のコードを出してもらってください");
            }
            // 草稿 v2「両方とも名前を付ける」（例「臨時：受付」）—— 待たせる前に断る
            String todayName = RegisteredTerminalService.normalizeName(name);
            Optional<Shift> live = lockLive();
            if (live.isEmpty()) return new Entry(EntryStatus.WAITING, null, null);
            RegisteredTerminalService.Enrolled e = registry.consumeCode(RegisteredTerminalService.OCR, code,
                    RegisteredTerminalService.Choice.TODAY, null);
            Optional<Joined> j = enterByCode(live.get(), "今日だけのコード", todayName);
            return new Entry(EntryStatus.OPEN, j.orElseThrow(), e);
        }
        RegisteredTerminalService.Enrolled e = registry.consumeCode(RegisteredTerminalService.OCR, code,
                RegisteredTerminalService.Choice.REGISTER, name);
        return enterRegistered(new RegisteredTerminalService.Registered(e.terminalId(), RegisteredTerminalService.OCR,
                e.name()), e);
    }

    /** 営業の回が開いているか（平板の「営業開始をお待ちください」の判断） */
    @Transactional(readOnly = true)
    public boolean liveOpen() {
        return one("WHERE purpose = 'OCR' AND closed_at IS NULL AND mode = 'LIVE'").isPresent();
    }

    private Optional<Shift> lockLive() {
        Optional<Shift> live = one("WHERE purpose = 'OCR' AND closed_at IS NULL AND mode = 'LIVE'");
        if (live.isEmpty()) return Optional.empty();
        List<UUID> stillOpen = jdbc.queryForList("SELECT id FROM counter_shifts WHERE id = ? AND purpose = 'OCR' "
                + "AND closed_at IS NULL FOR UPDATE", UUID.class, live.get().id());
        return stillOpen.isEmpty() ? Optional.empty() : live;
    }

    /** 登録端末を営業の回へ。同じ端末に今日出ていた資格は止める（入り直し・PC の一覧に幽霊を残さない） */
    private Entry enterRegistered(RegisteredTerminalService.Registered t, RegisteredTerminalService.Enrolled enrolled) {
        Optional<Shift> live = lockLive();
        if (live.isEmpty()) return new Entry(EntryStatus.WAITING, null, enrolled);
        UUID shiftId = live.get().id();
        jdbc.update("UPDATE counter_devices SET status = 'REVOKED', revoked_at = ?, revoked_by = ? "
                        + "WHERE shift_id = ? AND registered_terminal_id = ? AND status = 'ACTIVE'",
                LocalDateTime.now(JST), "同じ端末の入り直し", shiftId, t.id());
        CounterDeviceService.IssuedDevice issued = devices.issueForShift(shiftId, t.name(), "登録端末", t.id());
        return new Entry(EntryStatus.OPEN, new Joined(issued, live.get().mode()), enrolled);
    }

    /** コードで入る平板。回の行を押さえてから数える —— 2 台が同時に入っても「N 台目」が重ならない */
    /** {@code label} が「台目」なら「N 台目」と番号を振る。それ以外は付けてもらった名前をそのまま使う（今日だけ） */
    private Optional<Joined> enterByCode(Shift shift, String issuedBy, String label) {
        UUID shiftId = shift.id();
        List<UUID> stillOpen = jdbc.queryForList("SELECT id FROM counter_shifts WHERE id = ? AND purpose = 'OCR' AND closed_at IS NULL FOR UPDATE", UUID.class, shiftId);
        if (stillOpen.isEmpty()) return Optional.empty();
        Integer active = jdbc.queryForObject("SELECT COUNT(*) FROM counter_devices WHERE shift_id = ? AND status = 'ACTIVE' "
                        + "AND registered_terminal_id IS NULL", Integer.class, shiftId);
        if (active != null && active >= MAX_DEVICES_PER_SHIFT) throw new ShiftFullException();
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM counter_devices WHERE shift_id = ? AND registered_terminal_id IS NULL",
                Integer.class, shiftId);
        int n = (count == null ? 0 : count) + 1;
        String name = "台目".equals(label) ? n + " 台目" : label;
        CounterDeviceService.IssuedDevice issued = devices.issueForShift(shiftId, name, issuedBy, null);
        return Optional.of(new Joined(issued, shift.mode()));
    }

    /** その回に入った iPad。入った順。{@code registeredTerminalId} が null なら今日だけ（コードで入った） */
    @Transactional(readOnly = true)
    public List<ShiftDevice> devicesOf(UUID shiftId) {
        return jdbc.query("SELECT id, device_name, issued_at, last_seen_at, registered_terminal_id FROM counter_devices "
                        + "WHERE shift_id = ? AND status = 'ACTIVE' ORDER BY issued_at",
                (rs, n) -> new ShiftDevice(rs.getObject("id", UUID.class), rs.getString("device_name"),
                        rs.getObject("issued_at", LocalDateTime.class),
                        rs.getObject("last_seen_at", LocalDateTime.class),
                        rs.getObject("registered_terminal_id", UUID.class)),
                shiftId);
    }

    // ================================================================

    private Optional<Shift> one(String where, Object... args) {
        List<Shift> rows = jdbc.query("SELECT id, mode, code, opened_by, opened_by_operator_id, opened_at "
                + "FROM counter_shifts " + where, (rs, n) -> row(rs), args);
        return rows.stream().findFirst();
    }

    private static Shift row(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Shift(rs.getObject("id", UUID.class), rs.getString("mode"), rs.getString("code"),
                rs.getString("opened_by"), rs.getLong("opened_by_operator_id"),
                rs.getObject("opened_at", LocalDateTime.class));
    }

    /** 開いている回と重ならない 6 桁 */
    private String freshCode() {
        for (int i = 0; i < 20; i++) {
            String code = String.format("%06d", RANDOM.nextInt(1_000_000));
            Integer taken = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM counter_shifts WHERE closed_at IS NULL AND code = ?", Integer.class, code);
            if ((taken == null || taken == 0) && !registry.isOpenEnrollCode(code)) return code;
        }
        throw new IllegalStateException("今日のコードを作れませんでした。もう一度押してください");
    }

    private static String clip(String s) {
        if (s == null) return null;
        String t = s.trim();
        return t.length() <= NAME_MAX ? t : t.substring(0, NAME_MAX);
    }
}
