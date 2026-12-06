package com.scrapmetalrecycling.service;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.util.*;
import java.math.BigDecimal;

@Service
public class FieldCatalogService {
    private final JdbcTemplate jdbc;
    public FieldCatalogService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    /**
     * nameEn / nameVi / nameZh は外場の多言語品名（空は null＝外場は日本語名）。
     * namesRevision は 3 つの名前だけのハッシュ（名前が無ければ null）。🔴 {@code revision}（読取に刻む masterRevision）には
     * 入れない: 入れると翻訳を一括で入れた瞬間に、開いている作業の記録済み読取が全部「マスタ変更」で dirty になる。
     */
    public record Product(long id,String name,String categoryId,String category,String unit,
                          String unitState,String defaultDeduction,String defaultDustRate,String revision,
                          String nameEn,String nameVi,String nameZh,String namesRevision) {}
    private static String blankToNull(String s){return s==null||s.isBlank()?null:s.strip();}
    /**
     * 品名未入力の読取（10-26 晚 裁定 141〔仮番〕「发内场什么都不查」）: itemId は ""・単位は kg・masterRevision は 0 が 64 個。
     * 品目マスタの revision は sha256 なので 0 が 64 個にはならず、本物の品目と取り違えない。PC が品名を入れて印刷する（印刷の門は不変）。
     */
    public static final String UNASSIGNED_REVISION="0".repeat(64);
    public static final Product UNASSIGNED=new Product(0,null,null,null,"kg","RESOLVED",null,null,UNASSIGNED_REVISION,null,null,null,null);
    public static boolean unassigned(String rawId){return "".equals(rawId);}
    /**
     * 外場のゴミ（10-30 大王批 D 草稿 3DUeBkSRfLW89pU7cvmnpo 案 1）: itemId は "gomi"・kg・masterRevision は 0 が 63 個＋"1"。品目マスタは引かない。
     * 伝票では品目の行ではなく別収費用のゴミ行になる（単価は PC の設定・外場は単価も金額も持たない）。品目の id は数字だけなので "gomi" とは重ならない
     */
    public static final String GARBAGE_ID="gomi";
    public static final String GARBAGE_REVISION="0".repeat(63)+"1";
    public static final Product GARBAGE=new Product(0,null,null,null,"kg","RESOLVED",null,null,GARBAGE_REVISION,null,null,null,null);
    public static boolean garbage(String rawId){return GARBAGE_ID.equals(rawId);}
    /** マスタを引かずに決まる読取の品目（品名未入力・ゴミ）。どちらでもなければ null */
    public static Product sentinel(String rawId){return unassigned(rawId)?UNASSIGNED:garbage(rawId)?GARBAGE:null;}
    public Product current(String rawId) {return lookup(rawId,true);}
    public Product readCurrent(String rawId) {return lookup(rawId,false);}
    private Product lookup(String rawId,boolean lock) {
        if(rawId==null || !rawId.matches("[1-9][0-9]*"))throw new FieldProtocolException(400,"INVALID_READING");
        long id;try{id=Long.parseLong(rawId);}catch(NumberFormatException e){throw new FieldProtocolException(400,"INVALID_READING");}
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT id,name,name_en,name_vi,name_zh,category_id,category,unit,default_weight_deduction,dust_rate FROM products WHERE id=? AND is_active=TRUE"+(lock?" FOR SHARE":""),id);
        if(rows.isEmpty())throw new FieldProtocolException(400,"INVALID_READING");Map<String,Object> r=rows.getFirst();
        String unit=(String)r.get("unit"),state=unit==null?"UNRESOLVED":"RESOLVED",categoryId=r.get("category_id")==null?null:r.get("category_id").toString();
        String deduction=r.get("default_weight_deduction")==null?null:((BigDecimal)r.get("default_weight_deduction")).toPlainString();
        // Preserve the existing revision/digest contract; captured rates belong to each reading.
        String dust=r.get("dust_rate")==null?null:((BigDecimal)r.get("dust_rate")).toPlainString();
        String revision=FieldBusinessCodec.sha256(FieldBusinessCodec.frame(Arrays.asList("field-catalog/1",Long.toString(id),r.get("name"),categoryId,r.get("category"),unit,state,deduction)));
        String en=blankToNull((String)r.get("name_en")),vi=blankToNull((String)r.get("name_vi")),zh=blankToNull((String)r.get("name_zh"));
        String namesRevision=en==null&&vi==null&&zh==null?null:FieldBusinessCodec.sha256(FieldBusinessCodec.frame(Arrays.asList("field-catalog-names/1",Long.toString(id),en,vi,zh)));
        return new Product(id,(String)r.get("name"),categoryId,(String)r.get("category"),unit,state,deduction,dust,revision,en,vi,zh,namesRevision);
    }
}
