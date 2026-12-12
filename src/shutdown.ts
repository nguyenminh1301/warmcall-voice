export interface ShutdownParts {
  /** Stop functions for timers and workers, called first. */
  stops: (() => void)[];
  /** Closes the HTTP server and its relay sockets. */
  closeApp: () => Promise<void>;
  closeDatabase: () => void;
  log: { info(message: string): void; error(data: object, message: string): void };
}

/**
 * Returns a shutdown function for SIGTERM and SIGINT: stops timers and workers,
 * closes the server, then the database. Repeated calls run it only once.
 * Resolves to the process exit code.
 */
export function createShutdown(parts: ShutdownParts): (signal: string) => Promise<number> {
  let running: Promise<number> | undefined;
  return (signal) => {
    running ??= (async () => {
      parts.log.info(`shutdown.started ${signal}`);
      let code = 0;
      for (const stop of parts.stops) stop();
      try {
        await parts.closeApp();
      } catch (error) {
        code = 1;
        parts.log.error({ error: error instanceof Error ? error.message : String(error) }, 'shutdown.close_app_failed');
      }
      try {
        parts.closeDatabase();
      } catch (error) {
        code = 1;
        parts.log.error({ error: error instanceof Error ? error.message : String(error) }, 'shutdown.close_database_failed');
      }
      return code;
    })();
    return running;
  };
}
