-- S-SHARE (ratifica Q6=B — teams must really work): the object_grants
-- grantee_type CHECK predates the team model (S-GRANTS era vocabulary:
-- user/org/role/module). The ratified ACL vocabulary is user/org/team —
-- NEVER role — and team grants must persist like every other kind. The
-- legacy role/module values stay admitted (existing rows, separate-lane
-- semantics); the patch ADDS team, it does not tighten anything else.

ALTER TABLE avalon.object_grants
  DROP CONSTRAINT object_grants_grantee_type_check;

ALTER TABLE avalon.object_grants
  ADD CONSTRAINT object_grants_grantee_type_check
  CHECK (grantee_type IN ('user', 'org', 'team', 'role', 'module'));
