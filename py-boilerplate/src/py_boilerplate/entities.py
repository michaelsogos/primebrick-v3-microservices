"""Entity declarations — decorated classes, never hand-written inventories.
Mirror of the TS py_boilerplate domain/entities: test_item is the example
entity (replace on clone); config_entry is the module configuration surface
every service owns.

@cached(300_000) on TestItemEntity (W-CACHE.2, user-ratified OPT-IN
2026-12-26) — the canonical living example of the cache decoration for
every python brick author: one line over the class and single-row reads
start depositing in redis (5-minute TTL), writes start evicting, the
key-access door serves cache truth. Entities never marked — test_customers
is the deliberate contrast — pass through untouched: the decoration IS
the whole difference.

ONE declaration feeds every plane — the single-declaration convergence:
the decorated class derives the canonical EntityDecl at class-definition
time (`__entity_decl__`), and that one object drives the read plane (list
composition), the write plane (write_meta_from_decl derives the executor
meta inside make_entity_service), the schema patches and the served meta
merge. The brick never restates the inventory in a second vocabulary —
and never writes the inventory by hand: the declaration IS the class,
exactly like the TS reference decorator chain.

The derived decl mirrors the PHYSICAL schema (db-meta/patches) exactly —
uuid-keyed (no surrogate id), canonical construction order: audit group →
deletable group → key → domain in declaration order.
"""

from uuid import UUID

from primebrick_dal.authoring import Auditable, Deletable, column, entity, key
from primebrick_sdk.cache import cached


@cached(300_000)
@entity("test_items", schema="py_boilerplate")
class TestItemEntity(Auditable, Deletable):
    uuid: UUID = key(pg_type="uuid")
    name: str = column(length=120, nullable=False, unique=True)
    note: str | None = column(nullable=True)
    enabled: bool = column(nullable=False, default_sql="true")
    # FLE demonstration field (W-FLE.3, user-ratified option A 2026-12-23):
    # the canonical living example of a born-secured column for every python
    # brick author — physically absent from the base table, ciphertext-only
    # in test_items_pii, key per-row in py_boilerplate.crypto_keys. Documented
    # divergence from the TS py_boilerplate mirror (which carries no secured
    # field): they converge when the TS template gains its own demonstration.
    secret_note: str | None = column(nullable=True, field_secured=True)
    # FLE query-plane demonstration field (W-FLE.5): the HOT counterpart of
    # secret_note — same ciphertext-at-rest physics, but the RAM query index
    # carries plaintext-equivalent query power in the owner process: filter,
    # sort and search answer over ciphertext. The end-user contrast is the
    # doctrine made tangible: secret_note keeps refusing every query
    # reference typed, secret_code answers them — the declaration is the
    # only difference.
    secret_code: str | None = column(nullable=True, field_secured=True, secured_hot=True)
    # @ReasonOf demonstration binding (W-RSN.1) — the canonical living example
    # of a transition-reason column: it physically carries the WHY of the
    # row's deletion/undeletion, constrained by the companion vocabulary the
    # mandate graph computes per destination state. Mirror of the reference
    # decorator-derived `{field}_reason` column (entity-decorators.ts): one
    # declaration drives the write-path enforcement (evaluate_reason_mandates)
    # and the in-statement stamping (resolve_reason_sets) — auto-nulled when
    # the watched field transitions without a riding reason, so a live row
    # never carries a stale WHY.
    deleted_at_reason: str | None = column(length=100, nullable=True, reason_of="deleted_at")
    # writeMode demonstration fields (W-WMODE.1) — the canonical living example
    # of the write lifecycles for every python brick author.
    # external_ref — write-once: the external identifier is assignable once in
    # the row's lifetime (at create OR later from null); after it holds a value
    # ANY write touching it is refused typed — same-value resend and null-out
    # included, atomically (no sibling field moves). The freeze is absolute by
    # design: no correction path exists through generic writes.
    external_ref: str | None = column(length=120, nullable=True, write_mode="once")
    # pin_code — write-only: physically written, NEVER read back through any
    # generic path — excluded from every write echo and every service
    # list/get projection, audit keeps the bare fact-of-change with values
    # never persisted. The only escape is explicit code-authored leaf reads
    # (e.g. a verification routine) — the declaration IS the disclosure policy.
    pin_code: str | None = column(nullable=True, write_mode="only")
    # @Ref demonstration field (W-REFJOIN) — the canonical living example of a
    # domain reference for every python brick author: the column physically
    # carries the target row's uuid, and every composed read projects
    # `customer_uuid_name` — the target's display template rendered live at
    # read time (a LEFT JOIN projection, never a stored copy): rename the
    # customer and every order shows the new name from the first read.
    # Orphans degrade to the raw uuid text, never a wrong name; a null ref
    # carries a null name. The declaration IS the join.
    customer_uuid: str | None = column(pg_type="uuid", nullable=True, ref_entity="test_customer")
    # @IanaOf demonstration pair (W-IANA) — the canonical living example of
    # the datetime/zone pair atomicity for every python brick author:
    # `starts_at` the instant, `starts_at_tz` its IANA zone partner. The
    # binding lives on the ZONE column (iana_of="starts_at") and derives
    # the served `datetime_iana_toggle` fact on the INSTANT one — the pair
    # travels together or not at all: a wire entity carrying exactly one of
    # the two keys is refused typed (`incomplete_pair`), on create and
    # update alike; both absent, both null, or instant-plus-explicit-null-
    # zone are all coherent — the rule is KEY-PRESENCE, never value truth.
    starts_at: str | None = column(pg_type="timestamptz", nullable=True)
    starts_at_tz: str | None = column(pg_type="text", nullable=True, iana_of="starts_at")
    # @SequenceField demonstration field (W-SEQDER.1) — the canonical living
    # example of a governed auto-numbered business code for every python brick
    # author: the served meta carries format:"sequence" + system_generated +
    # the deterministic bound identity (seq.uuid/seq.name derivati dalla
    # dichiarazione, mai authored — column-constraints.ts:185-194); the write
    # transaction allocates the next number on omission (W-SEQNOW.1 runtime),
    # a raw literal is refused typed — mai stringa libera, solo la direttiva
    # risolta nella transazione. Nullable fisicamente perche' e' il sistema a
    # riempirla: mai required, mai client-supplied (entity-meta.ts:650-661).
    doc_number: str | None = column(length=30, nullable=True, sequence={"pattern": "DOC-{seq:5}", "step": 1, "start": 1})


