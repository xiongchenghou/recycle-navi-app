package com.scrapmetalrecycling.dto;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 会社設定画面に返す「身分証の読み取りエンジン」（V92）。鍵そのものは返さない —— 有無だけ。
 *
 * @param provider            いま選ばれている識別子（anthropic / google）
 * @param updatedAt           最後に切り替えた時刻（JST）。NULL = 初期値のまま
 * @param updatedBy           切り替えた操作員の login_code。NULL = 初期値のまま
 * @param anthropicConfigured Claude の鍵が設定されているか
 * @param googleConfigured    Google Cloud Vision の鍵が設定されているか
 * @param model               いま選ばれているモデル（V107）。NULL = 設定ファイルの既定のまま
 * @param knownModels         画面が選ばせてよいモデルの一覧。<b>順番そのままで出す</b>。
 *                            DB の CHECK ではなくここで持つ理由は V107 の注記
 */
public record IdDocumentOcrProviderDTO(
        String provider,
        LocalDateTime updatedAt,
        String updatedBy,
        boolean anthropicConfigured,
        boolean googleConfigured,
        String model,
        List<String> knownModels) {
}
