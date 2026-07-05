// CONTRAST (not the MailKite path — a faithful sketch of the Postmark one).
// Postmark's inbound is genuinely nice: it POSTs one already-parsed message as clean
// JSON (PascalCase) — FromFull, TextBody, StrippedTextReply (quoted history removed),
// attachments decoded inline. No mailparser, no S3 round-trip. Credit where due.
//
// Two things it still leaves to an autonomous agent, though:
//   1. The webhook isn't cryptographically signed. The documented way to know a POST
//      is really Postmark is Basic Auth creds in the webhook URL + an IP allowlist —
//      a shared secret in a URL, no per-request HMAC, no replay window.
//   2. There's NO normalized auth verdict. The SPF/DKIM/DMARC results live only as raw
//      text in the Headers array (Received-SPF, Authentication-Results). So before the
//      agent can decide how much to trust a sender, it has to reconstruct the verdict
//      by string-matching those headers — and the format varies by upstream relay.
//
// See ../server.mjs for the one field (event.auth) that replaces all of it, and
// ../server.test.mjs for the test where this grep scores a legitimately
// SPF-authenticated email as untrusted.

// Grep a verdict out of Postmark's Headers array. Postmark hands you Headers as
// [{ Name, Value }, ...], so you .find() the header you want and parse its string.
// Looks fine in a demo; rots quietly, because the SPF result doesn't always land in
// Received-SPF (Google & others record it only in Authentication-Results), header
// names/casing vary by relay, and a regex over headers an attacker partly controls is
// a weak basis for a *trust* decision.
export function reconstructVerdict(headers) {
  const get = (name) => (headers ?? []).find((h) => h.Name === name)?.Value ?? "";
  const spf = get("Received-SPF");                 // e.g. "Pass (...)" — or absent entirely
  const authRes = get("Authentication-Results");   // e.g. "mx; spf=pass; dkim=pass; dmarc=pass"
  return {
    spf: /\bpass\b/i.test(spf),      // misses a real pass that only appears in Authentication-Results
    dkim: /dkim=pass/i.test(authRes),
    dmarc: /dmarc=pass/i.test(authRes),
  };
}

// A Postmark inbound webhook handler: one parsed message per POST (not a batch).
// The parse is the easy, nice part; rebuild the verdict, then run the agent and reply
// through the *separate* transactional send API (In-Reply-To / References are yours to
// set for threading; MailboxHash can help you route the reply back to the right thread).
export async function handlePostmarkInbound(msg, { runAgent, sendTransactional }) {
  const task = msg.StrippedTextReply ?? msg.TextBody ?? ""; // quoted reply stripped for you — nice
  const from = msg.FromFull?.Email;
  const verdict = reconstructVerdict(msg.Headers); // <-- the work event.auth removes

  const answer = await runAgent({
    task,
    from,
    trusted: verdict.spf && verdict.dmarc,
  });

  // Reply is a different product surface (the transactional send API); set threading
  // headers yourself. There is no built-in agent loop — you host and run it.
  await sendTransactional({ to: from, ...answer });
}
