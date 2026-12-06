package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.PinPolicy;
import com.scrapmetalrecycling.mapper.PinPolicyMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;

/**
 * PIN の関所の方針（V51）。全社で 1 行。
 *
 * <p>🔴 <b>読めなかったときは「保護しない」ではなく「既定で保護する」へ倒す。</b>
 * 行が消えた・DB が一時的に応えない、が「金の画面が PIN 無しで開く」に化けてはいけない。
 * 既定値はこのクラスの {@link #DEFAULT_PROTECTED_PATHS}。</p>
 */
@Slf4j
@Service
public class PinPolicyService {

    /**
     * V49 で大王が選んだ「金 + 顧客資料」が起点（V51 の INSERT はこの起点のまま凍結・不変更）。
     * その後に増えた ADMIN 限定の集計画面はここへ追補していく方針 — 前端
     * {@code pinProtectedRoutes.ts} の {@code DEFAULT_PIN_PROTECTED_PATHS} と<b>常に一致</b>させる。
     * ⚠️ ここを直しても<b>本番で稼働中の pin_policy 行は自動更新されない</b>
     * （読めている限りこの既定は使われない・fail-closed のときの下敷きと、行が無い環境の種
     * にしかならない）。本番へ実際に反映するには「PIN策略設置」画面から保存するか、
     * 別途 UPDATE の移行を書くこと。
     */
    public static final List<String> DEFAULT_PROTECTED_PATHS = List.of(
            "/cash", "/ledger", "/petty-cash", "/payables", "/receivables",
            "/dashboard", "/reports", "/tax-reports", "/sales-records", "/purchase-matrix", "/customers");

    public static final int DEFAULT_IDLE_LOCK_SECONDS = 180;   // 大王裁定 3 分
    public static final int DEFAULT_PIN_MAX_AGE_DAYS  = 10;    // 大王裁定 10 日

    /** 一時停止の上限（時間）。これ以上は「停止」ではなく「保護をやめた」に等しい */
    public static final int PAUSE_MAX_HOURS = 24;

    /** DB の CHECK 制約と同じ範囲。ここで弾いておけば 500 ではなく 400 で返せる */
    static final int IDLE_MIN = 30,  IDLE_MAX = 3600;
    static final int AGE_MIN  = 1,   AGE_MAX  = 365;

    private static final short ROW_ID = 1;

    private final PinPolicyMapper mapper;

    public PinPolicyService(PinPolicyMapper mapper) {
        this.mapper = mapper;
    }

    public PinPolicy get() {
        PinPolicy p = null;
        try {
            p = mapper.selectPolicyRow(ROW_ID);
        } catch (Exception e) {
            // 🔴 読めない = 保護を外す、にしない
            log.error("pin_policy を読めませんでした。既定の保護方針で動きます", e);
        }
        if (p == null) {
            log.warn("pin_policy の行が見つかりません。既定の保護方針で動きます");
            return defaults();
        }
        // 🔴 <b>黙って既定へ倒さない。</b> fail-closed は「読めなくても保護する」ための
        // 設計だが、<b>声を出さないと欠陥の隠蔽装置になる</b> —— 実際、
        // `selectById` が protectedPaths を読めない欠陥（typeHandler が読み出し側で
        // 効かない）を、この分岐が静かに既定値へ差し替えて隠していた。
        // 症状は「保存しても毎回既定に戻る」で、ログには何も出ていなかった。
        if (p.getProtectedPaths() == null) {
            log.warn("pin_policy.protected_paths が NULL でした。既定の {} 本で保護します"
                    + "（保存が効いていない可能性があります）", DEFAULT_PROTECTED_PATHS.size());
            p.setProtectedPaths(DEFAULT_PROTECTED_PATHS.toArray(new String[0]));
        }
        if (p.getIdleLockSeconds() == null) {
            log.warn("pin_policy.idle_lock_seconds が NULL でした。既定 {} 秒で動きます", DEFAULT_IDLE_LOCK_SECONDS);
            p.setIdleLockSeconds(DEFAULT_IDLE_LOCK_SECONDS);
        }
        if (p.getPinMaxAgeDays() == null) {
            log.warn("pin_policy.pin_max_age_days が NULL でした。既定 {} 日で動きます", DEFAULT_PIN_MAX_AGE_DAYS);
            p.setPinMaxAgeDays(DEFAULT_PIN_MAX_AGE_DAYS);
        }
        return p;
    }

    private PinPolicy defaults() {
        return PinPolicy.builder()
                .id(ROW_ID)
                .protectedPaths(DEFAULT_PROTECTED_PATHS.toArray(new String[0]))
                .idleLockSeconds(DEFAULT_IDLE_LOCK_SECONDS)
                .pinMaxAgeDays(DEFAULT_PIN_MAX_AGE_DAYS)
                .build();
    }

