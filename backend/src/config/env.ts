import crypto from "node:crypto";
import path from "node:path";

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  corsOrigin: string;
  sessionSecret: string;
  encryptionKey: string;
  databaseUrl: string | null;
  dataDir: string;
  adminUsername: string;
  adminPassword: string;
  memberUsername: string;
  memberPassword: string;
  ollamaBaseUrl: string;
}

let cachedConfig: AppConfig | null = null;

export function getConfig(overrides?: Partial<AppConfig>): AppConfig {
  if (cachedConfig && !overrides) return cachedConfig;

  const nodeEnv = process.env.NODE_ENV || "development";
  const defaultSecret = crypto
    .createHash("sha256")
    .update(`modifyroute-local-dev-${process.cwd()}`)
    .digest("hex");

  const cfg: AppConfig = {
    port: Number(process.env.PORT || 3080),
    host: process.env.HOST || "127.0.0.1",
    nodeEnv,
    corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
    sessionSecret: process.env.SESSION_SECRET || defaultSecret,
    encryptionKey: process.env.ENCRYPTION_KEY || defaultSecret,
    databaseUrl: process.env.DATABASE_URL?.trim() || null,
    dataDir:
      process.env.DATA_DIR ||
      (process.env.VERCEL === "1" ? "/tmp/modifyroute-data" : path.resolve(process.cwd(), "data")),
    adminUsername: process.env.ADMIN_USERNAME || "admin",
    adminPassword: process.env.ADMIN_PASSWORD || "admin1234",
    memberUsername: process.env.MEMBER_USERNAME || "member",
    memberPassword: process.env.MEMBER_PASSWORD || "member1234",
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434/v1",
    ...overrides,
  };

  if (!overrides) cachedConfig = cfg;
  return cfg;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
