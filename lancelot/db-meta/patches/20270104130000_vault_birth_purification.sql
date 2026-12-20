-- VAULT BIRTH PURIFICATION (arch-vault-kms V2 — decisione B ratificata
-- 2026-12-17: migrazione + purificazione della nascita).
--
-- Il difetto genetico: il seed patch 00000000000008 porta valori secret REALI
-- committati in git — ogni installazione nasceva con chiavi well-known, valide
-- finché l'operatore non ruotava manualmente sia in config sia in Casdoor.
-- Da questa patch la nascita cambia classe:
--   - mfa/notification: generate-pure al boot (vault machinery, mai copy)
--   - oidc/idp: setup-casdoor genera/provisiona per-installazione e scrive
--     via governed path — la migrazione boot li sigilla in custody
--   - shield: conditional-live GATEWAY, copy-if-present required=false
--
-- ORDERING SAFETY (lezione 7c applicata): le patch girano al boot step-0,
-- PRIMA del vault boot — una DELETE incondizionata delle chiavi copy-class
-- ucciderebbe i secret nelle upgrade prima che la migrazione possa copiarli.
-- Per questo la forma è per-classe:
--
-- GENERATE-PURE — delete incondizionata SICURA: la migrazione non copia mai
-- questi valori (materiale fresco generato al boot), quindi cancellarli non
-- perde nulla. Costo già accettato nel design: challenge mfa in-flight (TTL
-- 5min) e invitation link outstanding — identico al costo della migrazione
-- stessa, non un centesimo di più.
DELETE FROM system.config_entries WHERE key IN ('mfa_challenge_signing_secret', 'notification_alert_secret');

-- COPY-CLASS — delete CHIRURGICA per valore: muoiono solo le righe
-- byte-identiche ai seed well-known committati in git. Le installazioni che
-- hanno valori customizzati (setup-casdoor le riscrive sempre per-install)
-- non vengono sfiorate: la migrazione boot le copia in custody e lo sweep
-- completa la morte. Le installazioni mai-rotte che usano ancora i valori
-- pubblici perdono il login fino a re-setup — non è un regression, è la
-- feature di sicurezza: una chiave stampata nel manuale pubblico non merita
-- migrazione, merita morte (runbook: re-run `pnpm setup:casdoor`).
DELETE FROM system.config_entries WHERE key = 'oidc_client_secret' AND value = '078df67214a3ab02b2d710ddd9294c602f21adce200e7213';
DELETE FROM system.config_entries WHERE key = 'idp_client_secret' AND value = 'f6e324a8d4034616ebe17d09c77967992b46aa0c';

-- SHIELD CONDITIONAL-LIVE — il seed porta un placeholder letterale, mai un
-- secret reale: muore la riga-placeholder (non è materiale, è rumore); i
-- valori reali rotati dal secret engine nei deploy GATEWAY non matchano e
-- sopravvivono per la copy migration.
DELETE FROM system.config_entries WHERE key = 'service_client_shield_secret' AND value = '__ROTATED_BY_SECRET_ENGINE__';

-- NOTA PERIMETRO: `service_client_shield_key` (chiave DIVERSA, consumata da
-- proxy-service) è stata scoperta in TIC-TOC come candidata migration non
-- censita — NON toccata qui: fuori perimetro ratificato, ledgerata nel piano
-- per decisione utente. Le header-name keys non sono mai state secret e
-- restano in config per design.
