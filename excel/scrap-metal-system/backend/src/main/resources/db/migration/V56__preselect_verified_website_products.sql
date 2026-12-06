-- First product-level website cutover.
--
-- Preserve the currently published production catalog without enabling the
-- new sender/receiver feature flags.  The list and relative order below were
-- read from the production website on 2026-08-27.  Product identity is the
-- immutable canonical_code, never a fuzzy product-name match.
--
-- A brand-new empty database has no legacy website to preserve, so Flyway
-- deliberately skips this step before DataInitializer creates demo rows.
-- An environment that already has a website selection is also left alone.
DO $$
DECLARE
    product_count INTEGER;
    matched_count INTEGER;
    updated_count INTEGER;
BEGIN
    SELECT count(*) INTO product_count FROM products;
    IF product_count = 0 THEN
        RAISE NOTICE 'skip legacy website preselection on an empty product table';
        RETURN;
    END IF;

    -- Clean-room and upgrade-path fixtures may contain only a handful of
    -- rows. They are not a previously running JINWA product roster and must
    -- not be turned into a startup failure. A real legacy installation has
    -- at least the 60-item baseline; incomplete production-like rosters still
    -- enter the strict 18-item check below and fail closed.
    IF product_count < 60 THEN
        RAISE NOTICE 'skip legacy website preselection on a non-legacy product roster (% rows)',
            product_count;
        RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM products WHERE website_public_active) THEN
        RAISE NOTICE 'keep existing website product selection';
        RETURN;
    END IF;

    WITH expected(canonical_code, website_sort_order) AS (
        VALUES
            ('prod-00001', 0),
            ('prod-00047', 1),
            ('prod-00020', 2),
            ('prod-00031', 3),
            ('prod-00034', 4),
            ('prod-00053', 8),
            ('prod-00026', 9),
            ('prod-00027', 10),
            ('prod-00041', 11),
            ('prod-00055', 12),
            ('prod-00032', 13),
            ('prod-00018', 14),
            ('prod-00045', 15),
            ('prod-00050', 16),
            ('prod-00037', 17),
            ('prod-00013', 18),
            ('prod-00010', 19),
            ('prod-00011', 20)
    )
    SELECT count(*) INTO matched_count
      FROM expected e
      JOIN products p ON p.canonical_code=e.canonical_code
     WHERE p.is_active
       AND p.unit_price IS NOT NULL
       AND p.unit_price > 0;

    IF matched_count <> 18 THEN
        RAISE EXCEPTION
            'verified website preselection requires 18 active positive-price products, found %',
            matched_count;
    END IF;

    WITH expected(canonical_code, website_sort_order) AS (
        VALUES
            ('prod-00001', 0),
            ('prod-00047', 1),
            ('prod-00020', 2),
            ('prod-00031', 3),
            ('prod-00034', 4),
            ('prod-00053', 8),
            ('prod-00026', 9),
            ('prod-00027', 10),
            ('prod-00041', 11),
            ('prod-00055', 12),
            ('prod-00032', 13),
            ('prod-00018', 14),
            ('prod-00045', 15),
            ('prod-00050', 16),
            ('prod-00037', 17),
            ('prod-00013', 18),
            ('prod-00010', 19),
            ('prod-00011', 20)
    )
    UPDATE products p
       SET website_public_active=TRUE,
           website_sort_order=e.website_sort_order
      FROM expected e
     WHERE p.canonical_code=e.canonical_code;

    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 18 THEN
        RAISE EXCEPTION
            'verified website preselection must update exactly 18 products, updated %',
            updated_count;
    END IF;
END $$;
