package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;

/**
 * VBA 読み取り経路の生存ハートビート（V14 / F5-B3）。
 *
 * <p>{@code POST /slips/vba-sync} だけが {@code vba_sync_logs} に行を残す。
 * 読み取り系（{@code /slips/vba-pull}、{@code /slips/vba-max-slip-no}、
 * {@code /slips/vba-today-count}、{@code /slips/vba-slip-numbers}）は
 * 痕跡を一切残さないため、「経路は生きているが今日はまだ伝票が無い」と
 * 「経路が死んでいる」を DB から区別できなかった。</p>
 *
 * <p>これらは<b>ポーリング対象</b>なので行を追記せず、単一行を上書きする。
 * 追記にすると（将来 VBA の定期プルが有効になった場合）10分ごとに1行増え、
 * 掃除の要る表が1つ増えるだけで得るものが無い。</p>
 */
@Mapper
public interface VbaChannelHeartbeatMapper {

    /**
     * 到達を記録する（冪等 UPSERT。単一行 id=1 を上書き）。
     *
     * <p>{@code hit_count} は累計だが、呼び出し側が短間隔の記録を間引くため
     * <b>実アクセス数の下限</b>でしかない（正確な回数を数えるための列ではなく、
     * 「一度でも動いたか」を見るための列）。</p>
     */
    @Update("INSERT INTO vba_channel_heartbeat (id, last_seen_at, last_endpoint, hit_count, updated_at) " +
            "VALUES (1, #{seenAt}, #{endpoint}, 1, CURRENT_TIMESTAMP) " +
            "ON CONFLICT (id) DO UPDATE SET " +
            "last_seen_at = EXCLUDED.last_seen_at, " +
            "last_endpoint = EXCLUDED.last_endpoint, " +
            "hit_count = vba_channel_heartbeat.hit_count + 1, " +
            "updated_at = CURRENT_TIMESTAMP")
    int touch(@Param("seenAt") LocalDateTime seenAt, @Param("endpoint") String endpoint);
}
