# Rally Court AI Brain

## Purpose

Build a production-grade court reservation platform using the supplied Rally Court/SportHub screenshots as the visual reference. Replace legacy branding with Rally Court.

## Non-negotiable decisions

- PostgreSQL is the source of truth. Redis is never authoritative.
- Money is stored in integer minor units (centavos).
- The server calculates price, discounts, roles, and payment status.
- Reservations require database-backed overlap protection; Redis alone is insufficient.
- Payment completion requires a verified webhook or provider verification.
- Unsafe writes are not blindly retried. Use idempotency, an outbox, jobs, and compensation.
- Credentials belong in environment variables and must never be committed.

## Architecture

- `apps/web`: React customer/admin web application.
- `apps/api`: Express REST API under `/api/v1`.
- `apps/worker`: planned BullMQ job processor.
- PostgreSQL: users, courts, reservations, pricing, payments, tickets, sales, inventory, audit, outbox.
- Redis: cache-aside data, rate limits, queues, idempotency, short-lived coordination.

## Versions

- Overall: `0.1.0`
- Web: `0.1.0`
- API: `0.1.0`

## Current work

Foundation, responsive shell, working light/dark theme, version endpoint, validated database model, and security baseline.

## Next work

Authentication with Brevo verification, full RBAC, court availability, reservation transactions, payment adapters, tickets, customer profiling, sales/inventory, and reports.

## Commands

- `pnpm install`
- `pnpm dev`
- `pnpm build`
- `pnpm typecheck`
- `pnpm test`
- `pnpm db:generate`
- `pnpm db:migrate`

