-- Drop the dead status_reason column (bugfix-customer-form-fields parent
-- plan, task 7): zero logic consumes it, zero rows carry a value — the
-- generalized @reason architecture will own the concept properly. The
-- column's translation keys die with it (hard delete — tombstones are the
-- USER's recycle bin, never a migration artifact bin).

ALTER TABLE crm.customers DROP COLUMN status_reason;

DELETE FROM crm.translations WHERE key LIKE '%status_reason%';
