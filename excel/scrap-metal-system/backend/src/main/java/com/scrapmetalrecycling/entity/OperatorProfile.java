package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 操作員の人事档案（V50）。{@code operators} とは 1:1 の別表。
 *
 * <p><b>なぜ operators に列を足さないのか</b>: {@code CurrentActorService} が
 * API リクエストのたびに {@code operatorMapper.selectById()} を呼び、
 * MyBatis Plus は全列を取る。base64 の写真（数十〜数百 KB）を
 * {@code operators} に置くと、JWT を解くたびに写真が往復する。
 * 認証の熱路径を重くしないため、人事情報はここに分けている。</p>
 */
@TableName("operator_profiles")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class OperatorProfile {

    /** operators.id と同値（AUTO ではなく呼び出し側が入れる） */
    @TableId(type = IdType.INPUT)
    private Long operatorId;

    private String postalCode;
    private String address;
    private String phone;
    private String email;

    private LocalDate birthDate;
    private LocalDate hiredOn;
    private LocalDate retiredOn;
    private String jobTitle;
    private String department;

    /** 証件の種別（在留カード / 運転免許証 など。運用で決める自由文字） */
    private String idDocumentType;

    /** 証件番号。画面では既定で伏せ字（●●●●1234） */
    private String idDocumentNo;

    private String emergencyContactName;
    private String emergencyContactPhone;

    private String note;

    /** 本人写真の base64（前端 compressImage() で縮小済み） */
    private String photoImage;

    /** 証件写しの base64 を JSON 配列で（前端 parsePhotos() が解く） */
    private String documentImages;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
