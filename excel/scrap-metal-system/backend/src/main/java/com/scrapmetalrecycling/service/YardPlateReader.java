package com.scrapmetalrecycling.service;

import java.util.Optional;

/**
 * 来場カメラの 1 枚からナンバーを読む境界。
 *
 * <p>業務側（{@code yard_vehicle_events} へ書き戻す側）は SDK の型を知らない。
 * 返すのは<b>見えたままの文字</b>で、形の検査と「読めたと言ってよいか」の判断は
 * {@link com.scrapmetalrecycling.util.YardPlateReading} が 1 箇所で持つ。</p>
 */
public interface YardPlateReader {

    /** 鍵があり、呼べる状態か。無ければ呼び出し側は SKIPPED として記録する。 */
    boolean isConfigured();

    /** {@code yard_vehicle_events.read_model} へ残す名前。 */
    String modelId();

    /**
     * @return 応答が得られなければ空（鍵なし・拒否・例外）。ナンバーが写っていない／読めないときは
     *         空ではなく、各要素が null の {@link RawPlate}
     */
    Optional<RawPlate> read(byte[] imageBytes, String mime);

    /**
     * モデルを決めて読む。1 つの事象を読む間は頭で {@link #modelId()} を 1 回だけ取り、ここへ渡す ——
     * 途中で会社設定が切り替わっても、2 枚目が別のモデルになったり {@code read_model} が実際と食い違ったりしない
     * （Codex P2・#1926）。モデルを選べない実装は既定のまま読む。
     *
     * @param model {@link #modelId()} で取った名前。null なら既定
     */
    default Optional<RawPlate> read(byte[] imageBytes, String mime, String model) {
        return read(imageBytes, mime);
    }

    /**
     * モデルが返す生の読み。<b>人物に関する項目は 1 つも持たない</b>（V80 の約束）。
     *
     * @param plateVisibility {@code clear}／{@code partial}／{@code none} のいずれか
     * @param serial          一連番号を見えたとおり（例: {@code 12-34}・{@code ・・・1}）。読めない桁は {@code ?}
     * @param notes           読みにくかった理由を短く（個人情報なし）
     * @param boxLeft         ナンバーの外枠の左端（画面の左端 0〜右端 1 の割合）。写っていなければ null。
     *                        {@code boxTop}・{@code boxRight}・{@code boxBottom} も同じ物差し。
     *                        小図の切り抜きにだけ使う（{@link com.scrapmetalrecycling.util.YardPlateCrop}）
     * @param vehicleType     いちばん大きく写っている物 {@code truck}／{@code forklift}／{@code cart}／{@code machine}／{@code none}。
     *                        秤の上の物が「ナンバーの無い車」か「何も居ない」かを分けるため（{@code YardScaleRules.decideAt}）
     */
    record RawPlate(String plateVisibility, String region, String classNo, String kana,
                    String serial, String notes,
                    Double boxLeft, Double boxTop, Double boxRight, Double boxBottom,
                    String vehicleType) {

        /**
         * 枠なしの読み（テストと、枠を返さない実装のため）。
         * <b>構築子を足さない</b> —— 構造化出力の読み戻しが、どの構築子を使うか迷う。
         */
        public static RawPlate withoutBox(String plateVisibility, String region, String classNo,
                                          String kana, String serial, String notes) {
            return new RawPlate(plateVisibility, region, classNo, kana, serial, notes,
                    null, null, null, null, null);
        }
    }
}
