"""W-REFJOIN spec — the ref-display-joins end-user contract, measured before
the implementation exists (RED). The end-user is the brick author: declares
a column pointing at another entity (`ref_entity` — the @Ref fact) and the
TARGET entity's display template; every composed read (list/get) projects
`<col>_name` — the human-readable label of the pointed row — rendered off
the target's OWN template, with honest degradation everywhere resolution
is impossible.

The contract measured (reference semantics — entity-registry.ts,
entity-service.ts:1017-1088 refDisplayJoinsFor + per-request joinsFor,
query-builder.ts:195-211 COALESCE projection, display-template.ts rendering
— frozen in golden/ref-display-joins/vectors.json, 7 oracle cases):

 1. COMPOSITE TEMPLATE RENDERED (list) — "${ragione_sociale} (${codice})"
    interpolates the TARGET's columns: the referrer row carries
    customer_uuid_name = "Rossi SRL (C-100)".
 2. COMPOSITE TEMPLATE RENDERED (get) — same projection on the single read.
 3. NULL REF → NULL NAME — a null customer_uuid carries a null name,
    never the string "None", never an empty template render.
 4. ORPHAN REF → RAW UUID FALLBACK — a uuid pointing nowhere renders the
    raw uuid text as its own name, never a wrong name, never an error.
 5. PARTIAL NULL TOKEN → EMPTY SEGMENT — codice NULL inside a composite
    template renders "Bianchi SPA ()": the null token is the empty string,
    the expression is NULL only when EVERY token is NULL.
 6. UNREGISTERED TARGET → NO JOIN, NO KEY — a ref whose target never
    registered (ghost) carries NO `<col>_name` key AT ALL in the row —
    the wire degrades to the bare uuid, structurally.
 7. MULTI-REF — two refs on the same row resolve independently off their
    own targets.
 8. SINGLE-TOKEN TEMPLATE — "${label}" renders the bare value; when the
    target column itself is the whole template, a joined row still renders
    its label verbatim.
 9. TEMPLATE VALIDATION AT CONSTRUCTION — a display template referencing a
    column the target does not carry is a typed ValidationError when the
    TARGET service is constructed — never a runtime 42703 surprise later.
10. PER-REQUEST RESOLUTION — the registry is read at READ time, never
    frozen at the referrer's construction: a target registered after the
    referrer service exists still joins from the first read after.
11. SECURED TEMPLATE COMPOSES APP-SIDE (piece 5) — a template referencing
    an encrypted (field_secured) target column can never SQL-render
    ciphertext: the name composes in memory after the decrypt edge, and
    the wire carries plaintext exactly like the SQL path.
12. PHYSICAL TRUTH — the `<col>_name` projection is a READ-TIME rendering:
    the physical row carries the bare uuid columns and nothing else.
13. SORT ON REF KEY ORDERS ON THE NAME — sort_key=customer_uuid orders by
    the projected display surface the user sees, never the raw uuid bytes.

Every physical assertion reads raw SQL outside the service path.
"""

import unittest
from uuid import UUID

import py_boilerplate.dal as brick_dal

FIXTURE_DDL = """
CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_customers (
  uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text,
  version bigint NOT NULL DEFAULT 1,
  ragione_sociale varchar(255) NOT NULL,
  codice varchar(50)
);
CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_carriers (
  uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text,
  version bigint NOT NULL DEFAULT 1,
  label varchar(255) NOT NULL
);
CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_orders (
  uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by text,
  version bigint NOT NULL DEFAULT 1,
  note varchar(255) NOT NULL,
  customer_uuid uuid,
  carrier_uuid uuid,
  ghost_uuid uuid
);
"""

FIXTURE_DROP = """
DROP TABLE IF EXISTS py_boilerplate.rdjoin_orders;
DROP TABLE IF EXISTS py_boilerplate.rdjoin_carriers;
DROP TABLE IF EXISTS py_boilerplate.rdjoin_customers;
"""

CUST_UUID = "00000000-0000-6000-8000-0000000000aa"
CUST_NULLCOD_UUID = "00000000-0000-6000-8000-0000000000bb"
CARRIER_UUID = "00000000-0000-6000-8000-0000000000cc"
ORDER_UUID = "00000000-0000-6000-8000-0000000000dd"
ORPHAN_UUID = "00000000-0000-6000-8000-0000000000ee"
GHOST_UUID = "00000000-0000-6000-8000-0000000000ff"


