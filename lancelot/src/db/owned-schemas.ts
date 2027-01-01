/**
 * OWNED_SCHEMAS — the schema domain declaration of lancelot (dal-pg
 * schema-domain guard): schemas[0] is the service-owned primary (patch
 * registry, config_entries); the rest are schemas the service may TOUCH.
 *
 * `vault` is declared since W3.5-D: the MFA enrollment finish deposits the
 * recovery codes into the user's zero-knowledge vault (ratified design —
 * iam-casdoor-retirement P1/W3.5-D). The write is an insert of
 * already-wrapped opaque material through byte-exact ref entities
 * (vault_entry_ref_entity/vault_user_key_ref_entity); domain ownership —
 * migrations, browse/serve surfaces — stays avalon's, and the entities are
 * deliberately absent from ENTITY_REGISTRY so the patch tooling never
 * claims them. The declaration here is the deliberate, reviewed door the
 * schema-domain guard exists to make visible.
 */
export const OWNED_SCHEMAS = ["system", "public", "custom", "vault"] as const;
