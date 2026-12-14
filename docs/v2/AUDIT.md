# V2 audit — 14 December 2026

Base: work / 03dc63a, confirmed against FETCH_HEAD before branching. Review branch: review/vitrina-v2-premium. Production was not accessed or deployed.

React/Vite frontend, Express API, SQLite v3 WAL, immutable uploads, Telegram HMAC sessions, admin allowlist, CSRF/Origin; snapshot checkout and backups already implemented. Existing data and auth contracts remain authoritative. No database or volume reset is required.

UI problems: historical light/dark CSS layers, inconsistent radii and type, square product imagery, fixed edge-to-edge navigation, unconditional fullscreen request, missing viewport/fullscreen event handling, absent reduced-motion-aware branding. Safe insets are composed from system + Telegram content insets then compared against CSS env (not added again).

Implementation sequence: semantic tokens and complete UI refinement; safe Telegram expanded mode and branding; admin refinement; optional CPU segmentation prototype only after model provenance/license verification and resource measurements; isolated integration and regression tests; visual review and release/rollback instructions. Model output must never overwrite source media.

No production credentials, domain, admin IDs, SQLite schema, commercial assortment or Docker volumes will be changed by the visual stages. AI is opt-in and cannot be a dependency of catalogue startup. Real Telegram iPhone and the 1-vCPU production VPS remain explicit acceptance targets, not outcomes inferred from Chromium.
