-- R7.3 — the key column label repair (user verbatim 2026-12-27: "la field KEY
-- deve essere Chiave, non Nome"). The collision was structural: both `key`
-- (full path) and `name` (basename) translated to "Nome", making the pinned
-- zone indistinguishable from the basename column in the picker. `key` is the
-- machine identity of the object — Chiave/Key, matching what the fact IS.

UPDATE avalon.translations SET value = 'Chiave', updated_by = 'system', updated_at = now()
WHERE key = 'avalon.entities.file.fields.key' AND language = 'it-IT';
UPDATE avalon.translations SET value = 'Key', updated_by = 'system', updated_at = now()
WHERE key = 'avalon.entities.file.fields.key' AND language = 'en-GB';
