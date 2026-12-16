/**
 * store — direct pg access to the storage schema. No DAL, no entity
 * services, no actor session: the scanner is an infra-lane worker writing
 * system rows (created_by 'avscan'), the storage tables carry no RLS.
 * Every verdict write is CAS-guarded on scan_state='pending' so retried /
 * duplicated deliveries can never clobber a resolved verdict.
 */
import pg from "pg";

export interface ScanTarget {
  uuid: string;
  object_uuid: string;
  scan_state: string;
  physical_bucket: string;
  physical_key: string;
  size_bytes: number;
  sha256: string;
  mime: string;
}

const ACTOR = "avscan";

export class ScanStore {
  constructor(private readonly pool: pg.Pool) {}

  async configValue(key: string): Promise<string | null> {
    const res = await this.pool.query<{ value: string }>(`select value from storage.config_entries where key = $1`, [key]);
    return res.rows[0]?.value ?? null;
  }

  async configInt(key: string, fallback: number): Promise<number> {
    const v = await this.configValue(key);
    const n = v == null ? NaN : Number.parseInt(v, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  async loadTarget(versionUuid: string): Promise<ScanTarget | null> {
    const res = await this.pool.query<ScanTarget>(
      `select uuid, object_uuid, scan_state, physical_bucket, physical_key, size_bytes, sha256, mime
       from storage.object_versions where uuid = $1 and deleted_at is null`,
      [versionUuid],
    );
    return res.rows[0] ?? null;
  }

  async threatIntelHit(sha256: string): Promise<boolean> {
    const res = await this.pool.query(`select 1 from storage.threat_intel_hashes where sha256 = $1 limit 1`, [sha256]);
    return res.rowCount !== null && res.rowCount > 0;
  }

  /** One scan_events evidence row. Non-transactional — used for the
   *  per-attempt error evidence that must survive the retried delivery. */
  async insertScanEvent(row: {
    object_version_uuid: string;
    layer: "l1_hash_reputation" | "l2_structural_validation" | "l3_clamav";
    result: "clean" | "infected" | "error" | "rejected";
    engine: string;
    signature_version?: string | null;
    detail: Record<string, unknown>;
  }): Promise<void> {
    await this.pool.query(
      `insert into storage.scan_events (object_version_uuid, layer, result, engine, signature_version, detail, created_by, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$7)`,
      [row.object_version_uuid, row.layer, row.result, row.engine, row.signature_version ?? null, JSON.stringify(row.detail), ACTOR],
    );
  }

  /** Terminal verdict writeback — single transaction, CAS on pending:
   *  evidence row(s) + version update + optional quarantine case. The case
   *  insert MUST follow the version update (the quarantine trigger reads
   *  scan_state at insert time). Returns false when the CAS lost — another
   *  worker/flow already resolved this version; caller must ack anyway. */
  async writeVerdict(input: {
    target: ScanTarget;
    verdict: "clean" | "infected" | "error";
    engine: string;
    signature_version: string | null;
    events: Array<{ layer: "l1_hash_reputation" | "l2_structural_validation" | "l3_clamav"; result: string; detail: Record<string, unknown> }>;
    quarantine?: { case_type: "infected" | "scan_error"; reason: string; retention_days: number };
  }): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      const upd = await client.query(
        `update storage.object_versions
         set scan_state = $2, scan_engine = $3, scan_signature_version = $4, scan_detail = $5, scanned_at = clock_timestamp(), updated_by = $6
         where uuid = $1 and scan_state = 'pending'`,
        [
          input.target.uuid,
          input.verdict,
          input.engine,
          input.signature_version,
          JSON.stringify({ scanner: "avscan", events: input.events.length }),
          ACTOR,
        ],
      );
      if (upd.rowCount === 0) {
        await client.query("rollback");
        return false;
      }
      for (const ev of input.events) {
        await client.query(
          `insert into storage.scan_events (object_version_uuid, layer, result, engine, signature_version, detail, created_by, updated_by)
           values ($1,$2,$3,$4,$5,$6,$7,$7)`,
          [input.target.uuid, ev.layer, ev.result, input.engine, input.signature_version, JSON.stringify(ev.detail), ACTOR],
        );
      }
      if (input.quarantine) {
        await client.query(
          `insert into storage.quarantine_cases
             (object_uuid, object_version_uuid, status, reason, engine, signature_version, retention_until, case_type, created_by, updated_by)
           values ($1,$2,'open',$3,$4,$5, clock_timestamp() + make_interval(days => $6), $7, $8, $8)`,
          [
            input.target.object_uuid,
            input.target.uuid,
            input.quarantine.reason,
            input.engine,
            input.signature_version,
            input.quarantine.retention_days,
            input.quarantine.case_type,
            ACTOR,
          ],
        );
      }
      await client.query("commit");
      return true;
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
