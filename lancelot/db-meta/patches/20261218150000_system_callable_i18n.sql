-- SYSTEM-JOB CALLABLE I18N (census-gap block): the api census now carries
-- `api.partition_maintenance`/`api.sequence_revive` and their declared
-- label/description keys render in the operator surfaces (job_triggers
-- list, trigger form pickers). The keys live in the `system` namespace —
-- be-v3's config-home schema — which had no callable seeds at all, so the
-- surfaces fell back to the raw key. Copy consistent with the ai seeds;
-- sequence_revive is authored fresh (no service ever censused it before —
-- the callable was broken fleet-wide). All seven languages.

INSERT INTO system.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'system.callable.partition_maintenance.label', 'en-GB', 'Partition maintenance', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.label', 'en-US', 'Partition maintenance', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.label', 'it-IT', 'Manutenzione partizioni', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.label', 'fr-FR', 'Maintenance des partitions', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.label', 'es-ES', 'Mantenimiento de particiones', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.label', 'de-DE', 'Partitionswartung', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.label', 'pt-PT', 'Manutenção de partições', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.desc', 'en-GB', 'Drops partitions whose retention window has elapsed, on every entity that declares one. Takes no parameters.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.desc', 'en-US', 'Drops partitions whose retention window has elapsed, on every entity that declares one. Takes no parameters.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.desc', 'it-IT', 'Elimina le partizioni la cui finestra di conservazione è scaduta, su ogni entità che ne dichiara una. Non richiede parametri.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.desc', 'fr-FR', 'Supprime les partitions dont la fenêtre de rétention est échue, sur chaque entité qui en déclare une. Sans paramètres.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.desc', 'es-ES', 'Elimina las particiones cuya ventana de retención ha vencido, en cada entidad que la declara. Sin parámetros.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.desc', 'de-DE', 'Löscht Partitionen, deren Aufbewahrungsfenster abgelaufen ist, für jede Entität, die eines deklariert. Keine Parameter.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.partition_maintenance.desc', 'pt-PT', 'Elimina as partições cuja janela de retenção expirou, em cada entidade que a declara. Sem parâmetros.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.label', 'en-GB', 'Sequence revive', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.label', 'en-US', 'Sequence revive', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.label', 'it-IT', 'Rinnovo sequenze', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.label', 'fr-FR', 'Renouvellement des séquences', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.label', 'es-ES', 'Renovación de secuencias', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.label', 'de-DE', 'Sequenz-Erneuerung', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.label', 'pt-PT', 'Renovação de sequências', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.desc', 'en-GB', 'Creates the successor generation of every expired reviving sequence and retires generations past their switch window. Takes no parameters.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.desc', 'en-US', 'Creates the successor generation of every expired reviving sequence and retires generations past their switch window. Takes no parameters.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.desc', 'it-IT', 'Crea la generazione successiva di ogni sequenza rinnovabile scaduta e ritira le generazioni oltre la finestra di commutazione. Non richiede parametri.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.desc', 'fr-FR', 'Crée la génération successeur de chaque séquence renouvelable expirée et retire les générations au-delà de leur fenêtre de bascule. Sans paramètres.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.desc', 'es-ES', 'Crea la generación sucesora de cada secuencia renovable expirada y retira las generaciones más allá de su ventana de conmutación. Sin parámetros.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.desc', 'de-DE', 'Erstellt die Nachfolgegeneration jeder abgelaufenen erneuerbaren Sequenz und zieht Generationen nach Ablauf ihres Wechselfensters zurück. Keine Parameter.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1),
  (uuidv7(), 'system.callable.sequence_revive.desc', 'pt-PT', 'Cria a geração sucessora de cada sequência renovável expirada e retira as gerações além da sua janela de comutação. Sem parâmetros.', now(), 'migration-system-callable-i18n', now(), 'migration-system-callable-i18n', 1)
ON CONFLICT (key, language) DO NOTHING;
