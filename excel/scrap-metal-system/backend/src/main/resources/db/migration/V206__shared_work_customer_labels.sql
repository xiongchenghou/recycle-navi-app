-- 外場に見せる客の名（〔仮番〕・規則 A で合流時に確定・2.0 11-12 裁決／大王 11-08「内場挂上客人后，外场显示姓名或公司名，不显示电话、住所」）。
-- PC の伝票タブで今いる客の名（台帳から選んだ名でも手で打った名でも同じ）だけを写す。電話・住所・顧客 id は置かない。
-- 1 作業 1 行・最後に書いた値が残る。PC が客を外したら行を消す（空の文字列は置かない）。
-- shared_works の seq・events は進めない（外場の作業の中身は変わっていない）。外場は extras を読むたびに拾う。
CREATE TABLE shared_work_customer_labels (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id),
 label_text TEXT NOT NULL CHECK(char_length(label_text) BETWEEN 1 AND 64),
 version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
 updated_actor_kind TEXT NOT NULL CHECK(updated_actor_kind='STAFF'),
 updated_actor_id_text TEXT NOT NULL, updated_device_key TEXT NOT NULL,
 updated_at_ms BIGINT NOT NULL CHECK(updated_at_ms BETWEEN 0 AND 9007199254740991),
 FOREIGN KEY(updated_actor_kind,updated_actor_id_text,updated_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);
