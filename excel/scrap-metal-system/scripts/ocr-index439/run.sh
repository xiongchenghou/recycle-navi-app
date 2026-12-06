#!/usr/bin/env bash
set -euo pipefail
# Manual #439 only. Review and release approval required for apply/rollback.
# Local source convenience only: Java17 compiler + unzip + a pinned approved fat jar.
# On production (no javac), use run_precompiled.py with reviewed artifact/SHA.
# Runtime Java must support the pinned application classes (currently Java21).
# Do NOT run as a Spring application. No server, Flyway, or application startup.
# Supply OCR439_JDBC_URL / OCR439_DB_USER / OCR439_DB_PASSWORD through the
# existing controlled server environment. Never paste secrets as CLI arguments.
# Count: ./run.sh /controlled/app.jar count
# Before apply, the release owner must record production #440 source/jar SHA and
# verification evidence in the release ledger, then review a fresh count JSON.
# EXACT_COUNT_JSON is the complete two-table count output; drift aborts before writes.
# This issue authorizes ONE business execution only. A new backup filename does NOT
# grant another execution; retries after unknown outcome require owner reconciliation.
# Apply AFTER #440 deployment: create an owned 0700 persistent backup directory,
# then ./run.sh /controlled/app.jar apply /controlled/backups/439-unique.json APPROVED-439-AFTER-440-DEPLOY 'EXACT_COUNT_JSON'
# Record stdout backupSha256 separately. Backup contains personal indices: keep
# server-local, 0600, outside Git, do not download or paste. Retain even on errors.
# Rollback: ./run.sh /controlled/app.jar rollback /controlled/backups/439-unique.json SHA256 APPROVED-439-ROLLBACK
# Any subsequent row change refuses rollback; never force it. If outcome unknown,
# inspect the protected backup and counts before the release owner decides recovery.
# Existing backup paths are never overwritten, even if the transaction failed.
if [ "$#" -lt 2 ]; then echo 'Usage: run.sh APPROVED_APP_JAR count|apply|rollback ...' >&2; exit 2; fi
jar_path=$1; shift
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
source_path="$script_dir/../../backend/src/test/java/com/scrapmetalrecycling/service/HistoricalOcrIndex439Tool.java"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
chmod 700 "$work"
umask 077
unzip -q "$jar_path" 'BOOT-INF/classes/*' 'BOOT-INF/lib/*' -d "$work"
classpath="$work/BOOT-INF/classes:$work/BOOT-INF/lib/*"
javac --release 17 -proc:none -cp "$classpath" -d "$work/tool" "$source_path"
java -Djava.awt.headless=true -cp "$work/tool:$classpath" com.scrapmetalrecycling.service.HistoricalOcrIndex439Tool "$@"
