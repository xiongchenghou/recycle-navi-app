package com.scrapmetalrecycling.service;

/**
 * E「証件補全老档」（大王 2026-10-10）が書く値。{@code null} の項目は触らない。
 * {@code expected*} は面板を開いた時点の主档の値（一つでも今と違えば 409）。
 * {@code setPostalCode=true} のとき {@code postalCode}（null 可＝空にする）を書く（住所を替えたら郵便番号も引き直す）。
 *
 * <p>⚠️ {@link CustomerService} の中には置かない: 顧客検索の旧識別子ガード（CustomerSearchFormerIdentityGuardTest）が
 * 「public 方法」を正則で拾い、record の {@code expectedName} 引数を「名前で客を探す方法」と誤判する。</p>
 */
public record IdDocumentFill(String expectedName, String expectedAddress, java.time.LocalDate expectedBirthDate, String expectedDocNo,
                             String name, String address, java.time.LocalDate birthDate, String docNo,
                             boolean setPostalCode, String postalCode) {}
