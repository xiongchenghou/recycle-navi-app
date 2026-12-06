"""Opt-in real PG15 CLI checks against the current full migration schema.

Only the dedicated synthetic Docker container is accepted. No external DB URL
or credentials can be supplied. Existing/production databases are never used.
Set OCR439_TEST_APP_JAR and OCR439_TEST_TOOL_ZIP to reviewed local artifacts.
Load all current migration SQL into this empty dedicated container beforehand.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import run_precompiled as runner

CONTAINER = 'codex-history-pg-20261002-1-2'
USER = 'history_synthetic'
DATABASE = 'history_synthetic'


def digest(path):
    value = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1048576), b''):
            value.update(block)
    return value.hexdigest()


@unittest.skipUnless(os.environ.get('OCR439_TEST_APP_JAR') and os.environ.get('OCR439_TEST_TOOL_ZIP'),
                     'explicit reviewed local artifact paths required')
class RealSchemaCliTest(unittest.TestCase):
    @classmethod
    def sql(cls, text):
        result = subprocess.run(['docker', 'exec', '-i', CONTAINER, 'psql', '-X', '-At',
                                 '-v', 'ON_ERROR_STOP=1', '-U', USER, '-d', DATABASE],
                                input=text, text=True, capture_output=True, check=True)
        return result.stdout.strip()

    @classmethod
    def setUpClass(cls):
        port = subprocess.run(['docker', 'port', CONTAINER, '5432'], capture_output=True,
                              text=True, check=True).stdout.strip()
        if not port.startswith('127.0.0.1:') or '\n' in port:
            raise RuntimeError('dedicated local loopback container required')
        if cls.sql('SELECT current_database();') != DATABASE:
            raise RuntimeError('synthetic database only')
        # Require real constraints missing from the old simplified fixture schema.
        actual = cls.sql("SELECT count(*) FROM pg_constraint WHERE conname IN "
                         "('ck_cid_intake_attached_pair','ck_customer_id_documents_size',"
                         "'ck_customer_id_documents_source');")
        if actual != '3':
            raise RuntimeError('real migration schema required')
        cls.environment = {'OCR439_JDBC_URL': 'jdbc:postgresql://' + port + '/' + DATABASE,
                           'OCR439_DB_USER': USER, 'OCR439_DB_PASSWORD': 'history_synthetic_only'}
        jar, tool = os.environ['OCR439_TEST_APP_JAR'], os.environ['OCR439_TEST_TOOL_ZIP']
        cls.args = [jar, digest(jar), tool, digest(tool)]

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='ocr439-synthetic-backups-')
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.root.chmod(0o700)
        self.environment_patch = patch.dict(os.environ, self.environment)
        self.environment_patch.start()
        self.addCleanup(self.environment_patch.stop)
        self.sql("DELETE FROM customer_id_document_intake; DELETE FROM customer_id_documents;"
                 "DELETE FROM customer_contacts; DELETE FROM customers;"
                 "INSERT INTO customers(id,name,address) VALUES(41,'SYNTHETIC_OWNER','MASTER_UNCHANGED');"
                 "INSERT INTO customer_contacts(id,customer_id,name,created_at,updated_at) "
                 "VALUES(17,41,'SYNTHETIC_DRIVER',now(),now());")
        self.insert('customer_id_documents', 1)
        self.insert('customer_id_document_intake', 1)

    def insert(self, table, identity, extra='', reviewed=False):
        owner = 'customer_id,contact_id' if table == 'customer_id_documents' else 'attached_customer_id,attached_at'
        owner_values = '41,17' if table == 'customer_id_documents' else '41,now()'
        review = 'now()' if reviewed else 'NULL'
        # All field values are synthetic; actual NOT NULL/check/FK constraints remain enabled.
        self.sql(f"INSERT INTO {table}(id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,"
                 f"ocr_json,created_at,ocr_reviewed_at,{owner}) VALUES({identity},'FRONT','image/jpeg',"
                 f"2,repeat('a',64),'\\x1234','UPLOAD','DONE',"
                 f"'{{\"name\":\"SYNTHETIC_NAME\",\"address\":\"東京都架空区1-2\",\"birthDate\":\"2000-01-01\"}}',"
                 f"now(),{review},{owner_values});" + extra)

    def run_tool(self, *command):
        result, code = runner.execute(self.args + list(command))
        self.assertNotIn('SYNTHETIC_NAME', json.dumps(result))
        return result, code

    def count(self):
        result, code = self.run_tool('count')
        self.assertEqual(code, 0, result)
        return result

    def apply(self, expected=None, filename='backup.json'):
        return self.run_tool('apply', str(self.root / filename), 'APPROVED-439-AFTER-440-DEPLOY',
                             json.dumps(self.count() if expected is None else expected))

    def test_two_real_tables_apply_restore_and_repeat_rollback(self):
        before = self.count()
        for values in before.values():
            self.assertEqual(values, {'rows': 1, 'names': 1, 'addresses': 1, 'births': 1})
        result, code = self.apply(before)
        self.assertEqual(code, 0, result)
        self.assertTrue(all(v['rows'] == 0 for v in self.count().values()))
        self.assertEqual(self.sql('SELECT customer_id||\':\'||contact_id FROM customer_id_documents;'), '41:17')
        self.assertEqual(self.sql('SELECT address FROM customers WHERE id=41;'), 'MASTER_UNCHANGED')
        backup = self.root / 'backup.json'
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)
        self.assertNotIn('ocr_json', backup.read_text())
        self.assertNotIn('image_bytes', backup.read_text())
        for _ in range(2):
            restored, code = self.run_tool('rollback', str(backup), result['backupSha256'], 'APPROVED-439-ROLLBACK')
            self.assertEqual((restored, code), ({'rollback': 'committed'}, 0))
        self.assertEqual(self.count(), before)

    def test_count_drift_aborts_without_backup_or_database_writes(self):
        before = self.count()
        self.insert('customer_id_document_intake', 2)
        result, code = self.apply(before)
        self.assertEqual(code, 1)
        self.assertTrue(result['requiresOwnerReconciliation'])
        self.assertFalse((self.root / 'backup.json').exists())
        self.assertEqual(self.sql('SELECT count(*) FROM customer_id_documents WHERE id_name IS NOT NULL;'), '0')

    def test_reviewed_and_nonnull_indices_untouched(self):
        self.sql("UPDATE customer_id_documents SET ocr_reviewed_at=now();"
                 "UPDATE customer_id_document_intake SET id_name='HUMAN_NAME',id_birth_date='1980-01-01';")
        before = self.count()
        self.assertEqual(before['customer_id_documents']['rows'], 0)
        self.assertEqual(before['customer_id_document_intake'], {'rows': 1,'names': 0,'addresses': 1,'births': 0})
        result, code = self.apply(before)
        self.assertEqual(code, 0, result)
        self.assertEqual(self.sql('SELECT id_name IS NULL FROM customer_id_documents;'), 't')
        self.assertEqual(self.sql('SELECT id_name FROM customer_id_document_intake;'), 'HUMAN_NAME')

    def test_later_manual_review_refuses_entire_rollback(self):
        result, code = self.apply()
        self.assertEqual(code, 0, result)
        self.sql('UPDATE customer_id_document_intake SET ocr_reviewed_at=now();')
        response, code = self.run_tool('rollback', str(self.root / 'backup.json'), result['backupSha256'],
                                       'APPROVED-439-ROLLBACK')
        self.assertEqual(code, 1)
        self.assertTrue(response['requiresOwnerReconciliation'])
        self.assertEqual(self.sql('SELECT count(*) FROM customer_id_documents WHERE id_name IS NOT NULL;'), '1')

    def test_wrong_sha_and_existing_backup_are_not_retried(self):
        result, code = self.apply()
        self.assertEqual(code, 0, result)
        backup = self.root / 'backup.json'
        original_sha = digest(backup)
        response, code = self.run_tool('rollback', str(backup), '0' * 64, 'APPROVED-439-ROLLBACK')
        self.assertEqual(code, 1)
        response, code = self.apply()
        self.assertEqual(code, 1)
        self.assertEqual(digest(backup), original_sha)

    def test_field_label_from_old_json_is_never_backfilled_as_address(self):
        self.sql('UPDATE customer_id_document_intake SET ocr_json=\'{"name":"SYNTHETIC_NAME",'
                 '"address":"交付令和6年1月1日","birthDate":"2000-01-01"}\';')
        before = self.count()
        self.assertEqual(before['customer_id_document_intake'], {'rows':1,'names':1,'addresses':0,'births':1})
        result, code = self.apply(before)
        self.assertEqual(code, 0, result)
        self.assertEqual(self.sql('SELECT id_address IS NULL FROM customer_id_document_intake;'), 't')

    def test_address_audit_is_readonly_separates_candidates_images_and_no_source(self):
        audit = os.environ.get('OCR439_TEST_ADDRESS_TOOL_ZIP')
        if not audit:
            self.skipTest('explicit reviewed address audit artifact required')
        self.sql("UPDATE customer_id_documents SET id_address='交付令和6年1月1日',ocr_reviewed_at=now();"
                 "UPDATE customer_id_document_intake SET ocr_json='{\"address\":\"有効期限2030年1月1日\"}';"
                 "UPDATE customers SET address='有効';")
        self.insert('customer_id_document_intake', 2,
                    "UPDATE customer_id_document_intake SET id_address='交付',ocr_json='broken',image_bytes=''::bytea WHERE id=2;")
        self.sql("INSERT INTO customer_id_documents(id,customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,"
                 "source,ocr_status,created_at,id_address) VALUES(3,41,17,'BACK','image/jpeg',2,repeat('b',64),"
                 "'\\x1234','UPLOAD','DONE',now(),'有効町1-2');")
        before = self.sql("SELECT md5(string_agg(to_jsonb(t)::text,'|' ORDER BY id)) FROM customer_id_documents t;")
        arguments = self.args[:2] + [audit,digest(audit),'address-count']
        result, code = runner.execute(arguments)
        self.assertEqual(code, 0, result)
        doc = result['customer_id_documents']
        self.assertEqual(doc['totalRows'], 2)
        self.assertEqual(doc['suspectRows'], 1)
        self.assertEqual(doc['reviewedSuspectRows'], 1)
        self.assertEqual(doc['sameRowCleanSourceCandidates'], 1)
        intake = result['customer_id_document_intake']
        self.assertEqual(intake['suspectRows'], 2)
        self.assertEqual(intake['imageOnlyRows'], 1)
        self.assertEqual(intake['noSourceRows'], 1)
        self.assertEqual(result['customers']['labelRows'], 1)
        self.assertEqual(result['customers']['withOwnedImageRows'], 1)
        self.assertEqual(result['customer_contacts'], {'addressColumnPresent':False})
        self.assertNotIn('東京都', json.dumps(result))
        self.assertNotIn('SYNTHETIC', json.dumps(result))
        self.assertEqual(self.sql("SELECT md5(string_agg(to_jsonb(t)::text,'|' ORDER BY id)) FROM customer_id_documents t;"),before)

    def test_legitimate_label_words_inside_town_names_are_preserved(self):
        self.sql('UPDATE customer_id_document_intake SET ocr_json=\'{"address":"有効町1-2 交付ビル3F"}\';')
        before = self.count()
        self.assertEqual(before['customer_id_document_intake']['addresses'], 1)
        result, code = self.apply(before)
        self.assertEqual(code, 0, result)
        self.assertEqual(self.sql('SELECT id_address FROM customer_id_document_intake;'), '有効町1-2 交付ビル3F')

    def test_mid_batch_database_failure_rolls_back_both_tables_and_preserves_backup(self):
        self.sql("CREATE FUNCTION history_synthetic_fail() RETURNS trigger LANGUAGE plpgsql AS "
                 "$$BEGIN RAISE EXCEPTION 'synthetic failure'; END$$;"
                 "CREATE TRIGGER history_synthetic_fail BEFORE UPDATE ON customer_id_document_intake "
                 "FOR EACH ROW EXECUTE FUNCTION history_synthetic_fail();")
        try:
            before = self.count()
            result, code = self.apply(before)
            self.assertEqual(code, 1)
            self.assertTrue(result['requiresOwnerReconciliation'])
            self.assertEqual(self.count(), before)
            backup = self.root / 'backup.json'
            self.assertTrue(backup.exists())
            original_sha = digest(backup)
            response, code = self.apply(before)
            self.assertEqual(code, 1)
            self.assertEqual(digest(backup), original_sha)
            restored, code = self.run_tool('rollback', str(backup), original_sha, 'APPROVED-439-ROLLBACK')
            self.assertEqual((restored, code), ({'rollback':'committed'},0))
        finally:
            self.sql('DROP TRIGGER history_synthetic_fail ON customer_id_document_intake;'
                     'DROP FUNCTION history_synthetic_fail();')


if __name__ == '__main__':
    unittest.main()
