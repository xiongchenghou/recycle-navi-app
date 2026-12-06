package com.scrapmetalrecycling.service.face;

import java.util.List;

/**
 * 1 枚に写っている顔の「撮れ具合」を見る（顔で探す・大王 2026-11-23「智能判断 是不是有效的人脸」）。
 * 実装は AWS Rekognition の DetectFaces（A の {@code countFaces} と同じ API・同じ権限）。
 *
 * <p>ここは誰の顔かを調べない・顔を預けない。合格かどうかは {@link FaceGate} が決める。</p>
 */
public interface FaceInspector {

    /** 使える状態か（エンジン off なら false） */
    boolean isConfigured();

    /** 写っている顔（順不同）。顔が無ければ空。失敗は {@link FaceMatcher.FaceEngineException} */
    List<SeenFace> inspect(byte[] jpeg);

    /**
     * 写っている顔 1 つ。枠は画像に対する比（0〜1）、向きは度（0＝正面）、明るさ・くっきり（sharpness）は 0〜100。
     * occluded＝口・鼻・目のどれかが物（マスク・手・濃いサングラスなど）で隠れている
     */
    record SeenFace(double left, double top, double width, double height,
                    double yaw, double pitch, double brightness, double sharpness, boolean occluded) {}
}
