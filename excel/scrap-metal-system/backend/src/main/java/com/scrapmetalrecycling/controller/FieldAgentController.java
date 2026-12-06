package com.scrapmetalrecycling.controller;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.*;

@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
@RequestMapping("/field-agent")
public class FieldAgentController {
    private final FieldReadService reads;private final FieldTerminalService terminals;
    private final FieldBusinessCodec codec;
    private final FieldEntryService entries;
    private final FieldPlateCandidateService plates;
    private final FieldUsualProductService usual;
    private final FieldProductCategoryService categories;
    private final FieldCommonRemarkService remarks;
    /** 🔴 OCR（{@code CounterAgentController}）と<b>同じ入れ物</b>。別々に持つと同じ接続元が両方の口で 5 回ずつ試せる（V164） */
    private final CounterJoinAttemptLimiter limiter;
    public FieldAgentController(FieldTerminalService terminals,FieldBusinessCodec codec,FieldReadService reads,FieldEntryService entries,CounterJoinAttemptLimiter limiter,FieldPlateCandidateService plates,FieldUsualProductService usual,FieldProductCategoryService categories,FieldCommonRemarkService remarks){this.plates=plates;this.usual=usual;this.categories=categories;this.remarks=remarks;this.reads=reads;this.terminals=terminals;this.codec=codec;this.entries=entries;this.limiter=limiter;}
    private ResponseEntity<byte[]> reply(Object value){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(codec.encode(value,65536));}
    @PostMapping("/join")
    public ResponseEntity<byte[]> join(@RequestBody byte[] body,HttpServletRequest http){
        String source=CompanyLookupController.clientIp(http);long now=System.currentTimeMillis();
        if(!limiter.allowed(source,now))throw new FieldProtocolException(429,"RATE_LIMITED");
        JsonNode n=codec.parse(body,256);FieldBusinessCodec.keys(n,"code");String code=FieldBusinessCodec.text(n.get("code"));
        try{Object value=terminals.join(code);limiter.recordSuccess(source);return reply(value);}catch(FieldProtocolException e){if(e.status()==404)limiter.recordFailure(source,now);throw e;}
    }
    /**
     * 🔴 登録した外場端末が鍵で入る（V164・大王 2026-10-19）。鍵は 256 bit なので総当たりの数には入れない
     * （数えると店の中の端末どうしで 6 桁の入力を締め出す）。知らない鍵・作廃された鍵は 401 {@code NOT_REGISTERED}。
     */
    @PostMapping("/enter")
    public ResponseEntity<byte[]> enter(@RequestBody byte[] body){
        JsonNode n=codec.parse(body,512);FieldBusinessCodec.keys(n,"terminalKey");
        return reply(entries.enterWithKey(FieldBusinessCodec.text(n.get("terminalKey"))));
    }
    /** 6 桁を打った: 登録用コードなら CHOOSE／鍵の作り直しなら入る／班次のコードなら入る。外れは失敗として数える（{@link #join} と同じ入れ物） */
    @PostMapping("/code")
    public ResponseEntity<byte[]> code(@RequestBody byte[] body,HttpServletRequest http){
        String source=CompanyLookupController.clientIp(http);long now=System.currentTimeMillis();
        if(!limiter.allowed(source,now))throw new FieldProtocolException(429,"RATE_LIMITED");
        JsonNode n=codec.parse(body,256);FieldBusinessCodec.keys(n,"code");String code=FieldBusinessCodec.text(n.get("code"));
        try{Object value=entries.code(code);limiter.recordSuccess(source);return reply(value);}catch(FieldProtocolException e){if(e.status()==404)limiter.recordFailure(source,now);throw e;}
    }
    /** 登録用コードを使う（登録する／今日だけ・名前）。{@code choice} は REGISTER か TODAY */
    @PostMapping("/enroll")
    public ResponseEntity<byte[]> enroll(@RequestBody byte[] body,HttpServletRequest http){
        String source=CompanyLookupController.clientIp(http);long now=System.currentTimeMillis();
        if(!limiter.allowed(source,now))throw new FieldProtocolException(429,"RATE_LIMITED");
        JsonNode n=codec.parse(body,512);FieldBusinessCodec.keys(n,"code","choice","name");
        String choice=FieldBusinessCodec.text(n.get("choice"));
        if(!"REGISTER".equals(choice)&&!"TODAY".equals(choice))throw new FieldProtocolException(400,"INVALID_SCHEMA");
        JsonNode name=n.get("name");
        try{Object value=entries.enroll(FieldBusinessCodec.text(n.get("code")),RegisteredTerminalService.Choice.valueOf(choice),name==null||name.isNull()?null:FieldBusinessCodec.text(name));limiter.recordSuccess(source);return reply(value);}
        catch(FieldProtocolException e){if(e.status()==404)limiter.recordFailure(source,now);throw e;}
    }
    @GetMapping("/qualification")
    public ResponseEntity<byte[]> qualification(@RequestHeader("X-Field-Key") String key){var v=terminals.verify(key);return reply(terminals.qualification(v.principal(),v.revision()));}
    @PostMapping("/leave")
    public ResponseEntity<Void> leave(@RequestHeader("X-Field-Key") String key){terminals.leave(key);return ResponseEntity.noContent().build();}
    @GetMapping("/catalog") public ResponseEntity<byte[]> catalog(@RequestHeader("X-Field-Key") String key,@RequestParam(required=false) String afterToken,@RequestParam(defaultValue="100") int limit,@RequestParam(defaultValue="false") boolean names){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(reads.catalog(key,afterToken,limit,names));}

    /** 車番候補（車牌の地名・分類番号・かなだけ・客の資料は返さない）。{@link FieldPlateCandidateService} */
    @GetMapping("/plate-candidates")
    public ResponseEntity<byte[]> plateCandidates(@RequestHeader("X-Field-Key") String key,@RequestParam(required=false) String number){terminals.verify(key);return reply(plates.candidates(number));}

    /** 「この車のいつもの」（この車の最近 5 枚の品目＋全店の常連品目・productId と枚数だけ）。{@link FieldUsualProductService} */
    @GetMapping("/usual-products")
    public ResponseEntity<byte[]> usualProducts(@RequestHeader("X-Field-Key") String key,@RequestParam(required=false) String number,@RequestParam(required=false) String v){terminals.verify(key);return reply(usual.usual(number,v));}
    /** 品目選びの大分類（PC の商品管理と同じ名前・同じ並び・名前と色だけ）。{@link FieldProductCategoryService} */
    @GetMapping("/product-categories")
    public ResponseEntity<byte[]> productCategories(@RequestHeader("X-Field-Key") String key){terminals.verify(key);return reply(categories.categories());}
    /** 備考の「よく使う備考」（PC 開単の備考の▼と同じ一覧・同じ順・字だけ・読むだけ）。{@link FieldCommonRemarkService} */
    @GetMapping("/remarks")
    public ResponseEntity<byte[]> remarks(@RequestHeader("X-Field-Key") String key){terminals.verify(key);return reply(remarks.remarks());}
}
