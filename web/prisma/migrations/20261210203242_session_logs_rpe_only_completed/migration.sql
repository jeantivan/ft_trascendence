-- RPE only exists on completed Sessions (#142, #383). The app never stores one
-- on an incomplete log; only the old demo seed did, so this clears demo data,
-- never an RPE an Athlete typed. Data only, no CHECK: some tests still write
-- such logs directly to check that analytics ignores them.
UPDATE "session_logs" SET "rpe" = NULL WHERE NOT "completed" AND "rpe" IS NOT NULL;
