// custody-publish-probe — harness di misura per la spec P6 (M6 custody
// failure loud). Esegue il VERO publisher del prodotto
// (src/services/custody-publisher.ts) dentro il container, con un artifact
// oversize sintetico: il pre-check del cap deve rifiutare il publish e
// marcare custody_state='failed' loud — mai silenzio.
//
// Il markState è cablato qui a una UPDATE pg diretta sulla riga log reale —
// harness di misura, mai codice prodotto: simula esattamente la closure
// updateLog che il worker gli passa in produzione.
//
// Run: bun scripts/custody-publish-probe.mjs --oversize --generation-log-uuid <uuid>

import pg from "pg";
import { publishCustodyDeposit, CUSTODY_CAP_BYTES } from "../src/services/custody-publisher.js";

const argv = process.argv.slice(2);
const oversize = argv.includes("--oversize");
const uuidIdx = argv.indexOf("--generation-log-uuid");
const logUuid = uuidIdx >= 0 ? argv[uuidIdx + 1] : null;

if (!logUuid) {
  console.error("usage: bun scripts/custody-publish-probe.mjs --oversize --generation-log-uuid <uuid>");
  process.exit(2);
}

const size = oversize ? CUSTODY_CAP_BYTES + 1024 : 1024;
// bytes sintetici ma reali — il publisher misura la lunghezza, mai il contenuto
const pdfBytes = Buffer.alloc(size, 7);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const outcome = await publishCustodyDeposit(
    {
      generation_log_uuid: logUuid,
      template_code: "gdpr-registry",
      document_class: "compliance",
      requester_user_uuid: null,
      file_name: "probe-oversize.pdf",
      pdfBytes,
      generated_at: new Date(),
    },
    async (state) => {
      await pool.query(`UPDATE blaise.generation_logs SET custody_state = $1 WHERE uuid = $2`, [state, logUuid]);
    },
  );
  console.log(`probe outcome=${outcome} size=${size} cap=${CUSTODY_CAP_BYTES}`);
  process.exit(0);
} catch (error) {
  console.error(`probe failed: ${error?.message ?? error}`);
  process.exit(1);
} finally {
  await pool.end().catch(() => {});
}
