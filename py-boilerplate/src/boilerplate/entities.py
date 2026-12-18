"""Entity declarations — data, not ceremony. Mirror of the TS boilerplate
domain/entities: test_item is the example entity (replace on clone);
config_entry is the module configuration surface every service owns.

ONE declaration feeds every plane — the single-declaration convergence:
the EntityDecl column inventory drives the read plane (list composition),
the write plane (write_meta_from_decl derives the executor meta inside
make_entity_service), the schema patches and the served meta merge. The
brick never restates the inventory in a second vocabulary.

The inventory mirrors the PHYSICAL schema (db-meta/patches) exactly —
uuid-keyed (no surrogate id), canonical construction order: audit group →
deletable group → key → domain in declaration order.
"""

from primebrick_dal.entity import (
    AUDIT_CREATED_AT,
    AUDIT_CREATED_BY,
    AUDIT_UPDATED_AT,
    AUDIT_UPDATED_BY,
    AUDIT_VERSION,
    DELETABLE_DELETED_AT,
    DELETABLE_DELETED_BY,
    Column,
    EntityDecl,
)

TEST_ITEM_DECL = EntityDecl(
    entity_class="TestItemEntity",
    table="test_items",
    schema="boilerplate",
    columns=(
        Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
        Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
        Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
        Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
        Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
        Column("deleted_at", "timestamptz", deletable=DELETABLE_DELETED_AT, nullable=True),
        Column("deleted_by", "text", deletable=DELETABLE_DELETED_BY, nullable=True),
        Column("uuid", "uuid", key=True, nullable=False),
        Column("name", "varchar", length=120, unique=True, nullable=False),
        Column("note", "text", nullable=True),
        Column("enabled", "boolean", nullable=False, default_sql="true"),
    ),
    domain_columns=(
        Column("name", "varchar", length=120, unique=True, nullable=False),
        Column("note", "text", nullable=True),
        Column("enabled", "boolean", nullable=False, default_sql="true"),
    ),
)

CONFIG_ENTRY_DECL = EntityDecl(
    entity_class="ConfigEntryEntity",
    table="config_entries",
    schema="boilerplate",
    columns=(
        Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
        Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
        Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
        Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
        Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
        Column("deleted_at", "timestamptz", deletable=DELETABLE_DELETED_AT, nullable=True),
        Column("deleted_by", "text", deletable=DELETABLE_DELETED_BY, nullable=True),
        Column("uuid", "uuid", key=True, nullable=False),
        Column("key", "varchar", length=100, unique=True, nullable=False),
        Column("value", "text", nullable=True),
        Column("type", "varchar", length=50, nullable=False, default_sql="'string'"),
        Column("type_config", "text", nullable=True),
        Column("label_key", "varchar", length=100, nullable=True),
        Column("description_key", "varchar", length=100, nullable=True),
        Column("reserved", "boolean", nullable=False, default_sql="false"),
        Column("group_key", "varchar", length=100, nullable=True),
    ),
    domain_columns=(
        Column("key", "varchar", length=100, unique=True, nullable=False),
        Column("value", "text", nullable=True),
        Column("type", "varchar", length=50, nullable=False, default_sql="'string'"),
        Column("type_config", "text", nullable=True),
        Column("label_key", "varchar", length=100, nullable=True),
        Column("description_key", "varchar", length=100, nullable=True),
        Column("reserved", "boolean", nullable=False, default_sql="false"),
        Column("group_key", "varchar", length=100, nullable=True),
    ),
)

ENTITY_REGISTRY = [TEST_ITEM_DECL, CONFIG_ENTRY_DECL]
