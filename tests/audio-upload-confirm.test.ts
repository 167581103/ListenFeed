import assert from "node:assert/strict";
import test from "node:test";
import { parseToolCall } from "../lib/mcp-contract";
import type { Actor } from "../worker/src/auth";
import { presignPut } from "../worker/src/audio";
import { createAudioUpload } from "../worker/src/cards";

const sha = "ab".repeat(32);
const ownerId = "22222222-2222-2222-2222-222222222222";
const key = `users/${ownerId}/audio/${sha.slice(0, 16)}/speech.mp3`;

const actor: Actor = {
  id: ownerId,
  email: null,
  displayName: "tester",
  role: "member",
  locale: null,
  translationLocale: null,
  kind: "mcp",
  scopes: ["private:read", "private:write"],
};

function uploadTool(byteSize = 1200) {
  const parsed = parseToolCall("create_audio_upload", {
    visibility: "private",
    sha256: sha,
    mimeType: "audio/mpeg",
    byteSize,
    durationMs: 5000,
    format: "mp3",
  });
  if (!parsed.ok || parsed.tool.name !== "create_audio_upload") throw new Error("fixture rejected");
  return parsed.tool;
}

type Row = { id: string; byte_size: number | string; upload_status: string };

function harness(row: Row | null, headSize: number | null) {
  const queries: { text: string; params: unknown[] }[] = [];
  const sql = {
    async query(text: string, params: unknown[] = []) {
      queries.push({ text, params });
      if (text.includes("SELECT id, byte_size")) return row ? [row] : [];
      if (text.includes("INSERT INTO audio_assets")) return [{ id: "new-asset" }];
      return [];
    },
  };
  const env = {
    PRIVATE: {
      async head(objectKey: string) {
        return objectKey === key && headSize !== null ? { size: headSize } : null;
      },
    },
    MEDIA: { head: async () => null },
    PRIVATE_BUCKET_NAME: "private-bucket",
    MEDIA_BUCKET_NAME: "media-bucket",
    R2_ACCESS_KEY_ID: "AKIATESTTESTTEST",
    R2_SECRET_ACCESS_KEY: "secretsecretsecretsecret",
    R2_ACCOUNT_ID: "abc123",
  };
  return { sql, env, queries };
}

test("a pending mp3 is already stored when R2 has the registered size", async () => {
  const { sql, env, queries } = harness(
    { id: "11111111-1111-1111-1111-111111111111", byte_size: "1200", upload_status: "pending" },
    1200,
  );
  const result = await createAudioUpload(env as never, sql as never, actor, uploadTool());
  assert.deepEqual(result, {
    audioAssetId: "11111111-1111-1111-1111-111111111111",
    alreadyExists: true,
    storageKey: `/${key}`,
  });
  assert.equal(queries.filter((query) => query.text.includes("upload_status = 'ready'")).length, 1);
});

test("a missing mp3 stays pending and returns a presigned PUT", async () => {
  const { sql, env, queries } = harness(
    { id: "11111111-1111-1111-1111-111111111111", byte_size: 1200, upload_status: "pending" },
    null,
  );
  const result = await createAudioUpload(env as never, sql as never, actor, uploadTool());
  assert.equal(result.alreadyExists, false);
  if (!("upload" in result)) throw new Error("expected an upload URL");
  assert.equal(result.upload.method, "PUT");
  assert.equal(result.upload.headers["Content-Type"], "audio/mpeg");
  assert.equal(result.upload.headers["User-Agent"], "ListenFeed/1.0");
  assert.match(result.upload.url, /X-Amz-SignedHeaders=host(?:&|$)/);
  assert.equal(queries.some((query) => query.text.includes("upload_status = 'pending'")), true);
  assert.equal(queries.some((query) => query.text.includes("upload_status = 'ready'")), false);
});

test("the first registration inserts a pending row and does not read R2", async () => {
  let headed = false;
  const { sql, env, queries } = harness(null, null);
  env.PRIVATE.head = async () => {
    headed = true;
    return null;
  };
  const result = await createAudioUpload(env as never, sql as never, actor, uploadTool());
  assert.equal(result.alreadyExists, false);
  assert.equal(result.audioAssetId, "new-asset");
  assert.equal(headed, false);
  assert.equal(queries.some((query) => query.text.includes("INSERT INTO audio_assets")), true);
});

test("presign leaves User-Agent unsigned", async () => {
  const upload = await presignPut(
    {
      R2_ACCESS_KEY_ID: "AKIATESTTESTTEST",
      R2_SECRET_ACCESS_KEY: "secretsecretsecretsecret",
      R2_ACCOUNT_ID: "abc123",
    } as never,
    "private-bucket",
    key,
    "audio/mpeg",
  );
  const signed = new URL(upload.url).searchParams.get("X-Amz-SignedHeaders");
  assert.equal(signed, "host");
  assert.equal(upload.headers["User-Agent"], "ListenFeed/1.0");
});
