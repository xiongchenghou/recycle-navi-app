package com.scrapmetalrecycling.service;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** 誤りの包みの wireVersion は、その口の成功の返事と同じ形にする（#949 査読 P2: 外場上線前の口が field-producer/1 で落ちていた） */
class FieldErrorProtocolTest {
    @ParameterizedTest
    @ValueSource(strings={"/field-agent/shared-work/remark","/field-agent/shared-work/extras","/field-agent/shared-work/history",
        "/shared-work/extras","/shared-work/return-to-field","/shared-work/cancel-return","/shared-work/mark-printed","/shared-work/handover-from-pc","/shared-work/pc-edit"})
    void launchRoutesFailInTheLaunchProfile(String path){
        assertThat(FieldErrorProtocol.version(path)).isEqualTo("field-launch/1").isEqualTo(FieldLaunchService.PROFILE);
    }

    @Test
    void kernelAndProducerRoutesKeepTheirProfiles(){
        assertThat(FieldErrorProtocol.version("/shared-work/snapshot")).isEqualTo("sw-wire/1");
        assertThat(FieldErrorProtocol.version("/field-agent/shared-work/list")).isEqualTo("sw-wire/1");
        assertThat(FieldErrorProtocol.version("/field-agent/shared-work/submit")).isEqualTo("field-producer/1");
        // 似た名前でも完全一致だけ（前方一致で別の口を巻き込まない）
        assertThat(FieldErrorProtocol.version("/field-agent/shared-work/remarks")).isEqualTo("field-producer/1");
    }
}
