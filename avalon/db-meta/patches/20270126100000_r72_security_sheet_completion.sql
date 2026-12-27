-- R7.2 follow-up — the security-sheet empty-scan copy. Same immutability
-- discipline as 20270126093000: the parent patch was already registered
-- when the sheet's rendering surface settled, so the missing key rides
-- its own patch.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.security.no_scan_events', 'en-GB', 'No scan events recorded yet — the scan state above is the live truth', 'system', 'system'),
  ('avalon.files.security.no_scan_events', 'it-IT', 'Nessun evento di scansione registrato — lo stato sopra è la verità attuale', 'system', 'system'),
  ('avalon.files.security.byte_action_blocked', 'en-GB', 'This file is not available while its security scan is pending — open Security status to understand why', 'system', 'system'),
  ('avalon.files.security.byte_action_blocked', 'it-IT', 'File non disponibile finché la scansione di sicurezza non è conclusa — apri Stato di sicurezza per capire perché', 'system', 'system')
ON CONFLICT DO NOTHING;
