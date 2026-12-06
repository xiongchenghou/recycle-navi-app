package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 署名の控えと今の来店者資料の突き合わせ（裁定 96 Q4・#1362 A 審で守りが無かった枝） */
class CounterSeparateVisitorSignedSameVisitorTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    private static ObjectNode person(String name) {
        return JSON.createObjectNode().put("name", name).put("address", "合成町1-2");
    }
    private static ObjectNode visitor(String name, boolean returned) {
        var v = JSON.createObjectNode().put("version", "v-" + name + returned);
        v.set("person", person(name));
        if (returned) v.put(CounterSeparateVisitorService.RETURNED, true);
        return v;
    }
    /** 来店者の写しを持たない署名（A に戻す前に署名した便）。人は partySelection に在る */
    private static ObjectNode inkWithoutVisitor(String name) {
        var signed = JSON.createObjectNode();
        signed.putObject("partySelection").set("person", person(name));
        return signed;
    }
    private static ObjectNode inkWithVisitor(ObjectNode visitor) {
        var signed = JSON.createObjectNode();
        signed.set(CounterSeparateVisitorService.VISITOR, visitor.deepCopy());
        return signed;
    }

    @Test void 写しがそのまま同じなら通す() {
        var v = visitor("合成 太郎", false);
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithVisitor(v), v)).isTrue();
    }
    @Test void 戻していない便は人が同じでも写しの無い署名を使わない() {
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithoutVisitor("合成 太郎"), visitor("合成 太郎", false))).isFalse();
    }
    @Test void 戻していない便は写しの版が違えば人が同じでも使わない() {
        var signed = visitor("合成 太郎", true);
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithVisitor(signed), visitor("合成 太郎", false))).isFalse();
    }
    @Test void Aへ戻した便は写しの無い署名でも人が同じなら使う() {
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithoutVisitor("合成 太郎"), visitor("合成 太郎", true))).isTrue();
    }
    @Test void Aへ戻した便でも人が違えば使わない() {
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithoutVisitor("合成 花子"), visitor("合成 太郎", true))).isFalse();
    }
    @Test void 先に戻した便として受けた署名は人が同じなら使う() {
        var signed = visitor("合成 太郎", true);
        signed.put("version", "前の版");
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithVisitor(signed), visitor("合成 太郎", true))).isTrue();
    }
    @Test void Bとして受けた署名は戻した便の印が無ければ使わない() {
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithVisitor(visitor("合成 太郎", false)), visitor("合成 太郎", true))).isFalse();
    }
    @Test void 先に戻した便として受けた署名でも人が違えば使わない() {
        assertThat(CounterSeparateVisitorService.signedSameVisitor(inkWithVisitor(visitor("合成 花子", true)), visitor("合成 太郎", true))).isFalse();
    }
}
