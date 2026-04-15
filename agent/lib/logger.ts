import pino from "pino";

const level = process.env.LOG_LEVEL ?? "info";

const base = pino({
  level,
  transport: process.env.NODE_ENV === "production" ? undefined : {
    target: "pino-pretty",
    options: { colorize: true, translateTime: "SYS:HH:MM:ss.l" },
  },
});

export function getLogger(mod: string) {
  return base.child({ mod });
}
