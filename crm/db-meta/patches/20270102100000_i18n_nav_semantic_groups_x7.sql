-- Primebrick: CRM recursive nav semantic groups — the authored virtual-group
-- labels are module-owned `crm.*` keys and must be complete in all seven
-- supported languages at birth. Plain INSERTs by design: a conflict means
-- drift and must fail the mandatory patch, never be skipped silently.

INSERT INTO crm.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT v.uuid, v.key, v.language, v.value, v.created_at, v.created_by, v.updated_at, v.updated_by, v.version
FROM (VALUES
  (uuidv7(), 'crm.nav.groups.customer_management', 'en-GB', 'Customer management', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.customer_management', 'en-US', 'Customer management', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.customer_management', 'it-IT', 'Gestione Clienti', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.customer_management', 'fr-FR', 'Gestion des clients', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.customer_management', 'es-ES', 'Gestión de clientes', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.customer_management', 'de-DE', 'Kundenverwaltung', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.customer_management', 'pt-PT', 'Gestão de clientes', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.contact_management', 'en-GB', 'Contact management', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.contact_management', 'en-US', 'Contact management', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.contact_management', 'it-IT', 'Gestione Contatti', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.contact_management', 'fr-FR', 'Gestion des contacts', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.contact_management', 'es-ES', 'Gestión de contactos', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.contact_management', 'de-DE', 'Kontaktverwaltung', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.contact_management', 'pt-PT', 'Gestão de contactos', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.address_management', 'en-GB', 'Address management', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.address_management', 'en-US', 'Address management', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.address_management', 'it-IT', 'Gestione Indirizzi', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.address_management', 'fr-FR', 'Gestion des adresses', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.address_management', 'es-ES', 'Gestión de direcciones', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.address_management', 'de-DE', 'Adressverwaltung', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1),
  (uuidv7(), 'crm.nav.groups.address_management', 'pt-PT', 'Gestão de endereços', now(), 'migration-nav-semantic-groups', now(), 'migration-nav-semantic-groups', 1)
) AS v(uuid, key, language, value, created_at, created_by, updated_at, updated_by, version);
