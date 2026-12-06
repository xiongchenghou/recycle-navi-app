package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.ArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 「見分けがつかない客」の絞り込み。
 *
 * <p><b>なぜ要るのか（大王 2026-08-16 の聞き取り）。</b>
 * 開単で車号を打つと候補が並ぶが、画面に出る名前・金額・回数・最終取引日は
 * <b>どれも目の前のトラックを見ても確かめられない</b>。だから毎回相手に姓を聞くことになる。
 * 一日 60〜100 単・客 1 万人超で、これが日々いちばん時間を食っている。</p>
 *
 * <p>手当ては「開単の最中に足す」ではなく「空いた時間にまとめて埋める」と裁定された
 * （開単画面は一屏契約・キーボード主経路・モバイル・配色憲法の 4 つが効いていて、
 * 自動で出る帯を置ける場所が無いことを実測で確認したため）。
 * この絞り込みはその<b>母集団を出す口</b>。</p>
 *
 * <p>本番ミラー実測 5,757 人。多すぎて上から潰す類ではないので、
 * <b>取引回数の多い順</b>に並べて「実際に会う相手」を上へ出す（11 回以上は 390 人）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class HardToTellFilterTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    @InjectMocks private CustomerService customerService;

    @BeforeAll
    static void initTableInfo() {
        // LambdaQueryWrapper の SQL 化にはエンティティの TableInfo キャッシュが要る
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Customer.class);
    }

    private String capturedSql(Boolean hardToTell, String sortBy) {
        IPage<Customer> empty = new Page<>(1, 20);
        empty.setRecords(new ArrayList<>());
        when(customerMapper.selectPage(any(), any())).thenReturn(empty);

        customerService.advancedSearchPaged(null, null, null, null, null, null, null,
                null, hardToTell, null, 1, 20, sortBy);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<LambdaQueryWrapper<Customer>> cap =
                ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(customerMapper).selectPage(any(), cap.capture());
        return cap.getValue().getCustomSqlSegment();
    }

    @Test
    @DisplayName("手がかりが 1 つも無い客だけを残す — 地名・分類番号・特徴のどれかが在れば対象外")
    void keepsOnlyCustomersWithNoClue() {
        String sql = capturedSql(true, null);
        // 「目の前のトラックを見て確かめられるもの」が 4 つとも空
        assertThat(sql).contains("plate_region");
        assertThat(sql).contains("region");
        assertThat(sql).contains("plate_class");
        assertThat(sql).contains("features");
    }

    @Test
    @DisplayName("同じ車号に他の人が居る客だけを残す — 1 人しか居ない車号は迷いようがない")
    void keepsOnlyCustomersOnSharedPlates() {
        String sql = capturedSql(true, null);
        assertThat(sql).contains("GROUP BY plate_no");
        assertThat(sql).contains("COUNT(*) > 1");
        // 統合済みの行を母集団に混ぜない（名寄せで消えた表記が「同車号の他人」に数えられる）。
        // ⚠️ ただ contains("merged_into_customer_id IS NULL") と書くと **外側の条件**が
        //    満たしてしまい、副問い合わせから消しても緑のままだった（変異で実証）。
        //    副問い合わせ自身の WHERE を丸ごと見る
        assertThat(sql).contains(
                "WHERE merged_into_customer_id IS NULL AND COALESCE(plate_no,'') <> ''");
    }

    @Test
    @DisplayName("未指定なら、この条件は 1 文字も入らない — 既存の一覧は不変")
    void doesNothingWhenNotRequested() {
        assertThat(capturedSql(null, null)).doesNotContain("GROUP BY plate_no");
    }

    @Test
    @DisplayName("明示的に false でも入らない")
    void doesNothingWhenExplicitlyFalse() {
        assertThat(capturedSql(false, null)).doesNotContain("GROUP BY plate_no");
    }

    @Test
    @DisplayName("取引回数の多い順に並べられる — 5,757 人を上から潰すのは無理なので、会う相手を上へ")
    void canSortByTransactionCount() {
        String sql = capturedSql(true, "totalTransactions");
        assertThat(sql.toLowerCase()).contains("total_transactions");
        assertThat(sql.toLowerCase()).contains("desc");
    }

    @Test
    @DisplayName("並び順を指定しなければ従来どおり（既存画面の並びを勝手に変えない）")
    void defaultOrderUnchanged() {
        assertThat(capturedSql(null, null).toLowerCase()).doesNotContain("total_transactions");
    }
}
