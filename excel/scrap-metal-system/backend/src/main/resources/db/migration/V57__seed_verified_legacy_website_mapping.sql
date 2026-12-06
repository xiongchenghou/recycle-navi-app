-- Seed the confirmed legacy 18-item mapping used by the product-level cutover
-- comparison. V56 may already have run in an isolated Preview, so this is a
-- new migration rather than a checksum-changing edit to V56.
DO $$
DECLARE
    product_count INTEGER;
    matched_count INTEGER;
    mapping_version_id BIGINT;
    mapping_row_count INTEGER;
BEGIN
    SELECT count(*) INTO product_count FROM products;
    IF product_count = 0 THEN
        RAISE NOTICE 'skip legacy website mapping on an empty product table';
        RETURN;
    END IF;

    IF product_count < 60 THEN
        RAISE NOTICE 'skip legacy website mapping on a non-legacy product roster (% rows)',
            product_count;
        RETURN;
    END IF;

    -- A confirmed mapping is a prior business decision. Never replace it in a
    -- migration; the read-only cutover comparison will report any difference.
    IF EXISTS (
        SELECT 1 FROM public_price_mapping_versions WHERE status='CONFIRMED'
    ) THEN
        RAISE NOTICE 'keep existing confirmed website mapping';
        RETURN;
    END IF;

    WITH expected(public_item_id, canonical_code) AS (
        VALUES
            ('8536d12a-7c89-5437-ae20-08d9eb4a9600'::uuid, 'prod-00001'),
            ('311fdb55-e46a-588f-a887-709831be9bef'::uuid, 'prod-00020'),
            ('8a5e56d9-f584-55f2-abc9-64d63abb7748'::uuid, 'prod-00055'),
            ('73c82bce-0c21-55d2-8f73-52ea3676b6b3'::uuid, 'prod-00031'),
            ('4ad036d5-23b5-5239-88db-45c63c04d387'::uuid, 'prod-00032'),
            ('17fe65be-5777-508b-a4c8-042aa5860417'::uuid, 'prod-00018'),
            ('f5969b08-9c7d-5ca4-a8ae-b37e583d4c15'::uuid, 'prod-00047'),
            ('da758745-1cde-5bd1-9ff1-5e0cb57d37fb'::uuid, 'prod-00034'),
            ('24796a23-3b13-5ecb-8063-c6c75453d8d5'::uuid, 'prod-00026'),
            ('2877f3a3-acb6-50a2-94a6-d3fd75d5d38c'::uuid, 'prod-00027'),
            ('0fba1dc2-efd6-5f82-acb9-8781edd16cfa'::uuid, 'prod-00045'),
            ('b8765df8-ab78-5628-a53a-7e6ede11ec7f'::uuid, 'prod-00050'),
            ('45ed4dfa-6f95-58bc-ba0d-3e0800f16f56'::uuid, 'prod-00037'),
            ('9521a228-bb86-5251-a0dd-a49c97b64197'::uuid, 'prod-00041'),
            ('3e9dc69d-c2fe-5203-b99c-7300e82c1a0e'::uuid, 'prod-00013'),
            ('767416e8-a216-5ad3-89bd-d26aee418e8d'::uuid, 'prod-00010'),
            ('d4fd87ad-8ec6-53be-a6fa-cd6ee2001699'::uuid, 'prod-00053'),
            ('ba4317b0-4a17-5302-9ef8-b8dfdc5075a6'::uuid, 'prod-00011')
    )
    SELECT count(*) INTO matched_count
      FROM expected e
      JOIN products p ON p.canonical_code=e.canonical_code
     WHERE p.is_active
       AND p.unit_price IS NOT NULL
       AND p.unit_price > 0;

    IF matched_count <> 18 THEN
        RAISE EXCEPTION
            'verified website mapping requires 18 active positive-price products, found %',
            matched_count;
    END IF;

    INSERT INTO public_price_mapping_versions
        (mapping_version, status, note)
    VALUES
        ('legacy-website-prod-20260827', 'DRAFT',
         'Production website mapping audited before product-level cutover')
    RETURNING id INTO mapping_version_id;

    WITH expected(public_item_id, canonical_code) AS (
        VALUES
            ('8536d12a-7c89-5437-ae20-08d9eb4a9600'::uuid, 'prod-00001'),
            ('311fdb55-e46a-588f-a887-709831be9bef'::uuid, 'prod-00020'),
            ('8a5e56d9-f584-55f2-abc9-64d63abb7748'::uuid, 'prod-00055'),
            ('73c82bce-0c21-55d2-8f73-52ea3676b6b3'::uuid, 'prod-00031'),
            ('4ad036d5-23b5-5239-88db-45c63c04d387'::uuid, 'prod-00032'),
            ('17fe65be-5777-508b-a4c8-042aa5860417'::uuid, 'prod-00018'),
            ('f5969b08-9c7d-5ca4-a8ae-b37e583d4c15'::uuid, 'prod-00047'),
            ('da758745-1cde-5bd1-9ff1-5e0cb57d37fb'::uuid, 'prod-00034'),
            ('24796a23-3b13-5ecb-8063-c6c75453d8d5'::uuid, 'prod-00026'),
            ('2877f3a3-acb6-50a2-94a6-d3fd75d5d38c'::uuid, 'prod-00027'),
            ('0fba1dc2-efd6-5f82-acb9-8781edd16cfa'::uuid, 'prod-00045'),
            ('b8765df8-ab78-5628-a53a-7e6ede11ec7f'::uuid, 'prod-00050'),
            ('45ed4dfa-6f95-58bc-ba0d-3e0800f16f56'::uuid, 'prod-00037'),
            ('9521a228-bb86-5251-a0dd-a49c97b64197'::uuid, 'prod-00041'),
            ('3e9dc69d-c2fe-5203-b99c-7300e82c1a0e'::uuid, 'prod-00013'),
            ('767416e8-a216-5ad3-89bd-d26aee418e8d'::uuid, 'prod-00010'),
            ('d4fd87ad-8ec6-53be-a6fa-cd6ee2001699'::uuid, 'prod-00053'),
            ('ba4317b0-4a17-5302-9ef8-b8dfdc5075a6'::uuid, 'prod-00011')
    )
    INSERT INTO public_price_mappings
        (mapping_version_id, public_item_id, product_id, selection_rule, note)
    SELECT mapping_version_id, e.public_item_id, p.id, 'SINGLE',
           'Production website mapping audited on 2026-08-27'
      FROM expected e
      JOIN products p ON p.canonical_code=e.canonical_code;

    GET DIAGNOSTICS mapping_row_count = ROW_COUNT;
    IF mapping_row_count <> 18 THEN
        RAISE EXCEPTION
            'verified website mapping must insert exactly 18 rows, inserted %',
            mapping_row_count;
    END IF;

    UPDATE public_price_mapping_versions
       SET status='CONFIRMED', confirmed_at=now()
     WHERE id=mapping_version_id;
END $$;
