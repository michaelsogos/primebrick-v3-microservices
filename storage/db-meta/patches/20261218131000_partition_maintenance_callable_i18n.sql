-- Primebrick: i18n for the `herald.partition_maintenance` callable — the
-- census label/description shown when this system job appears in the
-- callables surface. The mount armed itself when sender_log gained its
-- @Retention declaration (B2 retention-matrix): enforcement by construction
-- carries the presentation keys with it. Same shape as the ai and herald precedents
-- (20261115120000), desc wording updated to the post-B2 truth: the executor
-- drops expired partitions AND sweeps expired rows.

INSERT INTO storage.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'storage.callable.partition_maintenance.label', 'en-GB', 'Partition maintenance', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.label', 'en-US', 'Partition maintenance', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.label', 'it-IT', 'Manutenzione partizioni', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.label', 'de-DE', 'Partitionswartung', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.label', 'es-ES', 'Mantenimiento de particiones', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.label', 'fr-FR', 'Maintenance des partitions', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.label', 'pt-PT', 'Manutenção de partições', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),

  (uuidv7(), 'storage.callable.partition_maintenance.desc', 'en-GB', 'Expires rows and partitions whose retention window has elapsed, on every entity that declares one. Takes no parameters.', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.desc', 'en-US', 'Expires rows and partitions whose retention window has elapsed, on every entity that declares one. Takes no parameters.', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.desc', 'it-IT', 'Elimina righe e partizioni la cui finestra di conservazione è scaduta, su ogni entità che ne dichiara una. Non richiede parametri.', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.desc', 'de-DE', 'Löscht Zeilen und Partitionen, deren Aufbewahrungsfenster abgelaufen ist, bei jeder Entität, die eines deklariert. Erfordert keine Parameter.', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.desc', 'es-ES', 'Elimina filas y particiones cuya ventana de retención ha vencido, en cada entidad que la declara. No requiere parámetros.', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.desc', 'fr-FR', 'Supprime les lignes et partitions dont la fenêtre de rétention est échue, sur chaque entité qui en déclare une. Ne prend aucun paramètre.', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1),
  (uuidv7(), 'storage.callable.partition_maintenance.desc', 'pt-PT', 'Elimina linhas e partições cuja janela de retenção expirou, em cada entidade que a declara. Não requer parâmetros.', now(), 'migration-partition-callable', now(), 'migration-partition-callable', 1);
