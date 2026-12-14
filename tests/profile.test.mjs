import { test } from "node:test";
import assert from "node:assert/strict";
import { displayName, validateProfile } from "../lib/profile.js";

test("both fields are optional", () => {
  const r = validateProfile({ username: "  ", phone: "" });
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.values, { username: "", phone: "" });
});

test("username is trimmed and validated", () => {
  assert.equal(validateProfile({ username: "  Asha   R " }).values.username, "Asha R");
  assert.ok(validateProfile({ username: "A" }).errors.username);
  assert.ok(validateProfile({ username: "x".repeat(31) }).errors.username);
  assert.ok(validateProfile({ username: "<script>" }).errors.username);
  assert.deepEqual(validateProfile({ username: "Ravi_K.99" }).errors, {});
});

test("phone accepts common formats and is normalised", () => {
  assert.equal(validateProfile({ phone: "+91 98765-43210" }).values.phone, "+919876543210");
  assert.equal(validateProfile({ phone: "(022) 2345 6789" }).values.phone, "02223456789");
  assert.ok(validateProfile({ phone: "12345" }).errors.phone);
  assert.ok(validateProfile({ phone: "98765abc10" }).errors.phone);
  assert.ok(validateProfile({ phone: "+1234567890123456" }).errors.phone);
});

test("displayName prefers username, falls back to email", () => {
  assert.equal(displayName({ email: "a@b.c", user_metadata: { username: "Asha" } }), "Asha");
  assert.equal(displayName({ email: "ravi@b.c", user_metadata: {} }), "ravi");
  assert.equal(displayName(null), "");
});
