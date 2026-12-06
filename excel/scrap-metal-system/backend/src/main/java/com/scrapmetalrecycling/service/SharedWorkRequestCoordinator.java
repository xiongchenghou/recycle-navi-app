package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.nio.ByteBuffer;
import java.security.*;
import java.util.*;

/** All client writers coordinate the original typed key, independent of wire profile. */
@Service
public class SharedWorkRequestCoordinator {
    public static final int NAMESPACE=0x53575251;
    private final JdbcTemplate jdbc;
    public SharedWorkRequestCoordinator(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public static int hash(SharedWorkPrincipal p,String request){
        List<String> frame="STAFF".equals(p.kind())
            ?List.of("sw-request-lock/1",p.id(),p.deviceKey(),request)
            :List.of("sw-request-lock/2",p.kind(),p.id(),p.deviceKey(),request);
        try{return ByteBuffer.wrap(MessageDigest.getInstance("SHA-256").digest(FieldBusinessCodec.frame(frame))).getInt();}
        catch(NoSuchAlgorithmException e){throw new IllegalStateException("SHA-256",e);}
    }
    public void lock(SharedWorkPrincipal p,String request){jdbc.queryForObject("SELECT pg_advisory_xact_lock(?,?)",Object.class,NAMESPACE,hash(p,request));}
}
