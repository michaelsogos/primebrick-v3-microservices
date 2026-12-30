"""W-CACHE.1 end-user spec — the cache-runtime machinery as the python brick
author consumes it. Mirror of the oracle surface
(golden/cache-runtime/vectors.json, 8 cases) at the level the brick owns:
the `with_cache` wrapper around a real Repository on live PG + live Redis.

The end-user truths encoded here (specs/w85-cache-runtime.spec.ts:1-80):

  1. a @cached entity read populates the cache — after the first read the
     key `dal:<table>:<uuid>` exists carrying {data, etag};
  2. a hit serves the CACHED truth within TTL — an out-of-band write is
     invisible to readers, and the round trip degrades types (datetimes
     arrive as ISO strings on hits);
  3. non-cached entities pass through — no key ever materializes;
  4. a write invalidates the whole entity prefix; add never invalidates;
  5. cache-down never corrupts the truth: reads fall through to the DB,
     writes succeed — the warns channel carries the exact failure lines;
  6. a guarded-write conflict evicts the key — staleness self-heals.

Runs inside the brick container (never host python): PG is the brick's own,
Redis is the brick-network instance on logical db 9 (the fixture-reserved
index — db 0 belongs to the dev fabric).
"""

import json
import unittest
import uuid as uuid_mod
from datetime import datetime

import py_boilerplate.dal as brick_dal

REDIS_URL = "redis://redis:6379/9"
DEAD_REDIS_URL = "redis://redis:6399/9"
FIXTURE_SCHEMA = "py_boilerplate"

ITEM_UUID = "00000000-0000-7000-8000-0000000000aa"

FIXTURE_DDL = f"""
CREATE TABLE IF NOT EXISTS {FIXTURE_SCHEMA}.cache_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL DEFAULT uuidv7(),
  name varchar(255) NOT NULL,
  big_val bigint,
  created_at timestamptz DEFAULT now() NOT NULL,
  created_by text DEFAULT 'system' NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  updated_by text DEFAULT 'system' NOT NULL,
  version int4 DEFAULT 1 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS cache_items_uuid_idx ON {FIXTURE_SCHEMA}.cache_items (uuid);
CREATE TABLE IF NOT EXISTS {FIXTURE_SCHEMA}.plain_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL DEFAULT uuidv7(),
  name varchar(255) NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  created_by text DEFAULT 'system' NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  updated_by text DEFAULT 'system' NOT NULL,
  version int4 DEFAULT 1 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS plain_items_uuid_idx ON {FIXTURE_SCHEMA}.plain_items (uuid);
"""


def _fixture_entities():
    from primebrick_dal.authoring import Auditable, column, entity, key
    from primebrick_sdk.cache import cached

    @cached(300_000)
    @entity("cache_items", schema=FIXTURE_SCHEMA)
    class CacheItemEntity(Auditable):
        id: int = key(pg_type="bigint")
        uuid: str = column(pg_type="uuid", unique=True)
        name: str = column(length=255, nullable=False)
        big_val: int | None = column(pg_type="bigint", nullable=True)

    @entity("plain_items", schema=FIXTURE_SCHEMA)
    class PlainItemEntity(Auditable):
        id: int = key(pg_type="bigint")
        uuid: str = column(pg_type="uuid", unique=True)
        name: str = column(length=255, nullable=False)

    return CacheItemEntity, PlainItemEntity


class WarnLogger:
    def __init__(self):
        self.warns = []

    def warn(self, message, *args):
        self.warns.append(str(message))

    def info(self, *args):
        pass

    def done(self, *args):
        pass


