"""Migration engine adapter — wraps the dal-py sync migration engine in the
async shape create_microservice's db_patches contract expects. The engine
itself is conformance-measured in fabric-spec; this adapter adds nothing
but the async dispatch seam (sync psycopg <-> asyncio boot orchestration).
"""

import asyncio

from primebrick_dal.migrations.engine import run_migrations


class MigrationEngineAdapter:
    def __init__(self, pool_factory, schema, patches_dir):
        self._pool_factory = pool_factory
        self._schema = schema
        self._patches_dir = patches_dir

    async def run_migrations(self, _opts=None):
        conn = self._pool_factory().raw
        result = await asyncio.to_thread(
            run_migrations,
            conn,
            schema=self._schema,
            patches_dir=self._patches_dir,
            allowed_trust=("release", "dev"),
            first_boot=True,
        )
        failed = []
        for f in result.failed:
            if isinstance(f, dict):
                failed.append({"patch_name": f.get("patch_name"), "error": f.get("error")})
            else:
                failed.append({
                    "patch_name": getattr(f, "patch_name", str(f)),
                    "error": getattr(f, "error", str(f)),
                })
        return {
            "mode": result.mode,
            "degraded": bool(failed),
            "applied": list(result.applied),
            "failed": failed,
            "pendingReview": [],
            "skipped": [],
            "securityEvents": [],
        }

    async def retry_failed_patches(self, _pool, _schema, _actor=None):
        result = await self.run_migrations()
        return 1 if not result["degraded"] else 0

    async def registry_status(self, *_args):
        return []
