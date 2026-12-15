import { test } from "node:test";
import assert from "node:assert/strict";
import { detectPlatform, iosAppLinks, upiError, upiLink } from "../lib/upi.js";

test("upiError accepts real-looking UPI IDs and rejects others", () => {
  for (const ok of ["name@okaxis", " Anshu.R-1@YBL ", "9876543210@paytm", "a_b@oksbi"]) assert.equal(upiError(ok), "", ok);
  for (const bad of ["", "   ", "name", "@okaxis", "name@", "a@okaxis", "na me@okaxis", "name@1bank", "x@y", `${"a".repeat(95)}@okaxis`]) {
    assert.notEqual(upiError(bad), "", bad);
  }
});

test("upiLink builds an encoded upi://pay link with a 2-decimal amount", () => {
  const link = upiLink({ upi: " Anshu@OKAXIS ", name: "Anshu & Co", amount: 1234.5, note: "SplitTripAR: Goa+Trip" });
  assert.ok(link.startsWith("upi://pay?"));
  const q = new URLSearchParams(link.slice("upi://pay?".length));
  assert.equal(q.get("pa"), "anshu@okaxis");
  assert.equal(q.get("pn"), "Anshu & Co");
  assert.equal(q.get("am"), "1234.50");
  assert.equal(q.get("cu"), "INR");
  assert.equal(q.get("tn"), "SplitTripAR: Goa+Trip");
  assert.ok(!link.includes("+"), "spaces are %20 and + is encoded, since some apps show + literally");
  assert.ok(link.includes("pa=anshu@okaxis&"), "@ stays literal");
  assert.equal(new URLSearchParams(upiLink({ upi: "a1@ybl", amount: 0.1 + 0.2 }).slice(10)).get("am"), "0.30");
});

test("iosAppLinks opens each app with the same payment", () => {
  const links = iosAppLinks({ upi: "a1@ybl", name: "A", amount: 10 });
  assert.deepEqual(links.map((l) => l.href.split("?")[0]), ["gpay://upi/pay", "phonepe://pay", "paytmmp://pay", "upi://pay"]);
  assert.ok(links.every((l) => l.href.endsWith(links[0].href.split("?")[1])));
});

test("detectPlatform", () => {
  assert.equal(detectPlatform({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)" }), "android");
  assert.equal(detectPlatform({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" }), "ios");
  assert.equal(detectPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 }), "ios");
  assert.equal(detectPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 }), "desktop");
  assert.equal(detectPlatform(null), "desktop");
});
