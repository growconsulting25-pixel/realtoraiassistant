import { runMaintenance } from "../../src/server/maintenance";

/** Every minute: CRM outbox. Once an hour (minute 0): retention purge and housekeeping. */
export default async () => {
  const r = await runMaintenance({ retention: new Date().getUTCMinutes() === 0 });
  return new Response(JSON.stringify(r), { headers: { "content-type": "application/json" } });
};
export const config = { schedule: "* * * * *" };
