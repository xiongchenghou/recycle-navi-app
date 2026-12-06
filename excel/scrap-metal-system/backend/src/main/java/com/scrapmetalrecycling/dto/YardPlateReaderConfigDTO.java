package com.scrapmetalrecycling.dto;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 会社設定画面に返す「来場カメラのナンバー読み取り」（V234）。鍵そのものは返さない —— 有無だけ。
 *
 * @param model          画面で選ばれているモデル。NULL = まだ誰も選んでいない（設定ファイルの既定のまま）
 * @param effectiveModel いま実際に使われるモデル（model が NULL なら設定ファイルの既定）
 * @param choices        画面が選ばせてよいモデル。<b>順番そのままで出す</b>
 * @param configured     Claude の鍵が設定されているか
 * @param updatedAt      最後に切り替えた時刻（JST）。NULL = 初期値のまま
 * @param updatedBy      切り替えた操作員の login_code。NULL = 初期値のまま
 */
public record YardPlateReaderConfigDTO(
        String model,
        String effectiveModel,
        List<String> choices,
        boolean configured,
        LocalDateTime updatedAt,
        String updatedBy) {
}
