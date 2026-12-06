package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.dao.DuplicateKeyException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * ナンバーを空にしたときの一意制約衝突を、画面で読める文へ翻訳する。
 *
 * <p><strong>なぜ要るのか。</strong> {@code uk_customer_plate_full} は
 * (地名, 分類番号, かな, 車号, 名前) の一意索引。ナンバーの一部を消すと鍵が短くなり、
 * <em>同名・同車号でナンバーが空の既存行</em>と一致してしまうことがある
 * （本番ミラー実測で該当 4 組。例: 「阿部から」車号 12 は
 * 八王子/25/あ・八王子/21/あ・空/空/空 の 3 行が並んでいる）。</p>
 *
 * <p>この経路は 2026-08-15 に**新しく踏めるようになった**。それまで画面の「クリア」は
 * 空文字を {@code undefined} に落としていて後端まで届かず、DB は何も変わらなかった
 * （画面だけ消えて「保存しました」と出る偽の成功）。それを直した結果、
 * 消去が本当に走るようになり、同時にこの衝突も現実の経路になった。</p>
 *
 * <p>素通しすると {@code GlobalExceptionHandler} の RuntimeException 兜底に落ちて
 * 500「サーバーエラーが発生しました。管理者にお問い合わせください。」になる。
 * 操作員には何が起きたのか分からず、直しようもない。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class CustomerPlateClearConflictTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    /** 改名・換車の留痕（customer_events）が jdbcTemplate を使う。null だと update() が NPE */
    @Mock private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;
    @InjectMocks private CustomerService customerService;

    private Customer existing() {
        Customer c = new Customer();
        c.setId(1L);
        c.setName("阿部から");
        c.setPlateNo("12");
        c.setPlateRegion("八王子");
        c.setPlateClass("25");
        c.setPlateKana("あ");
        return c;
    }

    @Test
    @DisplayName("ナンバーを空にして既存行と衝突したら、409 になる読める文を投げる")
    void translatesDuplicateKeyIntoReadableConflict() {
        when(customerMapper.selectById(1L)).thenReturn(existing());
        when(customerMapper.updateById(any(Customer.class))).thenThrow(new DuplicateKeyException("uk_customer_plate_full"));

        CustomerDTO dto = new CustomerDTO();
        dto.setPlateRegion("");
        dto.setPlateClass("");
        dto.setPlateKana("");

        assertThatThrownBy(() -> customerService.update(1L, dto))
                // IllegalStateException は GlobalExceptionHandler が 409 + 本文そのままで返す。
                // RuntimeException のままだと 500 + 定型文になり、本文が画面へ届かない
                .isInstanceOf(IllegalStateException.class)
                .satisfies(e -> {
                    String msg = e.getMessage();
                    assertThat(msg).contains("同じ名前・車号");
                    // 直し方まで書く。「保存できません」だけでは操作員は詰む
                    assertThat(msg).contains("顧客統合");
                    // 生の索引名・SQL を画面へ出さない
                    assertThat(msg).doesNotContain("uk_customer_plate_full");
                });
    }

    @Test
    @DisplayName("衝突しない普通の更新は何も変わらない")
    void normalUpdateStillPasses() {
        when(customerMapper.selectById(1L)).thenReturn(existing());
        when(customerMapper.updateById(any(Customer.class))).thenReturn(1);

        CustomerDTO dto = new CustomerDTO();
        dto.setPlateClass("300");

        assertThat(customerService.update(1L, dto)).isNotNull();
    }

    @Test
    @DisplayName("新規登録が既存顧客と衝突したら、409 になる読める文を投げる")
    void createTranslatesDuplicateKeyIntoReadableConflict() {
        when(customerMapper.insert(any(Customer.class)))
                .thenThrow(new DuplicateKeyException("uk_customer_plate_full"));

        CustomerDTO dto = new CustomerDTO();
        dto.setName("阿部から");
        dto.setPlateNo("12");

        assertThatThrownBy(() -> customerService.create(dto))
                .isInstanceOf(IllegalStateException.class)
                .satisfies(e -> {
                    assertThat(e.getMessage()).contains("同じ車番・名前");
                    assertThat(e.getMessage()).contains("既存のお客様を選ぶ");
                    assertThat(e.getMessage()).doesNotContain("uk_customer_plate_full");
                });
    }
}