def _declare_entities():
    from primebrick_dal.authoring import Auditable, column, entity, key

    @entity("rdjoin_customers", schema="py_boilerplate")
    class RdjoinCustomerEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        ragione_sociale: str = column(length=255, nullable=False)
        codice: str | None = column(length=50, nullable=True)

    @entity("rdjoin_carriers", schema="py_boilerplate")
    class RdjoinCarrierEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        label: str = column(length=255, nullable=False)

    @entity("rdjoin_orders", schema="py_boilerplate")
    class RdjoinOrderEntity(Auditable):
        uuid: UUID = key(pg_type="uuid")
        note: str = column(length=255, nullable=False)
        customer_uuid: str | None = column(pg_type="uuid", nullable=True, ref_entity="rdjoin_customer")
        carrier_uuid: str | None = column(pg_type="uuid", nullable=True, ref_entity="rdjoin_carrier")
        ghost_uuid: str | None = column(pg_type="uuid", nullable=True, ref_entity="rdjoin_ghost")

    return (
        RdjoinCustomerEntity.__entity_decl__,
        RdjoinCarrierEntity.__entity_decl__,
        RdjoinOrderEntity.__entity_decl__,
    )


def _meta(entity_name, display_field, columns):
    return {
        "entity": entity_name,
        "translation_key": entity_name,
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": display_field,
        "columns": columns,
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]},
    }


def _order_meta():
    return _meta("rdjoin_order", "note", [
        {"key": "note", "label_key": "fixture.entities.rdjoin_order.fields.note", "type": "text", "order": 10},
        {"key": "customer_uuid", "label_key": "fixture.entities.rdjoin_order.fields.customer_uuid", "type": "ref", "order": 20, "nullable": True},
        {"key": "carrier_uuid", "label_key": "fixture.entities.rdjoin_order.fields.carrier_uuid", "type": "ref", "order": 30, "nullable": True},
    ])


def _service(decl, meta, conn, display=None):
    from primebrick_dal.entity_service import make_entity_service

    kwargs = {}
    if display is not None:
        kwargs["display"] = display
    return make_entity_service(conn, entity=decl, meta=meta, actor=lambda: "spec-actor", **kwargs)


