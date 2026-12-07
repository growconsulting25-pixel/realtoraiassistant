/** Run the CRM outbox / housekeeping once (e.g. from a cron or by hand after fixing an integration). */
import { runMaintenance } from "../src/server/maintenance";

runMaintenance({ retention: process.argv.includes("--retention") })
  .then((r) => { console.log(JSON.stringify(r)); process.exit(0); })
  .catch((e) => { console.error("[worker] failed:", e instanceof Error ? e.message : e); process.exit(1); });
