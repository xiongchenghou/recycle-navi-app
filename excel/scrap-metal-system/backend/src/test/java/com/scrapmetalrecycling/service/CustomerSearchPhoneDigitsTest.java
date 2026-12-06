package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 検索欄の語が電話に見えるかの判定（裁定 170〔仮番〕③）。Docker なしで回る側の守り。 */
class CustomerSearchPhoneDigitsTest {
    @Test
    @DisplayName("ハイフン・全角・空白・括弧を捨てて 5 桁以上の数字だけなら電話として扱う")
    void phoneLike() {
        assertThat(CustomerService.searchPhoneDigits("090-1234-5678")).isEqualTo("09012345678");
        assertThat(CustomerService.searchPhoneDigits("０９０－１２３４－５６７８")).isEqualTo("09012345678");
        assertThat(CustomerService.searchPhoneDigits("(03) 9876 5432")).isEqualTo("0398765432");
        assertThat(CustomerService.searchPhoneDigits("12345")).isEqualTo("12345");
    }

    @Test
    @DisplayName("4 桁以下（車号）・文字が混じる語・空は電話として扱わない")
    void notPhone() {
        assertThat(CustomerService.searchPhoneDigits("5678")).isNull();
        assertThat(CustomerService.searchPhoneDigits("T1234567890123")).isNull();
        assertThat(CustomerService.searchPhoneDigits("山田090")).isNull();
        assertThat(CustomerService.searchPhoneDigits("")).isNull();
        assertThat(CustomerService.searchPhoneDigits(null)).isNull();
    }
}
