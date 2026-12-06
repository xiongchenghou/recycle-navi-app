package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CounterDocumentMatch;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/**
 * 🔴 P0 B（大王 2026-10-10 08:19「「別の方」要跨来店记住」）: PC が「新しいお客様」を選んだときの不確かな候補を
 * 「この証件の人ではない」と記録し、次の来店で同じ証件ならその候補を<b>不確かな候補から</b>外す。
 *
 * <ul>
 *   <li>証件で確かに当たる客（matches）は外さない（A 審 P2-4）—— 外すのは呼び手が possibleIds にだけ当てる</li>
 *   <li>証件番号は鍵付き HMAC-SHA256（{@code app.identity-exclusion.pepper}・A 審 P1-③）。裸のハッシュは番号の少なさから総当たりで戻せる。
 *       pepper が無い・番号が読めない・マイナンバーカード（照合の正規化 {@code stableDocumentNumber} が番号を返さない）なら番号の鍵は作らない</li>
 *   <li>番号の鍵が無いときは 生年月日＋正規化した氏名</li>
 *   <li>「同じ方」と判った（PC が SAME を選んだ）ら取り消す。消さずに revoked_at（履歴）</li>
 * </ul>
 */
@Service
public class CounterIdentityExclusionService {
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    private final byte[] pepper;

    public CounterIdentityExclusionService(JdbcTemplate jdbc, @Value("${app.identity-exclusion.pepper:}") String pepper) {
        this.jdbc = jdbc;
        this.pepper = pepper == null || pepper.isBlank() ? null : pepper.getBytes(StandardCharsets.UTF_8);
    }

    /** 証件の鍵。idKey が無い時は birth＋nameKey が両方要る（どちらも無ければ記録も照合もしない） */
    public record Keys(String idKey, LocalDate birth, String nameKey) {
        boolean usable() { return idKey != null || (birth != null && nameKey != null && !nameKey.isBlank()); }
    }

    public Keys keys(CounterDocumentMatch.Probe probe, String confirmedName) {
        if (probe == null) return new Keys(null, null, null);
        String number = CounterDocumentMatch.stableDocumentNumber(probe);
        String idKey = number == null || pepper == null ? null : hmac(number);
        String name = confirmedName != null && !confirmedName.isBlank() ? confirmedName
                : probe.names().isEmpty() ? null : probe.names().getFirst();
        String nameKey = name == null ? null : CounterDocumentMatch.nameKey(name);
        return new Keys(idKey, probe.birthDate(), nameKey == null || nameKey.isBlank() ? null : nameKey);
    }

    /** 不確かな候補のうち、この証件の人ではないと記録された客（取り消された記録は数えない） */
    public Set<Long> excludedFor(Keys keys) {
        if (keys == null || !keys.usable()) return Set.of();
        var ids = new HashSet<Long>();
        if (keys.idKey() != null)
            ids.addAll(jdbc.queryForList("SELECT excluded_customer_id FROM customer_identity_exclusions WHERE revoked_at IS NULL AND id_key_hmac=?",
                    Long.class, keys.idKey()));
        if (keys.birth() != null && keys.nameKey() != null)
            ids.addAll(jdbc.queryForList("SELECT excluded_customer_id FROM customer_identity_exclusions WHERE revoked_at IS NULL "
                    + "AND id_key_hmac IS NULL AND birth_date=? AND name_key=?", Long.class, keys.birth(), keys.nameKey()));
        return ids;
    }

    /** PC が「新しいお客様」を選んだ: 不確かだった候補をこの証件の人ではないと記録する（呼び手が受付・顧客の錠を持つ） */
    void record(Keys keys, Collection<Long> excluded, long chosen, UUID session, Long operator) {
        if (keys == null || !keys.usable()) return;
        LocalDateTime now = LocalDateTime.now(JST);
        for (Long id : new TreeSet<>(excluded)) {
            if (id == null || id == chosen) continue;
            jdbc.update("INSERT INTO customer_identity_exclusions(excluded_customer_id,chosen_customer_id,id_key_hmac,birth_date,name_key,"
                    + "source_session_id,created_by_operator_id,created_at) VALUES (?,?,?,?,?,?,?,?)",
                    // 番号の鍵が在る行は番号でだけ照合する（excludedFor）。生年月日・氏名は記録の読み手のために残す
                    id, chosen, keys.idKey(), keys.birth(), keys.nameKey(), session, operator, now);
        }
    }

    /** PC が「同じ方」と選んだ: その客を外す記録（同じ証件の鍵）を取り消す */
    void revoke(Keys keys, long customerId, String reason) {
        if (keys == null || !keys.usable()) return;
        LocalDateTime now = LocalDateTime.now(JST);
        if (keys.idKey() != null)
            jdbc.update("UPDATE customer_identity_exclusions SET revoked_at=?,revoked_reason=? WHERE revoked_at IS NULL "
                    + "AND excluded_customer_id=? AND id_key_hmac=?", now, reason, customerId, keys.idKey());
        if (keys.birth() != null && keys.nameKey() != null)
            jdbc.update("UPDATE customer_identity_exclusions SET revoked_at=?,revoked_reason=? WHERE revoked_at IS NULL "
                    + "AND excluded_customer_id=? AND id_key_hmac IS NULL AND birth_date=? AND name_key=?",
                    now, reason, customerId, keys.birth(), keys.nameKey());
    }

    private String hmac(String value) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(pepper, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) { throw new IllegalStateException("証明書の鍵を作れません", e); }
    }
}
