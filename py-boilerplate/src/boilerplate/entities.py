"""Entity declarations — data, not ceremony. Mirror of the TS boilerplate
domain/entities: test_item is the example entity (replace on clone);
config_entry is the module configuration surface every service owns.

ONE declaration feeds every plane — the single-declaration convergence:
the EntityDecl column inventory drives the read plane (list composition),
the write plane (write_meta_from_decl derives the executor meta inside
make_entity_service), the schema patches and the served meta merge. The
brick never restates the inventory in a second vocabulary.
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
        Column("id", "bigint", key=True, nullable=False, identity=True),
        Column("uuid", "uuid", unique=True, nullable=False),
        Column("name", "varchar", length=255, unique=True, nullable=False),
        Column("note", "text", nullable=True),
        Column("enabled", "boolean", nullable=False, default_sql="true"),
        Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
        Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
        Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
        Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
        Column("version", "bigint", audit=AUDIT_VERSION, nullable=False),
        Column("deleted_at", "timestamptz", deletable=DELETABLE_DELETED_AT, nullable=True),
        Column("deleted_by", "text", deletable=DELETABLE_DELETED_BY, nullable=True),
    ),
    domain_columns=(
        Column("name", "varchar", length=255, unique=True, nullable=False),
        Column("note", "text", nullable=True),
        Column("enabled", "boolean", nullable=False, default_sql="true"),
    ),
)

CONFIG_ENTRY_DECL = EntityDecl(
    entity_class="ConfigEntryEntity",
    table="config_entries",
    schema="boilerplate",
    columns=(
        Column("id", "bigint", key=True, nullable=False, identity=True),
        Column("uuid", "uuid", unique=True, nullable=False),
        Column("key", "varchar", length=255, unique=True, nullable=False),
        Column("value", "text", nullable=True),
        Column("type_config", "jsonb", nullable=True),
        Column("description", "text", nullable=True),
        Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
        Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
        Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
        Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
        Column("version", "bigint", audit=AUDIT_VERSION, nullable=False),
    ),
    domain_columns=(
        Column("key", "varchar", length=255, unique=True, nullable=False),
        Column("value", "text", nullable=True),
        Column("type_config", "jsonb", nullable=True),
        Column("description", "text", nullable=True),
    ),
)

ENTITY_REGISTRY = [TEST_ITEM_DECL, CONFIG_ENTRY_DECL]