@entity("test_customers", schema="py_boilerplate")
class TestCustomerEntity(Auditable, Deletable):
    """The ref-display TARGET demonstration (W-REFJOIN) — the entity every
    @Ref demonstration column points at. Its display template
    ("${ragione_sociale} (${codice})" — declared in the served meta, never
    restated in the service) is the composite example: two columns and a
    literal, null tokens rendering empty segments."""

    uuid: UUID = key(pg_type="uuid")
    ragione_sociale: str = column(length=255, nullable=False)
    codice: str | None = column(length=50, nullable=True)


@entity("config_entries", schema="py_boilerplate")
class ConfigEntryEntity(Auditable, Deletable):
    uuid: UUID = key(pg_type="uuid")
    key: str = column(length=100, nullable=False, unique=True)
    value: str | None = column(nullable=True)
    type: str = column(length=50, nullable=False, default_sql="'string'")
    type_config: str | None = column(nullable=True)
    label_key: str | None = column(length=100, nullable=True)
    description_key: str | None = column(length=100, nullable=True)
    reserved: bool = column(nullable=False, default_sql="false")
    group_key: str | None = column(length=100, nullable=True)


# module-level compatibility surface — consumers never rewire: the objects
# ARE the derived decls, one per class, exactly as the converged planes
# expect them.
TEST_ITEM_DECL = TestItemEntity.__entity_decl__
TEST_CUSTOMER_DECL = TestCustomerEntity.__entity_decl__
CONFIG_ENTRY_DECL = ConfigEntryEntity.__entity_decl__
ENTITY_REGISTRY = [TEST_ITEM_DECL, TEST_CUSTOMER_DECL, CONFIG_ENTRY_DECL]
