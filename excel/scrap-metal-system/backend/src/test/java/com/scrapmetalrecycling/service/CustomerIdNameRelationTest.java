package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 候補の「証明書：○○」と客名の関係（大王 2026-10-12 問答卡・草図 JBSb9X4RT91jtD56zNnUQK） */
class CustomerIdNameRelationTest {

    @Test
    @DisplayName("全く同じ → SAME（釦なし）")
    void same() {
        assertThat(CustomerService.idNameRelation("渡辺 三郎", "渡辺 三郎")).isEqualTo("SAME");
    }

    @Test
    @DisplayName("🔴 空白・全角空白・異体字だけ違う → NOTATION（同じ方・証件の表記へ直せる）")
    void notation() {
        assertThat(CustomerService.idNameRelation("渡辺一郎", "渡辺 一郎")).isEqualTo("NOTATION");
        assertThat(CustomerService.idNameRelation("渡辺　一郎", "渡辺 一郎")).isEqualTo("NOTATION");
        assertThat(CustomerService.idNameRelation("渡辺次郎", "渡邉 次郎")).isEqualTo("NOTATION");
    }

    @Test
    @DisplayName("🔴 客名が姓だけ・証件がその姓の全名（異体字でも）→ EXPANDS")
    void expands() {
        assertThat(CustomerService.idNameRelation("渡辺", "渡辺 一郎")).isEqualTo("EXPANDS");
        assertThat(CustomerService.idNameRelation("渡辺", "渡邊 一郎")).isEqualTo("EXPANDS");
    }

    @Test
    @DisplayName("姓が欠けている・同姓別名・別人 → DIFFERENT（直す釦は出さない）")
    void different() {
        assertThat(CustomerService.idNameRelation("渡", "渡辺 一郎")).isEqualTo("DIFFERENT");
        assertThat(CustomerService.idNameRelation("渡辺 二郎", "渡辺 一郎")).isEqualTo("DIFFERENT");
        assertThat(CustomerService.idNameRelation("林", "林田 太郎")).isEqualTo("DIFFERENT");
    }

    @Test
    @DisplayName("証件の氏名が無ければ関係も無い")
    void noIdName() {
        assertThat(CustomerService.idNameRelation("渡辺", null)).isNull();
        assertThat(CustomerService.idNameRelation("渡辺", " ")).isNull();
    }

    @Test
    @DisplayName("🔴 生年月日が档案と食い違う → 直せる関係でも BIRTH_MISMATCH（釦なし・10-10 自動転記の護栏と同じ）")
    void birthConflictBlocksTheRename() {
        assertThat(CustomerService.idNameRelation("渡辺", "渡辺 一郎", true)).isEqualTo("BIRTH_MISMATCH");
        assertThat(CustomerService.idNameRelation("渡辺次郎", "渡邉 次郎", true)).isEqualTo("BIRTH_MISMATCH");
        // 直す必要が無い・元々直さない関係はそのまま
        assertThat(CustomerService.idNameRelation("渡辺 三郎", "渡辺 三郎", true)).isEqualTo("SAME");
        assertThat(CustomerService.idNameRelation("林", "林田 太郎", true)).isEqualTo("DIFFERENT");
        assertThat(CustomerService.idNameRelation("渡辺", null, true)).isNull();
        assertThat(CustomerService.idNameRelation("渡辺", "渡辺 一郎", false)).isEqualTo("EXPANDS");
    }
}