class CacheFixture(unittest.TestCase):
    """Shared fixture plumbing — schema, redis db-9 flush, cached repository
    over the real executor. Each test resets both stores."""

    @classmethod
    def setUpClass(cls):
        brick_dal.init_dal()
        cls.conn = brick_dal.dal_pool().raw
        cls.conn.execute(FIXTURE_DDL)
        cls.CacheItemEntity, cls.PlainItemEntity = _fixture_entities()

    def setUp(self):
        import redis as redis_lib

        self.redis = redis_lib.Redis.from_url(REDIS_URL, socket_connect_timeout=2, decode_responses=True)
        self.redis.flushdb()
        cur = self.conn.execute(
            f"TRUNCATE {FIXTURE_SCHEMA}.cache_items, {FIXTURE_SCHEMA}.plain_items RESTART IDENTITY"
        )
        self.conn.execute(
            f"INSERT INTO {FIXTURE_SCHEMA}.cache_items (uuid, name, big_val) "
            f"VALUES ('{ITEM_UUID}', 'cached-original', 9007199254740993)"
        )

    def tearDown(self):
        self.redis.flushdb()
        self.redis.close()

    def _redis(self):
        return self.redis

    def make_repo(self, dead=False):
        """The real production wiring — with_cache around a Repository."""
        import redis as redis_lib
        from primebrick_dal.repository import Repository
        from primebrick_sdk.cache import RedisCachePort, with_cache

        if dead:
            client = redis_lib.Redis.from_url(
                DEAD_REDIS_URL, socket_connect_timeout=1, socket_timeout=1, decode_responses=True
            )
        else:
            client = self.redis
        port = RedisCachePort(client)
        self.logger = WarnLogger()
        repo = Repository(self.conn)
        return with_cache(repo, port, self.logger)

    def keys(self):
        return sorted(k for k in self.redis.keys("dal:*"))


class TestCacheDecoratorFacts(unittest.TestCase):
    def test_01_cached_fact_and_ttl(self):
        from primebrick_sdk.cache import get_entity_cache_ttl, is_entity_cached

        CacheItemEntity, PlainItemEntity = _fixture_entities()
        self.assertTrue(is_entity_cached(CacheItemEntity))
        self.assertEqual(get_entity_cache_ttl(CacheItemEntity), 300_000)
        self.assertFalse(is_entity_cached(PlainItemEntity))

    def test_02_ttl_zero_or_negative_refused(self):
        from primebrick_dal.authoring import Auditable, entity, key
        from primebrick_sdk.cache import cached

        for bad in (0, -5):
            with self.assertRaises((TypeError, ValueError)):

                @cached(bad)
                @entity("cache_items", schema=FIXTURE_SCHEMA)
                class BadTtl(Auditable):
                    id: int = key(pg_type="bigint")

    def test_03_key_builder_byte_exact(self):
        from primebrick_sdk.cache import CacheKeyBuilder

        CacheItemEntity, _ = _fixture_entities()
        self.assertEqual(CacheKeyBuilder.for_entity(CacheItemEntity), "dal:cache_items:")
        row = {"uuid": ITEM_UUID}
        self.assertEqual(CacheKeyBuilder.for_row_from_meta(CacheItemEntity, row), f"dal:cache_items:{ITEM_UUID}")
        # non-entity-shaped row (aggregate) → None, never a throw
        self.assertIsNone(CacheKeyBuilder.for_row_from_meta(CacheItemEntity, {"count": 3}))

    def test_04_etag_shape(self):
        import re

        from primebrick_sdk.cache import compute_etag

        etag = compute_etag({"a": 1})
        self.assertTrue(re.fullmatch(r'"[0-9a-f]{16}"', etag), f"etag shape drift: {etag}")


