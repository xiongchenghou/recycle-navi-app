-- ============================================================
-- V230〔仮番・規則 A で合流時に main の最大＋1〕: 受付（買取）の伝票を「いつ刷るか」を後台で選べるように
-- ============================================================
-- 大王 2026-11-24 問答卡（OCR 新需求窓）:
--   「客人签完名以后…点完了就应该启动打印了」「把打印时机设置成可选项目，让我们在后台可以选择」
--   → 2 档・既定は「署名＋明細送信済み」・全店で 1 つ・ADMIN だけが変える・変えたら記録を残す。
--
-- print_trigger:
--   'SIGNED'    … 客が署名を終え、PC が今の明細を iPad へ送ってあれば刷る（新しい既定）
--   'CONFIRMED' … 客が iPad で明細を確認してから刷る（2026-11-24 までの動き）
-- 自動印刷（代理）の PC はこの時点で紙を出し、ブラウザ印刷の PC はこの時点で青い「印刷してください」を出す。
-- 法人の確認済み申告もこの档に従う（大王 同日「法人也一起改」）。販売は対象外（従来どおり確認を待たない）。
--
-- 単一行。reset では残す（KEEP）：管理者が決めた設定なので。
-- ⚠️ updated_at / changed_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
CREATE TABLE counter_print_settings (
    id             SMALLINT     PRIMARY KEY CHECK (id = 1),
    print_trigger  VARCHAR(16)  NOT NULL CHECK (print_trigger IN ('SIGNED', 'CONFIRMED')),
    updated_at     TIMESTAMP,
    updated_by     VARCHAR(50)
);

INSERT INTO counter_print_settings (id, print_trigger) VALUES (1, 'SIGNED');

-- 変更の記録（誰が・いつ・どの档からどの档へ）。大王 同日 問答卡「改了留记录」。
CREATE TABLE counter_print_settings_history (
    id            BIGSERIAL    PRIMARY KEY,
    from_trigger  VARCHAR(16)  NOT NULL,
    to_trigger    VARCHAR(16)  NOT NULL,
    changed_at    TIMESTAMP    NOT NULL,
    changed_by    VARCHAR(50)  NOT NULL
);

CREATE INDEX idx_counter_print_settings_history_changed ON counter_print_settings_history(changed_at);
