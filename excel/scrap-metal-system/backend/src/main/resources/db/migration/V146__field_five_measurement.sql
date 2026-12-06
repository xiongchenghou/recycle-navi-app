-- Temporary branch number: release owner assigns main max+1 at merge.
-- Do not rewrite legacy raw inputs, receipt bytes, sources or recorded net.
ALTER TABLE shared_work_recorded_sources
 ADD COLUMN tare NUMERIC NOT NULL DEFAULT 0,
 ADD COLUMN dust_rate NUMERIC NOT NULL DEFAULT 0,
 ADD COLUMN measurement_version SMALLINT NOT NULL DEFAULT 1;

-- Existing gross/deduction bounds remain valid and protect legacy version 1.
-- This stronger composite constraint applies the PC rounded dust calculation.
ALTER TABLE shared_work_recorded_sources
 ADD CONSTRAINT sw_source_measurement_version CHECK (measurement_version IN (1,2)),
 ADD CONSTRAINT sw_source_five_ranges CHECK (tare >= 0 AND dust_rate BETWEEN 0 AND 100),
 ADD CONSTRAINT sw_source_legacy_measurement CHECK (measurement_version <> 1 OR (tare=0 AND dust_rate=0)),
 ADD CONSTRAINT sw_source_five_unit CHECK (unit_code='kg' OR (tare=0 AND dust_rate=0 AND deduction=0)),
 ADD CONSTRAINT sw_source_five_total CHECK (tare + round((gross-tare)*dust_rate/100,2) + deduction <= gross AND tare <= gross);
