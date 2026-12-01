import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError } from "@/shared/errors";

export interface SecretCipher {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
  mask(plaintext: string): string;
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 6) return "****";
  if (trimmed.length <= 10) return `****${trimmed.slice(-2)}`;
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

export function resolveAppSecretKey(options?: {
  env?: Record<string, string | undefined>;
  secretFilePath?: string;
}): string {
  const env = options?.env ?? process.env;
  const fromEnv = env.APP_SECRET_KEY?.trim();
  if (fromEnv && fromEnv.length >= 16) {
    return fromEnv;
  }
  if (fromEnv && fromEnv.length > 0) {
    throw new AppError(
      "CIPHER_UNAVAILABLE",
      "APP_SECRET_KEY 长度至少需要 16 个字符",
      500,
    );
  }

  const secretFilePath =
    options?.secretFilePath ?? path.join(process.cwd(), "data", ".secret.key");

  if (fs.existsSync(secretFilePath)) {
    const existing = fs.readFileSync(secretFilePath, "utf8").trim();
    if (existing.length >= 16) {
      return existing;
    }
  }

  if (env.NODE_ENV === "production") {
    throw new AppError(
      "CIPHER_UNAVAILABLE",
      "生产环境未配置 APP_SECRET_KEY，无法加解密个人 API Key",
      500,
    );
  }

  fs.mkdirSync(path.dirname(secretFilePath), { recursive: true });
  const generated = crypto.randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(secretFilePath, `${generated}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    try {
      fs.chmodSync(secretFilePath, 0o600);
    } catch {
      // ignore chmod failures on filesystems that don't support POSIX modes
    }
    return generated;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      const existing = fs.readFileSync(secretFilePath, "utf8").trim();
      if (existing.length >= 16) {
        return existing;
      }
    }
    throw err;
  }
}

export class Aes256GcmCipher implements SecretCipher {
  private readonly keyBytes: Buffer;

  constructor(masterSecret: string) {
    if (!masterSecret || masterSecret.trim().length < 16) {
      throw new AppError(
        "CIPHER_UNAVAILABLE",
        "加密主密钥无效或未配置",
        500,
      );
    }
    this.keyBytes = crypto.createHash("sha256").update(masterSecret, "utf8").digest();
  }

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.keyBytes, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `v1:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
  }

  decrypt(ciphertext: string): string {
    const parts = ciphertext.split(":");
    if (parts.length !== 4 || parts[0] !== "v1") {
      throw new AppError(
        "CIPHER_UNAVAILABLE",
        "个人 API Key 密文格式无效，请重新配置个人 Key",
        500,
      );
    }
    try {
      const iv = Buffer.from(parts[1], "hex");
      const authTag = Buffer.from(parts[2], "hex");
      const payload = Buffer.from(parts[3], "hex");
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.keyBytes, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(payload), decipher.final()]);
      return decrypted.toString("utf8");
    } catch {
      throw new AppError(
        "CIPHER_UNAVAILABLE",
        "无法解密已保存的个人 API Key（主密钥可能已变更），请重新填写覆盖",
        500,
      );
    }
  }

  mask(plaintext: string): string {
    return maskApiKey(plaintext);
  }
}
