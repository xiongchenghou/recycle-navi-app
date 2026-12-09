package com.scrapmetalrecycling.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * デモ環境の総スイッチ（環境変数 {@code DEMO_MODE=true}・既定 false）。
 *
 * <p>演示套件（2026-12-09 大王）: よその工場で本システムを見せるとき、メール・Slack・LINE・相場取得・
 * S3 バックアップ・官網への送り・AWS の顔の索引など<b>外へ出る動き</b>を全部止める。判断はこの 1 か所:
 * 外へ出る入口の先頭で {@link #blocks(String)} を呼び、true なら何もせずに戻る。</p>
 *
 * <p>本番は {@code DEMO_MODE} を設定しない＝{@link #isOn()} は常に false で、どの入口も今まで通り。</p>
 *
 * <p>静的に持つ理由: 止める入口が 17 の service にまたがり、そのうち多くが {@code @InjectMocks} や
 * {@code new} で組まれている。構築子に足すとテストの組み方が全部変わるうえ、注入し損ねた所が
 * 黙って「開いたまま」になる。静的なら Spring が起きた時点で 1 回だけ決まり、入口側は 1 行で済む。</p>
 */
@Slf4j
@Component
public class DemoMode {

    private static volatile boolean on = false;

    public DemoMode(@Value("${app.demo-mode:false}") boolean demoMode) {
        on = demoMode;
        if (demoMode) {
            log.warn("DEMO_MODE=true: デモ環境として起動。外への送信と外向きの定時処理はすべて止めます");
        }
    }

    /** デモ環境か。 */
    public static boolean isOn() {
        return on;
    }

    /**
     * 外へ出る入口の先頭で呼ぶ。デモ環境なら 1 行ログを書いて true（＝呼び手は何もせず戻る）。
     *
     * @param outlet 止めた入口の名前（ログ用・例 "Slack 送信"）
     */
    public static boolean blocks(String outlet) {
        if (!on) return false;
        log.info("[DEMO_MODE] 外部への動きを止めました: {}", outlet);
        return true;
    }

    /** テスト専用。終わったら必ず {@code set(false)} で戻す。 */
    public static void setForTest(boolean value) {
        on = value;
    }
}
