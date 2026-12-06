package com.scrapmetalrecycling.config;

import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Excel(VBA) とカウンター iPad の通路の注解を機械で縛る（A 審 #1529 意見②）。
 *
 * <p>#1529 で {@code @AgentChannelOnly} を方法ごとに付けた。VBA の端点は伝票・統計・在庫・顧客の
 * <b>画面用と同じ controller に混ざって</b>いるので、1 本外しても {@code VbaAndCounterPathVariantTest}
 * の表（人が書いた 18 行）に無い端点なら緑のまま —— その端点だけ {@code ;x} の変種で社員の JWT から届く。
 * だから「表」ではなく {@link JwtAuthFilter} の白名単そのものを母にして、全 controller を走査する。</p>
 *
 * <ul>
 *   <li>VBA: {@code VBA_PATHS}（完全一致）・{@code VBA_PATH_PREFIXES}（前方一致）に当たる端点は
 *       <b>全部</b> {@code vbaChannel} を持つ</li>
 *   <li>カウンター: {@code COUNTER_AGENT_PATHS} の端点は、注解 {@code counterAgentChannel} を持つか、
 *       ハンドラが {@link HttpServletRequest} を受け取る（{@code X-Counter-Key} を端点で照合するため）。
 *       受け取らない端点は端末を確かめる手段が無いので、注解が唯一の守り（車牌の候補・住所の 5 本）</li>
 *   <li>逆向き: 注解を持つ端点は、その通路の白名単に載っている。載っていないと filter が印を立てず、
 *       正しい鍵でも永久に 403 になる</li>
 * </ul>
 *
 * <p>⚠️ カウンターの「{@code HttpServletRequest} を受け取る」は照合している証明ではない（受け取って
 * 使わない形はこの守衛では捕まらない）。そこは {@code requireDevice} 等の端点側の試験が持つ。</p>
 */
@DisplayName("VBA・カウンターの通路: 白名単の端点は注解を持つ（両方向）")
class VbaAndCounterChannelAnnotationGuardTest {

    private static final String VBA = "vbaChannel";
    private static final String COUNTER = "counterAgentChannel";

    record Endpoint(String owner, String method, String verb, String path, String channel, boolean takesRequest) {
        String label() { return verb + " " + path + "（" + owner + "." + method + "）"; }
    }

    @SuppressWarnings("unchecked")
    private static Set<String> filterSet(String name) throws Exception {
        Field f = JwtAuthFilter.class.getDeclaredField(name);
        f.setAccessible(true);
        Set<String> s = (Set<String>) f.get(null);
        assertThat(s).as("JwtAuthFilter.%s が空でないこと（読む先を間違えると全部空転する）", name).isNotEmpty();
        return s;
    }

    private static boolean isVbaPath(String path, Set<String> exact, Set<String> prefixes) {
        if (exact.contains(path)) return true;
        for (String p : prefixes) if (path.startsWith(p)) return true;
        return false;
    }

    /** controller パッケージの全 {@code @RestController} が生やしている端点。 */
    private static List<Endpoint> endpoints() throws Exception {
        var scan = new ClassPathScanningCandidateComponentProvider(false);
        scan.addIncludeFilter(new AnnotationTypeFilter(RestController.class));
        var out = new ArrayList<Endpoint>();
        for (var bd : scan.findCandidateComponents("com.scrapmetalrecycling.controller")) {
            Class<?> type = Class.forName(bd.getBeanClassName());
            RequestMapping classMapping = AnnotatedElementUtils.findMergedAnnotation(type, RequestMapping.class);
            String[] bases = classMapping == null || classMapping.path().length == 0
                    ? new String[]{""} : classMapping.path();
            for (Method m : type.getDeclaredMethods()) {
                RequestMapping mapping = AnnotatedElementUtils.findMergedAnnotation(m, RequestMapping.class);
                if (mapping == null) continue;
                // 門番と同じ読み方（合成注解も読む）。別の読み方をすると守衛だけ緑になる
                AgentChannelOnly a = RoleAuthInterceptor.agentChannelOf(m, type);
                boolean takesRequest = Arrays.stream(m.getParameterTypes())
                        .anyMatch(HttpServletRequest.class::isAssignableFrom);
                String[] verbs = mapping.method().length == 0 ? new String[]{"ANY"}
                        : Arrays.stream(mapping.method()).map(Enum::name).toArray(String[]::new);
                for (String base : bases) {
                    for (String sub : mapping.path().length == 0 ? new String[]{""} : mapping.path()) {
                        for (String verb : verbs) {
                            out.add(new Endpoint(type.getSimpleName(), m.getName(), verb, base + sub,
                                    a == null ? null : a.value(), takesRequest));
                        }
                    }
                }
            }
        }
        // 母数（走査が空振りすると下の断言が全部空転して緑になる）
        assertThat(out).as("controller の端点が拾えていること").hasSizeGreaterThan(300);
        return out;
    }

