package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import java.util.Set;

/** Exact route allowlist only; JWT bypass does not itself prove FIELD credentials. */
@Component
public class FieldDeviceFilter implements HandlerInterceptor {
    public static final Set<String> PATHS=Set.of("/field-agent/join","/field-agent/enter","/field-agent/code","/field-agent/enroll","/field-agent/qualification","/field-agent/leave","/field-agent/shared-work/business-write","/field-agent/shared-work/business-query",
        "/field-agent/shared-work/create","/field-agent/shared-work/line","/field-agent/shared-work/lease","/field-agent/shared-work/query",
        "/field-agent/shared-work/snapshot","/field-agent/shared-work/events","/field-agent/shared-work/list","/field-agent/shared-work/business-snapshot","/field-agent/shared-work/business-snapshot-v2","/field-agent/shared-work/business-events","/field-agent/shared-work/discard-eligibility","/field-agent/shared-work/wait","/field-agent/shared-work/presence","/field-agent/shared-work/remark","/field-agent/shared-work/extras","/field-agent/shared-work/history","/field-agent/catalog",
        "/field-agent/scale/wait","/field-agent/scale/take","/field-agent/scale/discard","/field-agent/plate-candidates","/field-agent/usual-products","/field-agent/product-categories","/field-agent/remarks");
    /** 資格を見せずに叩く口（{@link FieldEntryService}・{@code FieldTerminalService#join}） */
    static final Set<String> ENTRY_PATHS=Set.of("/field-agent/join","/field-agent/enter","/field-agent/code","/field-agent/enroll");
    private final FieldTerminalService terminals;
    private final FieldBusinessCodec codec;
    /**
     * 外場の総開関（{@code app.field.enabled}・既定 false）。🔴 <b>無効のときは何も処理しない</b>＝外場の鍵を調べに行かず
     * （DB も引かない）、そのまま通す。許可リストの経路を JWT 検査から外すのも {@code JwtAuthFilter} 側で止めてあるので、
     * 閉じている間は「外場の経路も普通の経路と同じ扱い」＝トークン無しは 401・外場の controller は存在しない（404）。
     * コンストラクタ引数にしない（呼び出しを増やさない）。テストは {@link #setFieldEnabled}。
     */
    @Value("${app.field.enabled:false}")
    private boolean fieldEnabled;
    public FieldDeviceFilter(FieldTerminalService terminals,FieldBusinessCodec codec){this.terminals=terminals;this.codec=codec;}
    /** 端末が名乗る前端の版の覚え（{@link FieldTerminalPresence#version}）。構築子を増やさない（Spring が 2 つ目の構築子で起きなくなる）。直接 new する試験では null */
    private FieldTerminalPresence presence;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setPresence(FieldTerminalPresence presence){this.presence=presence;}
    private static final org.slf4j.Logger log=org.slf4j.LoggerFactory.getLogger(FieldDeviceFilter.class);
    /** 外場の前端が名乗る版（柜台 iPad の app_version と同じ形・vite の __APP_VERSION__） */
    public static final String APP_VERSION_HEADER="X-App-Version";
    void setFieldEnabled(boolean fieldEnabled){this.fieldEnabled=fieldEnabled;}
    public boolean preHandle(HttpServletRequest req,HttpServletResponse res,Object handler)throws Exception {
        if(!fieldEnabled)return true;
        if("OPTIONS".equalsIgnoreCase(req.getMethod()))return true;
        String path=req.getRequestURI().substring(req.getContextPath().length());
        // 入る前の口（6 桁・登録の鍵）は外場の資格をまだ持たない —— 端点がコード／鍵を自分で確かめる
        if(!PATHS.contains(path) || ENTRY_PATHS.contains(path))return true;
        try {
            FieldTerminalService.Verified v=path.equals("/field-agent/leave") && "POST".equalsIgnoreCase(req.getMethod())?terminals.verifyForLeave(req.getHeader("X-Field-Key")):terminals.verify(req.getHeader("X-Field-Key"));
            req.setAttribute("fieldPrincipal",v);
            rememberVersion(v,req.getHeader(APP_VERSION_HEADER));
            return true;
        }
        catch(FieldProtocolException e){res.setStatus(e.status());res.setContentType("application/json");res.getOutputStream().write(codec.encode(FieldTerminalService.object("wireVersion",FieldErrorProtocol.version(path),"error",FieldTerminalService.object("code",e.code())),65536));return false;}
    }
    /**
     * 鍵が通った端末の版を覚える（11-13 DT3 が 9 便取り残された）。版が変わった時だけ 1 行記録する —— 後から「いつ入れ替わったか」を辿れる。
     * 🔴 表示のためだけ。覚えられなくても（版を名乗らない古い前端・形が違う）業務は通す
     */
    private void rememberVersion(FieldTerminalService.Verified v,String appVersion){
        if(presence==null || v==null || v.principal()==null)return;
        try {
            java.util.UUID id=java.util.UUID.fromString(v.principal().id());
            if(presence.version(id,appVersion))log.info("field terminal app version terminal={} version={}",id,appVersion);
        } catch(IllegalArgumentException ignored) { /* 端末の番号が UUID でない（試験の偽物）＝覚えない */ }
    }
}
