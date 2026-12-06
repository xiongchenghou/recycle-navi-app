#!/usr/bin/env python3
"""Manual #439 only; use a reviewed tool ZIP and a pinned existing application JAR.

Usage: run_precompiled.py APP_JAR APP_SHA256 TOOL_ZIP TOOL_SHA256 count
       ... AUDIT_ZIP AUDIT_SHA256 address-count
       ... apply BACKUP APPROVED-439-AFTER-440-DEPLOY EXACT_COUNT_JSON
       ... rollback BACKUP BACKUP_SHA256 APPROVED-439-ROLLBACK

No compiler, application startup, Flyway, AWS operation or credential file reader.
The release owner must verify deployed #440, review fresh counts and address
diagnostics, and record ONE authorized execution before apply. Hashes are
integrity pins, not authorization. A new backup name is not a new authorization.
Pass OCR439_JDBC_URL/DB_USER/DB_PASSWORD via the controlled environment only.
Backups remain server-local 0600, outside Git. An unknown result is NOT a retry
instruction: reconcile DB and immutable backup with the release owner first.
"""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import tempfile
import zipfile

MAIN = 'com.scrapmetalrecycling.service.HistoricalOcrIndex439Tool'
AUDIT_MAIN = 'com.scrapmetalrecycling.service.HistoricalAddressAuditTool'
AUDIT_CLASSES = {AUDIT_MAIN.replace('.', '/') + '.class'}
PREFIX = MAIN.replace('.', '/')
CLASSES = {PREFIX + suffix + '.class' for suffix in
           ('', '$1', '$Values', '$Entry', '$Backup', '$Count', '$ApplyResult')}
TABLES = {'customer_id_documents', 'customer_id_document_intake'}
FIELDS = {'rows', 'names', 'addresses', 'births'}
ADDRESS_FIELDS = {'totalRows','suspectRows','indexLabelRows','ocrLabelRows','reviewedSuspectRows',
                  'sameRowCleanSourceCandidates','imageOnlyRows','noSourceRows'}


def counts(value):
    if type(value) is not dict or set(value) != TABLES:
        raise ValueError()
    for result in value.values():
        if type(result) is not dict or set(result) != FIELDS:
            raise ValueError()
        if any(type(n) is not int or not 0 <= n <= 2147483647 for n in result.values()):
            raise ValueError()
        if any(result[k] > result['rows'] for k in FIELDS - {'rows'}):
            raise ValueError()
    return value


def valid_sha(value):
    if not re.fullmatch('[0-9a-f]{64}', value):
        raise ValueError()
    return value


def verify_file(stream, expected):
    valid_sha(expected)
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1048576), b''):
        digest.update(block)
    if digest.hexdigest() != expected:
        raise ValueError()
    stream.seek(0)


def operation(args):
    if args in (['count'], ['address-count']):
        return args
    if len(args) != 4:
        raise ValueError()
    if args[0] == 'apply' and args[2] == 'APPROVED-439-AFTER-440-DEPLOY':
        counts(json.loads(args[3]))
    elif args[0] == 'rollback' and args[3] == 'APPROVED-439-ROLLBACK':
        valid_sha(args[2])
    else:
        raise ValueError()
    if not Path(args[1]).is_absolute():
        raise ValueError()
    return args


def members(archive, tool, expected_classes=CLASSES):
    entries = archive.infolist()
    if len({entry.filename for entry in entries}) != len(entries):
        raise ValueError()
    for entry in entries:
        path = PurePosixPath(entry.filename)
        if path.is_absolute() or '..' in path.parts or '\\' in entry.filename:
            raise ValueError()
        if stat.S_ISLNK(entry.external_attr >> 16):
            raise ValueError()
    if tool:
        if set(archive.namelist()) != expected_classes or sum(e.file_size for e in entries) > 1048576:
            raise ValueError()
        selected = entries
        for entry in entries:
            with archive.open(entry) as stream:
                if stream.read(4) != b'\xca\xfe\xba\xbe':
                    raise ValueError()
    else:
        selected = [e for e in entries if not e.is_dir() and
                    ((e.filename.startswith('BOOT-INF/classes/') and e.filename.endswith('.class')) or
                     (e.filename.startswith('BOOT-INF/lib/') and e.filename.endswith('.jar')))]
        if not any(e.filename.startswith('BOOT-INF/classes/') for e in selected) or not any(
                e.filename.startswith('BOOT-INF/lib/') for e in selected):
            raise ValueError()
        if sum(e.file_size for e in selected) > 536870912:
            raise ValueError()
    return selected