class TestCacheReadPath(CacheFixture):
    def test_05_miss_populates_cache(self):
        repo = self.make_repo()
        row = repo.find_by_uuid(self.CacheItemEntity, ITEM_UUID)
        self.assertEqual(row["name"], "cached-original")
        keys = self.keys()
        self.assertEqual(keys, [f"dal:cache_items:{ITEM_UUID}"])
        raw = self.redis.get(keys[0])
        entry = json.loads(raw)
        self.assertIn("data", entry)
        self.assertIn("etag", entry)
        self.assertEqual(entry["data"]["name"], "cached-original")

    def test_06_hit_serves_cached_truth_and_degrades_types(self):
        repo = self.make_repo()
        first = repo.find_by_uuid(self.CacheItemEntity, ITEM_UUID)
        self.assertIsInstance(first["created_at"], datetime)
        # out-of-band mutation — bypasses every invalidation path
        self.conn.execute(
            f"UPDATE {FIXTURE_SCHEMA}.cache_items SET name = 'MUTATED-OUT-OF-BAND' WHERE uuid = '{ITEM_UUID}'"
        )
        second = repo.find_by_uuid(self.CacheItemEntity, ITEM_UUID)
        self.assertEqual(second["name"], "cached-original")
        # degradation contract: datetimes arrive as ISO strings on hits
        self.assertIsInstance(second["created_at"], str)

    def test_07_non_cached_entity_passes_through(self):
        self.conn.execute(
            f"INSERT INTO {FIXTURE_SCHEMA}.plain_items (uuid, name) VALUES ('{ITEM_UUID}', 'plain-one')"
        )
        repo = self.make_repo()
        row = repo.find_by_uuid(self.PlainItemEntity, ITEM_UUID)
        self.assertEqual(row["name"], "plain-one")
        self.assertEqual(self.keys(), [])


class TestCacheWriteInvalidation(CacheFixture):
    def test_08_update_invalidates_prefix(self):
        repo = self.make_repo()
        repo.find_by_uuid(self.CacheItemEntity, ITEM_UUID)
        self.assertEqual(len(self.keys()), 1)
        repo.update(
            self.CacheItemEntity,
            {"uuid": ITEM_UUID, "version": 1, "name": "edited-through-wrapper"},
            actor="fixture-actor",
        )
        self.assertEqual(self.keys(), [])

    def test_09_add_never_invalidates(self):
        repo = self.make_repo()
        repo.find_by_uuid(self.CacheItemEntity, ITEM_UUID)
        self.assertEqual(len(self.keys()), 1)
        repo.add(
            self.CacheItemEntity,
            {"name": "brand-new-row"},
            actor="fixture-actor",
        )
        self.assertEqual(len(self.keys()), 1)


class TestCacheDownTolerance(CacheFixture):
    def test_10_cache_down_read_falls_through(self):
        repo = self.make_repo(dead=True)
        row = repo.find_by_uuid(self.CacheItemEntity, ITEM_UUID)
        self.assertEqual(row["name"], "cached-original")
        get_warns = [w for w in self.logger.warns if w.startswith("[cache] get failed for CacheItemEntity uuid=")]
        set_warns = [w for w in self.logger.warns if w.startswith("[cache] set failed for CacheItemEntity:")]
        self.assertEqual(len(get_warns), 1, f"warns={self.logger.warns}")
        self.assertEqual(len(set_warns), 1, f"warns={self.logger.warns}")
        self.assertEqual(self.keys(), [])

    def test_11_cache_down_write_succeeds(self):
        repo = self.make_repo(dead=True)
        row = repo.update(
            self.CacheItemEntity,
            {"uuid": ITEM_UUID, "version": 1, "name": "written-despite-dead-cache"},
            actor="fixture-actor",
        )
        self.assertEqual(row["name"], "written-despite-dead-cache")
        inv = [w for w in self.logger.warns if w.startswith("[cache] invalidate failed for CacheItemEntity:")]
        self.assertEqual(len(inv), 1, f"warns={self.logger.warns}")


class TestConflictEviction(CacheFixture):
    def test_12_guarded_write_conflict_evicts_key(self):
        repo = self.make_repo()
        repo.find_by_uuid(self.CacheItemEntity, ITEM_UUID)
        self.assertEqual(len(self.keys()), 1)
        with self.assertRaises(Exception) as ctx:
            repo.update(
                self.CacheItemEntity,
                {"uuid": ITEM_UUID, "version": 99, "name": "stale-version-write"},
                actor="fixture-actor",
            )
        self.assertEqual(
            getattr(ctx.exception, "code", None) or getattr(ctx.exception, "sqlstate", None), "ERR01"
        )
        self.assertEqual(self.keys(), [])


if __name__ == "__main__":
    unittest.main()
