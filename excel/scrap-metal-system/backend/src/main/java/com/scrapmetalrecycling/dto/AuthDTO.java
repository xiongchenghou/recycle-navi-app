package com.scrapmetalrecycling.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

public class AuthDTO {

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class LoginRequest {
        /** ログインID（推奨方式） */
        private String loginCode;
        /** 旧クライアント互換用。次のメジャー変更で削除予定 */
        private Long operatorId;
        private String password;
        /**
         * 端末の目印（前端が localStorage に一度だけ作る乱数）。ログインの締め出しを
         * 「この端末だけ」にするために使う（{@code LoginLockService.deviceKeyOf}）。
         * 秘密ではない（作り直されても ID 全体の 20 回で止まる）。旧い画面は送らない。
         */
        private String deviceId;

        /** 端末の目印を足す前の 3 引数の形（既存の呼び出しを壊さない） */
        public LoginRequest(String loginCode, Long operatorId, String password) {
            this(loginCode, operatorId, password, null);
        }
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class LoginResponse {
        private String token;
        private Long operatorId;
        private String operatorName;
        private String role;
        private boolean mustChangePassword;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class OperatorPublicDTO {
        private Long id;
        private String name;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ChangePasswordRequest {
        private String oldPassword;
        private String newPassword;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class CreateOperatorRequest {
        @NotBlank(message = "名前は必須です")
        private String name;

        /** ログインID（照合キー）。F6 以前はこの項目が無く、作成した操作員がログイン不能だった */
        @NotBlank(message = "ログインIDは必須です")
        @Pattern(regexp = "[a-zA-Z0-9_-]{2,32}", message = "ログインIDは半角英数字2〜32文字で入力してください")
        private String loginCode;

        @NotBlank(message = "パスワードは必須です")
        @Size(min = 6, message = "パスワードは6文字以上で入力してください")
        private String password;

        @Pattern(regexp = "ADMIN|OPERATOR", message = "ロールはADMINまたはOPERATORを指定してください")
        private String role;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ChangeRoleRequest {
        @NotBlank(message = "ロールは必須です")
        @Pattern(regexp = "ADMIN|OPERATOR", message = "ロールはADMINまたはOPERATORを指定してください")
        private String role;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ResetPasswordRequest {
        @NotBlank(message = "パスワードは必須です")
        @Size(min = 6, message = "パスワードは6文字以上で入力してください")
        private String password;
    }

    @Data
    public static class SetPinRequest {
        /** 初回設定時に必須。変更時は currentPin との二択 */
        private String currentPassword;
        /** 変更時。currentPassword との二択 */
        private String currentPin;
        private String newPin;
    }

    @Data
    public static class VerifyPinRequest {
        private String pin;
        /** PIN の代わり（大王裁定）。pin との二択 */
        private String password;
        /** どの画面で通ったかの記録用。監査ログにだけ使う */
        private String path;
    }

    /** 関所の一時停止（V52）。ADMIN のみ */
    @Data
    public static class PinPauseRequest {
        /** 何時間止めるか。1〜24 */
        private Integer hours;
    }

    /** PIN の関所の方針（V51）。全社で 1 件・ADMIN のみ変更可 */
    @Data
    public static class PinPolicyRequest {
        /** 守る画面のパス。空でもよい（大王が全部外すのも選択のうち） */
        private java.util.List<String> protectedPaths;
        /** 無操作でこの秒数が経ったら施錠し直す。30〜3600 */
        private Integer idleLockSeconds;
        /** PIN の寿命（日）。1〜365 */
        private Integer pinMaxAgeDays;
    }
}
