import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { MailKite } from "mailkite";
import { verifySignature } from "./raw-server.mjs";
import { reconstructVerdict } from "./postmark-contrast/handler.mjs";

const SECRET = "whsec_test";
const body = JSON.stringify({ type: "email.received" });
const t = 1_750_000_000_000; // ms since epoch — the unit MailKite signs with
const sign = (secret, ts, raw) =>
  `t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`;

test("accepts a valid signature within tolerance", () => {
  assert.equal(verifySignature(sign(SECRET, t, body), body, SECRET, t + 10_000), true);
});

test("rejects a wrong secret", () => {
  assert.equal(verifySignature(sign("whsec_other", t, body), body, SECRET, t + 10_000), false);
});

test("rejects a tampered body", () => {
  assert.equal(verifySignature(sign(SECRET, t, body), body + " ", SECRET, t + 10_000), false);
});

test("rejects a stale timestamp (replay)", () => {
  assert.equal(verifySignature(sign(SECRET, t, body), body, SECRET, t + 3_600_000), false);
});

test("rejects malformed headers", () => {
  assert.equal(verifySignature("v1=deadbeef", body, SECRET, t), false);
  assert.equal(verifySignature(undefined, body, SECRET, t), false);
});

test("SDK and raw implementations agree on a fresh valid signature", () => {
  const nowMs = Date.now();
  const header = sign(SECRET, nowMs, body);
  assert.equal(MailKite.verifyWebhook(header, body, SECRET), true);
  assert.equal(verifySignature(header, body, SECRET, nowMs), true);
  assert.equal(MailKite.verifyWebhook(header, body + "x", SECRET), false);
});

// ── The Postmark contrast, made concrete ─────────────────────────────────────
// MailKite hands the agent event.auth. Postmark hands it a Headers array with no
// normalized verdict, so you grep SPF/DKIM/DMARC out of the raw header strings
// yourself (postmark-contrast/handler.mjs). These two tests show why that grep is a
// shaky basis for a *trust* decision: it works on one relay's header layout and
// silently scores a genuinely-authenticated email as untrusted on another's.

test("Postmark grep: works when the relay populates Received-SPF and Authentication-Results", () => {
  // The tidy case Postmark's docs imply: both headers present, canonical tokens.
  const headers = [
    { Name: "Received-SPF", Value: "pass (mx.google.com: domain of ada@example.com designates 1.2.3.4 as permitted sender)" },
    { Name: "Authentication-Results", Value: "mx.google.com; spf=pass; dkim=pass; dmarc=pass" },
  ];
  assert.deepEqual(reconstructVerdict(headers), { spf: true, dkim: true, dmarc: true });
});

test("Postmark grep: silently scores a real SPF pass as untrusted when it lives only in Authentication-Results", () => {
  // Very common in the wild (Gmail/Google-relayed mail): SPF genuinely passed, but the
  // result is recorded ONLY inside Authentication-Results (spf=pass) — there is no
  // separate Received-SPF header. The handler .find("Received-SPF") comes back empty,
  // so the grep returns spf:false. A legitimately authenticated sender, scored
  // untrusted, because the verdict landed in a different header than the code looked in.
  // This is the rot event.auth removes.
  const headers = [
    { Name: "Authentication-Results", Value: "mx.google.com; spf=pass (google.com: domain of ada@example.com designates 1.2.3.4 as permitted sender) smtp.mailfrom=ada@example.com; dkim=pass; dmarc=pass" },
  ];
  assert.equal(reconstructVerdict(headers).spf, false); // a real pass, scored untrusted
});
