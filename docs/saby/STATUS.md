# Saby integration — blocked contract verification

Branch: `review/vitrina-saby-integration`, base `47f99ae`. **This is not a completed Saby integration or a V2.1 release. Do not deploy it as one.** No merge to work or production deployment was performed.

## Completed independent code

- `server/saby/queue.ts`: additive SQLite run/job/lease tables, per-scope duplicate-run prevention, global worker fencing across SQLite connections, priority for stock/prices, unique job keys, heartbeat, crash recovery, bounded retries/backoff/Retry-After delay, pause/resume/cancel, manual retry, progress and completion checks. Credentials and raw vendor error messages must not enter payloads/history.
- `server/saby/photo-download.ts`: bounded HTTPS GET transport with an explicit host allowlist, validated/pinned public DNS answers, TLS hostname verification, no SBIS credentials/cookies, per-hop redirect checks, transfer/byte/time limits, cancellation and HTTP conditional validators. This layer does **not** certify image format or publish downloaded bytes; decoder/storage/ML integration is not implemented yet.
- 13 new unit tests verify these internal contracts, including 300 **queue jobs**, not 300 imported Saby products. They are not claimed to be official API response fixtures.
- Queue construction adds only namespaced tables and leaves SQLite user_version=3, products, SKUs and settings untouched. Backup/restore of an unfinished queue with a preserved manual product was tested. Old v3 code ignores extra tables.

Neither module is wired into the production entrypoint or admin UI. No external API client, token exchange, scheduler, Saby product importer, variant mapper, publication, or automatic ML processing is presented as working. No decorative integration switches were added. Existing V2, authentication, manager flow, AI restrictions, release.py and frontend are unchanged.

## Why implementation stopped

The required official docs cannot be reached from this Cloud environment. The actual request to
`https://saby.ru/help/integration/api/app_sale/sale_delyvery/catalog`
failed **before reaching the origin**, with `CONNECT tunnel failed, response 403` from the enforced Cloud proxy. The current allowlist contains package-manager hosts but none of `saby.ru`, `api.sbis.ru`, `online.sbis.ru`.

A scoped network-change request preserving package_managers and adding exactly those three hosts returned: **“The confirmation did not complete. No settings changed.”** Rechecking environment status confirmed no added hosts. No attempt was made to bypass this policy via alternate proxies, IPs or mirrors.

The owner-provided endpoint addresses are recorded below, but addresses alone do not specify query parameters, OAuth response fields/expiry, pagination, folder traversal, variants, stock dimensions, image link authorization or rate limits. Those contracts will not be invented or inferred from unofficial SDKs.

| Method | Owner-confirmed address                                | Still requires official schema                     |
| ------ | ------------------------------------------------------ | -------------------------------------------------- |
| POST   | `https://online.sbis.ru/oauth/service/`                | token fields, lifetime and error semantics         |
| GET    | `https://api.sbis.ru/retail/v2/nomenclature/list`      | selectors, folders, pages/cursors, completeness    |
| GET    | `https://api.sbis.ru/retail/nomenclature/price-list`   | selectors and price representation                 |
| GET    | `https://api.sbis.ru/retail/nomenclature/{externalId}` | characteristics, size/model linkage, image records |
| GET    | `https://api.sbis.ru/retail/nomenclature/balances`     | organisation/warehouse and per-variant quantities  |
| GET    | `https://api.sbis.ru/retail/company/list`              | organisation and sales-point identifiers           |
| GET    | `https://api.sbis.ru/retail/company/warehouses`        | selection parameters and warehouse identifiers     |

## Required next step

Allow `saby.ru`, `api.sbis.ru`, `online.sbis.ru` in the selected Cloud environment's network settings, keeping existing grants. If the running environment cannot extend its published policy, its configuration owner must update that policy. Alternatively provide an export of the exact official documentation, including request/response examples and limitations. Do not provide secret values in chat.

Then read all owner-supplied pages, freeze verified transport contracts and realistic fixtures, implement the read-only OAuth/API adapter, persistent import/sync and identity mapping, image storage/ML adapter and staff controls, and run integration/regression/Docker tests. Confirm actual Saby permissions/tariffs from those sources; no tariff or commercial-account compatibility is asserted now. Real connection acceptance requires server-side credentials configured on the VPS later.

Until then there is no verified initial five-product import, no bulk import, no Saby admin screenshot and no honest V1→V2.1 installation command to provide. The existing V2 updater is left unchanged. SBIS and YES US data/settings were never accessed or modified.

## Verification

- `npm test`: 48 tests passed (35 existing + 13 independent queue/transport tests).
- `npm run build`: TypeScript and production Vite build passed; frontend bundle unchanged.
- Existing GitHub Actions will also run Python release tests, browser regressions and Docker builds on this review branch. Their results must be checked before being reported as passed.
