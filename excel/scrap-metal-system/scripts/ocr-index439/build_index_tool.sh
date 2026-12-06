#!/usr/bin/env bash
set -euo pipefail
# Local Java17 compilation only, with Jackson libs from the approved existing fat JAR.
# At execution, reflection uses the pinned runtime JAR's exact clip/date/address rules.
if [ "$#" -ne 2 ]; then echo 'Usage: build_index_tool.sh APP_JAR NEW_TOOL_ZIP' >&2; exit 2; fi
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
source_path="$script_dir/../../backend/src/test/java/com/scrapmetalrecycling/service/HistoricalOcrIndex439Tool.java"
output_path=$2
if [ -e "$output_path" ] || [ -L "$output_path" ]; then echo 'Output already exists' >&2; exit 2; fi
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
chmod 700 "$scratch"
umask 077
unzip -q "$1" 'BOOT-INF/lib/jackson-*.jar' -d "$scratch"
"${JAVA_HOME:?Explicit local JDK required}/bin/javac" --release 17 -proc:none -cp "$scratch/BOOT-INF/lib/*" -d "$scratch/classes" "$source_path"
class_dir="$scratch/classes/com/scrapmetalrecycling/service"
names=()
for class in "$class_dir"/*.class; do names+=("-C" "$scratch/classes" "com/scrapmetalrecycling/service/${class##*/}"); done
(set -o noclobber; "${JAVA_HOME}/bin/jar" --create --no-manifest "${names[@]}" > "$output_path")
chmod 600 "$output_path"
shasum -a 256 "$source_path" "$output_path"
