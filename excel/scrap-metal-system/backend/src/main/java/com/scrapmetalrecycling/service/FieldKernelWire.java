package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkReply.*;
import org.springframework.stereotype.Service;
import java.util.*;

/** Typed FIELD adapter; the legacy STAFF codec and its golden bytes stay untouched. */
@Service
public class FieldKernelWire {
    private final SharedWorkProjectionService legacy=new SharedWorkProjectionService();
    private final FieldBusinessCodec json;
    public FieldKernelWire(FieldBusinessCodec json){this.json=json;}
    public Request decode(String kind,byte[] body){try{return legacy.decode(kind,body);}catch(ProtocolFailure e){throw new FieldProtocolException("PAYLOAD_TOO_LARGE".equals(e.code())?413:400,e.code());}}
    public String digestVersion(SharedWorkPrincipal p){return "STAFF".equals(p.kind())?"sw-digest/1":"sw-digest/2";}
    public String digest(Request request,CurrentActor actor,SharedWorkPrincipal p){
        if("STAFF".equals(p.kind()))return legacy.digest(request,actor,p.deviceKey());
        String action;List<?> business;
        if(request instanceof SharedWorkCreateCommand c){action="createWork";var v=c.plate();business=Arrays.asList(v.number(),v.region(),v.classification(),v.kana(),c.vehicleHint());}
        else if(request instanceof LineRequest c){var v=c.command();if(v instanceof InputChanged i){action="inputChanged";business=List.of(i.workId(),i.epoch(),i.lineId(),i.readingId(),i.expectedVersion(),i.fence(),i.clientSeq(),action,i.field(),i.value());}
            else{var a=(AppendReading)v;action="appendReading";List<List<String>> pairs=new ArrayList<>();a.inputs().keySet().stream().sorted().forEach(k->pairs.add(List.of(k,a.inputs().get(k))));business=Arrays.asList(a.workId(),a.epoch(),a.lineId(),a.readingId(),a.expectedVersion(),a.fence(),a.clientSeq(),action,a.source(),a.createLine(),pairs);}}
        else{var c=(SharedWorkLeaseCommand)request;action="lease";business=List.of(c.workId(),c.epoch(),c.lineId(),c.expectedVersion(),c.fence(),c.clientSeq(),c.action());}
        return FieldBusinessCodec.sha256(FieldBusinessCodec.frame(List.of(action,"sw-wire/1","sw-digest/2",p.kind(),p.id(),p.deviceKey(),business)));
    }
    public byte[] encode(String kind,Result result,String version,String digest){
        byte[] bytes=legacy.encode(new Envelope(kind,result,version==null?null:"sw-digest/1",digest));
        if(version==null||version.equals("sw-digest/1"))return bytes;
        ObjectNode root=(ObjectNode)json.parse(bytes,65536);root.put("digestVersion",version);return json.encode(root,65536);
    }
}
