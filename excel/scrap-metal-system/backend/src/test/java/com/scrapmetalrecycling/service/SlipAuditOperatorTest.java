package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 監査ログに「誰がやったか」を残す（大王 2026-11-11 問答卡「补记」）。
 * 印刷・復元などが {@code logAction(..., null)} 固定で、取引履歴の経過に「—」しか出ていなかった。
 */
@DisplayName("監査ログの操作者: 画面からの操作は名前を残す")
class SlipAuditOperatorTest {

    @AfterEach
    void clear() { RequestContextHolder.resetRequestAttributes(); }

    @Test
    void takesTheNameTheJwtFilterPut() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorName", "四本松 誠");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
        assertThat(SlipService.requestOperatorName()).isEqualTo("四本松 誠");
    }

    @Test
    void staysNullOutsideAScreenRequest() {
        assertThat(SlipService.requestOperatorName()).isNull();
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorName", "  ");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
        assertThat(SlipService.requestOperatorName()).isNull();
    }

    /** 書く側に「操作者 null 固定」が戻ってきたら落とす */
    @Test
    void noAuditCallHardCodesANullOperator() throws Exception {
        Path p = Paths.get("src/main/java/com/scrapmetalrecycling/service/SlipService.java");
        if (!Files.exists(p)) p = Paths.get("backend").resolve(p);
        String src = Files.readString(p);
        Matcher all = Pattern.compile("slipAuditService\\.logAction\\w*\\(").matcher(src);
        int calls = 0;
        while (all.find()) calls++;
        assertThat(calls).as("SlipService の監査呼び出しを読めていない").isGreaterThan(15);
        Matcher m = Pattern.compile("logAction\\w*\\([^;]*,\\s*null\\s*\\);").matcher(src);
        StringBuilder hits = new StringBuilder();
        while (m.find()) hits.append(m.group()).append('\n');
        assertThat(hits.toString()).as("操作者を null 固定で書いている監査呼び出し（requestOperatorName() を渡す）").isEmpty();
    }
}
