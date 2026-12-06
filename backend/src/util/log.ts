function ts() {
  return new Date().toISOString();
}

export const log = {
  info(scope: string, msg: string, extra?: unknown) {
    if (process.env.LOG_SILENT === '1') return;
    console.log(`${ts()} [${scope}] ${msg}`, extra ?? '');
  },
  warn(scope: string, msg: string, extra?: unknown) {
    if (process.env.LOG_SILENT === '1') return;
    console.warn(`${ts()} [${scope}] ⚠ ${msg}`, extra ?? '');
  },
  error(scope: string, msg: string, err?: unknown) {
    if (process.env.LOG_SILENT === '1') return;
    const detail = err instanceof Error ? err.stack ?? err.message : err ?? '';
    console.error(`${ts()} [${scope}] ✖ ${msg}`, detail);
  },
};

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
