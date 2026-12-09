package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * 🔴 5 万以上の特典で<b>客が平板で選んだもの</b>を受付へ写し、PC 右上の札へ渡す（大王 2026-10-25・D 草稿 MreiqSQC51Cz1jxUbPMuZZ）。
 *
 * <p>平板 → 後端 → PC の線は「会社名の確認」（{@link CounterCompanyCheckService}）と同じ: 受付の {@code display_json} の
 * {@link #KEY} へ<b>サーバだけが</b>書き（PC の送り直しでは消えない —— {@code CounterSessionService#updateDisplay} が前の値を残す）、
 * PC は {@code GET /counter/device-state} の {@code perkChoices} で読む。平板は {@code X-Counter-Key} の端末の受付にしか書けない。</p>
 *
 * <ul>
 *   <li>値: 品の id ／ {@code OMAKASE} ／ {@code DECLINED} ／ null（盆の秒数＝後台で選ぶ・既定 10 秒の間に選ばなかった＝{@code NONE}）</li>
 *   <li>「変更」は上書き（札は新しい時刻で出し直す・品を選べば PC はもう一度名前を言う）</li>
 *   <li>札は PC が出納帳へ記入したら消える（裁定 66）・× でも閉じる</li>
 *   <li>⚠️ 保存・印刷・記入の門にはしない（選ばなくても営業は止まらない）</li>
 * </ul>
 */
@Service
@RequiredArgsConstructor
public class CounterPerkChoiceService {
    public static final String KEY = "perkChoice";
    public static final String PERK = "PERK";
    public static final String OMAKASE = "OMAKASE";
    public static final String DECLINED = "DECLINED";
    public static final String NONE = "NONE";
    /** 新版の全面に 2 分だれも触らず閉じた（大王 2026-12-10 卡答 N2・「結構です」と同じ扱い・PC は「未選択」） */
    public static final String UNCHOSEN = "UNCHOSEN";
    /** 札を初めて出した時の設定（新版か）。営業中に切り替えても出ている札の見た目を変えない（N3②） */
    static final String NEW_MODE = "newMode";
    /** 札を初めて出した時刻（選び直しても変えない）。新版の札はここから 30 分で下りる（N3①） */
    static final String SINCE = "since";
    /** 新版の札が出ている上限（大王 2026-12-10 OCR改善経由: 店員がどれを持って行くか見届けられる長さ） */
    static final long NEW_CUE_MINUTES = 30;
    /** 札を出す窓（署名・会社名の札と同じ 12 時間） */
    static final long CUE_WINDOW_HOURS = 12;

    /** 受付に結ばれた伝票（旧 1 列 slip_id と続き伝票の束 V124 の両方）のどれかが出納帳へ記入済み */
    static final String LEDGERED = "EXISTS (SELECT 1 FROM slips sl WHERE sl.ledger_confirmed_at IS NOT NULL AND (sl.id = s.slip_id "
            + "OR sl.id IN (SELECT cs.slip_id FROM counter_session_slips cs WHERE cs.session_id = s.id)))";

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;
    private final CounterPerkService perks;

    /** PC 右上の札 1 件。名前は選んだ時点の写し。⚠️ 客の個人資料は入れない */
    public record PerkChoiceCue(UUID sessionId, String pcTabKey, String plateNo, String choice, Long perkId,
                                String nameJa, String nameEn, boolean drink, boolean nameVoiceReady, LocalDateTime at,
                                boolean statusOnly) {}

    /**
     * 平板（端末）から。{@code value} = 品の id（数字）／OMAKASE／DECLINED／null（時間切れ）。
     * 確認を終えて PC を待っている買取の受付だけ（明細の確認前・記入後・別の端末の受付は断る）。同じ値の送り直しは何もしない。
     */
    @Transactional
    public void customerChoice(UUID sessionId, UUID deviceId, String value) {
        Map<String, Object> row = lockAwaiting(sessionId, deviceId);
        ObjectNode display = object(row.get("display_json"));
        ObjectNode next = JSON.createObjectNode();
        String v = value == null ? "" : value.trim();
        if (v.isEmpty()) {
            next.put("choice", NONE);
        } else if (OMAKASE.equals(v) || DECLINED.equals(v) || UNCHOSEN.equals(v)) {
            next.put("choice", v);
        } else if (v.chars().allMatch(Character::isDigit) && v.length() <= 18) {
            CounterPerkService.ChosenPerk p = perks.chosen(Long.parseLong(v));
            next.put("choice", PERK).put("perkId", p.id()).put("nameJa", p.nameJa()).put("drink", p.drink());
            if (p.nameEn() != null) next.put("nameEn", p.nameEn());
        } else {
            throw new IllegalArgumentException("選んだ内容が読めません");
        }
        JsonNode prev = display.path(KEY);
        if (prev.isObject() && prev.path("choice").asText().equals(next.path("choice").asText())
                && prev.path("perkId").asLong(-1) == next.path("perkId").asLong(-1)) return;
        // 選んだ後に時間切れが来ても（平板の時計のずれ・再送）選んだ物を消さない
        if (NONE.equals(next.path("choice").asText()) && prev.isObject() && !NONE.equals(prev.path("choice").asText(NONE))) return;
        // 2 分の無操作（UNCHOSEN）は選ぶ前だけ。選んだ後に届いても選んだ物を消さない
        if (UNCHOSEN.equals(next.path("choice").asText()) && prev.isObject() && !NONE.equals(prev.path("choice").asText(NONE))) return;
        String nowText = LocalDateTime.now(JST).toString();
        next.put("at", nowText);
        next.put(SINCE, prev.isObject() && prev.hasNonNull(SINCE) ? prev.path(SINCE).asText() : nowText);
        next.put(NEW_MODE, prev.isObject() && prev.has(NEW_MODE) ? prev.path(NEW_MODE).asBoolean() : "NEW".equals(perks.displayMode()));
        display.set(KEY, next);
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                display.toString(), LocalDateTime.now(JST), sessionId);
        sessions.wakeWaitersAfterCommit();
    }

    /** PC（JWT）から: 札の ×。その時刻の選択だけを閉じる（後で「変更」されたら新しい札が出る） */
    @Transactional
    public void ack(UUID sessionId, String pcTabKey) {
        var rows = jdbc.queryForList("SELECT pc_tab_key, display_json FROM counter_sessions WHERE id = ? FOR UPDATE", sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        if (pcTabKey == null || !pcTabKey.equals(rows.getFirst().get("pc_tab_key")))
            throw new IllegalStateException("この受付は別のタブのものです");
        ObjectNode display = object(rows.getFirst().get("display_json"));
        if (!(display.get(KEY) instanceof ObjectNode choice) || choice.path("acked").asBoolean()) return;
        choice.put("acked", true);
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                display.toString(), LocalDateTime.now(JST), sessionId);
    }

    /**
     * {@code GET /counter/device-state} に載せる札。閉じていない・出納帳へまだ記入していない（伝票が無い受付も出す）。古い順。
     */
    @Transactional(readOnly = true)
    public List<PerkChoiceCue> cuesOn(UUID deviceId) {
        if (deviceId == null) return List.of();
        var rows = jdbc.queryForList(
                "SELECT s.id, s.pc_tab_key, s.plate_no, s.display_json, "
                        + "EXISTS (SELECT 1 FROM counter_sessions n WHERE n.device_id = s.device_id AND n.id <> s.id "
                        + "        AND n.created_at > s.created_at AND n.status IN ('PENDING','IN_PROGRESS','COMPLETED')) AS superseded "
                        + "FROM counter_sessions s "
                        + "WHERE s.device_id = ? AND s.status IN ('IN_PROGRESS', 'COMPLETED') AND s.updated_at > ? "
                        + "AND s.display_json LIKE ? AND NOT " + LEDGERED,
                deviceId, LocalDateTime.now(JST).minusHours(CUE_WINDOW_HOURS), "%\"" + KEY + "\"%");
        List<PerkChoiceCue> out = new ArrayList<>();
        /* 特典の新版（大王 2026-12-09 ⑦）: PC は「選択：○○／今日は結構です／まだ選んでいます」を出すだけ（× も渡したも無い）。
           NONE は新版では「まだ選んでいます」（平板が全面を出した時に送る・時間切れは無い） */
        boolean nowNew = rows.isEmpty() ? false : "NEW".equals(perks.displayMode());
        for (var row : rows) {
            JsonNode c = object(row.get("display_json")).path(KEY);
            if (!c.isObject() || c.path("acked").asBoolean()) continue;
            /* N3②: 見た目は札を初めて出した時の設定で決める（この版より前に書かれた札だけ今の設定） */
            boolean statusOnly = c.has(NEW_MODE) ? c.path(NEW_MODE).asBoolean() : nowNew;
            /* N3①（12-10 改め）: 新版の札（× が無い）は iPad が閉じても下ろさない（店員がどれを持って行くか見る札）。
               同じ iPad へ次の受付が来た・出納帳へ記入した（上の SQL）・札が出て 30 分、のいちばん早い時に下りる。振込・後払いでも 12 時間居座らない */
            if (statusOnly && Boolean.TRUE.equals(row.get("superseded"))) continue;
            LocalDateTime since = time(c.path(SINCE).asText(c.path("at").asText(null)));
            if (statusOnly && since != null && since.isBefore(LocalDateTime.now(JST).minusMinutes(NEW_CUE_MINUTES))) continue;
            Long perkId = c.hasNonNull("perkId") ? c.path("perkId").asLong() : null;
            out.add(new PerkChoiceCue((UUID) row.get("id"), (String) row.get("pc_tab_key"), (String) row.get("plate_no"),
                    c.path("choice").asText(NONE), perkId, c.path("nameJa").asText(null), c.path("nameEn").asText(null),
                    c.path("drink").asBoolean(), perkId != null && perks.nameVoiceReady(perkId),
                    time(c.path("at").asText(null)), statusOnly));
        }
        out.sort((a, b) -> Objects.compare(a.at(), b.at(), Comparator.nullsLast(Comparator.naturalOrder())));
        return out;
    }

    private Map<String, Object> lockAwaiting(UUID sessionId, UUID deviceId) {
        sessions.requirePurchaseSession(sessionId, deviceId);
        var rows = jdbc.queryForList("SELECT s.status, s.display_json, s.details_confirmed_at, " + LEDGERED + " AS ledgered "
                + "FROM counter_sessions s WHERE s.id = ? AND s.device_id = ? FOR UPDATE", sessionId, deviceId);
        if (rows.isEmpty() || !List.of("IN_PROGRESS", "COMPLETED").contains(rows.getFirst().get("status")))
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        if (rows.getFirst().get("details_confirmed_at") == null)
            throw new IllegalStateException("明細の確認がまだです");
        if (Boolean.TRUE.equals(rows.getFirst().get("ledgered")))
            throw new IllegalStateException("出納帳へ記入済みです");
        return rows.getFirst();
    }

    private static LocalDateTime time(String at) {
        if (at == null || at.isBlank()) return null;
        try { return LocalDateTime.parse(at); } catch (Exception notTime) { return null; }
    }

    private static ObjectNode object(Object json) {
        if (json == null || json.toString().isBlank()) return JSON.createObjectNode();
        try {
            JsonNode node = JSON.readTree(json.toString());
            return node instanceof ObjectNode o ? o : JSON.createObjectNode();
        } catch (Exception broken) { return JSON.createObjectNode(); }
    }
}
