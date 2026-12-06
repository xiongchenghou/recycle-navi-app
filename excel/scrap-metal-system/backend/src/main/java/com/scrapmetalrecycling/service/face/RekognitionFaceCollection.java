package com.scrapmetalrecycling.service.face;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.rekognition.RekognitionClient;
import software.amazon.awssdk.services.rekognition.model.BoundingBox;
import software.amazon.awssdk.services.rekognition.model.CreateCollectionRequest;
import software.amazon.awssdk.services.rekognition.model.DeleteFacesRequest;
import software.amazon.awssdk.services.rekognition.model.FaceRecord;
import software.amazon.awssdk.services.rekognition.model.Image;
import software.amazon.awssdk.services.rekognition.model.IndexFacesRequest;
import software.amazon.awssdk.services.rekognition.model.IndexFacesResponse;
import software.amazon.awssdk.services.rekognition.model.InvalidParameterException;
import software.amazon.awssdk.services.rekognition.model.QualityFilter;
import software.amazon.awssdk.services.rekognition.model.ResourceAlreadyExistsException;
import software.amazon.awssdk.services.rekognition.model.ResourceNotFoundException;
import software.amazon.awssdk.services.rekognition.model.SearchFacesByImageRequest;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * AWS Rekognition（東京）の collection。資格は EC2 のインスタンスロール。
 * 🔴 IAM は CreateCollection / IndexFaces / SearchFacesByImage / DeleteFaces（この collection だけ）が要る
 * （大王 11-18 問答卡「C 合并、发布时一起加」）。無ければ失敗＝C が黙るだけで受付は止まらない。
 *
 * <p>クライアントと collection は<b>初めて使うときに</b>作る。🔴 ログに画像・類似度・顧客を書かない。</p>
 */
@Slf4j
@Component
public class RekognitionFaceCollection implements FaceCollection {

    private final String engine;
    private final String region;
    private final String collectionId;
    private volatile RekognitionClient client;
    private volatile boolean collectionReady;

    public RekognitionFaceCollection(@Value("${app.face.engine:rekognition}") String engine,
                                     @Value("${app.face.aws-region:ap-northeast-1}") String region,
                                     @Value("${app.face.collection-id:counter-faces}") String collectionId) {
        this.engine = engine == null ? "" : engine.trim().toLowerCase();
        this.region = region;
        this.collectionId = collectionId;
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

    private void ensureCollection() {
        if (collectionReady) return;
        synchronized (this) {
            if (collectionReady) return;
            try {
                client().createCollection(CreateCollectionRequest.builder().collectionId(collectionId).build());
            } catch (ResourceAlreadyExistsException e) {
                // 既に在る
            }
            collectionReady = true;
        }
    }

    @Override
    public Optional<Indexed> index(byte[] image, String externalId) {
        try {
            ensureCollection();
            IndexFacesResponse res = client().indexFaces(IndexFacesRequest.builder()
                    .collectionId(collectionId).image(image(image)).externalImageId(externalId)
                    .maxFaces(1).qualityFilter(QualityFilter.AUTO).build());
            if (res.faceRecords().isEmpty()) return Optional.empty();
            FaceRecord r = res.faceRecords().getFirst();
            BoundingBox b = r.face().boundingBox();
            return Optional.of(new Indexed(r.face().faceId(),
                    f(b == null ? null : b.left()), f(b == null ? null : b.top()),
                    f(b == null ? null : b.width()), f(b == null ? null : b.height())));
        } catch (InvalidParameterException e) {
            return Optional.empty(); // 顔が無い画像
        } catch (RuntimeException e) {
            log.warn("face collection index failed: {}", e.getClass().getSimpleName());
            throw new FaceMatcher.FaceEngineException("index failed", e);
        }
    }

    @Override
    public List<Hit> search(byte[] image, int maxFaces, double threshold) {
        try {
            ensureCollection();
            return client().searchFacesByImage(SearchFacesByImageRequest.builder()
                            .collectionId(collectionId).image(image(image))
                            .maxFaces(maxFaces).faceMatchThreshold((float) threshold).build())
                    .faceMatches().stream()
                    .filter(m -> m.face() != null && m.similarity() != null)
                    .map(m -> new Hit(m.face().faceId(), m.similarity()))
                    .toList();
        } catch (InvalidParameterException e) {
            return List.of(); // probe に顔が無い
        } catch (RuntimeException e) {
            log.warn("face collection search failed: {}", e.getClass().getSimpleName());
            throw new FaceMatcher.FaceEngineException("search failed", e);
        }
    }

    @Override
    public void delete(Collection<String> faceIds) {
        List<String> ids = new ArrayList<>(faceIds.stream().filter(s -> s != null && !s.isBlank()).toList());
        if (ids.isEmpty()) return;
        try {
            for (int i = 0; i < ids.size(); i += 1000) { // DeleteFaces は 1 回 4096 件まで
                client().deleteFaces(DeleteFacesRequest.builder().collectionId(collectionId)
                        .faceIds(ids.subList(i, Math.min(ids.size(), i + 1000))).build());
            }
        } catch (ResourceNotFoundException e) {
            // collection がまだ無い＝消す物も無い
        } catch (RuntimeException e) {
            log.warn("face collection delete failed: {}", e.getClass().getSimpleName());
            throw new FaceMatcher.FaceEngineException("delete failed", e);
        }
    }

    private static double f(Float v) {
        return v == null ? 0 : v.doubleValue();
    }

    private static Image image(byte[] jpeg) {
        return Image.builder().bytes(SdkBytes.fromByteArray(jpeg)).build();
    }
}
