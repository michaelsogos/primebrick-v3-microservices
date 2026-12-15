"""Entity declarations — data, not ceremony. Mirror of the TS py_brick_test
domain/entities: test_item is the example entity (replace on clone);
config_entry is the module configuration surface every service owns.

WriteEntityMeta drives the governed write path (audit columns stamped by
the engine, never by hand); the column inventory mirrors the reference
construction order frozen in the fabric-spec golden transcripts.
"""

from primebrick_dal.executor import WriteColumn, WriteEntityMeta

TEST_ITEM_META = WriteEntityMeta(
    entity_class="TestItemEntity",
    table="test_items",
    schema="py_brick_test",
    columns=[
        WriteColumn("id", "bigint", role="id", key=True),
        WriteColumn("uuid", "uuid", role="uuid"),
        WriteColumn("name", "varchar", unique=True),
        WriteColumn("note", "text"),
        WriteColumn("enabled", "boolean"),
        WriteColumn("created_at", "timestamptz", role="created_at"),
        WriteColumn("created_by", "text", role="created_by"),
        WriteColumn("updated_at", "timestamptz", role="updated_at"),
        WriteColumn("updated_by", "text", role="updated_by"),
        WriteColumn("version", "bigint", role="version"),
        WriteColumn("deleted_at", "timestamptz", role="deleted_at"),
        WriteColumn("deleted_by", "text", role="deleted_by"),
    ],
    domain_order=["name", "note", "enabled"],
)

CONFIG_ENTRY_META = WriteEntityMeta(
    entity_class="ConfigEntryEntity",
    table="config_entries",
    schema="py_brick_test",
    columns=[
        WriteColumn("id", "bigint", role="id", key=True),
        WriteColumn("uuid", "uuid", role="uuid"),
        WriteColumn("key", "varchar", unique=True),
        WriteColumn("value", "text"),
        WriteColumn("type_config", "jsonb"),
        WriteColumn("description", "text"),
        WriteColumn("created_at", "timestamptz", role="created_at"),
        WriteColumn("created_by", "text", role="created_by"),
        WriteColumn("updated_at", "timestamptz", role="updated_at"),
        WriteColumn("updated_by", "text", role="updated_by"),
        WriteColumn("version", "bigint", role="version"),
    ],
    domain_order=["key", "value", "type_config", "description"],
)

ENTITY_REGISTRY = [TEST_ITEM_META, CONFIG_ENTRY_META]
