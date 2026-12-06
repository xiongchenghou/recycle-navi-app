package com.scrapmetalrecycling.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;

@Service
public class FieldCredentialService {
    private final byte[] key;
    private final SecureRandom random = new SecureRandom();
    public FieldCredentialService(@Value("${app.counter.code-pepper:}") String key) {
        this.key = (key == null ? "" : key).getBytes(StandardCharsets.UTF_8);
    }
    public void requireConfigured() { if(key.length == 0) throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE"); }
    public String issue() { requireConfigured(); return "field1."+Base64.getUrlEncoder().withoutPadding().encodeToString(salt()); }
    public byte[] salt() { byte[] b=new byte[32];random.nextBytes(b);return b; }
    public boolean validShape(String credential) {
        if(credential==null || !credential.matches("field1\\.[A-Za-z0-9_-]{43}")) return false;
        try { byte[] b=Base64.getUrlDecoder().decode(credential.substring(7));return b.length==32 && credential.substring(7).equals(Base64.getUrlEncoder().withoutPadding().encodeToString(b)); }
        catch(IllegalArgumentException e) { return false; }
    }
    private String hmac(String domain, byte[] salt, String credential) {
        requireConfigured();
        try { Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(key,"HmacSHA256"));mac.update(domain.getBytes(StandardCharsets.US_ASCII));mac.update((byte)0);mac.update(salt);return HexFormat.of().formatHex(mac.doFinal(credential.getBytes(StandardCharsets.UTF_8))); }
        catch(java.security.GeneralSecurityException e) { throw new IllegalStateException(e); }
    }
    public String lookup(String credential) { return hmac("FIELD/1/lookup",new byte[0],credential); }
    public String verifier(String credential, byte[] salt) { if(salt.length!=32) throw new IllegalArgumentException("salt");return hmac("FIELD/1/verifier",salt,credential); }
    public boolean matches(String credential, byte[] salt, String stored) {
        return MessageDigest.isEqual(verifier(credential,salt).getBytes(StandardCharsets.US_ASCII),stored.getBytes(StandardCharsets.US_ASCII));
    }
}
