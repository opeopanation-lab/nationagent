import pino from "pino";
import { env } from "./env";

const isDev = env.NODE_ENV !== "production";

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: "nationagent", env: env.NODE_ENV },
  redact: {
    paths: [
      "*.password",
      "*.passwordHash",
      "*.token",
      "*.apiKey",
      "*.appPassword",
      "*.webhook",
      "*.keyCipher",
      "*.configCipher",
      "req.headers.authorization",
      "req.headers.cookie",
    ],
    censor: "[REDACTED]",
  },
  transport: isDev
    ? {
        target: "pino-pretty",
        options: { colorize: true, translateTime: "HH:MM:ss.l", ignore: "pid,hostname,service,env" },
      }
    : undefined,
});

export function withRequestId(requestId: string) {
  return logger.child({ requestId });
}
