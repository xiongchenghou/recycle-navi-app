#!/usr/bin/env python3
# 売鉄記録 Excel の取込（docs/DESIGN-excel-sale-ledger-import-2026-10-23.md）の第 1 段：
# 「売鉄記録」「売買記録」を名前に含む sheet のセルを文字のまま JSON へ書き出す。規則は当てない
# （判定はすべて Java の util/ExcelSaleLedgerRules）。マクロは読まない・実行しない。
#
#   python3 -m venv venv && venv/bin/pip install openpyxl
#   venv/bin/python -I scripts/excel-sale-ledger-extract.py 台帳.xlsm cells.json
#
# 出力には買手の会社名が入るので git に載せない。日付セルは Excel のシリアル値（1900 年方式）で書く。
import datetime
import hashlib
import json
import sys

import openpyxl

src, out = sys.argv[1], sys.argv[2]
with open(src, 'rb') as f:
    sha = hashlib.sha256(f.read()).hexdigest()
wb = openpyxl.load_workbook(src, read_only=True, data_only=True, keep_vba=False)
EPOCH = datetime.datetime(1899, 12, 30)


def cell(v):
    if v is None:
        return ""
    if isinstance(v, datetime.datetime):
        return str((v - EPOCH).days)
    if isinstance(v, datetime.date):
        return str((datetime.datetime(v.year, v.month, v.day) - EPOCH).days)
    if isinstance(v, float):
        return repr(v)
    return str(v)


sheets = []
for ws in wb.worksheets:
    if '売鉄記録' not in ws.title and '売買記録' not in ws.title:
        continue
    rows = []
    for i, r in enumerate(ws.iter_rows(values_only=True), 1):
        cells = [cell(v) for v in r]
        if all(c == "" for c in cells):
            continue
        rows.append({"rowNumber": i, "cells": cells})
    sheets.append({"name": ws.title, "rows": rows})
with open(out, 'w', encoding='utf-8') as f:
    json.dump({"fileName": src.rsplit('/', 1)[-1], "sha256": sha, "sheets": sheets}, f, ensure_ascii=False)
print(sha, [(s["name"], len(s["rows"])) for s in sheets])
