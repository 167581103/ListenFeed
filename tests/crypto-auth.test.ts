import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, hmacSign, hmacVerify, randomToken, sha256Hex, verifyPassword } from "../lib/crypto-auth";

test("password hashes verify and reject a different password", async () => {
  const stored = await hashPassword("correct-horse");
  assert.equal(await verifyPassword("correct-horse", stored), true);
  assert.equal(await verifyPassword("wrong-horse", stored), false);
  assert.equal(stored.includes("correct-horse"), false);
});

test("session tokens are unguessable and signed urls check out", async () => {
  const token = randomToken("lf_ses_");
  assert.ok(token.startsWith("lf_ses_"));
  assert.notEqual(await sha256Hex(token), token);
  const payload = "user\nusers/user/audio/abc/speech.mp3\n100";
  const signature = await hmacSign("secret", payload);
  assert.equal(await hmacVerify("secret", payload, signature), true);
  assert.equal(await hmacVerify("secret", payload, `${signature}x`), false);
});
