package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 「最後の 1 枚を消す」が本当に DB へ届くこと。
 *
 * <p><b>実測で見つかった不具合（2026-08-16）。</b> 画面は「写真を削除しました」と出て
 * サムネイルも消えるのに、開き直すと写真が戻ってきた。DB は無傷。
 * <b>2 枚→1 枚は効くのに、1 枚→0 枚だけ効かない</b>という形だった。</p>
 *
 * <p>原因は <b>MyBatis Plus の {@code updateById} が null を SET 句から落とす</b>こと。
 * 前端は空配列を null にして送る（{@code imageCompress.ts} の {@code serializePhotos}）。
 * 後端を直接叩いた実測: {@code {"photo": null}} → 200 だが無変化 ／
 * {@code {"photo": ""}} → 200 で消える。</p>
 *
 * <p>この穴は前からあったが、モバイルで削除ボタンに触れなかったので到達できなかった。
 * <b>触れるようにした改修が、この穴を日常の経路に変えた。</b>だから同じ便で塞ぐ。</p>
 *
 * <p>直し方は同じファイルの支払条件 3 列と同じ — UpdateWrapper で列を明示する。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class CustomerPhotoClearTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    @InjectMocks private CustomerService customerService;

    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Customer.class);
    }

    private String setClauseFor(String photo) {
        Customer existing = new Customer();
        existing.setId(1L);
        existing.setPhoto("[\"data:image/jpeg;base64,AAAA\"]");
        when(customerMapper.selectById(1L)).thenReturn(existing);

        customerService.updatePhoto(1L, photo);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<UpdateWrapper<Customer>> cap = ArgumentCaptor.forClass(UpdateWrapper.class);
        verify(customerMapper).update(isNull(), cap.capture());
        return cap.getValue().getSqlSet();
    }

    @Test
    @DisplayName("null（＝全部消す）でも photo が SET 句に載る — ここが抜けると「消したのに戻る」")
    void clearingWithNullReachesTheDatabase() {
        String set = setClauseFor(null);
        assertThat(set).as("SET 句").contains("photo");
    }

    @Test
    @DisplayName("空文字でも SET 句に載る")
    void clearingWithEmptyStringReachesTheDatabase() {
        assertThat(setClauseFor("")).contains("photo");
    }

    @Test
    @DisplayName("普通の更新でも SET 句に載る（消す時だけ特別扱いしない）")
    void normalUpdateAlsoUsesTheSameePath() {
        assertThat(setClauseFor("[\"data:image/jpeg;base64,BBBB\"]")).contains("photo");
    }

    @Test
    @DisplayName("更新日時も一緒に書く")
    void touchesUpdatedAt() {
        assertThat(setClauseFor(null)).contains("updated_at");
    }

    @Test
    @DisplayName("updateById は使わない — null を落とすので「消す」が届かなくなる")
    void doesNotFallBackToUpdateById() {
        setClauseFor(null);
        verify(customerMapper, never()).updateById(any(Customer.class));
    }
}
