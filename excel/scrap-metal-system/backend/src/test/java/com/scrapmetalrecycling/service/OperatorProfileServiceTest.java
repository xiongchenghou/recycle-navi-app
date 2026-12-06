package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.OperatorProfile;
import com.scrapmetalrecycling.mapper.OperatorProfileMapper;
import com.scrapmetalrecycling.mapper.OperatorStatsMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 人事档案の保存。
 *
 * <p><b>このテストが存在する理由</b>: MyBatis Plus の {@code updateById} は
 * <b>null の項目を UPDATE 文に含めない</b>（既定の更新戦略が NOT_NULL）。
 * つまり「一度入れた住所を消す」ができず、消したつもりの値が黙って残る。
 * このリポジトリは<b>同じ穴で 3 回事故を起こしている</b> ——
 * 写真の最後 1 枚が消せない件、{@code ledger_confirmed_at} が取消で消えない件、
 * そして本件。だから「消せること」をテストで固定する。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("OperatorProfileService: 人事档案の保存")
class OperatorProfileServiceTest {

    @Mock private OperatorProfileMapper profileMapper;
    @Mock private OperatorStatsMapper statsMapper;

    @InjectMocks private OperatorProfileService service;

    private static final Long OP = 42L;

    @Test
    @DisplayName("档案が無ければ新規作成する")
    void insertsWhenAbsent() {
        when(profileMapper.selectById(OP)).thenReturn(null);

        service.save(OP, OperatorProfile.builder().address("東京都…").build());

        verify(profileMapper).insert(any(OperatorProfile.class));
        verify(profileMapper, never()).deleteById(anyLong());
    }

    @Test
    @DisplayName("入力済みの欄を空にすると本当に消える — updateById の null 落ちを踏まない")
    void clearedFieldsActuallyBecomeNull() {
        OperatorProfile existing = OperatorProfile.builder()
                .operatorId(OP).address("旧住所").phone("090-1111-2222")
                .createdAt(LocalDateTime.of(2026, 1, 1, 9, 0))
                .build();
        when(profileMapper.selectById(OP)).thenReturn(existing);

        // 住所だけ残して電話を消した档案を保存する
        service.save(OP, OperatorProfile.builder().address("新住所").phone(null).build());

        verify(profileMapper, never()).updateById(any(OperatorProfile.class));
        ArgumentCaptor<OperatorProfile> saved = ArgumentCaptor.forClass(OperatorProfile.class);
        verify(profileMapper).insert(saved.capture());
        assertThat(saved.getValue().getPhone())
                .as("消した電話番号が残っていたら null 落ちを踏んでいる")
                .isNull();
        assertThat(saved.getValue().getAddress()).isEqualTo("新住所");
    }

    @Test
    @DisplayName("作り直しても作成時刻は引き継ぐ — 消して入れ直す実装の副作用を出さない")
    void createdAtSurvivesRewrite() {
        LocalDateTime born = LocalDateTime.of(2026, 1, 1, 9, 0);
        when(profileMapper.selectById(OP)).thenReturn(
                OperatorProfile.builder().operatorId(OP).createdAt(born).build());

        service.save(OP, OperatorProfile.builder().address("新住所").build());

        ArgumentCaptor<OperatorProfile> saved = ArgumentCaptor.forClass(OperatorProfile.class);
        verify(profileMapper).insert(saved.capture());
        assertThat(saved.getValue().getCreatedAt()).isEqualTo(born);
        assertThat(saved.getValue().getOperatorId()).isEqualTo(OP);
    }

    @Test
    @DisplayName("档案が無い操作員でも空の档案が返る — 画面が null で落ちない")
    void getOrEmptyNeverReturnsNull() {
        when(profileMapper.selectById(OP)).thenReturn(null);

        OperatorProfile p = service.getOrEmpty(OP);

        assertThat(p).isNotNull();
        assertThat(p.getOperatorId()).isEqualTo(OP);
        assertThat(p.getAddress()).isNull();
    }
}
