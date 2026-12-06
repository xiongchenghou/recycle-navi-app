package com.scrapmetalrecycling.config;

import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

/**
 * 本文を書く<b>直前</b>に {@link ServerTimingFilter#HEADER} を付ける。
 *
 * <p>濾過器の後ろ（chain の戻り）では遅い —— Spring の変換器は本文を書いて flush するので、その時点で頭は送り済み。
 * 本文を書く直前のここなら、JSON・{@code ResponseEntity<byte[]>}（PDF）・例外処理の応答・長ポーリングの
 * 非同期の結果のどれにも付く。本文の値は一切変えない。失敗しても黙って頭を付けないだけ。</p>
 */
@ControllerAdvice
public class ServerTimingAdvice implements ResponseBodyAdvice<Object> {

    @Override
    public boolean supports(MethodParameter returnType, Class<? extends HttpMessageConverter<?>> converterType) {
        return true;
    }

    @Override
    public Object beforeBodyWrite(Object body, MethodParameter returnType, MediaType selectedContentType,
                                  Class<? extends HttpMessageConverter<?>> selectedConverterType,
                                  ServerHttpRequest request, ServerHttpResponse response) {
        try {
            if (request instanceof ServletServerHttpRequest servlet && !response.getHeaders().containsKey(ServerTimingFilter.HEADER)) {
                Long ms = ServerTimingFilter.elapsedMs(servlet.getServletRequest());
                if (ms != null) response.getHeaders().set(ServerTimingFilter.HEADER, Long.toString(ms));
            }
        } catch (RuntimeException ignored) {
            // 記録のための頭。付けられなくても応答は変えない
        }
        return body;
    }
}
