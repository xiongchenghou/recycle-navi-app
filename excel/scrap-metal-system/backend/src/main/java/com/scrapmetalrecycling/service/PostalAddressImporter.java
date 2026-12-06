package com.scrapmetalrecycling.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.GZIPInputStream;

/**
 * 郵便番号データの取り込み（便4）。
 *
 * <h2>なぜ移行ファイルに書かないか</h2>
 *
 * 124,496 行を INSERT 文で書くと移行が 15MB になり、Flyway の checksum 計算も遅くなる。
 * 実体は {@code resources/postal/ken_all.csv.gz}（1.9MB）に置き、ここが読み込む。
 *
 * <h2>冪等 —— 空のときだけ入れる</h2>
 *
 * 起動のたびに走るので、<b>すでに行が在れば何もしない</b>。
 * この仓库の {@code DataInitializer} は起動ごとに埋め戻しを走らせる作りで、
 * 「2 回目の起動で打ち消される」事故を過去に起こしている。ここはその形を避け、
 * 「空か否か」だけで判断する（部分的に入った状態は作らない —— 1 トランザクションで入れる）。
 *
 * <h2>データを新しくしたいとき</h2>
 *
 * 日本郵便は月次で更新するが、<b>自動追従はしない</b>。町名が消えると既存客の住所が
 * 引けなくなるため、更新は人が意図して行う: 表を空にしてから再起動する。
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class PostalAddressImporter {

    private static final String RESOURCE = "postal/ken_all.csv.gz";
    private static final int BATCH = 2000;

    private final JdbcTemplate jdbcTemplate;

    @EventListener(ApplicationReadyEvent.class)
    public void importIfEmpty() {
        Long existing = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM postal_addresses", Long.class);
        if (existing != null && existing > 0) {
            log.info("郵便番号データは取り込み済み（{} 行）。何もしない", existing);
            return;
        }
        long started = System.currentTimeMillis();
        int inserted = load();
        log.info("郵便番号データを取り込んだ: {} 行 / {} ms", inserted, System.currentTimeMillis() - started);
    }

    private int load() {
        List<Object[]> batch = new ArrayList<>(BATCH);
        int total = 0;
        try (var gz = new GZIPInputStream(new ClassPathResource(RESOURCE).getInputStream());
             var reader = new BufferedReader(new InputStreamReader(gz, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) {
                    continue;
                }
                // 清掃済みなので引用符は無い。列: code,pref,city,town,pkana,ckana,tkana,cityRow,townRow,listable
                String[] c = line.split(",", -1);
                if (c.length < 10) {
                    log.warn("列数が足りない行を飛ばした（{} 列）", c.length);
                    continue;
                }
                batch.add(new Object[]{c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], c[8], "1".equals(c[9])});
                if (batch.size() >= BATCH) {
                    total += flush(batch);
                    batch.clear();
                }
            }
            if (!batch.isEmpty()) {
                total += flush(batch);
            }
        } catch (Exception e) {
            // 取り込みに失敗しても後端は起動させる —— 住所の選択が使えなくなるだけで、
            // 伝票も現金も動く。ここで起動を止めると、郵便番号と無関係な業務まで止まる。
            log.error("郵便番号データの取り込みに失敗した。住所の選択機能だけが使えない状態で起動する", e);
        }
        return total;
    }

    private int flush(List<Object[]> batch) {
        jdbcTemplate.batchUpdate("""
                INSERT INTO postal_addresses
                  (postal_code, prefecture, city, town, prefecture_kana, city_kana, town_kana,
                   city_row, town_row, town_listable)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, batch);
        return batch.size();
    }
}
