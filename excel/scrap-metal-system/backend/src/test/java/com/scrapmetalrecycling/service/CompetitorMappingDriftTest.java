package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 対照表と実際に取れた品名のズレ。
 *
 * <p>相手が品名を変えると対照は<b>黙って</b>切れる。以前「雑電線 80%」という
 * キーが実品名に一度も一致せず、恒久的に空欄のまま何ヶ月も気づかれなかった。
 * 空欄は「対応が無い」と見分けが付かないので、<b>数えて出す</b>しかない。</p>
 */
@DisplayName("競合価格: 対照表のズレ検出")
class CompetitorMappingDriftTest {

    @Test
    @DisplayName("取れたのに対照表に無い品名を挙げる")
    void reports_scraped_names_missing_from_mapping() {
        var drift = CompetitorMappingDrift.compare(
                List.of("鉄くず", "1号銅", "新品目"),   // 今日取れた
                Set.of("鉄くず", "1号銅"));             // 対照表にある

        assertThat(drift.scrapedButUnmapped()).containsExactly("新品目");
        assertThat(drift.mappedButNotScraped()).isEmpty();
    }

    @Test
    @DisplayName("対照表にあるのに取れなかった品名を挙げる（相手が改名した兆候）")
    void reports_mapped_names_that_stopped_appearing() {
        var drift = CompetitorMappingDrift.compare(
                List.of("鉄くず"),
                Set.of("鉄くず", "雑電線 80%"));

        assertThat(drift.mappedButNotScraped()).containsExactly("雑電線 80%");
    }

    @Test
    @DisplayName("ズレが無ければ両方空（毎日「異常なし」を鳴らさない）")
    void no_drift_is_silent() {
        var drift = CompetitorMappingDrift.compare(List.of("鉄くず"), Set.of("鉄くず"));

        assertThat(drift.hasDrift()).isFalse();
    }
}
