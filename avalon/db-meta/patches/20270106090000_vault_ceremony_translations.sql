-- S-VAULT ceremony copy (arch-object-storage lane) — the vault admin write
-- ceremony (birth IS rotation, one operation), the rotation-history drill-in
-- and the display-once reveal. Copy doctrine: what the thing does for the
-- operator, never wire-format jargon. en-GB + it-IT seeded — the en floor
-- covers the remaining languages by design.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  -- row custom actions
  ('avalon.entities.vault_entry.actions.rotate', 'en-GB', 'Rotate', 'system', 'system'),
  ('avalon.entities.vault_entry.actions.rotate', 'it-IT', 'Ruota', 'system', 'system'),
  ('avalon.entities.vault_entry.actions.history', 'en-GB', 'Rotation history', 'system', 'system'),
  ('avalon.entities.vault_entry.actions.history', 'it-IT', 'Storia delle rotazioni', 'system', 'system'),

  -- write ceremony dialog
  ('avalon.vault.write.title_new', 'en-GB', 'Write a new secret', 'system', 'system'),
  ('avalon.vault.write.title_new', 'it-IT', 'Scrivi un nuovo segreto', 'system', 'system'),
  ('avalon.vault.write.title_rotate', 'en-GB', 'Rotate the secret', 'system', 'system'),
  ('avalon.vault.write.title_rotate', 'it-IT', 'Ruota il segreto', 'system', 'system'),
  ('avalon.vault.write.description_new', 'en-GB', 'The value is sealed before it is saved and can never be read back. If the key already exists, this write IS a rotation: the previous value stops being served immediately.', 'system', 'system'),
  ('avalon.vault.write.description_new', 'it-IT', 'Il valore viene sigillato prima di essere salvato e non potrà mai più essere riletto. Se la chiave esiste già, questa scrittura è una rotazione: il valore precedente smette subito di essere servito.', 'system', 'system'),
  ('avalon.vault.write.description_rotate', 'en-GB', 'You are rotating {key}: the write creates a new revision and the previous value stops being served to applications immediately.', 'system', 'system'),
  ('avalon.vault.write.description_rotate', 'it-IT', 'Stai ruotando {key}: la scrittura crea una nuova revisione e il valore precedente smette subito di essere servito alle applicazioni.', 'system', 'system'),
  ('avalon.vault.write.scope_help', 'en-GB', 'The scope the secret belongs to — usually global.', 'system', 'system'),
  ('avalon.vault.write.scope_help', 'it-IT', 'L''ambito a cui il segreto appartiene — di solito global.', 'system', 'system'),
  ('avalon.vault.write.value_placeholder', 'en-GB', 'Type or paste the secret value', 'system', 'system'),
  ('avalon.vault.write.value_placeholder', 'it-IT', 'Digita o incolla il valore del segreto', 'system', 'system'),
  ('avalon.vault.write.generate_label', 'en-GB', 'Generate automatically', 'system', 'system'),
  ('avalon.vault.write.generate_label', 'it-IT', 'Genera automaticamente', 'system', 'system'),
  ('avalon.vault.write.generate_help', 'en-GB', 'The server mints a high-entropy value and shows it exactly once after saving — never retrievable again.', 'system', 'system'),
  ('avalon.vault.write.generate_help', 'it-IT', 'Il server genera un valore ad alta entropia e lo mostra una sola volta dopo il salvataggio — non sarà mai più recuperabile.', 'system', 'system'),
  ('avalon.vault.write.submit', 'en-GB', 'Write the secret', 'system', 'system'),
  ('avalon.vault.write.submit', 'it-IT', 'Scrivi il segreto', 'system', 'system'),
  ('avalon.vault.write.submit_rotate', 'en-GB', 'Rotate the secret', 'system', 'system'),
  ('avalon.vault.write.submit_rotate', 'it-IT', 'Ruota il segreto', 'system', 'system'),
  ('avalon.vault.write.success', 'en-GB', 'Secret written — the new revision is now served', 'system', 'system'),
  ('avalon.vault.write.success', 'it-IT', 'Segreto scritto — la nuova revisione è ora servita', 'system', 'system'),

  -- display-once reveal
  ('avalon.vault.reveal.title', 'en-GB', 'The generated secret', 'system', 'system'),
  ('avalon.vault.reveal.title', 'it-IT', 'Il segreto generato', 'system', 'system'),
  ('avalon.vault.reveal.warning', 'en-GB', 'This value is shown exactly once and can never be retrieved again. Copy it now and deliver it to the application that must use it.', 'system', 'system'),
  ('avalon.vault.reveal.warning', 'it-IT', 'Questo valore è mostrato una sola volta e non sarà mai più recuperabile. Copialo ora e consegnalo all''applicazione che lo deve usare.', 'system', 'system'),
  ('avalon.vault.reveal.copied', 'en-GB', 'Copied to clipboard', 'system', 'system'),
  ('avalon.vault.reveal.copied', 'it-IT', 'Copiato negli appunti', 'system', 'system'),

  -- rotation history drill-in
  ('avalon.vault.history.title', 'en-GB', 'Rotation history — {key}', 'system', 'system'),
  ('avalon.vault.history.title', 'it-IT', 'Storia delle rotazioni — {key}', 'system', 'system'),
  ('avalon.vault.history.description', 'en-GB', 'Every write is an immutable revision: who wrote it and when. Values are never shown — they are sealed at birth.', 'system', 'system'),
  ('avalon.vault.history.description', 'it-IT', 'Ogni scrittura è una revisione immutabile: chi l''ha scritta e quando. I valori non sono mai mostrati — sono sigillati alla nascita.', 'system', 'system'),
  ('avalon.vault.history.current_badge', 'en-GB', 'current', 'system', 'system'),
  ('avalon.vault.history.current_badge', 'it-IT', 'attuale', 'system', 'system'),
  ('avalon.vault.history.empty', 'en-GB', 'No revisions found for this key.', 'system', 'system'),
  ('avalon.vault.history.empty', 'it-IT', 'Nessuna revisione trovata per questa chiave.', 'system', 'system')
ON CONFLICT DO NOTHING;