def output(stdout, mode):
    result = json.loads(stdout)
    if mode == 'address-count':
        if type(result) is not dict or set(result) != TABLES | {'customers','customer_contacts'}:
            raise ValueError()
        for table in TABLES:
            values = result[table]
            if type(values) is not dict or set(values) != ADDRESS_FIELDS:
                raise ValueError()
            if any(type(n) is not int or n < 0 for n in values.values()):
                raise ValueError()
            if any(values[k] > values['suspectRows'] for k in ADDRESS_FIELDS - {'totalRows','suspectRows'}):
                raise ValueError()
            if values['suspectRows'] > values['totalRows'] or sum(values[k] for k in
                    ('sameRowCleanSourceCandidates','imageOnlyRows','noSourceRows')) != values['suspectRows']:
                raise ValueError()
        values = result['customers']
        if type(values) is not dict or set(values) != {'totalRows','labelRows','withOwnedImageRows','withoutOwnedImageRows'}:
            raise ValueError()
        if any(type(n) is not int or n < 0 for n in values.values()):
            raise ValueError()
        if values['labelRows'] > values['totalRows'] or values['withOwnedImageRows'] + values['withoutOwnedImageRows'] != values['labelRows']:
            raise ValueError()
        if type(result['customer_contacts']) is not dict or set(result['customer_contacts']) != {'addressColumnPresent'} or result['customer_contacts']['addressColumnPresent'] is not False:
            raise ValueError()
        return result
    if mode == 'count':
        return counts(result)
    if mode == 'rollback':
        if result != {'rollback': 'committed'}:
            raise ValueError()
    else:
        if type(result) is not dict or set(result) != {'filled', 'backupSha256'}:
            raise ValueError()
        valid_sha(result['backupSha256'])
        filled = result['filled']
        if type(filled) is not dict or set(filled) != {'before', 'after'}:
            raise ValueError()
        counts(filled['before'])
        after = counts(filled['after'])
        if any(v['rows'] != 0 for v in after.values()):
            raise ValueError()
    return result


def execute(args):
    stage = 'ARGUMENTS'
    try:
        if len(args) < 5:
            raise ValueError()
        jar, jar_sha, tool, tool_sha = args[:4]
        command = operation(args[4:])
        stage = 'ARTIFACT_VERIFY'
        # Open pinned files before extraction; no writable pathname is consulted again.
        with Path(jar).open('rb') as app_file, Path(tool).open('rb') as tool_file:
            verify_file(app_file, jar_sha)
            verify_file(tool_file, tool_sha)
            return run_archives(app_file, tool_file, command)
    except Exception:
        return {'status': 'Failed', 'stage': stage, 'requiresOwnerReconciliation': False}, 1


def run_archives(app_file, tool_file, command):
    stage = 'ARTIFACT_VERIFY'
    try:
        with zipfile.ZipFile(app_file) as app, zipfile.ZipFile(tool_file) as archive:
            app_entries = members(app, False)
            is_audit = command == ['address-count']
            tool_entries = members(archive, True, AUDIT_CLASSES if is_audit else CLASSES)
            stage = 'ENVIRONMENT'
            if not all(os.environ.get(k) for k in
                       ('OCR439_JDBC_URL', 'OCR439_DB_USER', 'OCR439_DB_PASSWORD')):
                raise ValueError()
            if not os.environ['OCR439_JDBC_URL'].startswith('jdbc:postgresql:'):
                raise ValueError()
            with tempfile.TemporaryDirectory(prefix='ocr439-reviewed-') as temp:
                root = Path(temp)
                root.chmod(0o700)
                stage = 'EXTRACT'
                for source, entries, target in ((app, app_entries, root),
                                                (archive, tool_entries, root / 'tool')):
                    for entry in entries:
                        destination = target / entry.filename
                        destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                        with source.open(entry) as incoming, destination.open('xb') as outgoing:
                            for block in iter(lambda: incoming.read(1048576), b''):
                                outgoing.write(block)
                        destination.chmod(0o600)
                cp = os.pathsep.join((str(root / 'tool'), str(root / 'BOOT-INF/classes'),
                                      str(root / 'BOOT-INF/lib/*')))
                stage = 'TOOL_RUN'
                result = subprocess.run(['java', '-Djava.awt.headless=true', '-cp', cp,
                                         AUDIT_MAIN if is_audit else MAIN] + command,
                                        capture_output=True, text=True, timeout=300)
                if result.returncode:
                    raise ValueError()
                stage = 'OUTPUT_VALIDATE'
                return output(result.stdout, command[0]), 0
    except Exception:
        # All errors may contain credentials/PII. Never propagate exception/stdout/stderr.
        return {'status': 'Failed', 'stage': stage,
                'requiresOwnerReconciliation': stage in ('TOOL_RUN', 'OUTPUT_VALIDATE')}, 1


if __name__ == '__main__':
    response, code = execute(sys.argv[1:])
    print(json.dumps(response, separators=(',', ':')))
    sys.exit(code)
