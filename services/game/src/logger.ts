import { pino, type Logger } from 'pino';
import type { GameConfig } from './config';

/**
 * Structured JSON logs, one object per line, written to stdout.
 *
 * The service does not manage log files or ship logs anywhere. In a container
 * the platform captures stdout: Docker locally, and the awslogs driver into
 * CloudWatch on ECS. Because each line is JSON, CloudWatch Logs Insights can
 * filter on fields such as requestId, level or route without any parsing rules.
 */
export function createLogger(config: Pick<GameConfig, 'logLevel' | 'env'>): Logger {
  return pino({
    level: config.logLevel,
    base: { service: 'game' },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Credentials must never reach the logs, whoever adds a log line later.
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', '*.password', '*.token'],
      censor: '[redacted]',
    },
    // Human-readable output for a developer's terminal only. Production always emits JSON.
    transport:
      config.env === 'development' && process.stdout.isTTY
        ? { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname,service' } }
        : undefined,
  });
}
