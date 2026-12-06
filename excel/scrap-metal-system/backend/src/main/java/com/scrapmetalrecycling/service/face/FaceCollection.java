package com.scrapmetalrecycling.service.face;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * 顔庫（C・V217〔仮番〕・大王 2026-11-18「顔で客を探す」）。実装は AWS Rekognition の collection（東京）。
 *
 * <p>A（{@link FaceMatcher}）は 2 枚を比べるだけで顔を預けない。C だけがここで 1 人 1 つの特徴を預け、
 * 受付の 1 枚で探す。預けた face は顧客の削除・統合・申し出・1 年で {@link #delete} する
 * （{@code CounterFaceIndexService} が「今あるべき状態」と突き合わせて消す）。</p>
 */
public interface FaceCollection {

    /** 使える状態か（エンジン off なら false。呼ぶ側は何もしない＝受付は今まで通り） */
    boolean isConfigured();

    /**
     * 画像の中で一番大きい顔を 1 つ預ける。顔が無ければ empty。失敗は {@link FaceMatcher.FaceEngineException}
     *
     * @param externalId 誰の顔か（AWS 側の ExternalImageId。氏名は入れない）
     */
    Optional<Indexed> index(byte[] image, String externalId);

    /** 画像の中で一番大きい顔に似ている face（似ている順）。顔が無ければ空。失敗は {@link FaceMatcher.FaceEngineException} */
    List<Hit> search(byte[] image, int maxFaces, double threshold);

    /** 預けた face を消す（無い id は黙って無視）。失敗は {@link FaceMatcher.FaceEngineException} */
    void delete(Collection<String> faceIds);

    /** 預けた face。box は画像に対する比（0〜1）＝候補の顔を切り出すのに使う */
    record Indexed(String faceId, double left, double top, double width, double height) {}

    record Hit(String faceId, double similarity) {}
}
