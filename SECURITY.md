# Security Policy

Do not report credentials in public issues. Rotate any secret exposed in logs or commits immediately.

The application uses secure headers, strict origin validation, request-size limits, server-side validation, rate limiting, Argon2id-ready password storage, database authorization, idempotency, signed payment webhooks, and audited state transitions. Security-sensitive functionality must include automated tests before release.
