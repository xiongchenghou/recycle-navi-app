package com.scrapmetalrecycling.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.Arrays;
import java.util.Map;

/**
 * ロールベースアクセス制御インターセプター
 * @RequireRole アノテーションを検出して、ロール検証を行う
 */
@Component
@Slf4j
public class RoleAuthInterceptor implements HandlerInterceptor {

    private final ObjectMapper objectMapper = new ObjectMapper();

    /**
     * 端点が要求する鍵の通路（無ければ null）。method → class の順。
     * 🔴 <b>読み方はここ 1 か所</b>。守衛（{@code AgentChannelPathVariantTest}・
     * {@code VbaAndCounterChannelAnnotationGuardTest}）もこれを呼ぶ —— 門番と守衛が別の読み方をすると、
     * 片方だけ合成注解を読めずに「守衛は緑・門番は素通し」になる（A 審 #1529/#1543 意見②）。
     * <p>method と class の両方に在れば <b>method が勝つ</b>（別の通路でも class は見ない）。
     * {@link AnnotatedElementUtils#findMergedAnnotation} なので、直に付けた物・合成注解に加えて
     * <b>親クラス・実装したインタフェース（とその方法）に付けた物も拾う</b>。controller を継承や
     * インタフェースで組むと、親に付けた通路の制限が子の端点にも効く。子で別の通路へ置き換えることは
     * できるが、制限を<b>外す</b>手段は無い（外すなら親から外す）。</p>
     */
    static AgentChannelOnly agentChannelOf(java.lang.reflect.Method m, Class<?> beanType) {
        AgentChannelOnly a = AnnotatedElementUtils.findMergedAnnotation(m, AgentChannelOnly.class);
        return a != null ? a : AnnotatedElementUtils.findMergedAnnotation(beanType, AgentChannelOnly.class);
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        if (!(handler instanceof HandlerMethod method)) {
            return true;
        }

        // 常駐代理の端点は、鍵の通路の印が無ければ JWT を持っていても通さない。経路の文字列ではなく
        // 着いたハンドラで見る（;x などの変種が鍵の検査を素通りして来ても、ここで止まる）。
        AgentChannelOnly agentOnly = agentChannelOf(method.getMethod(), method.getBeanType());
        if (agentOnly != null && !Boolean.TRUE.equals(request.getAttribute(agentOnly.value()))
                && !Boolean.TRUE.equals(request.getAttribute(JwtAuthFilter.AUTH_DISABLED_ATTR))) {
            log.warn("代理の端点へ鍵の通路以外から到達: channel={}, path={}", agentOnly.value(), request.getRequestURI());
            sendForbidden(response, "この端点は連携キーの通路でのみ利用できます");
            return false;
        }

        // メソッドレベル → クラスレベルの順でアノテーション検索
        RequireRole annotation = method.getMethodAnnotation(RequireRole.class);
        if (annotation == null) {
            annotation = method.getBeanType().getAnnotation(RequireRole.class);
        }
        if (annotation == null) {
            return true;  // アノテーションなし → 制限なし
        }

        // VBA チャネル（X-Vba-Key 検証済み）はロールを持たない別系統の認証。
        // JwtAuthFilter がホワイトリストで許した VBA 端点だけがここに来る。
        if (Boolean.TRUE.equals(request.getAttribute("vbaChannel"))) {
            return true;
        }

        // スキャナ常駐エージェント（X-Scanner-Key 検証済み、V74）も同じくロールを持たない。
        // JwtAuthFilter がホワイトリストで許した /scanner-agent/{poll,jobs/…} だけがここに来る。
        if (Boolean.TRUE.equals(request.getAttribute("scannerAgentChannel"))) {
            return true;
        }

        // 来場カメラの常駐エージェント（X-Yard-Key 検証済み、V80）も同じ。
        // JwtAuthFilter が**完全一致の白名単**で許した /yard-agent/{heartbeat,events,waiting}
        // だけがここに来る（あちらは前方一致を 1 つも持たない）。
        if (Boolean.TRUE.equals(request.getAttribute("yardAgentChannel"))) {
            return true;
        }

        // 秤の常駐エージェント（X-Scale-Key 検証済み・2026-10-24）も同じ。完全一致の白名単 /scale-agent/* だけ
        if (Boolean.TRUE.equals(request.getAttribute("scaleAgentChannel"))) {
            return true;
        }

        // 監視カメラの常駐代理（X-Camera-Key 検証済み・2026-11-11）も同じ。完全一致の白名単 /camera-agent/* だけ
        if (Boolean.TRUE.equals(request.getAttribute("cameraAgentChannel"))) {
            return true;
        }

        // 会社しらべの端末（Cookie の令牌で JwtAuthFilter を通過、V98）も同じ。
        // 通路の端点に @RequireRole を付ける人が将来現れても、ここで黙って 403 に落ちないように。
        if (Boolean.TRUE.equals(request.getAttribute("lookupChannel"))) {
            return true;
        }

        String userRole = (String) request.getAttribute("role");
        if (userRole == null) {
            sendForbidden(response, "認証情報が不足しています");
            return false;
        }

        if (!Arrays.asList(annotation.value()).contains(userRole)) {
            log.warn("権限不足: role={}, required={}, path={}", userRole, annotation.value(), request.getRequestURI());
            sendForbidden(response, "この操作を実行する権限がありません");
            return false;
        }

        return true;
    }

    private void sendForbidden(HttpServletResponse response, String message) throws Exception {
        response.setStatus(403);
        response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write(objectMapper.writeValueAsString(
                Map.of("status", 403, "error", "Forbidden", "message", message)
        ));
    }
}
