import { AwsClient } from "aws4fetch";
import { hmacSign, hmacVerify } from "../../lib/crypto-auth";
import type { Visibility } from "../../lib/mcp-contract";
import { one, type Sql } from "./db";
import { ApiError } from "./errors";

const PUT_TTL_SECONDS = 15 * 60;
const PLAY_TTL_SECONDS = 6 * 60 * 60;
const PLAY_TTL_BUCKET_SECONDS = 60 * 60;
const PUT_USER_AGENT = "ListenFeed/1.0";

export function alignedAudioExpiry(nowSeconds: number): number {
  return Math.ceil(nowSeconds / PLAY_TTL_BUCKET_SECONDS) * PLAY_TTL_BUCKET_SECONDS + PLAY_TTL_SECONDS;
}

export function objectKey(visibility: Visibility, ownerId: string | null, hash16: string, format: "mp3" | "webm"): string {
  const file = format === "mp3" ? "speech.mp3" : "speech.webm";
  if (visibility === "private") return `users/${ownerId}/audio/${hash16}/${file}`;
  return `audio/${hash16}/${file}`;
}

export function bucketFor(env: Env, visibility: Visibility): R2Bucket {
  return visibility === "private" ? env.PRIVATE : env.MEDIA;
}

export function bucketName(env: Env, visibility: Visibility): string {
  return visibility === "private" ? env.PRIVATE_BUCKET_NAME : env.MEDIA_BUCKET_NAME;
}

export async function presignPut(env: Env, bucket: string, key: string, contentType: string) {
  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
  const url = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}/${key}`);
  url.searchParams.set("X-Amz-Expires", String(PUT_TTL_SECONDS));
  const signed = await client.sign(new Request(url, { method: "PUT", headers: { "Content-Type": contentType } }), {
    aws: { signQuery: true },
  });
  return {
    method: "PUT" as const,
    url: signed.url,
    headers: { "Content-Type": contentType, "User-Agent": PUT_USER_AGENT },
    expiresAt: new Date(Date.now() + PUT_TTL_SECONDS * 1000).toISOString(),
  };
}

export async function requireUploaded(bucket: R2Bucket, key: string, byteSize: number): Promise<void> {
  const head = await bucket.head(key);
  if (!head || head.size !== byteSize) {
    throw new ApiError(409, "AUDIO_NOT_UPLOADED", "Upload the audio to the presigned URL before creating the card", {
      key,
      expectedBytes: byteSize,
      actualBytes: head?.size ?? null,
    });
  }
}

export async function signAudioUrl(env: Env, userId: string, storedPath: string, audioEndpoint: string): Promise<string> {
  const key = storedPath.replace(/^\//, "");
  if (!key.startsWith(`users/${userId}/`)) {
    throw new ApiError(403, "FORBIDDEN_SCOPE", "Audio is outside this account");
  }
  const exp = alignedAudioExpiry(Math.floor(Date.now() / 1000));
  const sig = await hmacSign(env.SESSION_SECRET, `${userId}\n${key}\n${exp}`);
  const url = new URL(audioEndpoint);
  url.searchParams.set("uid", userId);
  url.searchParams.set("key", key);
  url.searchParams.set("exp", String(exp));
  url.searchParams.set("sig", sig);
  return url.toString();
}

export async function verifyAudioSignature(env: Env, url: URL): Promise<{ key: string }> {
  const uid = url.searchParams.get("uid") ?? "";
  const key = url.searchParams.get("key") ?? "";
  const exp = Number(url.searchParams.get("exp"));
  const sig = url.searchParams.get("sig") ?? "";
  if (!uid || !key || !sig || !Number.isInteger(exp)) throw new ApiError(401, "UNAUTHORIZED", "Audio URL is incomplete");
  if (exp < Math.floor(Date.now() / 1000)) throw new ApiError(401, "UNAUTHORIZED", "Audio URL expired");
  if (!key.startsWith(`users/${uid}/`)) throw new ApiError(403, "FORBIDDEN_SCOPE", "Audio URL is for another account");
  const valid = await hmacVerify(env.SESSION_SECRET, `${uid}\n${key}\n${exp}`, sig);
  if (!valid) throw new ApiError(401, "UNAUTHORIZED", "Audio URL signature is invalid");
  return { key };
}

export async function rewriteAudioFields(env: Env, userId: string, audioEndpoint: string, body: string): Promise<string> {
  const parsed = JSON.parse(body) as unknown;
  await visit(parsed);
  return JSON.stringify(parsed);

  async function visit(value: unknown): Promise<void> {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const entry of value) await visit(entry);
      return;
    }
    const record = value as Record<string, unknown>;
    const audio = record.audio;
    if (audio && typeof audio === "object" && !Array.isArray(audio)) {
      const tracks = audio as Record<string, unknown>;
      if (typeof tracks.mp3 === "string") tracks.mp3 = await signAudioUrl(env, userId, tracks.mp3, audioEndpoint);
      if (typeof tracks.webm === "string") tracks.webm = await signAudioUrl(env, userId, tracks.webm, audioEndpoint);
    }
    for (const [key, child] of Object.entries(record)) {
      if (key !== "audio") await visit(child);
    }
  }
}

export async function findAudio(sql: Sql, id: string) {
  return one(
    sql,
    `SELECT id, content_hash, visibility, owner_id, upload_status, byte_size, duration_ms, webm_byte_size, storage_key
       FROM audio_assets WHERE id = $1`,
    [id],
  );
}
