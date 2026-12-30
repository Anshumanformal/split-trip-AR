import { test } from "node:test";
import assert from "node:assert/strict";
import { shareLinkPath, shareText, summaryText, tokenFromLocation } from "../lib/share.js";

test("summaryText lists totals, dates, payments, in-family lines and UPI links", () => {
  const text = summaryText({
    tripName: "Goa Trip", totalSpent: 12345.5, firstDate: "2026-12-03", lastDate: "2026-12-07",
    payments: [{ from: "Ravi", to: "Asha's family", amount: 500, upi: "asha@okaxis", payeeName: "Asha" }, { from: "Kim", to: "Ravi", amount: 20.25 }],
    inside: [{ family: "Asha's family", payments: [{ from: "Bo", to: "Asha", amount: 10 }] }, { family: "Empty", payments: [] }],
  });
  const lines = text.split("\n");
  assert.equal(lines[0], "Goa Trip");
  assert.equal(lines[1], "03/12/2026 – 07/12/2026");
  assert.equal(lines[2], "Total spent: ₹12,345.50");
  assert.ok(lines.includes("Ravi pays Asha's family ₹500.00"));
  assert.ok(lines.includes("  Pay: upi://pay?pa=asha@okaxis&pn=Asha&am=500.00&cu=INR&tn=SplitTripAR%3A%20Goa%20Trip"));
  assert.ok(lines.includes("Kim pays Ravi ₹20.25"));
  assert.equal(lines.filter((l) => l.startsWith("  Pay:")).length, 1);
  assert.ok(lines.includes("Inside Asha's family:") && lines.includes("Bo pays Asha ₹10.00"));
  assert.ok(!text.includes("Inside Empty"));
});

test("summaryText: settled trips, one day, and no UPI links for other currencies", () => {
  assert.match(summaryText({ tripName: "T", firstDate: "2026-01-02", lastDate: "2026-01-02" }), /^T\n02\/01\/2026\nTotal spent: ₹0\.00\n\nEveryone is settled up\.$/);
  const usd = summaryText({ tripName: "T", currency: "USD", totalSpent: 5, payments: [{ from: "A", to: "B", amount: 5, upi: "b@okaxis" }] });
  assert.ok(usd.includes("A pays B $5.00") && !usd.includes("upi://"));
});

test("shareText uses the share sheet, else WhatsApp", async () => {
  let shared; const opened = [];
  const win = { open: (u) => opened.push(u) };
  assert.equal(await shareText("hi", { share: async (d) => { shared = d; } }, win), "shared");
  assert.deepEqual(shared, { text: "hi" });
  const abort = Object.assign(new Error("x"), { name: "AbortError" });
  assert.equal(await shareText("hi", { share: async () => { throw abort; } }, win), "cancelled");
  assert.equal(await shareText("a b&c", {}, win), "whatsapp");
  assert.deepEqual(opened, ["https://wa.me/?text=a%20b%26c"]);
});

test("share links keep the token in the fragment; old ?token= links still parse", () => {
  assert.equal(shareLinkPath("ab_C-9"), "/t/#ab_C-9");
  assert.equal(tokenFromLocation("", "#ab_C-9"), "ab_C-9");
  assert.equal(tokenFromLocation("", "#token=xyz"), "xyz");
  assert.equal(tokenFromLocation("?token=old", ""), "old");
  assert.equal(tokenFromLocation("?token=old", "#new"), "new");
  assert.equal(tokenFromLocation("", ""), "");
});
