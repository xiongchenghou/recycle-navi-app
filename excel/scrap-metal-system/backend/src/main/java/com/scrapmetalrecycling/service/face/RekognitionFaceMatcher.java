package com.scrapmetalrecycling.service.face;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.rekognition.RekognitionClient;
import software.amazon.awssdk.services.rekognition.model.Attribute;
import software.amazon.awssdk.services.rekognition.model.CompareFacesMatch;
import software.amazon.awssdk.services.rekognition.model.CompareFacesRequest;
import software.amazon.awssdk.services.rekognition.model.DetectFacesRequest;
import software.amazon.awssdk.services.rekognition.model.FaceDetail;
import software.amazon.awssdk.services.rekognition.model.Image;
import software.amazon.awssdk.services.rekognition.model.InvalidParameterException;

import java.util.List;

/**
 * AWS Rekognition（東京）の CompareFaces / DetectFaces。資格は既定の資格チェーン（EC2 のインスタンスロール）。
 *
 * <p>クライアントは<b>初めて使うときに</b>作る —— 起動時に作ると、資格の無い手元や CI で起動そのものが遅れる・落ちる。
 * 🔴 ログに画像・類似度・顧客を書かない（PII）。書くのは例外の種類だけ。</p>
 */
@Slf4j
@Component
public class RekognitionFaceMatcher implements FaceMatcher, FaceInspector {

    private final String engine;
    private final String region;
    private volatile RekognitionClient client;

    public RekognitionFaceMatcher(@Value("${app.face.engine:rekognition}") String engine,
                                  @Value("${app.face.aws-region:ap-northeast-1}") String region) {
        this.engine = engine == null ? "" : engine.trim().toLowerCase();
        this.region = region;
    }

    @Override
    public boolean isConfigured() {
        return "rekognition".equals(engine);
    }

    private RekognitionClient client() {
        RekognitionClient c = client;
        if (c == null) {
            synchronized (this) {
                if (client == null) client = RekognitionClient.builder().region(Region.of(region)).build();
                c = client;
            }
        }
        return c;
    }

    @Override
    public int countFaces(byte[] jpeg) {
        try {
            return client().detectFaces(DetectFacesRequest.builder()
                    .image(image(jpeg)).attributes(Attribute.DEFAULT).build()).faceDetails().size();
        } catch (InvalidParameterException e) {
            return 0; // 顔が見つからない画像はこの例外で返ることがある
        } catch (RuntimeException e) {
            log.warn("face engine detect failed: {}", e.getClass().getSimpleName());
            throw new FaceEngineException("detect failed", e);
        }
    }

    /** 隠れ・サングラスを「在る」と読む確からしさの下限（これ未満の「在る」は信じない＝関所で止めない） */
    static final float OCCLUSION_CONFIDENCE = 80f;

    /**
     * 顔で探す頁の関所用。{@link #countFaces} と同じ DetectFaces に、顔の隠れ（マスク・手）とサングラスの属性を足しただけ
     * （同じ権限 {@code rekognition:DetectFaces}・誰の顔かは調べない・顔を預けない）
     */
    @Override
    public List<SeenFace> inspect(byte[] jpeg) {
        try {
            return client().detectFaces(DetectFacesRequest.builder().image(image(jpeg))
                            .attributes(Attribute.DEFAULT, Attribute.FACE_OCCLUDED, Attribute.SUNGLASSES).build())
                    .faceDetails().stream().map(RekognitionFaceMatcher::seen).toList();
        } catch (InvalidParameterException e) {
            return List.of();
        } catch (RuntimeException e) {
            log.warn("face engine inspect failed: {}", e.getClass().getSimpleName());
            throw new FaceEngineException("inspect failed", e);
        }
    }

    static SeenFace seen(FaceDetail d) {
        var box = d.boundingBox();
        var pose = d.pose();
        var quality = d.quality();
        boolean occluded = d.faceOccluded() != null && Boolean.TRUE.equals(d.faceOccluded().value())
                && f(d.faceOccluded().confidence()) >= OCCLUSION_CONFIDENCE;
        boolean sunglasses = d.sunglasses() != null && Boolean.TRUE.equals(d.sunglasses().value())
                && f(d.sunglasses().confidence()) >= OCCLUSION_CONFIDENCE;
        return new SeenFace(box == null ? 0 : f(box.left()), box == null ? 0 : f(box.top()),
                box == null ? 0 : f(box.width()), box == null ? 0 : f(box.height()),
                pose == null ? 0 : f(pose.yaw()), pose == null ? 0 : f(pose.pitch()),
                // 明るさが返らなければ「暗い」とは言わない（関所で止める理由にしない）
                quality == null || quality.brightness() == null ? 100 : quality.brightness(),
                quality == null ? 0 : f(quality.sharpness()),
                occluded || sunglasses);
    }

    private static float f(Float v) {
        return v == null ? 0f : v;
    }

    @Override
    public double similarity(byte[] probe, byte[] reference) {
        try {
            return client().compareFaces(CompareFacesRequest.builder()
                            .sourceImage(image(probe)).targetImage(image(reference))
                            .similarityThreshold(0f).build())
                    .faceMatches().stream().map(CompareFacesMatch::similarity)
                    .filter(java.util.Objects::nonNull).mapToDouble(Float::doubleValue).max().orElse(0);
        } catch (InvalidParameterException e) {
            return 0; // どちらかに顔が無い
        } catch (RuntimeException e) {
            log.warn("face engine compare failed: {}", e.getClass().getSimpleName());
            throw new FaceEngineException("compare failed", e);
        }
    }

    private static Image image(byte[] jpeg) {
        return Image.builder().bytes(SdkBytes.fromByteArray(jpeg)).build();
    }
}
