# Threat Model

Priority risks are broken access control, IDOR, credential attacks, XSS, CSRF, malicious uploads, webhook forgery/replay, duplicate payments, reservation races, inventory overselling, secret leakage, and denial of service.

Controls include server-side RBAC, object ownership checks, Argon2id, secure cookies, CSRF defenses, CSP-compatible UI, schema validation, upload restrictions, signed webhooks, idempotency keys, database constraints/transactions, rate limits, audit logs, and least-privilege credentials.
