package com.scrapmetalrecycling.service;
import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.security.MessageDigest;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** Scope-bound opaque pagination state, no client-selected principal and no production secrets in payload. */
@Service
public class FieldPageTokens {
    private static final Base64.Encoder ENC=Base64.getUrlEncoder().withoutPadding();
    private final boolean configured;private final byte[] key;private final FieldBusinessCodec json;
    public FieldPageTokens(FieldBusinessCodec json,@Value("${app.counter.code-pepper:}") String pepper){this.json=json;configured=pepper!=null&&!pepper.isBlank();key=java.util.HexFormat.of().parseHex(FieldBusinessCodec.sha256(FieldBusinessCodec.frame(List.of("field-page-token-key/1",pepper))));}
    public record Page(JsonNode high,JsonNode after,long expires){}
    private String scope(SharedWorkPrincipal p,String route){return FieldBusinessCodec.sha256(FieldBusinessCodec.frame(List.of("field-page-scope/1",route,p.kind(),p.id(),p.deviceKey(),p.shiftId().toString(),p.mode())));}
    private byte[] mac(byte[] body){try{Mac m=Mac.getInstance("HmacSHA256");m.init(new SecretKeySpec(key,"HmacSHA256"));return m.doFinal(body);}catch(java.security.GeneralSecurityException e){throw new IllegalStateException("page signing",e);}}
    public String mint(SharedWorkPrincipal p,String route,Object high,Object after,long expires){if(!configured)throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");byte[] body=json.encode(object("wireVersion","field-page/1","scope",scope(p,route),"high",high,"after",after,"expiresAtMs",expires),700);String token=ENC.encodeToString(body)+"."+ENC.encodeToString(mac(body));if(token.length()>1024)throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");return token;}
    public Page read(SharedWorkPrincipal p,String route,String token){
        if(!configured)throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");
        if(token==null||token.length()>1024)throw new FieldProtocolException(400,"INVALID_ID");
        try{String[] parts=token.split("\\.",-1);if(parts.length!=2)throw new IllegalArgumentException();byte[] body=Base64.getUrlDecoder().decode(parts[0]),signature=Base64.getUrlDecoder().decode(parts[1]);if(!ENC.encodeToString(body).equals(parts[0])||!ENC.encodeToString(signature).equals(parts[1])||!MessageDigest.isEqual(mac(body),signature))throw new IllegalArgumentException();
            JsonNode root=json.parse(body,700);FieldBusinessCodec.keys(root,"wireVersion","scope","high","after","expiresAtMs");if(!"field-page/1".equals(FieldBusinessCodec.text(root.get("wireVersion")))||!scope(p,route).equals(FieldBusinessCodec.text(root.get("scope")))||!root.get("expiresAtMs").isIntegralNumber()||root.get("expiresAtMs").longValue()<=System.currentTimeMillis())throw new IllegalArgumentException();return new Page(root.get("high"),root.get("after"),root.get("expiresAtMs").longValue());
        }catch(IllegalArgumentException|FieldProtocolException e){throw new FieldProtocolException(400,"INVALID_ID");}
    }
    public long expiry(){return System.currentTimeMillis()+1800000;}
}