    /**
     * 方針の保存（ADMIN のみ。権限は呼び出し側で確認する）。
     *
     * <p>空の清单は<b>許す</b> —— 何を守るかは大王が決めることで、
     * 全部外すのもその選択に含まれる。ただし PIN 設定画面そのものは前端の
     * ALWAYS_PROTECTED に焼いてあり、この表からは外せない。</p>
     */
    public PinPolicy save(List<String> paths, Integer idleLockSeconds, Integer pinMaxAgeDays, String updatedBy) {
        int idle = idleLockSeconds == null ? DEFAULT_IDLE_LOCK_SECONDS : idleLockSeconds;
        int age  = pinMaxAgeDays  == null ? DEFAULT_PIN_MAX_AGE_DAYS  : pinMaxAgeDays;
        if (idle < IDLE_MIN || idle > IDLE_MAX) {
            throw new IllegalArgumentException("自動施錠までの秒数は " + IDLE_MIN + "〜" + IDLE_MAX + " 秒です");
        }
        if (age < AGE_MIN || age > AGE_MAX) {
            throw new IllegalArgumentException("PIN の有効日数は " + AGE_MIN + "〜" + AGE_MAX + " 日です");
        }
        String[] clean = normalize(paths);

        PinPolicy row = PinPolicy.builder()
                .id(ROW_ID)
                .protectedPaths(clean)
                .idleLockSeconds(idle)
                .pinMaxAgeDays(age)
                .updatedAt(LocalDateTime.now())
                .updatedBy(updatedBy)
                .build();

        // ⚠️ 停止の状態は save では触らない（別の操作なので巻き込まない）
        PinPolicy cur = mapper.selectPolicyRow(ROW_ID);
        if (cur != null) {
            row.setPausedUntil(cur.getPausedUntil());
            row.setPausedBy(cur.getPausedBy());
            row.setPausedAt(cur.getPausedAt());
        }
        persist(row);
        log.info("PIN 方針を更新: paths={}件, idle={}s, maxAge={}日, by={}", clean.length, idle, age, updatedBy);
        return row;
    }

    /**
     * 前端の判定（{@code isPinProtected}）と噛み合う形へ揃える。
     * 前置の {@code /} が無いものは足し、末尾の {@code /} は落とし、小文字化し、重複を消す。
     * <b>揃えないと「/Cash」を勾ったのに素通りする</b>（前端は小文字で突き合わせる）。
     */
    static String[] normalize(List<String> paths) {
        if (paths == null) return new String[0];
        LinkedHashSet<String> out = new LinkedHashSet<>();
        for (String raw : paths) {
            if (raw == null) continue;
            String p = raw.trim().toLowerCase();
            if (p.isEmpty()) continue;
            if (!p.startsWith("/")) p = "/" + p;
            while (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
            if (p.equals("/")) continue;      // 「全部」は清单ではなく事故（全画面が PIN になる）
            out.add(p);
        }
        return out.toArray(new String[0]);
    }

    public static List<String> asList(PinPolicy p) {
        return p.getProtectedPaths() == null ? List.of() : Arrays.asList(p.getProtectedPaths());
    }

    /**
     * いま関所が停止中か。<b>時刻で判定する</b>ので、戻し忘れても勝手に復帰する。
     *
     * <p>⚠️ 判定はここ 1 箇所。前端にも同じ判定があるが、あちらは表示のためで、
     * 期限が切れているかの正は常にサーバの時計。</p>
     */
    public boolean isPaused() {
        LocalDateTime until = get().getPausedUntil();
        return until != null && until.isAfter(LocalDateTime.now());
    }

    /**
     * 関所を一時停止する（ADMIN のみ。権限は呼び出し側で確認する）。
     *
     * @param hours 何時間止めるか。1〜{@link #PAUSE_MAX_HOURS}
     */
    public PinPolicy pause(int hours, String actor) {
        if (hours < 1 || hours > PAUSE_MAX_HOURS) {
            throw new IllegalArgumentException("一時停止は 1〜" + PAUSE_MAX_HOURS + " 時間です");
        }
        PinPolicy cur = get();
        LocalDateTime now = LocalDateTime.now();
        cur.setPausedUntil(now.plusHours(hours));
        cur.setPausedBy(actor);
        cur.setPausedAt(now);
        persist(cur);
        log.warn("🔓 PIN の関所を一時停止: {} 時間 (〜{}) 実行者={}", hours, cur.getPausedUntil(), actor);
        return cur;
    }

    /** 停止を解いて即座に稼働へ戻す */
    public PinPolicy resume(String actor) {
        PinPolicy cur = get();
        cur.setPausedUntil(null);
        cur.setPausedBy(null);
        cur.setPausedAt(null);
        // ⚠️ updateById は null 列を SET 句から落とす（既知の罠）。解除は「NULL を書く」操作なので
        // UpdateWrapper で明示する。ここを updateById にすると<b>解除が黙って無視される</b>。
        mapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<PinPolicy>()
                .eq("id", ROW_ID)
                .set("paused_until", null)
                .set("paused_by", null)
                .set("paused_at", null));
        log.warn("🔒 PIN の関所を稼働へ戻した 実行者={}", actor);
        return cur;
    }

    private void persist(PinPolicy row) {
        // ⚠️ 読み出しは selectPolicyRow に統一する。ここは存在判定にしか使わないので
        // selectById でも動くが、<b>入口が2つあると次の人がどちらを使ってよいか判らない</b>
        // ——「読むときは必ずこちら」を守るには例外を作らないほうが安い。
        if (mapper.selectPolicyRow(ROW_ID) == null) mapper.insert(row); else mapper.updateById(row);
    }
}
