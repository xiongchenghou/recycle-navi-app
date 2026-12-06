package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.RegisteredTerminalService.Choice;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Enrolled;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Registered;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/**
 * 🔴 外場の固定端末（DT3）の入場（大王 2026-10-19・Q 窓の問答卡・最終草稿 v2・総司令窓の定稿）。OCR の
 * {@link CounterShiftService#enterWithKey}／{@link CounterShiftService#enroll} と同じ形。
 *
 * <ul>
 *   <li>登録した端末だけが営業（LIVE）の班次へ鍵で入る。テストの班次へは鍵で入らない（テストのコードのまま）</li>
 *   <li>営業開始（外場の LIVE 班次）の前は {@code WAITING}（誤りではない。外場は 10 秒ごとに聞き直す）</li>
 *   <li>今日だけは名前を付ける・営業の班次が開くまでコードを使わない</li>
 * </ul>
 *
 * <p>返事は {@code field-enter/1}。{@code OPEN} のときだけ {@code join} に今までと同じ {@code field-join/1} の受領書を載せる
 * （外場の配対の規約・資格の確かめはそのまま使う）。{@code terminalKey} は登録・鍵の作り直しの返事にだけ載る（平文はこの 1 回）。</p>
 */
@Service
public class FieldEntryService {
    public static final String WIRE = "field-enter/1";
    /** field_terminals.terminal_label の上限（V134: octet_length ≤ 64）。登録名は 32 字まで＝漢字だと 96 バイトになりうる */
    static final int LABEL_MAX_BYTES = 64;

    private final JdbcTemplate jdbc;
    private final FieldTerminalService terminals;
    private final FieldShiftService shifts;
    private final FieldRevocationService revocations;
    private final RegisteredTerminalService registry;

    public FieldEntryService(JdbcTemplate jdbc, FieldTerminalService terminals, FieldShiftService shifts,
                             FieldRevocationService revocations, RegisteredTerminalService registry) {
        this.jdbc = jdbc;
        this.terminals = terminals;
        this.shifts = shifts;
        this.revocations = revocations;
        this.registry = registry;
    }

    /** 鍵で入る。知らない鍵・作廃した鍵・外場以外の鍵は 401 {@code NOT_REGISTERED}（外場は鍵を消して未登録の顔へ戻る） */
    @Transactional
    public Map<String, Object> enterWithKey(String plainKey) {
        Optional<Registered> t = registry.verifyKey(RegisteredTerminalService.FIELD, plainKey);
        if (t.isEmpty()) throw new FieldProtocolException(401, "NOT_REGISTERED");
        return enterRegistered(t.get(), null);
    }

    /**
     * 外場が 6 桁を打った。外場の登録用コードなら {@code CHOOSE}（まだ使わない）／鍵の作り直しならその場で鍵を替えて入る／
     * それ以外は班次のコードとして入る（{@link FieldTerminalService#join}: テストはいつでも・営業は第 1 段の間だけ）。
     */
    @Transactional
    public Map<String, Object> code(String code) {
        Optional<CodeKind> kind = registry.peekCode(RegisteredTerminalService.FIELD, code);
        if (kind.isPresent()) {
            if (kind.get() == CodeKind.REKEY) return enroll(code, Choice.REGISTER, null);
            return object("wireVersion", WIRE, "state", "CHOOSE", "codeKind", kind.get().name(),
                    "join", null, "terminalKey", null, "terminalName", null, "todayOnly", null);
        }
        Map<String, Object> join = terminals.join(code);
        return open(join, null, null, true);
    }

