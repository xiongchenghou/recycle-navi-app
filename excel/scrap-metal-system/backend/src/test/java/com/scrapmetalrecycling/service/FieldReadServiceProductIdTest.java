package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;
import java.util.HashMap;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

/**
 * 読み出し口が記録源の productId をどう返すか（A 審査 #1224 意见 1）。ゴミを null で返すと、PC はそれを「品名待ち」の品目行にしてしまう
 * （前端 isFieldGarbage は productId だけを見る）。
 */
class FieldReadServiceProductIdTest {
    private static Map<String,Object> row(Object productId,String revision){
        var r=new HashMap<String,Object>();r.put("product_id_snapshot",productId);r.put("master_revision",revision);return r;
    }

    @Test void ゴミはgomiで返す() {
        assertEquals("gomi",FieldReadService.productIdOf(row(null,FieldCatalogService.GARBAGE_REVISION)));
    }

    @Test void 品名未入力はnull_品目は番号() {
        assertNull(FieldReadService.productIdOf(row(null,FieldCatalogService.UNASSIGNED_REVISION)));
        assertEquals("7",FieldReadService.productIdOf(row(7L,"a".repeat(64))));
        assertEquals("7",FieldReadService.productIdOf(row(7,FieldCatalogService.GARBAGE_REVISION)));
    }

    @Test void revisionが固定長の文字列でも前後の空白で取り違えない() {
        assertEquals("gomi",FieldReadService.productIdOf(row(null,FieldCatalogService.GARBAGE_REVISION+" ")));
    }
}
