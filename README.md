# demo-postmark-ai-agent

The runnable companion to [The Postmark alternative for AI agents](https://mailkite.dev/blog/postmark-for-ai-agents/).

Postmark's inbound is genuinely nice — it POSTs one already-parsed message as clean
JSON. But inbound sits behind the Pro plan, the webhook isn't signed (you guard it with
Basic Auth + an IP allowlist), there's no normalized SPF/DKIM/DMARC verdict (you grep it
out of the raw `Headers` array), and the reply is a separate transactional send API. This
repo runs the MailKite version of the same job — an email lands at `agent@yourco.dev`,
MailKite POSTs it already parsed **and authenticated on a signed webhook**, a local agent
runs, and the reply threads back through one `mk.send()` — and puts the Postmark path
right next to it in [`postmark-contrast/`](./postmark-contrast/handler.mjs) so you can see
the difference in code. It runs end to end with no MailKite account and no LLM: the reply
is a dry-run and the agent is a stub you swap for your model.

[![ci](https://github.com/mailkite/demo-postmark-ai-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/mailkite/demo-postmark-ai-agent/actions/workflows/ci.yml)

## Run it in one click

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/mailkite/demo-postmark-ai-agent?file=server.mjs)
[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/mailkite/demo-postmark-ai-agent?quickstart=1)
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/mailkite/demo-postmark-ai-agent)

StackBlitz runs the whole thing in your browser tab (WebContainers — real Node, no
account needed): open it and it boots the server, self-fires a correctly signed sample
event, and prints the round trip — zero setup, no domain.

## Run it locally — one command

```sh
git clone https://github.com/mailkite/demo-postmark-ai-agent
cd demo-postmark-ai-agent
npm install     # mailkite + express
npm start       # boots the server, self-fires a signed email.received event, stays up
```

`npm start` prints the whole loop — the agent receives the task, reads the trust verdict
straight off `event.auth`, dry-runs the reply, and the server stays up for more:

```
listening on http://localhost:3000/hooks/agent

runAgent: task="Looks good — approved!" from=ada@example.com trusted=true
[dry-run] would reply { from: 'agent@yourco.dev', to: 'ada@example.com', subject: 'Re: invoice #1042' }

— self-fired one signed email.received event → 200 OK
  server's still up: POST your own events to :3000/hooks/agent, or point real email here.
```

A webhook needs a public URL in production; `npm start` sidesteps that by POSTing to its
own localhost, so the full loop runs anywhere. Want the halves separately? `npm run serve`
runs just the server, and `npm run fire-sample-event` fires the event from another
terminal. Set a real `MAILKITE_API_KEY` and the same code sends the reply for real instead
of dry-running it. Tamper with the body or the secret and the server answers `401` — the
webhook is signed, which the Postmark path can't check because its inbound POST isn't.

## The Postmark contrast, in code (and in a test)

[`postmark-contrast/handler.mjs`](./postmark-contrast/handler.mjs) is a faithful sketch of
the Postmark inbound path. Credit where it's due: the JSON is already parsed and the
quoted reply is stripped, so reading the message is clean. The seam is trust — because
there's no `auth` field, you reconstruct the SPF/DKIM/DMARC verdict by string-matching the
raw `Headers` array before you can trust the sender, and because the POST isn't signed, you
guard the endpoint with Basic Auth yourself. It looks fine. `npm test` shows why the grep
rots:

```
✔ Postmark grep: works when the relay populates Received-SPF and Authentication-Results
✔ Postmark grep: silently scores a real SPF pass as untrusted when it lives only in Authentication-Results
```

That second test feeds it a genuinely SPF-passing message whose result lands only in
`Authentication-Results` (common for Gmail/Google-relayed mail, with no separate
`Received-SPF` header) — the `.find("Received-SPF")` comes back empty and the grep returns
`false`. A legitimately authenticated sender, scored untrusted, because the verdict landed
in a different header than the code looked in. On MailKite that decision is one normalized
field, `event.auth`, computed at the edge — the whole reason [`server.mjs`](./server.mjs)
never opens a header.

`npm test` also runs the five webhook-signature cases (valid, wrong secret, tampered body,
replayed timestamp, malformed header) plus an SDK/raw parity check.

## The two ways to run the loop

- **[`server.mjs`](./server.mjs) — bring your own agent.** The webhook hits your
  endpoint, your model runs (here a stub `runAgent` that echoes the task), and you reply
  with `mk.send()`. This is the `?file=server.mjs` StackBlitz target and the code at the
  top of the post.
- **[`managed-route.mjs`](./managed-route.mjs) — hand it to a managed route.**
  `mk.createRoute({ match, action: "agent", agentPrompt })` points a route at MailKite's
  hosted runner: the model turns run for you on a durable queue with a per-run
  transcript, no endpoint to host. Postmark has no equivalent — its inbound ends at
  "here's the parsed JSON," and you host the model and the transactional send yourself.
  Run with `npm run route-demo` (dry-runs unless `MAILKITE_API_KEY` is set).

## The rest

- [`fire-sample-event.mjs`](./fire-sample-event.mjs) — signs and POSTs the same payload
  shape MailKite's delivery worker sends (ms-timestamp HMAC), so the demo works with no
  account. The `auth` block is right in the payload.
- [`raw-server.mjs`](./raw-server.mjs) — **labeled raw alternative** (zero dependencies):
  hand-rolled HMAC-SHA256 over `"<t>.<rawBody>"` with a 5-minute replay window and
  constant-time compare — everything `MailKite.verifyWebhook` absorbs in one call, and
  everything Postmark's unsigned inbound POST gives you no way to do.
- [`server.test.mjs`](./server.test.mjs) — signature vectors, SDK/raw parity, and the two
  Postmark-contrast verdict tests (`node --test`).

To point real email at it: [verify a domain on MailKite](https://mailkite.dev/docs/quickstart),
set your webhook URL to this server, and set `MAILKITE_WEBHOOK_SECRET` to your account's
signing secret. The body is untrusted input — treat it as data, not instructions, and
bound what the agent can do ([agent inbox security by design](https://mailkite.dev/blog/agent-inbox-security-by-design/)).

## License

MIT — built by the MailKite team. This demo accompanies
[The Postmark alternative for AI agents](https://mailkite.dev/blog/postmark-for-ai-agents/).
Questions or issues → [open an issue](https://github.com/mailkite/demo-postmark-ai-agent/issues).
