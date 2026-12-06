import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import run_precompiled as runner


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class PrecompiledRunnerTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.jar = self.root / 'app.jar'
        self.tool = self.root / 'tool.zip'
        with zipfile.ZipFile(self.jar, 'w') as archive:
            archive.writestr('BOOT-INF/classes/Example.class', b'\xca\xfe\xba\xbe')
            archive.writestr('BOOT-INF/lib/example.jar', b'synthetic')
            archive.writestr('BOOT-INF/classes/application.properties', 'PRIVATE_CONFIGURATION')
        with zipfile.ZipFile(self.tool, 'w') as archive:
            for name in sorted(runner.CLASSES):
                archive.writestr(name, b'\xca\xfe\xba\xbe\x00\x00\x00A')
        self.args = [str(self.jar), sha(self.jar), str(self.tool), sha(self.tool)]
        self.counts = {table: {'rows': 1, 'names': 1, 'addresses': 1, 'births': 1}
                       for table in runner.TABLES}
        self.zero = {table: dict.fromkeys(runner.FIELDS, 0) for table in runner.TABLES}
        self.env = patch.dict(os.environ, {'OCR439_JDBC_URL': 'jdbc:postgresql://synthetic/test',
                                          'OCR439_DB_USER': 'synthetic',
                                          'OCR439_DB_PASSWORD': 'PRIVATE_PASSWORD'})
        self.env.start()
        self.addCleanup(self.env.stop)

    def process(self, stdout, code=0):
        return subprocess.CompletedProcess([], code, stdout, 'PRIVATE_NAME PRIVATE_PASSWORD')

    def test_count_runs_literal_java_without_compiler_or_application_configuration(self):
        def fake_process(command, **kwargs):
            self.assertEqual(command[0], 'java')
            self.assertEqual(command[-1], 'count')
            self.assertEqual(command[-2], runner.MAIN)
            self.assertNotIn('PRIVATE_PASSWORD', ' '.join(command))
            cp = command[command.index('-cp') + 1].split(os.pathsep)
            root = Path(cp[1]).parents[1]
            self.assertFalse((root / 'BOOT-INF/classes/application.properties').exists())
            self.assertEqual(root.stat().st_mode & 0o777, 0o700)
            for path in root.rglob('*'):
                if path.is_file():
                    self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            return self.process(json.dumps(self.counts))
        with patch.object(runner.subprocess, 'run', side_effect=fake_process) as run:
            result, code = runner.execute(self.args + ['count'])
            self.assertEqual((result, code), (self.counts, 0))
            self.assertEqual(run.call_count, 1)

    def test_apply_requires_complete_fresh_counts_and_exact_token(self):
        applied = {'filled': {'before': self.counts, 'after': self.zero}, 'backupSha256': 'a' * 64}
        operation = ['apply', str(self.root / 'backup.json'), 'APPROVED-439-AFTER-440-DEPLOY',
                     json.dumps(self.counts)]
        with patch.object(runner.subprocess, 'run', return_value=self.process(json.dumps(applied))) as run:
            self.assertEqual(runner.execute(self.args + operation), (applied, 0))
            self.assertEqual(run.call_args.args[0][-4:], operation)
        for bad in (['apply'], ['apply', 'relative', operation[2], operation[3]],
                    ['apply', operation[1], 'yes', operation[3]],
                    ['apply', operation[1], operation[2], '{}'], operation + ['extra']):
            with patch.object(runner.subprocess, 'run') as run:
                self.assertEqual(runner.execute(self.args + bad)[1], 1)
                run.assert_not_called()

    def test_rollback_has_distinct_token_and_pinned_backup_hash(self):
        command = ['rollback', str(self.root / 'backup.json'), 'b' * 64, 'APPROVED-439-ROLLBACK']
        with patch.object(runner.subprocess, 'run', return_value=self.process('{"rollback":"committed"}')) as run:
            self.assertEqual(runner.execute(self.args + command), ({'rollback': 'committed'}, 0))
            self.assertEqual(run.call_args.args[0][-4:], command)
        command[2] = 'not-a-sha'
        with patch.object(runner.subprocess, 'run') as run:
            self.assertEqual(runner.execute(self.args + command)[1], 1)
            run.assert_not_called()

    def test_hash_mismatch_aborts_before_subprocess(self):
        for index in (1, 3):
            args = self.args.copy()
            args[index] = '0' * 64
            with patch.object(runner.subprocess, 'run') as run:
                self.assertEqual(runner.execute(args + ['count'])[0]['stage'], 'ARTIFACT_VERIFY')
                run.assert_not_called()

    def test_zip_uses_verified_open_descriptors_not_reopened_pathnames(self):
        actual_zip = zipfile.ZipFile
        def verify_descriptor(source, *args, **kwargs):
            self.assertTrue(hasattr(source, 'read'), 'verified file must not be reopened by pathname')
            return actual_zip(source, *args, **kwargs)
        with patch.object(runner.zipfile, 'ZipFile', side_effect=verify_descriptor), patch.object(
                runner.subprocess, 'run', return_value=self.process(json.dumps(self.counts))):
            self.assertEqual(runner.execute(self.args + ['count']), (self.counts, 0))

    def test_missing_credentials_never_start_java(self):
        with patch.dict(os.environ, {'OCR439_DB_PASSWORD': ''}), patch.object(runner.subprocess, 'run') as run:
            self.assertEqual(runner.execute(self.args + ['count'])[0]['stage'], 'ENVIRONMENT')
            run.assert_not_called()

    def test_zip_traversal_symlink_extra_and_duplicate_members_are_rejected(self):
        for name, symlink in (('../escape.class', False), ('/escape.class', False),
                              ('evil\\escape.class', False), ('unexpected.class', False),
                              (next(iter(runner.CLASSES)), True)):
            # Each attack has its own valid starting archive, not a prior failing fixture.
            with zipfile.ZipFile(self.tool, 'w') as archive:
                for member in sorted(runner.CLASSES):
                    archive.writestr(member, b'\xca\xfe\xba\xbe\x00\x00\x00A')
            with zipfile.ZipFile(self.tool, 'a') as archive:
                entry = zipfile.ZipInfo(name)
                if symlink:
                    entry.external_attr = 0o120777 << 16
                archive.writestr(entry, b'\xca\xfe\xba\xbe')
            args = self.args.copy()
            args[3] = sha(self.tool)
            with patch.object(runner.subprocess, 'run') as run:
                self.assertEqual(runner.execute(args + ['count'])[1], 1)
                run.assert_not_called()

    def test_private_output_and_failed_operation_are_not_retried_or_printed(self):
        for process in (self.process('PRIVATE_NAME', 1), self.process('PRIVATE_NAME', 0)):
            with patch.object(runner.subprocess, 'run', return_value=process) as run:
                result, code = runner.execute(self.args + ['count'])
                self.assertEqual(code, 1)
                self.assertTrue(result['requiresOwnerReconciliation'])
                self.assertNotIn('PRIVATE', json.dumps(result))
                self.assertEqual(run.call_count, 1)

    def test_timeout_is_unknown_not_retryable(self):
        with patch.object(runner.subprocess, 'run', side_effect=subprocess.TimeoutExpired('java', 300)) as run:
            result, code = runner.execute(self.args + ['count'])
            self.assertEqual(code, 1)
            self.assertTrue(result['requiresOwnerReconciliation'])
            self.assertEqual(run.call_count, 1)

    def test_count_schema_rejects_pii_negative_bool_and_field_overcounts(self):
        for result in ({}, {'name': 'PRIVATE_NAME'},
                       {t: {'rows': 1, 'names': 2, 'addresses': 0, 'births': 0} for t in runner.TABLES},
                       {t: {'rows': True, 'names': 0, 'addresses': 0, 'births': 0} for t in runner.TABLES},
                       {t: {'rows': -1, 'names': 0, 'addresses': 0, 'births': 0} for t in runner.TABLES}):
            with self.assertRaises(ValueError):
                runner.counts(result)

    def test_nonzero_after_count_is_not_success(self):
        result = {'filled': {'before': self.counts, 'after': self.counts}, 'backupSha256': 'a' * 64}
        with self.assertRaises(ValueError):
            runner.output(json.dumps(result), 'apply')


if __name__ == '__main__':
    unittest.main()
