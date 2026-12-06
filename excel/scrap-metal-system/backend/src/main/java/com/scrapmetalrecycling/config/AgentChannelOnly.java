package com.scrapmetalrecycling.config;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * この端点は<b>常駐代理の鍵の通路でだけ</b>使える（{@link JwtAuthFilter} がその鍵を確かめて立てた印が要る）。
 *
 * <p>{@link JwtAuthFilter} は {@code getRequestURI()} の文字列を完全一致で見て鍵を確かめるが、Spring MVC は
 * {@code ;x} のセグメント引数などを外して照合する。だから {@code /camera-agent/commands;x} のような変種は
 * 鍵の検査を通らず JWT の分岐へ落ち、<b>ログイン済みの社員なら誰でも</b>同じハンドラへ届き得た
 * （A 審 #1521 issuecomment-6783688180）。経路の文字列ではなく<b>着いたハンドラ</b>で判定するのがこの注解。
 * {@link RoleAuthInterceptor} が、印が無ければ 403 にする。</p>
 *
 * <p>クラスに付ければ全端点、メソッドに付ければその端点だけ（画面が JWT で見る端点が同居する
 * {@code ScannerAgentController} はメソッドごと）。値は {@link JwtAuthFilter} が立てる属性名。</p>
 */
@Target({ElementType.TYPE, ElementType.METHOD, ElementType.ANNOTATION_TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface AgentChannelOnly {
    /** {@link JwtAuthFilter} が鍵を確かめて立てる request 属性名（例 {@code cameraAgentChannel}） */
    String value();
}
