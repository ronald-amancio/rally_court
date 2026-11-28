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

Routed admin shell, User Management and role controls, Celestial Meadows-style inactivity timeout, login redirect, validated database model, and security baseline.

## Session timeout contract

- Warn after 4 minutes of inactivity and show a 60-second countdown.
- Logout at 5 minutes and redirect to `/login`.
- Mouse, keyboard, scroll, click, and touch activity reset the timer while no warning is open.
- Continue Session resets the full timeout; Logout Now immediately clears the local session.
- Server-side session revocation will accompany the authentication API.

## Development login and mobile testing

- Until the authentication API is implemented, any non-empty email and password can enter the development UI.
- Use `admin@rallycourt.local` / `RallyCourt!123` as the consistent temporary admin credential.
- Vite permits Cloudflare Quick Tunnel subdomains only; host validation remains enabled for other domains.
- Authentication pages use a compact mobile card capped at 340px, retain 44px touch targets, and tighten further on screens below 380px wide or 700px tall.

## Next work

Persistent authentication with Brevo verification, server-enforced RBAC, module CRUD APIs, court availability, reservation transactions, payment adapters, tickets, and reports.

## Commands

- `pnpm install`
- `pnpm dev`
- `pnpm build`
- `pnpm typecheck`
- `pnpm test`
- `pnpm db:generate`
- `pnpm db:migrate`