    @Test
    void everyVbaEndpointCarriesTheVbaChannel() throws Exception {
        Set<String> exact = filterSet("VBA_PATHS");
        Set<String> prefixes = filterSet("VBA_PATH_PREFIXES");
        var vba = endpoints().stream().filter(e -> isVbaPath(e.path(), exact, prefixes)).toList();
        // 2026-11-11 時点で 13 本（完全一致 11＋前方一致 2）。減ったら白名単か走査がずれている
        assertThat(vba).hasSizeGreaterThanOrEqualTo(13);
        for (Endpoint e : vba) {
            assertThat(e.channel()).as("%s に @AgentChannelOnly(\"vbaChannel\") が無い（;x の変種で社員の JWT から届く）",
                    e.label()).isEqualTo(VBA);
        }
    }

    @Test
    void everyCounterEndpointWithoutTheRequestCarriesTheCounterChannel() throws Exception {
        Set<String> counter = filterSet("COUNTER_AGENT_PATHS");
        var all = endpoints().stream().filter(e -> counter.contains(e.path())).toList();
        assertThat(all).as("COUNTER_AGENT_PATHS の端点が拾えていること").hasSizeGreaterThanOrEqualTo(25);
        var blind = all.stream().filter(e -> !e.takesRequest()).toList();
        // 車牌の候補 1＋住所 4。0 になったら「受け取らない端点」の判定が壊れている
        assertThat(blind).as("端末を端点で確かめられない口").hasSizeGreaterThanOrEqualTo(5);
        for (Endpoint e : blind) {
            assertThat(e.channel()).as("%s は X-Counter-Key を端点で照合できないのに @AgentChannelOnly(\"counterAgentChannel\") が無い",
                    e.label()).isEqualTo(COUNTER);
        }
    }

    @Test
    void annotatedEndpointsAreOnTheirOwnWhitelist() throws Exception {
        Set<String> exact = filterSet("VBA_PATHS");
        Set<String> prefixes = filterSet("VBA_PATH_PREFIXES");
        Set<String> counter = filterSet("COUNTER_AGENT_PATHS");
        int checked = 0;
        for (Endpoint e : endpoints()) {
            if (VBA.equals(e.channel())) {
                checked++;
                assertThat(isVbaPath(e.path(), exact, prefixes))
                        .as("%s は vbaChannel の注解を持つのに VBA の白名単に無い（正しい鍵でも永久に 403）", e.label()).isTrue();
            } else if (COUNTER.equals(e.channel())) {
                checked++;
                assertThat(counter).as("%s は counterAgentChannel の注解を持つのに COUNTER_AGENT_PATHS に無い", e.label())
                        .contains(e.path());
            }
        }
        assertThat(checked).isGreaterThanOrEqualTo(18);
    }

    @Test
    void everyWhitelistedPathIsActuallyMapped() throws Exception {
        Set<String> mapped = new TreeSet<>();
        endpoints().forEach(e -> mapped.add(e.path()));
        for (String p : filterSet("VBA_PATHS")) {
            assertThat(mapped).as("VBA_PATHS の %s を生やしている端点が見つからない（走査の穴か死んだ白名単）", p).contains(p);
        }
        for (String prefix : filterSet("VBA_PATH_PREFIXES")) {
            assertThat(mapped.stream().anyMatch(p -> p.startsWith(prefix)))
                    .as("VBA_PATH_PREFIXES の %s 配下に端点が無い", prefix).isTrue();
        }
    }
}
