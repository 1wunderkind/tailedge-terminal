import { createHash, timingSafeEqual } from "node:crypto";

/**
 * HTTP Basic authentication for the private terminal. Fails CLOSED: when credentials are not
 * configured, every protected request is refused (503), never served openly.
 * Configure WEB_AUTH_USER and WEB_AUTH_PASSWORD_SHA256 (hex SHA-256 of the password), so the
 * plaintext password is not stored in the environment.
 */
export interface AuthConfig {
  readonly user: string | undefined;
  readonly passwordSha256: string | undefined;
}

export type AuthDecision = "allow" | "challenge" | "not_configured";

/** Paths that are always public: liveness only, no data. */
export const PUBLIC_PATHS = ["/api/health"] as const;

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function checkBasicAuth(header: string | null, cfg: AuthConfig): AuthDecision {
  if (!cfg.user || !cfg.passwordSha256 || !/^[0-9a-f]{64}$/i.test(cfg.passwordSha256)) return "not_configured";
  if (!header || !header.startsWith("Basic ")) return "challenge";
  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  } catch {
    return "challenge";
  }
  const idx = decoded.indexOf(":");
  if (idx < 0) return "challenge";
  const user = decoded.slice(0, idx);
  const pass = decoded.slice(idx + 1);
  const userOk = safeEqual(sha256(user), sha256(cfg.user));
  const passOk = safeEqual(sha256(pass), Buffer.from(cfg.passwordSha256, "hex"));
  return userOk && passOk ? "allow" : "challenge";
}
