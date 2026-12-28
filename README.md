# New API in Blood

A rewrite of [New API](https://github.com/QuantumNous/new-api) in the [Blood](https://github.com/anomalyco/blood) language: an AI gateway and its web console.
It is a modified version, started in December 2026, and not an official New API release.

## What works

- First-run setup, sign in, sign up, sign out, session refresh.
- Channels: list, filter, sort, create, edit, enable, disable, delete.
- API keys: list, filter, create, edit, copy, enable, disable, delete, quota, expiry and model limits.
- `POST /v1/chat/completions`, plain and streaming, billed by token, with a usage log.

## What does not work yet

- Buttons for unfinished features answer "Not part of this version yet": channel test, balance, model fetch, batch, tag and drag modes, export, language, theme, date range.
- Dashboard, wallet, users, models and system settings pages are placeholders.
- Only upstreams that speak the OpenAI format. A failed request is not retried on another channel.
- Groups and prices are fixed at the defaults, and there is no rate limiting.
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
