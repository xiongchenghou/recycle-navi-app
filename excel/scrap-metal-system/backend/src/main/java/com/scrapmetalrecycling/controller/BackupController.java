package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.DatabaseBackupService;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/backup")
@RequiredArgsConstructor
@RequireRole("ADMIN")
public class BackupController {

    private final DatabaseBackupService backupService;

    /** 手動バックアップ実行 */
    @PostMapping("/execute")
    public ResponseEntity<Map<String, Object>> executeBackup() {
        try {
            String fileName = backupService.executeBackup();
            return ResponseEntity.ok(Map.of("success", true, "fileName", fileName));
        } catch (Exception e) {
            return ResponseEntity.internalServerError()
                    .body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    /** バックアップ一覧 */
    @GetMapping("/list")
    public ResponseEntity<List<Map<String, Object>>> listBackups() {
        return ResponseEntity.ok(backupService.listBackups());
    }

    /** バックアップファイルダウンロード */
    @GetMapping("/download/{fileName}")
    public ResponseEntity<Resource> downloadBackup(@PathVariable String fileName) {
        Path filePath = backupService.getBackupFilePath(fileName);
        Resource resource = new FileSystemResource(filePath);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + fileName + "\"")
                .body(resource);
    }

    /** 古いバックアップを手動クリーンアップ */
    @PostMapping("/cleanup")
    public ResponseEntity<Map<String, Object>> cleanup() {
        backupService.cleanupOldBackups();
        return ResponseEntity.ok(Map.of("success", true));
    }
}
