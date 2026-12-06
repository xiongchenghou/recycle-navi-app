package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Optional;

/** Durable two-wallet receipts; intentionally no update/delete or business-row foreign keys. */
@Repository
public class CashBusinessReceiptRepository {
    private final JdbcTemplate jdbc;

    public CashBusinessReceiptRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Receipt(long actorOperatorId, int payloadVersion, String payloadSha256,
                          String resultType, long resultId, String resultSnapshot) { }

    public Optional<Receipt> find(String namespace, String key) {
        return jdbc.query("""
                SELECT actor_operator_id,payload_version,payload_sha256,result_type,result_id,
                       result_snapshot::text AS result_snapshot
                FROM cash_business_command_receipts WHERE command_namespace=? AND idempotency_key=?
                """, (rs, row) -> new Receipt(rs.getLong("actor_operator_id"), rs.getInt("payload_version"),
                rs.getString("payload_sha256"), rs.getString("result_type"), rs.getLong("result_id"),
                rs.getString("result_snapshot")), namespace, key).stream().findFirst();
    }

    public void insert(String namespace, String key, CurrentActor actor, String digest,
                       String resultType, long resultId, String snapshot) {
        int inserted = jdbc.update("""
                INSERT INTO cash_business_command_receipts
                    (command_namespace,idempotency_key,actor_operator_id,actor_login_code,actor_name,actor_role,
                     payload_version,payload_sha256,result_type,result_id,result_snapshot)
                VALUES (?,?,?,?,?,?,1,?,?,?,CAST(? AS jsonb))
                """, namespace, key, actor.operatorId(), actor.loginCode(), actor.name(), actor.role(),
                digest, resultType, resultId, snapshot);
        if (inserted != 1) throw new IllegalStateException("Cash command receipt was not persisted");
    }
}
