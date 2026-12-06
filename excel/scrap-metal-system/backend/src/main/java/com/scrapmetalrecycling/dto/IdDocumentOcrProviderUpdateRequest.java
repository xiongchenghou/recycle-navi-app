package com.scrapmetalrecycling.dto;

/**
 * 管理者が変えられるのはエンジン名とモデルだけ。時刻と操作員はサーバーが決める。
 *
 * @param provider エンジン（anthropic / google）
 * @param model    そのエンジンの中で使うモデル（V107）。<b>null = 触らない</b>、
 *                 空文字 = 設定ファイルの既定へ戻す。
 *                 「触らない」と「既定へ戻す」を同じ値で表さない —— エンジンだけ
 *                 変えたい便でモデルが黙って戻るのを避けるため
 */
public record IdDocumentOcrProviderUpdateRequest(String provider, String model) {

    /**
     * モデルに触れない版（V107 以前の呼び出し・エンジンだけ変える画面）。
     *
     * <p>「言及しなかった」を「触らない」に写すのは意図的 —— 既定へ戻したいなら
     * 空文字を明示する。JSON に {@code model} が無い便もここへ落ちる。</p>
     */
    public IdDocumentOcrProviderUpdateRequest(String provider) {
        this(provider, null);
    }
}
