-- Repair TED leads where joint buyers were flattened into one cell.
--
-- Symptom: one TED notice can list dozens of joint buyers (e.g. 34 Croatian
-- hospitals buying together). The old parser passed those arrays through
-- String(array), so:
--   co / agent  -> "A / B / C / ..."      (up to 1300 characters)
--   region / country -> "HRV,HRV,HRV,..."
--   snippet     -> started with the same joined string
--
-- Safe to re-run: every CASE only rewrites rows that still contain the join
-- artifacts, and rows already repaired fall through to ELSE unchanged.

-- 1) Inspect first (no writes).
SELECT id, length(co) AS co_len, length(country) AS country_len, substr(country, 1, 40) AS country_head
FROM leads
WHERE source_name = 'TED' AND (instr(co, ' / ') > 0 OR instr(country, ',') > 0)
ORDER BY id DESC;

-- 2) Repair.
UPDATE leads
SET
  co      = CASE WHEN instr(co, ' / ')   > 0 THEN substr(co, 1, instr(co, ' / ')   - 1) ELSE co END,
  agent   = CASE WHEN instr(agent, ' / ') > 0 THEN substr(agent, 1, instr(agent, ' / ') - 1) ELSE agent END,
  region  = CASE WHEN instr(region, ',') > 0 THEN substr(region, 1, instr(region, ',') - 1) ELSE region END,
  country = CASE WHEN instr(country, ',') > 0 THEN substr(country, 1, instr(country, ',') - 1) ELSE country END
WHERE source_name = 'TED'
  AND (instr(co, ' / ') > 0 OR instr(country, ',') > 0);

-- 3) Verify: expect zero rows.
SELECT COUNT(*) AS remaining_bad_rows
FROM leads
WHERE source_name = 'TED' AND (instr(co, ' / ') > 0 OR instr(country, ',') > 0);

-- Note: snippet intentionally left as-is. It is the short preview shown in the
-- list and is already truncated at 220 characters; rewriting it would drop the
-- notice title / deadline / CPV that make the row useful. New rows get a clean
-- snippet with an "N joint buyers" marker from the parser itself.
