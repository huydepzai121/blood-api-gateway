# New API in Blood

A rewrite of [New API](https://github.com/QuantumNous/new-api) in the [Blood](https://github.com/anomalyco/blood) language: an AI gateway and its web console.
It is a modified version, started in December 2026, and not an official New API release.

## What works

- First-run setup, sign in, sign up, sign out, session refresh, list of signed-in devices.
- Overview and dashboards: balance, usage, charts by model and by user, announcements, API addresses, FAQ.
- Channels: list, filter, sort, create, edit, enable, disable, delete, connection test.
- API keys: list, filter, create, edit, copy, enable, disable, delete, quota, expiry, group and model limits.
- Models, their prices, and vendors.
- Users: list, create, edit, enable, disable, promote, delete, adjust quota.
- Redemption codes and the wallet that takes them.
- Usage logs.
- System settings: all 39 pages open and save. Settings that nothing uses yet say so when saved.
- `POST /v1/chat/completions`, `/v1/completions`, `/v1/embeddings`, `/v1/responses` and `/v1/moderations`, plain and streaming, billed by token and group ratio.
- A failed request goes on to the next channel, as set under Request policies. New API may ask the same channel twice; this version never does.
- Rate limits per user and per group, and switching off channels whose account stopped working.

## What does not work yet

- Pages: public home page, Playground, Chat, Model Square, Rankings, Audit, Task and Drawing Logs, Deployments, Subscriptions, System Info, Plugins, Request processing.
- Upstreams that do not speak the OpenAI format, such as Claude and Gemini in their own formats.
- Online payment, invitation rewards, check-in, e-mail, sign-in through other sites, passkeys, two-factor sign-in.
- Console languages other than English, themes, exports, batch and tag modes, model fetch, channel balance, model and price sync.
- In the settings: session affinity rules, scheduled channel checks, model price table (prices are set under Models), group ratio exceptions, performance figures and log files. Notices show as plain text, not Markdown.
- A channel test uses the channel's test model; choosing several models in one test is missing.
- Buttons for unfinished features answer "Not part of this version yet".
- Blood is pre-alpha and its TLS code has not been audited. Do not put this on the public internet with real keys yet.

## Run

Needs Blood 0.0.23.

```sh
sh tools/build-web.sh dist
blood build server.main -o gateway
PORT=3000 SQLITE_PATH=data.db WEB_DIR=dist ./gateway
```

Then open http://localhost:3000. The server listens on this computer only, unless `LISTEN_ALL=1` is set.

## Check

```sh
blood check --all-errors
blood test
node tools/flow.cjs http://localhost:3000 shots   # needs Playwright and an empty database
```

## Licence

GNU AGPL v3, as the original, see `LICENSE`. Frontend design and development by New API contributors.
The original project is https://github.com/QuantumNous/new-api. If you run a changed copy for other people, give them its source.
`vendor/blood-web` is under the MIT licence.
