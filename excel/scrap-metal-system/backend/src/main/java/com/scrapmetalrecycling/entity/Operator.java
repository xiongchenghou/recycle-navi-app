package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.fasterxml.jackson.annotation.JsonIgnore;
import lombok.*;

import java.time.LocalDateTime;

@TableName("operators")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Operator {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;

    /** ログインID（一意）。氏名一覧の公開を避けるための認証キー */
    private String loginCode;

    @JsonIgnore
    private String passwordHash;

    private String role;

    private Boolean active;

    private LocalDateTime lastLoginAt;

    private Boolean mustChangePassword;

    /** BCrypt。NULL = PIN 未設定。⚠️ どのレスポンスにも載せない */
    @JsonIgnore
    private String pinHash;

    /**
     * ⚠️ <b>休眠列</b>（V49 で入れ、V51 で役目を失った）。
     * 「一度通せば N 時間は聞かない」免除方式そのものを廃止したので、
     * <b>読み書きしてはいけない</b>。DROP していないのは取り消せない操作を
     * 得の無いところで打たないため。
     */
    private Integer pinGraceHours;

    /**
     * PIN を設定した時刻（V51）。寿命（{@code pin_policy.pin_max_age_days}）の起点。
     * NULL = PIN 未設定、または起点が不明（期限切れ扱いにはしない）。
     */
    private LocalDateTime pinSetAt;

    /** アカウント作成時刻（V50）。NULL = V50 より前に作られた行で、作成時刻は不明 */
    private LocalDateTime createdAt;
}
