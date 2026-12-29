# New API in Blood

A rewrite of [New API](https://github.com/QuantumNous/new-api) in the [Blood](https://github.com/anomalyco/blood) language: an AI gateway and its web console.
It is a modified version, started in December 2026, and not an official New API release.

## What works

- First-run setup, sign in, sign up, sign out, session refresh, list of signed-in devices, consent to the user agreement and privacy policy.
- E-mail through SMTP or Resend: codes for new accounts, password resets, changing the address, address rules. Sign-in through GitHub, Discord, LinuxDO, OpenID Connect, Telegram, WeChat and OAuth providers of your own (templates, discovery, paths into the reply, rules about who may enter); linking and unlinking them, also for administrators, and proving who one is with them.
- Passkeys: sign-in, second step after a password, proof before a sensitive change, and a change of domain that keeps older passkeys working. Keys may be ES256, EdDSA or RS256.
- Two-factor sign-in with backup codes, Turnstile, daily check-in, and menu entries an administrator hides.
- The public home page and its footer, Rankings, and chat presets: pages inside the console, apps that open from an API key, CC Switch and AstrLink.
- Overview and dashboards: balance, usage, charts by model and by user, announcements, API addresses, FAQ, Uptime Kuma status, model health.
- Pictures and videos: the Midjourney routes under `/mj` and videos through `/v1/videos` and `/v1/video/generations` (OpenAI channels and Sora). Orders are followed until they are done, a failed one is paid back, and Task Logs shows them with their results.
- Plugins: the JavaScript plugins that New API ships (Alibaba, Doubao, Google, Hailuo, Kling, Suno, Vidu and others) run in an interpreter written in Blood, in `js/`. The page lists them, shows source, versions, differences, billing parameters and permissions, tries out a plugin, takes uploads and offers the marketplaces.
- Channels: list, filters by status, provider and group, hidden columns, sort, create, edit, copy, enable, disable, delete, models fetched from the provider, balances of one or all channels, tests of one or many models on an endpoint of choice, and scheduled tests that switch channels off and on.
- API keys: list, filter, create, edit, copy, enable, disable, delete, quota, expiry, group and model limits, and the list of API addresses. The tables of keys, users, codes, models and vendors have columns that can be hidden.
- Many channels at once: batch mode, tag mode with settings for a whole tag, and a helper for model redirects with rules for many names.
- Models of the providers: a preview of new and lost models before anything changes, scheduled checks of the watched channels, and automatic additions where wanted.
- Notices of a low balance and of channels that were turned off or on, by e-mail, webhook, Bark or Gotify, with a filter (SSRF protection) on the addresses people may enter.
- Prices and descriptions of models taken over from elsewhere: a comparison of several sources (another New API, OpenRouter, models.dev, any address with a price list), a preview before anything is saved, and an adjustment by the exchange rate. Models in use without an entry are listed.
- Models, their prices, and vendors. Model Square with filters, price table and a page for each model.
- Users: list, create, edit, enable, disable, promote, delete, adjust quota.
- Deployments at io.net: the list, starting one, its details, containers and logs, changing, renaming, extending and ending it.
- Redemption codes, the wallet, invitation rewards, and online top-up through Stripe Checkout, Creem, Waffo, Waffo Pancake or an Epay gateway with MD5 or RSA signatures.
- Subscription plans: bought with balance, through Epay, Stripe, Creem or Waffo Pancake, or given by an administrator; quotas that fill up again, group changes while a plan lasts, a limit per person, and the choice of what pays first.
- Playground: streamed replies, editing, asking again, parameters, reasoning, export.
- The state of a vLLM or SGLang server behind a channel (version, models, load, rates since the last reading), saved as a file if wanted, and new redemption codes as text or as a Markdown table.
- Request processing: instances of plugins that check or change chat requests and replies, for all requests, chosen groups, models or channels; an editor that tries them, a dry run, and what they did in the usage log.
- Usage Logs with details, time ranges, columns and CSV export, Audit Logs, and System Info with servers, background tasks and log cleanup.
- The console in seven languages: English, Vietnamese, Chinese (simplified and traditional), French, Japanese and Russian.
- A search over all pages (Ctrl K), and theme settings: colours, letters, corners, density, sidebar, width and direction.
- System settings: all 39 pages open and save. Settings that nothing uses yet say so when saved.
- `POST /v1/chat/completions`, `/v1/messages` (Claude) and `/v1beta/models/...:generateContent` (Gemini), to channels that speak any of the three, plain and streaming, with tools, images and thinking.
- `/v1/completions`, `/v1/embeddings`, `/v1/responses` and `/v1/moderations`, to channels in the OpenAI format only.
- Billing by token and group ratio. The input price is set aside before a request goes out, from the plan or the wallet, and the rest is given back or taken afterwards, also when the server was stopped in between. Long streams are kept open with pings if the settings say so. A failed request goes on to the next channel, as set under Request policies. New API may ask the same channel twice; this version never does.
- A conversation stays on the channel that answered it (session affinity), rate limits per user and per group, and switching off channels whose account stopped working.

## What does not work yet

- System Info has no management of log files, and logs leave out request policy decisions.
- Payment methods named by a react-icons name show no picture; a picture address works.
- Passkey attestation is not checked, and domains are not compared with the public suffix list. Tested with Chromium's virtual authenticator, not with a real device.
- E-mail needs a server with TLS 1.3 and a valid certificate; there is no way to skip the check, and no NTLM sign-in.
- Price sync takes no prices for images and audio, and shows prices by formula without being able to take them. The sources are asked one after another. The order of the Model Square and the prefill groups are missing.
- Channel options of the tabs "Request & Response" (except the instances of request processing) and "Channel Extra Settings" (overrides, proxy, HTTP version), and the floating panel that sets up redirects from a list of fetched models. On a phone the bar for marked channels is shown here, while New API hides it.
- Plugins: those that relay chats (they are listed, but do not run), the `openai_image` and `openai_responses` protocols, streamed submissions, Vertex AI's signed sign-in, `utils.fetch`, and prices by formula. Channel types that only exist through a plugin of your own can't be picked in the channel form.
- Request processing works for chat requests, with the plugins for filtering, redaction, parameter override and automatic thinking. Content moderation calls other services and image compression needs an image encoder, so both can be set up but not turned on. Files inside a request are not read, tasks and Midjourney requests are not covered, and the visual editor for overrides, the permission to read inline media and the sample picture are missing. Lists are ordered with arrows. Refused requests are always written to the log.
- The marketplace fills in the upload window instead of having its own install window; it shows no readme or change log, has no button to update everything, and does not check a list of withdrawn plugins.
- Sora through `/v1/responses`, the notification address of a Midjourney order, and prices of tasks in steps.
- Saved but without effect: worker proxy, Grok, disk cache and performance monitor, dashboard defaults (as in the original), model price table (prices are set under Models), log files.
- Session affinity follows the two standard rules only, the thinking blacklist takes no `re:` patterns, and scheduled tests run one at a time.
- Thinking effort is taken from the request and from the usual name endings, but not from `@effort:` or `@thinking:` in a model name, nor from DeepSeek's `-none`, `-low` and `-max` endings.
- Prices for images and audio, and prices in steps or by formula, are missing. The rows on the Group Pricing page can be dragged with a mouse only; on a phone use the arrows.
- A channel test can use chat, Responses, Claude, Gemini and embeddings endpoints, but not image generation, reranking or response compaction. Redirects can't be set from a list of fetched models.
- Model pages leave out the rate limit table, because the original fills it with example figures.
- Buttons for unfinished features answer "Not part of this version yet".
- Notices are drawn as Markdown without raw HTML, formulas or diagrams. Balances and usage follow the display currency; the price of a model is always typed in dollars.
- Payment, e-mail, sign-in services (Telegram, WeChat and your own providers included), io.net, Midjourney, Sora, Claude, Gemini and Uptime Kuma were tested against stand-in servers only, never with real accounts.
- Blood is pre-alpha and its TLS code has not been audited. Do not put this on the public internet with real keys yet.

## Run

Needs Blood 0.0.23.

```sh
sh tools/build-web.sh dist
blood build server.main -o gateway
PORT=3000 SQLITE_PATH=data.db WEB_DIR=dist ./gateway
```

Then open http://localhost:3000. The server listens on this computer only, unless `LISTEN_ALL=1` is set.

`PLUGINS_DIR` is the folder of the built-in plugins, `plugins` by default. `NODE_NAME` is the name of this server on System Info.

Only for tests, `STRIPE_URL`, `TURNSTILE_URL`, `RESEND_URL`, `OAUTH_STAND_IN`, `PAY_STAND_IN`, `IONET_URL` and `SYNC_UPSTREAM_BASE` name stand-ins for Stripe, Turnstile, Resend, the sign-in services, Creem with both Waffos, io.net, and the catalogue of model descriptions.
For Stripe, let it call `https://your-address/api/stripe/webhook` with the events `checkout.session.completed`, `checkout.session.expired`,
`checkout.session.async_payment_succeeded` and `checkout.session.async_payment_failed`.
Creem calls `/api/creem/webhook`, Waffo `/api/waffo/webhook`, and Waffo Pancake `/api/waffo-pancake/webhook/test` and `/api/waffo-pancake/webhook/prod`.

## Check

```sh
blood check --all-errors
blood test
python3 tools/effects.py ./gateway                  # settings that change what the server does; own database
python3 tools/ping.py ./gateway                     # pings in quiet streams; own database
python3 tools/tasks.py ./gateway                    # Midjourney and videos with a stand-in provider; own database
node tools/gates.mjs http://localhost:3000          # Creem, Waffo, Waffo Pancake and Epay with RSA; see its first lines
node tools/rigs.mjs http://localhost:3000           # deployments, against tools/mock-ionet.cjs
python3 tools/sieves.py ./gateway                   # request processing in five formats, against recorded answers of New API; own database
python3 tools/plugins.py ./gateway                  # orders through plugins with a stand-in provider; own database
blood build jsrun.main -o jsrun && node tools/plugins-diff.mjs ./jsrun   # every plugin hook, compared with Node
python3 tools/billing.py                           # see its first lines
RUN=folder node tools/settings-flow.cjs             # own database
RUN=folder node tools/formats.mjs                   # official OpenAI, Claude and Gemini clients
node tools/flow.cjs http://localhost:3000 shots     # empty database
node tools/{account,auth,chat,playground,square,pay,stripe,twofa,passkey,checkin,audit,logs,system,plans,channels,flocks,sync,notices,groups,cache,currency,look,signin,takeout,tasks,gates,rigs,plugins,sieves}-flow.cjs # a test server; the first lines of each say what it needs
```

The browser tests need Playwright. Browsers allow passkeys on localhost only, so `tools/passkey-flow.cjs` wants `http://localhost:PORT`. They change settings and balances, so never run them against a real server.
The texts in `web/public/locales` come from New API: `python3 tools/locales.py PATH_TO_NEW_API` renews them.

## Licence

GNU AGPL v3, as the original, see `LICENSE`. Frontend design and development by New API contributors.
The original project is https://github.com/QuantumNous/new-api. If you run a changed copy for other people, give them its source.
The files in `plugins` are New API's own, unchanged, under the same licence.
`vendor/blood-web` is under the MIT licence.
