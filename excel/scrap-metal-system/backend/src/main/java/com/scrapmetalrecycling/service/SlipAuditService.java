package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipAuditLog;
import com.scrapmetalrecycling.mapper.SlipAuditLogMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;

/**
 * 伝票操作監査ログサービス — 電子帳簿保存法対応
 *
 * <h2>🔴 監査ログは<b>同じ接続の savepoint</b>に書く。別トランザクション（REQUIRES_NEW）にしない</h2>
 * <p>{@link SlipService} はクラス単位の {@code @Transactional} で、保存の間じゅうプールの接続を
 * 1 本握っている。その内側で {@code REQUIRES_NEW} を呼ぶと、監査ログを書く瞬間に
 * <b>もう 1 本</b>を Hikari に要求する。同時保存がプール上限（既定 10）に達すると全員が
 * 「1 本持って 1 本待つ」形で固まり、30 秒後に全件 500・伝票 0 枚になる
 * （2026-09-21 検収 ACC-002 で実測。{@code SlipCreatePoolStarvationIntegrationTest} が固定）。</p>
 *
 * <p>afterCommit へ動かしても直らない —— Spring はコミット後の同期コールバックを
 * {@code cleanupAfterCompletion}（接続の返却）より<b>前</b>に呼ぶので、そこで REQUIRES_NEW を
 * 呼べば同じ 1+1 の形になる。</p>
 *
 * <p>{@code PROPAGATION_NESTED} は JDBC の SAVEPOINT。接続は 1 本のまま、
 * ① 監査の INSERT が失敗しても savepoint まで戻すだけで外側の取引は生き続ける
 *   （PostgreSQL は取引内の 1 文が失敗すると以降の文を全部拒むが、savepoint への巻き戻しで解ける）
 * ② 外側が巻き戻れば監査行も一緒に消える（伝票の無い「CREATE」行を残さない）
 * ③ 取引の外から呼ばれたときは普通の新規取引として書く。
 * 注解ではなく {@link TransactionTemplate} で書いてあるのは、失敗を握る位置を
 * savepoint の<b>外</b>に置くため（内側で握ると PostgreSQL の abort 状態が解けない）。</p>
 */
@Service
@Slf4j
public class SlipAuditService {

    private final SlipAuditLogMapper auditLogMapper;
    private final ObjectMapper objectMapper;
    /** 同じ接続の savepoint（外側の取引が無ければ新規取引）。REQUIRES_NEW に戻さないこと */
    private final TransactionTemplate savepoint;

    public SlipAuditService(SlipAuditLogMapper auditLogMapper, ObjectMapper objectMapper,
                            PlatformTransactionManager transactionManager) {
        this.auditLogMapper = auditLogMapper;
        this.objectMapper = objectMapper;
        this.savepoint = new TransactionTemplate(transactionManager);
        this.savepoint.setPropagationBehavior(TransactionDefinition.PROPAGATION_NESTED);
    }

    /**
     * 監査ログを記録（同じ接続の savepoint — 失敗しても本体処理を妨げない）
     * @param slip 対象伝票
     * @param action 操作種別 (CREATE/UPDATE/PRINT/VOID/CONFIRM)
     * @param oldData 変更前データ（nullなら記録しない）
     * @param operatorName 操作者名
     */
    public void logAction(Slip slip, String action, Slip oldData, String operatorName) {
        try {
            savepoint.executeWithoutResult(status -> {
                try {
                    insertAction(slip, action, oldData, operatorName);
                } catch (Exception e) {
                    // savepoint の外へ投げる —— ここで握ると abort 状態の取引が解けない
                    throw new IllegalStateException(e);
                }
            });
        } catch (Exception e) {
            log.error("監査ログの記録に失敗: slipId={}, action={}", slip.getId(), action, e);
            // 監査ログの失敗は本体処理を妨げない（savepoint まで戻してある）
        }
    }

    /**
     * 伝票まるごとの写しではなく、<b>この回の数字だけ</b>を new_data に残す（失敗しても本体を妨げないのは {@link #logAction} と同じ）。
     * 振込手数料として締めた額のように、後で元の行（FEE の充当）が取り消されて消えても、
     * 「いつ・誰が・いくら」を監査だけで復元できるようにするため（裁定 261③・線主 11-13）。
     */
    public void logActionData(Slip slip, String action, java.util.Map<String, ?> data, String operatorName) {
        try {
            savepoint.executeWithoutResult(status -> {
                try {
                    insert(slip, action, null, objectMapper.writeValueAsString(data), operatorName);
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
        } catch (Exception e) {
            log.error("監査ログの記録に失敗: slipId={}, action={}", slip.getId(), action, e);
        }
    }

    /**
     * Cash handover needs the ledger projection, inventory, audit, and cash event to commit or
     * roll back together, and a failed audit must abort the handover. {@link #logAction} differs
     * only in that it swallows the failure (savepoint); both write on the caller's connection.
     */
    @Transactional(propagation = Propagation.REQUIRED)
    public void logActionRequired(Slip slip, String action, Slip oldData, String operatorName) {
        try {
            insertAction(slip, action, oldData, operatorName);
        } catch (Exception e) {
            throw new IllegalStateException("監査ログを同一取引に記録できません", e);
        }
    }

    private void insertAction(Slip slip, String action, Slip oldData, String operatorName) throws Exception {
        insert(slip, action, oldData != null ? objectMapper.writeValueAsString(oldData) : null,
                objectMapper.writeValueAsString(slip), operatorName);
    }

    private void insert(Slip slip, String action, String oldJson, String newJson, String operatorName) {
        SlipAuditLog auditLog = SlipAuditLog.builder()
                .slipId(slip.getId())
                .slipNo(slip.getSlipNo())
                .action(action)
                .oldData(oldJson)
                .newData(newJson)
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build();
        auditLogMapper.insert(auditLog);
    }

    /**
     * 1 枚の伝票に起きたことを古い順に返す。
     *
     * <p>ここまで {@code logAction} は 10 種類以上の動作（作成・修正・印刷・印刷取消・
     * 記帳・記帳取消・作廃・復元・物理削除・VBA 同期）を書き続けていたが、
     * <b>読む口が 1 つも無かった</b> — Mapper は空殻、端点ゼロ、画面ゼロ。
     * 大王の「流水なんだから取消や状態変更の過程も残ってほしい」に応えるのに
     * 新しい記録を足す必要は無く、<b>既にある記録を出す</b>だけでよい。</p>
     */
    public java.util.List<SlipAuditLog> findBySlipId(Long slipId) {
        return auditLogMapper.findBySlipId(slipId);
    }
}