class TestRefDisplayJoins(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        brick_dal.init_dal()
        cls.conn = brick_dal.dal_pool().raw
        cls.conn.execute(FIXTURE_DDL)
        cls.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_customers (uuid, ragione_sociale, codice, created_by, updated_by) "
            f"VALUES ('{CUST_UUID}', 'Rossi SRL', 'C-100', 'fixture-seed', 'fixture-seed') "
            "ON CONFLICT (uuid) DO NOTHING"
        )
        cls.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_customers (uuid, ragione_sociale, codice, created_by, updated_by) "
            f"VALUES ('{CUST_NULLCOD_UUID}', 'Bianchi SPA', NULL, 'fixture-seed', 'fixture-seed') "
            "ON CONFLICT (uuid) DO NOTHING"
        )
        cls.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_carriers (uuid, label, created_by, updated_by) "
            f"VALUES ('{CARRIER_UUID}', 'Corriere Espresso', 'fixture-seed', 'fixture-seed') "
            "ON CONFLICT (uuid) DO NOTHING"
        )
        cls.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_orders (uuid, note, customer_uuid, carrier_uuid, ghost_uuid, created_by, updated_by) "
            f"VALUES ('{ORDER_UUID}', 'the-order', '{CUST_UUID}', NULL, '{GHOST_UUID}', 'fixture-seed', 'fixture-seed') "
            "ON CONFLICT (uuid) DO NOTHING"
        )
        cls.cust_decl, cls.carr_decl, cls.ord_decl = _declare_entities()
        # registration order mirrors the reference fixture: targets first
        # (composite on customer, single-token on carrier), referrer after —
        # exactly how a brick boots its services. The ghost target is never
        # built anywhere: its degradation is structural.
        cls.cust_svc = _service(
            cls.cust_decl, _meta("rdjoin_customer", "ragione_sociale", []),
            cls.conn, display="${ragione_sociale} (${codice})",
        )
        cls.carr_svc = _service(
            cls.carr_decl, _meta("rdjoin_carrier", "label", []),
            cls.conn, display="${label}",
        )
        cls.ord_svc = _service(cls.ord_decl, _order_meta(), cls.conn)

    @classmethod
    def tearDownClass(cls):
        try:
            cls.conn.execute(FIXTURE_DROP)
        except Exception:
            pass

    def _insert_order(self, uuid, note, customer=None, carrier=None, ghost=None):
        self.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_orders (uuid, note, customer_uuid, carrier_uuid, ghost_uuid, created_by, updated_by) "
            "VALUES (%s, %s, %s, %s, %s, 'fixture-seed', 'fixture-seed') ON CONFLICT (uuid) DO NOTHING",
            (uuid, note, customer, carrier, ghost),
        )

    def _row_by_note(self, rows, note):
        for r in rows:
            if r.get("note") == note:
                return r
        return None

    def test_01_composite_template_rendered_list(self):
        rows = self.ord_svc.list({"sort_key": "note", "sort_dir": "asc"})["rows"]
        row = self._row_by_note(rows, "the-order")
        self.assertIsNotNone(row, "seeded order must be listed")
        self.assertEqual(row.get("customer_uuid_name"), "Rossi SRL (C-100)")

    def test_02_composite_template_rendered_get(self):
        row = self.ord_svc.get(ORDER_UUID)
        self.assertEqual(row.get("customer_uuid_name"), "Rossi SRL (C-100)")

    def test_03_null_ref_name_null(self):
        row = self.ord_svc.get(ORDER_UUID)
        self.assertIsNone(row.get("carrier_uuid"), "arrangement: carrier is null")
        self.assertIn("carrier_uuid_name", row, "a REGISTERED target projects the key even when null")
        self.assertIsNone(row.get("carrier_uuid_name"))

    def test_04_orphan_ref_raw_uuid_fallback(self):
        self._insert_order(ORPHAN_UUID, "orphan-order", customer=ORPHAN_UUID)
        row = self.ord_svc.get(ORPHAN_UUID)
        self.assertEqual(row.get("customer_uuid_name"), ORPHAN_UUID,
                         "orphan renders the raw uuid text — never a wrong name, never an error")

    def test_05_partial_null_token_empty_segment(self):
        self._insert_order("00000000-0000-6000-8000-000000000011", "nullcod-order", customer=CUST_NULLCOD_UUID)
        row = self.ord_svc.get("00000000-0000-6000-8000-000000000011")
        self.assertEqual(row.get("customer_uuid_name"), "Bianchi SPA ()",
                         "null token renders as the empty segment inside the composite")

    def test_06_unregistered_target_no_key_at_all(self):
        row = self.ord_svc.get(ORDER_UUID)
        self.assertEqual(row.get("ghost_uuid"), GHOST_UUID)
        self.assertNotIn("ghost_uuid_name", row,
                         "the unregistered target degrades structurally — no join, no key, the bare uuid is all the wire carries")

    def test_07_multi_ref_two_targets(self):
        self._insert_order("00000000-0000-6000-8000-000000000012", "multi-order", customer=CUST_UUID, carrier=CARRIER_UUID)
        row = self.ord_svc.get("00000000-0000-6000-8000-000000000012")
        self.assertEqual(row.get("customer_uuid_name"), "Rossi SRL (C-100)")
        self.assertEqual(row.get("carrier_uuid_name"), "Corriere Espresso")

    def test_08_single_token_template_verbatim(self):
        self._insert_order("00000000-0000-6000-8000-000000000013", "carrier-order", carrier=CARRIER_UUID)
        row = self.ord_svc.get("00000000-0000-6000-8000-000000000013")
        self.assertEqual(row.get("carrier_uuid_name"), "Corriere Espresso",
                         "the single-token template renders the bare column value")

    def test_09_invalid_template_token_fails_at_construction(self):
        from primebrick_dal.errors import ValidationError as DalValidationError
        with self.assertRaises(DalValidationError, msg="an unknown ${key} must fail typed at target construction"):
            _service(self.cust_decl, _meta("rdjoin_customer_bad", "ragione_sociale", []), self.conn,
                     display="${ragione_sociale} (${nonexistent_column})")

    def test_10_per_request_resolution(self):
        # a referrer constructed BEFORE its target registers still resolves
        # from the first read after registration — the registry is consulted
        # per request, never frozen at construction.
        from primebrick_dal.authoring import Auditable, column, entity, key

        @entity("rdjoin_late_customers", schema="py_boilerplate")
        class RdjoinLateCustomerEntity(Auditable):
            uuid: UUID = key(pg_type="uuid")
            ragione_sociale: str = column(length=255, nullable=False)

        @entity("rdjoin_late_orders", schema="py_boilerplate")
        class RdjoinLateOrderEntity(Auditable):
            uuid: UUID = key(pg_type="uuid")
            note: str = column(length=255, nullable=False)
            customer_uuid: str | None = column(pg_type="uuid", nullable=True, ref_entity="rdjoin_late_customer")

        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_late_customers ("
            "uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),"
            "created_by text, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_by text,"
            "version bigint NOT NULL DEFAULT 1, ragione_sociale varchar(255) NOT NULL)"
        )
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_late_orders ("
            "uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),"
            "created_by text, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_by text,"
            "version bigint NOT NULL DEFAULT 1, note varchar(255) NOT NULL, customer_uuid uuid)"
        )
        self.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_late_customers (uuid, ragione_sociale, created_by, updated_by) "
            "VALUES ('00000000-0000-6000-8000-000000000021', 'Late SRL', 'fixture-seed', 'fixture-seed') ON CONFLICT (uuid) DO NOTHING"
        )
        self.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_late_orders (uuid, note, customer_uuid, created_by, updated_by) "
            "VALUES ('00000000-0000-6000-8000-000000000022', 'late-order', '00000000-0000-6000-8000-000000000021', 'fixture-seed', 'fixture-seed') "
            "ON CONFLICT (uuid) DO NOTHING"
        )
        late_order_svc = _service(
            RdjoinLateOrderEntity.__entity_decl__,
            _meta("rdjoin_late_order", "note", [{"key": "note", "label_key": "x", "type": "text", "order": 10}]),
            self.conn,
        )
        # the target registers AFTER the referrer exists
        _service(
            RdjoinLateCustomerEntity.__entity_decl__,
            _meta("rdjoin_late_customer", "ragione_sociale", []),
            self.conn, display="${ragione_sociale}",
        )
        row = late_order_svc.get("00000000-0000-6000-8000-000000000022")
        self.assertEqual(row.get("customer_uuid_name"), "Late SRL",
                         "per-request resolution: late registration still joins")

    def test_12_physical_truth_bare_columns(self):
        cur = self.conn.execute(
            "SELECT * FROM py_boilerplate.rdjoin_orders WHERE uuid = %s", (ORDER_UUID,)
        )
        cols = [d.name if hasattr(d, "name") else d[0] for d in cur.description]
        row = dict(zip(cols, cur.fetchone()))
        self.assertEqual(str(row["customer_uuid"]), CUST_UUID)
        self.assertNotIn("customer_uuid_name", row, "the name is a read-time projection — never physical")

    def test_13_sort_on_ref_key_orders_on_name(self):
        # "Bianchi SPA ()" sorts before "Rossi SRL (C-100)" ascending — if the
        # sort ran on uuid bytes the order would depend on the fixed uuids
        # instead (aa < bb, the exact opposite arrangement).
        self._insert_order("00000000-0000-6000-8000-000000000014", "sort-b", customer=CUST_UUID)
        self._insert_order("00000000-0000-6000-8000-000000000015", "sort-a", customer=CUST_NULLCOD_UUID)
        rows = self.ord_svc.list({"sort_key": "customer_uuid", "sort_dir": "asc"})["rows"]
        pair = [r for r in rows if r.get("note") in ("sort-a", "sort-b")]
        self.assertEqual(len(pair), 2)
        self.assertEqual(pair[0]["note"], "sort-a",
                         "ascending order on the ref key follows the DISPLAYED name (Bianchi < Rossi), not uuid bytes")


