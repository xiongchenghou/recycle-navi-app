package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.Mockito.verifyNoInteractions;

/**
 * 🔴 強制印刷の唯一の前提「車番と顧客名が空でないこと」（大王 2026-10-14「要强制打印的前提是必须有车号，哪怕是0号，
 * 必须有客户姓名，哪怕是乱写…只要这两处不为空，就请允许我强制打印」）。
 * 顧客名は {@code @NotBlank}。車番は {@code forgetCounterWhenForced} が守る —— 「0」は通し、普段の保存は変えない。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("強制印刷は車番が空なら 400（0 は通す）")
class SlipServiceForcePrintPlateTest {
    @Mock private SlipMapper slipMapper;
    @InjectMocks private SlipService slipService;

    private static CreateSlipRequest forced(String plateNo) {
        CreateSlipRequest r = new CreateSlipRequest();
        r.setForcePrint(true);
        r.setPlateNo(plateNo);
        r.setCustomerName("合成 飛込");
        return r;
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "   "})
    @DisplayName("新規: 車番が空なら何も書かずに止める")
    void createRefusesBlankPlate(String plateNo) {
        assertThatThrownBy(() -> slipService.create(forced(plateNo)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("車番");
        verifyNoInteractions(slipMapper);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "   "})
    @DisplayName("更新: 車番が空なら何も書かずに止める")
    void updateRefusesBlankPlate(String plateNo) {
        assertThatThrownBy(() -> slipService.update(1L, forced(plateNo)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("車番");
        verifyNoInteractions(slipMapper);
    }

    @Test
    @DisplayName("「0」は車番として通す（わからなければ 0）")
    void zeroPasses() {
        Throwable t = catchThrowable(() -> slipService.create(forced("0")));
        assertThat(t == null ? "" : String.valueOf(t.getMessage())).doesNotContain("車番");
    }

    @Test
    @DisplayName("強制印刷でなければ車番の門は掛けない（普段の保存の口径は変えない）")
    void normalSaveUntouched() {
        CreateSlipRequest r = forced("");
        r.setForcePrint(null);
        Throwable t = catchThrowable(() -> slipService.create(r));
        assertThat(t == null ? "" : String.valueOf(t.getMessage())).doesNotContain("強制印刷には車番");
    }
}
