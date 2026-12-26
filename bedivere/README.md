# primebrick-bedivere

Bedivere — the platform **security detection and anomaly custody** brick.
Born dormant-capable per the zero-instance vision: it can stay stopped and
is woken on demand; detectors publish to durable NATS queues so no anomaly
is ever lost while the brick sleeps.

Domain (landing increment by increment, plan
`arch-security-detection-alerting-breach-response`):

- anomaly records (closed typed taxonomy — MASS_EXPORT, CREDENTIAL_SPRAYING,
  BRUTEFORCE_DISTRIBUTED, SCRAPING_CADENCE, RATE_LIMIT_DEGRADED, DATA_BREACH)
- detection batch jobs on the chancellor job machinery
- real-time detector intake via machine-door NATS queue
- OCSF-shaped emission over the OTel/OTLP pipeline toward external SIEM
- breach-response workflow support (GDPR art. 33/34)

At birth the brick ships the standard service surface only (config_entries,
health, openapi, docs-pack) — domain entities arrive with the detection
increments, each under its own spec.

## Shape

Standard fleet citizen: `createMicroservice` boot, `DomainService` entity
writes, `makeServiceRoutes` single declaration, signed `db-meta` patches,
`.devin/check-standards.json` governance, vitest, Dockerfile. Dev port 3011.
