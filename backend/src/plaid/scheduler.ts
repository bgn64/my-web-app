import type { FastifyBaseLogger } from "fastify";
import type { Pool } from "pg";
import type { PlaidGateway } from "./client.js";
import { listDueConnections, PlaidSyncConflictError, syncConnection } from "./queries.js";

export function startPlaidScheduler(
  pool: Pool,
  gateway: PlaidGateway,
  encryptionKey: Buffer,
  intervalMinutes: number,
  log: FastifyBaseLogger,
) {
  const controller = new AbortController();
  let active: Promise<void> | null = null;
  async function work() {
    try {
      const due = await listDueConnections(pool);
      for (const { id, user_id } of due) {
        if (controller.signal.aborted) break;
        try {
          await syncConnection(pool, user_id, id, gateway, encryptionKey);
        } catch (error) {
          if (!(error instanceof PlaidSyncConflictError) && !controller.signal.aborted) {
            log.error("Automatic Plaid sync failed");
          }
        }
      }
    } catch {
      if (!controller.signal.aborted) log.error("Plaid scheduler could not load due connections");
    }
  }
  function tick() {
    if (!active && !controller.signal.aborted) {
      active = work().finally(() => { active = null; });
    }
  }
  const timer = setInterval(tick, intervalMinutes * 60_000);
  tick();
  return async () => {
    clearInterval(timer);
    controller.abort();
    if (active) await active;
  };
}
