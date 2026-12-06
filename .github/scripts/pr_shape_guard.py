"""PR 差分的形状检查（2026-12-07・GitHub 流水线方案 v2 的 4-3）。

本仓库是公开仓库。服务器端拦不住推送，PR 上至少把「形状」明显不对的东西标红：
  1) 新增行里出现 AWS 实例号形状（i- 加 8 或 17 位十六进制）或带 12 位账号的 ARN → 用 <infra.env:…> 代替
  2) 新增了不公开路径下的文件（客户资料、业务 Excel、截图、旧代码）
  3) 新增了说明/交接/草稿类文档 → 放 recycle-navi-private
真实客户名的比对不在这里（名单不能进公开仓库），只在本机 pre-push 钩子里做。
用法: python3 pr_shape_guard.py <base> <head>
"""
import fnmatch
import re
import subprocess
import sys

E = "excel/scrap-metal-system"

INSTANCE_ID = re.compile(r"(?<![\w-])i-[0-9a-f]{8}(?:[0-9a-f]{9})?(?![\w-])")
ACCOUNT_ARN = re.compile(r"arn:aws[\w-]*:[\w-]*:[\w-]*:\d{12}:")

PRIVATE = [
    "customer_import.sql", "excel/exceldata", "excel/images", "excel/vba", "excel/*.xlsm", "excel/*.xlsx",
    "excel/import_excel_to_db.py", "tmp_xlsm_analysis", "vba_tmp", "vba_*.py",
    "evidence", "output", f"{E}/field-frontend/docs/acceptance/evidence", f"{E}/frontend/.runtime",
    f"{E}/output", f"{E}/design-qa-assets", "test38866.pdf", "test-web-pdf.pdf", "dev-css-output.txt", "e2e-test.js",
    "scrap-metal-app", f"{E}/node-backend", f"{E}/scrap-metal-system",
]
# 系统要读、或开发规则本身的文档：可以新增
KEEP = [
    "CLAUDE.md", "AGENTS.md", ".claude/", ".agents/", ".codex/", ".github/", "docs/RULINGS.md", "docs/rulings/",
    f"{E}/CLAUDE.md", f"{E}/README.md", f"{E}/skills/", f"{E}/.claude/", f"{E}/DEPLOY.md", f"{E}/docs/RELEASES.md",
    f"{E}/docs/FLYWAY-MIGRATIONS.md", f"{E}/docs/RESET-TABLE-LIST.md", f"{E}/docs/integrations/price-sync/",
    f"{E}/docs/fixtures/", f"{E}/docs/schema-candidates/", f"{E}/docs/ux-findings/LEDGER.md",
    f"{E}/field-frontend/docs/acceptance/fixtures/", f"{E}/docs/REQ-customer-info-completion-店頭告知",
]
HANDOFF = [".handoff*", "HANDOFF*.md", "*草稿*", "*-draft.md", "*REPORT*.md", "*-report.md"]


def is_private(path):
    return any(path == p or path.startswith(p.rstrip("/") + "/") or fnmatch.fnmatch(path, p) for p in PRIVATE)


def is_doc(path):
    parts = path.split("/")
    if any(fnmatch.fnmatch(parts[-1], g) for g in HANDOFF):
        return True
    if "docs" in parts[:-1]:
        return True
    if len(parts) == 1 or (path.startswith(f"{E}/") and path.count("/") == 2):
        return path.endswith((".md", ".html"))
    return False


def is_kept(path):
    return any(path == k or path.startswith(k) for k in KEEP)


def check_added_file(path):
    if is_private(path):
        return f"不公开路径: {path}"
    if is_doc(path) and not is_kept(path):
        return f"说明/交接类文档请放 recycle-navi-private: {path}"
    return None


def check_line(path, line):
    found = []
    if INSTANCE_ID.search(line):
        found.append(f"实例号形状（用 <infra.env:…>）: {path}")
    if ACCOUNT_ARN.search(line):
        found.append(f"带账号的 ARN（用 <infra.env:…>）: {path}")
    return found


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout


def problems_between(base, head):
    problems = []
    for row in git("diff", "--name-status", "--no-renames", f"{base}...{head}").splitlines():
        status, path = row.split("\t", 1)
        if status.startswith("A"):
            hit = check_added_file(path)
            if hit:
                problems.append(hit)
    current = ""
    for line in git("diff", "-U0", "--no-renames", f"{base}...{head}").splitlines():
        if line.startswith("+++ "):
            current = line[6:] if line.startswith("+++ b/") else ""
        elif line.startswith("+"):
            problems.extend(check_line(current, line))
    return sorted(set(problems))


def main():
    base, head = sys.argv[1], sys.argv[2]
    problems = problems_between(base, head)
    if problems:
        print("❌ 公开仓库形状检查：以下内容不该进公开仓库")
        for p in problems[:60]:
            print("   " + p)
        sys.exit(1)
    print("形状检查通过")


if __name__ == "__main__":
    main()
