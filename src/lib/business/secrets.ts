import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const PREFIX = "enc:v1:";
export const MASKED_SECRET = "__FLYGEO_REDACTED__";

function resolveMasterKey(dbFilePath: string): Buffer {
  const configured =
    process.env.FLYGEO_SECRETS_KEY?.trim() || process.env.FLYGEO_ADMIN_BRIDGE_KEY?.trim();
  if (configured) {
    return Buffer.from(hkdfSync("sha256", Buffer.from(configured, "utf8"), "flygeo-secrets-v1", "aes-256-gcm", 32));
  }
  const keyFile = resolve(dirname(dbFilePath), ".secrets.key");
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  let material: string;
  if (existsSync(keyFile)) {
    material = readFileSync(keyFile, "utf8").trim();
  } else {
    material = randomBytes(32).toString("hex");
    try {
      writeFileSync(keyFile, material + "\n", { mode: 0o600, flag: "wx" });
    } catch {
      material = readFileSync(keyFile, "utf8").trim();
    }
  }
  return Buffer.from(hkdfSync("sha256", Buffer.from(material, "utf8"), "flygeo-secrets-v1", "aes-256-gcm", 32));
}

export function isEncryptedSecret(value: string | undefined | null): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function encryptSecret(plaintext: string | undefined, dbFilePath: string): string {
  const value = plaintext ?? "";
  if (!value) return "";
  if (isEncryptedSecret(value)) return value;
  const key = resolveMasterKey(dbFilePath);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + iv.toString("base64url") + "." + tag.toString("base64url") + "." + encrypted.toString("base64url");
}

export function decryptSecret(stored: string | undefined, dbFilePath: string): string {
  const value = stored ?? "";
  if (!value || !isEncryptedSecret(value)) return value;
  const parts = value.slice(PREFIX.length).split(".");
  if (parts.length !== 3) return "";
  const [ivB64, tagB64, dataB64] = parts;
  const key = resolveMasterKey(dbFilePath);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
