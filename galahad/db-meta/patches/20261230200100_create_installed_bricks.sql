-- Wave-3 module certification (arch-module-certification.md §9.3) —
-- installed_bricks: which modules were actually INSTALLED in this
-- installation, with the accepted artifact hash. The second registry
-- closes the copy attack: a genuine brick artifact is not secret — anyone
-- can copy it — so author trust alone would let an attacker run a genuine
-- brick nobody ever installed. Enrollment requires BOTH: trusted author
-- AND installed brick with the matching artifact hash.
--
-- artifact_hash: sha256 hex of the canonical unsigned brick manifest —
-- binds brick code + version + every file hash in one value.
-- row_signature: same construction as trusted_author_keys — unsigned or
-- mis-signed rows are inexistent to the KMS.

CREATE TABLE IF NOT EXISTS "galahad"."installed_bricks" (
  "uuid" uuid DEFAULT gen_random_uuid() NOT NULL,
  "module_code" text NOT NULL,
  "artifact_hash" text NOT NULL,
  "installed_by" text NOT NULL,
  "row_signature" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "installed_bricks_module_code_uq" ON "galahad"."installed_bricks" ("module_code");
