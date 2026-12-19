import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPassword, createSession, safeNext, verifySession } from "../src/lib/session.ts";

test("password check", () => {
  assert.ok(checkPassword("abc-123", "abc-123"));
  assert.ok(!checkPassword("abc-123", "abc-124"));
  assert.ok(!checkPassword("abc-123", ""));
});

test("sessions expire, resist tampering, and end when the password changes", () => {
  const now = 1_000_000;
  const token = createSession("secret", now + 1000);
  assert.ok(verifySession("secret", token, now));
  assert.ok(!verifySession("secret", token, now + 1000), "expired");
  assert.ok(!verifySession("other", token, now), "password changed");
  const [v, , sig] = token.split(".");
  assert.ok(!verifySession("secret", `${v}.${now + 999_999}.${sig}`, now), "extended expiry");
  assert.ok(!verifySession("secret", undefined, now));
  assert.ok(!verifySession("secret", "garbage", now));
});

test("redirects stay on this site", () => {
  assert.equal(safeNext("/report?flat=A-101"), "/report?flat=A-101");
  assert.equal(safeNext("//evil.example"), "/");
  assert.equal(safeNext("/\\evil.example"), "/");
  assert.equal(safeNext("https://evil.example"), "/");
  assert.equal(safeNext(null), "/");
});
