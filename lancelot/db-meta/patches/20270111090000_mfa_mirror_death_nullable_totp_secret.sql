-- user_mfa_factors.totp_secret_encrypted — the mirror dies (W3.5-A, design
-- ratified 2026-12-31: ai-plans/iam-casdoor-retirement.md "W3.5-A DESIGN").
--
-- The kratos-native re-point ends the duplication the casdoor retirement was
-- meant to eliminate: the TOTP secret lives ONLY in the identity engine,
-- never in our database. Enrollment stops writing the mirrored copy and
-- step-up verification stops reading it (the engine verifies, with native
-- brute-force protection and recovery-code support). The column itself is
-- retired physically in W5 with the rest of the casdoor-era surface — for
-- now it must accept NULL for every new enrollment.
--
-- Historical rows keep their encrypted copies untouched: they are the
-- pre-wave truth, never read again by the re-pointed verification path.

ALTER TABLE public.user_mfa_factors
  ALTER COLUMN totp_secret_encrypted DROP NOT NULL;
