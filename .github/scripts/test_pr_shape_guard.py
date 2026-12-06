import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import pr_shape_guard as g  # noqa: E402

# 测试样本拆开拼接，免得本文件自己被形状检查拦下
I = "i" + "-"
ACCT = "1234" + "5678" + "9012"

E = "excel/scrap-metal-system"


class LineShapes(unittest.TestCase):
    def test_instance_id_17_and_8(self):
        self.assertTrue(g.check_line("a.sh", "+INSTANCE_ID=" + I + "0123456789abcdef0"))
        self.assertTrue(g.check_line("a.sh", "+aws ssm send-command --instance-ids " + I + "0a1b2c3d"))

    def test_account_arn(self):
        self.assertTrue(g.check_line("a.sh", "+arn:aws:iam::" + ACCT + ":role/x"))

    def test_placeholders_and_lookalikes_pass(self):
        for line in ("+INSTANCE_ID=<infra.env:INSTANCE_ID>", "+multi-0123456789abcdef0", "+" + I + "abc",
                     "+" + I + "0123456789abcdef0x", "+arn:aws:s3:::bucket/key"):
            self.assertEqual(g.check_line("a.sh", line), [], line)


class AddedFiles(unittest.TestCase):
    def test_private_paths(self):
        for p in ("excel/vba/Module1.bas", "excel/foo.xlsm", "evidence/shot.png", f"{E}/output/x.pdf", "vba_dump.py"):
            self.assertIsNotNone(g.check_added_file(p), p)

    def test_handoff_and_internal_docs(self):
        for p in ("docs/claude-coordination/handoff/PLAN.md", f"{E}/docs/REQ-new.md", f"{E}/NOTES.md",
                  "HANDOFF-1.md", f"{E}/frontend/src/x-draft.md", "README-report.md"):
            self.assertIsNotNone(g.check_added_file(p), p)

    def test_system_files_and_rule_docs_pass(self):
        for p in (f"{E}/backend/src/main/java/A.java", f"{E}/frontend/src/App.tsx", "CLAUDE.md",
                  f"{E}/skills/SKILL-x.md", f"{E}/docs/fixtures/a.json", ".github/workflows/x.yml",
                  "docs/rulings/2026-12.md", f"{E}/backend/src/main/resources/db/migration/V236__x.sql"):
            self.assertIsNone(g.check_added_file(p), p)


class PrivateListMatchesLocalHook(unittest.TestCase):
    """本机钩子的 private-paths.txt 在仓库外；这里只钉住几条必须在的。"""

    def test_must_have(self):
        for p in ("excel/vba", "customer_import.sql", "evidence"):
            self.assertIn(p, g.PRIVATE)


if __name__ == "__main__":
    unittest.main()