# secured-template composition (piece 5) lives in its own class — it needs
# the FLE custody bootstrap, heavier than the plain fixture.
class TestRefDisplaySecuredTemplate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        brick_dal.init_dal()
        cls.conn = brick_dal.dal_pool().raw
        # REAL mesh rendezvous (same bootstrap as the FLE query-plane spec):
        # redis is reachable infra in the dev network — the spec shares the
        # live mesh material so every ciphertext opens through the real
        # custody path, never a simulated key.
        import asyncio
        try:
            from primebrick_sdk.redis_client import create_redis_client
            asyncio.run(create_redis_client("redis://redis:6379"))
        except Exception:
            pass  # a failed connect leaves the mesh fail-closed — the test reports it honestly
        asyncio.run(brick_dal.sync_boilerplate_mesh())

    def test_11_secured_template_composes_app_side(self):
        # target carries its display column encrypted: the join can never
        # SQL-render ciphertext — the name must compose in memory after the
        # decrypt edge, byte-identical on the wire to the plaintext path.
        from primebrick_dal.authoring import Auditable, column, entity, key

        @entity("rdjoin_sec_victims", schema="py_boilerplate")
        class RdjoinSecVictimEntity(Auditable):
            uuid: UUID = key(pg_type="uuid")
            public_code: str = column(length=50, nullable=False)
            secret_label: str | None = column(nullable=True, field_secured=True)

        @entity("rdjoin_sec_orders", schema="py_boilerplate")
        class RdjoinSecOrderEntity(Auditable):
            uuid: UUID = key(pg_type="uuid")
            note: str = column(length=255, nullable=False)
            victim_uuid: str | None = column(pg_type="uuid", nullable=True, ref_entity="rdjoin_sec_victim")

        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_sec_victims ("
            "uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),"
            "created_by text, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_by text,"
            "version bigint NOT NULL DEFAULT 1, public_code varchar(50) NOT NULL, anonymized_at timestamptz)"
        )
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_sec_victims_pii ("
            "entity_uuid uuid NOT NULL PRIMARY KEY, secret_label text)"
        )
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS py_boilerplate.rdjoin_sec_orders ("
            "uuid uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),"
            "created_by text, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_by text,"
            "version bigint NOT NULL DEFAULT 1, note varchar(255) NOT NULL, victim_uuid uuid)"
        )
        victim_decl = RdjoinSecVictimEntity.__entity_decl__
        order_decl = RdjoinSecOrderEntity.__entity_decl__
        custody = brick_dal.mesh_custody()
        from primebrick_dal.entity_service import make_entity_service
        _service(
            victim_decl, _meta("rdjoin_sec_victim", "public_code", []), self.conn,
            display="${public_code} — ${secret_label}",
        )
        # seed the victim THROUGH the write path so the ciphertext is real
        writer = make_entity_service(
            self.conn, entity=victim_decl, meta=_meta("rdjoin_sec_victim", "public_code", []),
            actor=lambda: "spec-actor", fle_custody=custody,
        )
        written = writer.create({"public_code": "V-1", "secret_label": "etichetta-segreta"})
        victim_uuid = written["uuid"] if isinstance(written, dict) and "uuid" in written else written.get("entity", {}).get("uuid")
        self.conn.execute(
            "INSERT INTO py_boilerplate.rdjoin_sec_orders (uuid, note, victim_uuid, created_by, updated_by) "
            "VALUES ('00000000-0000-6000-8000-000000000031', 'sec-order', %s, 'fixture-seed', 'fixture-seed') "
            "ON CONFLICT (uuid) DO NOTHING",
            (victim_uuid,),
        )
        order_svc = make_entity_service(
            self.conn, entity=order_decl,
            meta=_meta("rdjoin_sec_order", "note", [{"key": "note", "label_key": "x", "type": "text", "order": 10}]),
            actor=lambda: "spec-actor", fle_custody=custody,
        )
        row = order_svc.get("00000000-0000-6000-8000-000000000031")
        self.assertEqual(row.get("victim_uuid_name"), "V-1 — etichetta-segreta",
                         "the secured token composes decrypted in memory — the wire never sees ciphertext")


if __name__ == "__main__":
    unittest.main()
