package com.scrapmetalrecycling.dto;

import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Data;

/**
 * 申告の埋め込み結果。<b>何を埋めたか</b>と<b>何を埋めなかったか</b>を言い分ける。
 *
 * <p>🔴 {@code kept} を返すのは、画面が黙って終わらないため。登録済みの番号と客の申告が
 * 食い違うのは「異常ではないが人が見るべき」形 —— 黙って捨てると、操作員は客が言った
 * 番号が消えたことに気づけない（`degrade-silently-is-a-lie-on-screen`）。</p>
 */
@Data
@AllArgsConstructor
public class CustomerDeclaredFillResult {
    /** 書いたあとの顧客。画面はこれで表示を差し替える */
    private CustomerDTO customer;
    /** 空だったので埋めた項目（{@code "address"} / {@code "phone"}） */
    private List<String> filled;
    /** 既に値が有ったので<b>触らなかった</b>項目。申告値と違っていても上書きしない */
    private List<String> kept;
}
