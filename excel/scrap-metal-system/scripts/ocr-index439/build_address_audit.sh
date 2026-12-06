#!/usr/bin/env bash
set -euo pipefail
# Local compiler ONLY. Existing pinned runtime jar supplies business parser at execution.
# Usage: JAVA_HOME=/controlled/jdk17 bash build_address_audit.sh /controlled/app.jar /owned/new-audit.zip
# Does not build/start Spring, run migrations, contact DB/AWS, or bundle business classes.
if [ "$#" -ne 2 ]; then echo 'Usage: build_address_audit.sh APP_JAR NEW_TOOL_ZIP' >&2; exit 2; fi
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
source_path="$script_dir/../../backend/src/test/java/com/scrapmetalrecycling/service/HistoricalAddressAuditTool.java"
output_path=$2
if [ -e "$output_path" ] || [ -L "$output_path" ]; then echo 'Output already exists' >&2; exit 2; fi
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
chmod 700 "$scratch"
umask 077
unzip -q "$1" 'BOOT-INF/lib/jackson-*.jar' -d "$scratch"
"${JAVA_HOME:?Explicit local JDK required}/bin/javac" --release 17 -proc:none -cp "$scratch/BOOT-INF/lib/*" -d "$scratch/classes" "$source_path"
# Refuse overwriting an existing artifact, even if the build was run twice.
(set -o noclobber; "${JAVA_HOME}/bin/jar" --create --no-manifest -C "$scratch/classes" com/scrapmetalrecycling/service/HistoricalAddressAuditTool.class > "$output_path")
chmod 600 "$output_path"
shasum -a 256 "$source_path" "$output_path"
