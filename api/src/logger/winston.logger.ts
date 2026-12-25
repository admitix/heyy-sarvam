import { createLogger, format, transports, Logger } from 'winston';

/**
 * Structured JSON logs on stdout. On Cloud Run, Cloud Logging reads stdout and keeps `severity` and the fields.
 * Never log secrets, cookies, audio or a learner's full text: log ids, sizes, timings and costs.
 */
const severity = format((info) => {
    (info as Record<string, unknown>).severity = String(info.level).toUpperCase();
    return info;
});

const baseLogger: Logger = createLogger({
    level: process.env.LOG_LEVEL || 'info',
    defaultMeta: { service: 'heyy-sarvam-api', env: process.env.NODE_ENV || 'development' },
    format: format.combine(format.timestamp(), format.errors({ stack: true }), severity(), format.json()),
    transports: [new transports.Console()],
});

export function createContextLogger(context: string): Logger {
    return baseLogger.child({ context });
}
