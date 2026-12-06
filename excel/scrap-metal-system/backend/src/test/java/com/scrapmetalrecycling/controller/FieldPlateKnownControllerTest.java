package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.FieldPlateCandidateService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 「外場新建」橙の札（裁定 267〔仮番〕）の端点の層。
 * 前端は number/region/class/kana の 4 つの鍵で送る（`api/slips.ts`）。後端の受け口の名前がずれると
 * 分類番号が常に空で届き、既に在る車牌にも札が出る —— service の試験も前端の試験も緑のまま。ここが両者を繋ぐ。
 */
@DisplayName("外場新建の札: /field/plate-known は前端の 4 つの鍵をそのまま service へ渡す")
class FieldPlateKnownControllerTest {

    @Test
    @DisplayName("number/region/class/kana がそれぞれの引数へ届き、答えは {known} だけ")
    void passesTheFourKeysThrough() throws Exception {
        FieldPlateCandidateService plates = mock(FieldPlateCandidateService.class);
        when(plates.known("1234", "品川", "300", "あ")).thenReturn(true);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new FieldPlateKnownController(plates)).build();

        mvc.perform(get("/field/plate-known")
                        .param("number", "1234").param("region", "品川").param("class", "300").param("kana", "あ"))
                .andExpect(status().isOk())
                .andExpect(content().json("{\"known\":true}", true));
        verify(plates).known("1234", "品川", "300", "あ");
    }
}