    /**
     * 登録用コードを使う（草稿 v2 の B「この端末をどう使いますか？」・C「名前」）。
     * 今日だけは<b>営業の班次が開いていなければコードを使わずに</b> {@code WAITING}。
     */
    @Transactional
    public Map<String, Object> enroll(String code, Choice choice, String name) {
        Optional<CodeKind> kind = registry.peekCode(RegisteredTerminalService.FIELD, code);
        if (kind.isEmpty()) throw new FieldProtocolException(404, "NOT_AUTHORIZED");
        boolean today = kind.get() == CodeKind.TODAY || (kind.get() == CodeKind.REGISTER && choice != Choice.REGISTER);
        try {
            if (today) {
                if (choice == Choice.REGISTER) throw new FieldProtocolException(403, "TODAY_ONLY_CODE");
                String todayName = RegisteredTerminalService.normalizeName(name);
                Optional<FieldShiftService.Shift> live = lockLive();
                if (live.isEmpty()) return waiting(null);
                registry.consumeCode(RegisteredTerminalService.FIELD, code, Choice.TODAY, null);
                return open(terminals.issue(live.get().id(), "LIVE", label(todayName), null), null, null, true);
            }
            Enrolled e = registry.consumeCode(RegisteredTerminalService.FIELD, code, Choice.REGISTER, name);
            return enterRegistered(new Registered(e.terminalId(), RegisteredTerminalService.FIELD, e.name()), e);
        } catch (RegisteredTerminalService.NoSuchCodeException ex) {
            throw new FieldProtocolException(404, "NOT_AUTHORIZED");
        } catch (RegisteredTerminalService.DuplicateNameException ex) {
            throw new FieldProtocolException(409, "DUPLICATE_NAME");
        } catch (RegisteredTerminalService.NotAllowedException ex) {
            throw new FieldProtocolException(403, "TODAY_ONLY_CODE");
        } catch (IllegalArgumentException ex) {
            throw new FieldProtocolException(400, "INVALID_NAME");
        }
    }

    /** 登録端末を営業の班次へ。同じ端末に今日出ていた資格は外す（入り直し・PC の一覧に幽霊を残さない・握っていた行も放す） */
    private Map<String, Object> enterRegistered(Registered t, Enrolled enrolled) {
        String key = enrolled == null ? null : enrolled.plainKey();
        Optional<FieldShiftService.Shift> live = lockLive();
        if (live.isEmpty()) return waiting(enrolled);
        UUID shift = live.get().id();
        List<UUID> previous = jdbc.queryForList("SELECT id FROM field_terminals WHERE shift_id = ? "
                + "AND registered_terminal_id = ? AND status = 'ACTIVE' ORDER BY id", UUID.class, shift, t.id());
        for (UUID old : previous) revocations.revoke(shift, old, "REENTERED");
        return open(terminals.issue(shift, "LIVE", label(t.name()), t.id()), key, t.name(), false);
    }

    /** 開いている営業の班次を押さえる。無い・押さえる間に閉じたなら empty */
    private Optional<FieldShiftService.Shift> lockLive() {
        List<UUID> ids = jdbc.queryForList("SELECT id FROM counter_shifts WHERE purpose = 'FIELD' AND mode = 'LIVE' "
                + "AND closed_at IS NULL ORDER BY opened_at LIMIT 1", UUID.class);
        if (ids.isEmpty()) return Optional.empty();
        try {
            return Optional.of(shifts.lockOpen(ids.getFirst()));
        } catch (FieldProtocolException closedMeanwhile) {
            return Optional.empty();
        }
    }

    private static Map<String, Object> open(Map<String, Object> join, String key, String terminalName, boolean todayOnly) {
        return object("wireVersion", WIRE, "state", "OPEN", "codeKind", null, "join", join,
                "terminalKey", key, "terminalName", terminalName, "todayOnly", todayOnly);
    }

    private static Map<String, Object> waiting(Enrolled enrolled) {
        return object("wireVersion", WIRE, "state", "WAITING", "codeKind", null, "join", null,
                "terminalKey", enrolled == null ? null : enrolled.plainKey(),
                "terminalName", enrolled == null ? null : enrolled.name(), "todayOnly", null);
    }

    /** 端末の名前を field_terminals の上限（64 バイト）に収める。登録簿の名前は縮めない（PC の一覧はそちらを出す） */
    static String label(String name) {
        StringBuilder out = new StringBuilder();
        int bytes = 0;
        for (int i = 0; i < name.length(); ) {
            int cp = name.codePointAt(i);
            int n = new String(Character.toChars(cp)).getBytes(StandardCharsets.UTF_8).length;
            if (bytes + n > LABEL_MAX_BYTES) break;
            out.appendCodePoint(cp);
            bytes += n;
            i += Character.charCount(cp);
        }
        return out.toString();
    }
}
