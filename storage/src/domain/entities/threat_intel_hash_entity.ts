/**
 * ThreatIntelHashEntity — storage.threat_intel_hashes: L1 hash-reputation
 * store (feed-synced threat intelligence, S4.5 sync pipeline). Internal scan
 * infrastructure — lookup-only, never routed, never exposed in nav/CRUD.
 */
import type { UUID } from "@primebrick/dal-pg";
import { Column, Entity, Key, EntityBase } from "@primebrick/dal-pg";

@Entity("threat_intel_hashes", "storage")
export class ThreatIntelHashEntity extends EntityBase {
  @Key()
  @Column({ pgType: "char", length: 64, nullable: false })
  sha256!: string;

  @Column({ nullable: false })
  source!: string;

  @Column({ jsType: "instant", nullable: false })
  imported_at!: Date;
}
