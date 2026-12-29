-- P11 i18n coverage completion — chancellor supplemento: le chiavi sequence
-- gia' authorate in nimue, replicate qui per simmetria del contratto condiviso.

INSERT INTO chancellor.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('chancellor.entities.sequence.fields.revive_grace', 'en-GB', 'Activation', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace', 'en-US', 'Activation', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace', 'it-IT', 'Attivazione', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace', 'de-DE', 'Aktivierung', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace', 'fr-FR', 'Activation', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace', 'es-ES', 'Activación', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace', 'pt-PT', 'Ativação', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace.tooltip', 'en-GB', 'When the next generation becomes active: an offset after the renewal moment or an exact date. Until then the previous generation keeps working.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace.tooltip', 'en-US', 'When the next generation becomes active: an offset after the renewal moment or an exact date. Until then the previous generation keeps working.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace.tooltip', 'it-IT', 'Quando la generazione successiva diventa attiva: un intervallo dopo il momento del rinnovo o una data esatta. Fino ad allora la generazione precedente continua a funzionare.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace.tooltip', 'de-DE', 'Wann die nächste Generation aktiv wird: ein Versatz nach dem Erneuerungszeitpunkt oder ein genaues Datum. Bis dahin arbeitet die vorherige Generation weiter.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace.tooltip', 'fr-FR', 'Quand la génération suivante devient active : un décalage après le moment du renouvellement ou une date exacte. Jusque-là, la génération précédente continue de fonctionner.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace.tooltip', 'es-ES', 'Cuándo se activa la siguiente generación: un desplazamiento tras el momento de renovación o una fecha exacta. Hasta entonces la generación anterior sigue funcionando.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_grace.tooltip', 'pt-PT', 'Quando a geração seguinte fica ativa: um desfasamento após o momento da renovação ou uma data exata. Até lá, a geração anterior continua a funcionar.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot.tooltip', 'en-GB', 'Which code section advances at each renewal (e.g. the year). Available only when "Renew every" is set.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot.tooltip', 'en-US', 'Which code section advances at each renewal (e.g. the year). Available only when "Renew every" is set.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot.tooltip', 'it-IT', 'Quale sezione del codice avanza a ogni rinnovo (es. l''anno). Disponibile solo se è impostato "Rinnova ogni".', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot.tooltip', 'de-DE', 'Welcher Codeabschnitt bei jeder Erneuerung vorrückt (z. B. das Jahr). Nur verfügbar, wenn "Erneuern alle" gesetzt ist.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot.tooltip', 'fr-FR', 'Quelle section du code avance à chaque renouvellement (ex. l''année). Disponible uniquement si « Renouveler tous les » est défini.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot.tooltip', 'es-ES', 'Qué sección del código avanza en cada renovación (p. ej. el año). Disponible solo si está configurado "Renovar cada".', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot.tooltip', 'pt-PT', 'Que secção do código avança a cada renovação (ex. o ano). Disponível apenas se "Renovar a cada" estiver definido.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez.tooltip', 'en-GB', 'Current value of the code section that renewals advance (e.g. 2026). Updated automatically at each renewal.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez.tooltip', 'en-US', 'Current value of the code section that renewals advance (e.g. 2026). Updated automatically at each renewal.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez.tooltip', 'it-IT', 'Valore attuale della sezione di codice che i rinnovi avanzano (es. 2026). Aggiornato automaticamente a ogni rinnovo.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez.tooltip', 'de-DE', 'Aktueller Wert des Codeabschnitts, den Erneuerungen vorrücken (z. B. 2026). Wird bei jeder Erneuerung automatisch aktualisiert.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez.tooltip', 'fr-FR', 'Valeur actuelle de la section du code que les renouvellements font avancer (ex. 2026). Mise à jour automatiquement à chaque renouvellement.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez.tooltip', 'es-ES', 'Valor actual de la sección del código que las renovaciones avanzan (p. ej. 2026). Actualizado automáticamente en cada renovación.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez.tooltip', 'pt-PT', 'Valor atual da secção do código que as renovações avançam (ex. 2026). Atualizado automaticamente a cada renovação.', 'system', 'system'),
  ('chancellor.entities.sequence.fields.switch_at', 'en-GB', 'Activated On', 'system', 'system'),
  ('chancellor.entities.sequence.fields.switch_at', 'en-US', 'Activated On', 'system', 'system'),
  ('chancellor.entities.sequence.fields.switch_at', 'it-IT', 'Attivato il', 'system', 'system'),
  ('chancellor.entities.sequence.fields.switch_at', 'de-DE', 'Aktiviert am', 'system', 'system'),
  ('chancellor.entities.sequence.fields.switch_at', 'fr-FR', 'Activé le', 'system', 'system'),
  ('chancellor.entities.sequence.fields.switch_at', 'es-ES', 'Activado el', 'system', 'system'),
  ('chancellor.entities.sequence.fields.switch_at', 'pt-PT', 'Ativado em', 'system', 'system'),
  ('chancellor.entities.sequence.version_history.record_deleted', 'en-GB', 'Record deleted', 'system', 'system'),
  ('chancellor.entities.sequence.version_history.record_deleted', 'en-US', 'Record deleted', 'system', 'system'),
  ('chancellor.entities.sequence.version_history.record_deleted', 'it-IT', 'Record eliminato', 'system', 'system'),
  ('chancellor.entities.sequence.version_history.record_deleted', 'de-DE', 'Datensatz gelöscht', 'system', 'system'),
  ('chancellor.entities.sequence.version_history.record_deleted', 'fr-FR', 'Enregistrement supprimé', 'system', 'system'),
  ('chancellor.entities.sequence.version_history.record_deleted', 'es-ES', 'Registro eliminado', 'system', 'system'),
  ('chancellor.entities.sequence.version_history.record_deleted', 'pt-PT', 'Registo eliminado', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM chancellor.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
