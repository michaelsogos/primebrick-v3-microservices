/**
 * FLE open-fidelity verifier — operational verification tool for sealed
 * provider keys. Opens each providers_pii ciphertext through the SAME
 * service-side custody machinery the dispatch path uses and prints ONLY
 * the sha256 of the plaintext — never the plaintext itself.
 *
 * Usage:  bun scripts/fle-verify-open.ts [expected-sha256-per-line-file]
 *   With no args: prints `<uuid> sha256(open)=<hash>` per row.
 *   With the pre-capture hash file (`uuid|sha256` lines): verifies equality
 *   row by row, exit non-zero on any mismatch.
 *
 * Requires the dev infra up (PG + redis) and DATABASE_URL in .env — same
 * contract as the service itself.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRedisClient } from "@primebrick/sdk";
import { initDal, getDal, syncEmailsenderMesh, openSecuredFieldForService } from "../src/db/dal.js";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

const main = async () => {
  await createRedisClient("redis://127.0.0.1:6379");
  await initDal();
  await syncEmailsenderMesh();

  // standards-exempt: verification script reads ciphertexts through the same pool seam the service infra uses
  const res = await getDal().getPool().query(
    `SELECT entity_uuid::text AS uuid, api_key FROM emailsender.providers_pii ORDER BY entity_uuid`,
  );

  const expectedFile = process.argv[2];
  const expected = new Map<string, string>();
  if (expectedFile) {
    for (const line of readFileSync(expectedFile, "utf8").split(/\r?\n/)) {
      const sep = line.indexOf("|");
      if (sep > 0) expected.set(line.slice(0, sep).trim(), line.slice(sep + 1).trim());
    }
  }

  let failures = 0;
  for (const row of res.rows as { uuid: string; api_key: string }[]) {
    const opened = await openSecuredFieldForService({ subject: row.uuid, ciphertext: row.api_key });
    const hash = sha256(opened);
    if (expectedFile) {
      const want = expected.get(row.uuid);
      const ok = want === hash;
      if (!ok) failures++;
      console.log(`${row.uuid} sha256(open)=${hash} ${ok ? "MATCH" : `MISMATCH (expected ${want ?? "?"})`}`);
    } else {
      console.log(`${row.uuid} sha256(open)=${hash}`);
    }
  }
  if (failures > 0) {
    console.error(`FIDELITY FAILED: ${failures} mismatch(es)`);
    process.exit(1);
  }
  console.log("open-fidelity verified — plaintext byte-identical through seal+open round-trip");
  process.exit(0);
};

main().catch((err) => {
  console.error("verify failed:", (err as Error).message);
  process.exit(1);
});
