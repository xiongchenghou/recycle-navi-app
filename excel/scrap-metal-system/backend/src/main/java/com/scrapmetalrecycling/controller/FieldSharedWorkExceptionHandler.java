package com.scrapmetalrecycling.controller;
import com.scrapmetalrecycling.service.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.*;

@org.springframework.core.annotation.Order(org.springframework.core.Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice
public class FieldSharedWorkExceptionHandler {
    private final FieldBusinessCodec codec;
    public FieldSharedWorkExceptionHandler(FieldBusinessCodec codec){this.codec=codec;}
    @ExceptionHandler(FieldProtocolException.class)
    public ResponseEntity<byte[]> error(FieldProtocolException e,jakarta.servlet.http.HttpServletRequest req){String path=req.getRequestURI().substring(req.getContextPath().length());String version=FieldErrorProtocol.version(path);return ResponseEntity.status(e.status()).contentType(MediaType.APPLICATION_JSON).body(codec.encode(FieldTerminalService.object("wireVersion",version,"error",FieldTerminalService.object("code",e.code())),65536));}
}
