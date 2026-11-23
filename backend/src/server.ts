import { buildApp } from "./app.js";
import { env } from "./env.js";
import { logger } from "./lib/logger.js";
import { initSentry, flushSentry } from "./lib/sentry.js";

async function main(): Promise<void> {
  // First, so anything that goes wrong while the rest starts up is reported too.
  const sentryOn = initSentry();
  logger.info({ sentry: sentryOn ? "enabled" : "disabled (no SENTRY_DSN)" }, "Error alerting");

  const app = await buildApp();

  process.on("unhandledRejection", (reason) => {
    logger.error({ reason }, "Unhandled promise rejection");
  });
  process.on("uncaughtException", (err) => {
    logger.error({ err }, "Uncaught exception");
    // Sentry's own handler captures it; give the event a moment to leave before exiting.
    void flushSentry(2000).finally(() => process.exit(1));
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      logger.info({ signal }, "Shutting down");
      await app.close();
      await flushSentry(2000);
      process.exit(0);
    });
  }

  await app.listen({ port: env.PORT, host: env.HOST });
  logger.info({ host: env.HOST, port: env.PORT }, "Deskly backend listening");
}

main().catch((err) => {
  logger.error({ err }, "Fatal error during startup");
  void flushSentry(2000).finally(() => process.exit(1));
});
