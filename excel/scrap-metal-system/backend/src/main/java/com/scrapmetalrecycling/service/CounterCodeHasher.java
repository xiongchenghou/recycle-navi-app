package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.Sha256;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HexFormat;

/**
 * カウンター受付端末（iPad）の資格コードのハッシュ（V93）。
 *
 * <p>作りは旧 ExcelGrantCodeHasher（Excel 紧急モードと一緒に 2026-10-23 撤去）と同じ —— <b>行ごとの salt と pepper を両方持つ</b>。
 * pepper だけだと DB ダンプ 1 枚で全行が同じ土俵に乗る（V45 P2-1 の教訓）。</p>
 *
 * <ul>
 *   <li>{@link #lookup(String)} …… pepper だけの決定的な値。<b>引くため</b>の索引
 *       （{@code counter_devices.code_lookup}）</li>
 *   <li>{@link #verifier(String, String)} …… salt + pepper。<b>照合するため</b>の値
 *       （{@code counter_devices.code_hash}）</li>
 * </ul>
 *
 * <h2>Excel の grant と pepper を分ける理由</h2>
 * <p>鍵を相乗りさせない、はこのリポジトリの既定の規律（{@code VBA_API_KEY} /
 * {@code SCANNER_AGENT_KEY} / {@code YARD_AGENT_KEY} が全部別なのと同じ）。
 * 片方を回した日にもう片方が道連れで死ぬ形を作らない。</p>
 *
 * <h2>🔴 fail-closed の掛け方が旧 ExcelGrantCodeHasher と違う（意図的）</h2>
 * <p>あちらは pepper 未設定なら<b>起動ごと止める</b>。こちらは<b>起動は止めず、
 * 発行と照合を止める</b>:</p>
 * <ul>
 *   <li>起動時に未設定 …… WARN だけ。<b>この機能をまだ使っていない環境の後端を落とさない</b></li>
 *   <li>{@link #requireConfigured()} …… 端末を登録しようとした瞬間に例外。
 *       <b>弱い資格は 1 つも作れない</b></li>
 *   <li>{@link #lookup} / {@link #verifier} …… 未設定なら呼ばれても
 *       {@link #requireConfigured()} で落ちる。発行できていない以上、照合が通る行も存在しない</li>
 * </ul>
 * <p>守りたいのは「設定を忘れた環境が黙って弱いまま動く」の禁止であって、
 * 「まだ誰も使っていない機能のために後端を落とす」ことではない。
 * 起動を止める形にすると、次の配布で env を足し忘れた瞬間に<b>業務全体</b>が停まる ——
 * それは受付端末が 1 台も登録されていない現状では、割に合わない。</p>
 *
 * <h2>⚠️ pepper を変えると登録済みの iPad は全部照合できなくなる</h2>
 * <p>Excel の grant は TTL 15 分の使い捨てなので回し放題だが、こちらは<b>長期資格</b>。
 * 回すときは全端末の再登録がセットになる（ADMIN の設定画面から発行し直す）。</p>
 */
@Service
@Slf4j
public class CounterCodeHasher {

    private static final SecureRandom RANDOM = new SecureRandom();

    private final String pepper;

    public CounterCodeHasher(@Value("${app.counter.code-pepper:}") String pepper) {
        this.pepper = pepper == null ? "" : pepper;
        if (this.pepper.isEmpty()) {
            log.warn("カウンター受付端末の pepper（app.counter.code-pepper）が未設定。"
                    + "端末の登録はできない（発行しようとした時点で断る）。"
                    + "使うときは環境変数 APP_COUNTER_CODE_PEPPER を設定すること"
                    + "（値はログにも交接文書にも出さない）");
        }
    }

    /** 設定されているか。画面が「まだ使えません」と言うために読む（値そのものは返さない）。 */
    public boolean isConfigured() {
        return !pepper.isEmpty();
    }

    /**
     * 未設定なら断る。<b>端末を登録する経路と照合する経路の両方</b>で先に呼ぶ ——
     * ここを通さずに素の SHA-256 で資格を作れてしまうと、この仕組み全体が意味を失う。
     */
    public void requireConfigured() {
        if (pepper.isEmpty()) {
            throw new IllegalStateException(
                    "カウンター受付端末の pepper が未設定です。"
                            + "環境変数 APP_COUNTER_CODE_PEPPER を設定してから端末を登録してください"
                            + "（値はログにも交接文書にも出しません）");
        }
    }

    /** 行ごとの salt（16 バイト = 32 桁 hex）。端末 1 台につき 1 つ作る。 */
    public String newSalt() {
        byte[] bytes = new byte[16];
        RANDOM.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }

    /**
     * 端末へ渡す資格コード（32 バイト = 64 桁 hex ＝ 256 bit）。
     * <b>平文はこの 1 回しか存在しない</b> —— DB には lookup と verifier しか残さない。
     */
    public String newCode() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }

    /** 引くための決定的な値（pepper のみ）。索引に使う。 */
    public String lookup(String plainCode) {
        requireConfigured();
        String material = "counter-lookup:" + pepper + ":" + plainCode;
        return Sha256.hex(material.getBytes(StandardCharsets.UTF_8));
    }

    /** 照合するための値（行ごとの salt + pepper）。保存するのはこちら。 */
    public String verifier(String plainCode, String salt) {
        requireConfigured();
        String material = "counter-verify:" + salt + ":" + pepper + ":" + plainCode;
        return Sha256.hex(material.getBytes(StandardCharsets.UTF_8));
    }
}
