# Rally Court

Rally Court is a secure sports-court reservation, customer, payment, sales, inventory, and reporting platform.

## Current milestone

Version `0.1.0` establishes the TypeScript monorepo, responsive reference UI, Express API, PostgreSQL data model, Redis-ready infrastructure, security baseline, Docker services, version reporting, and project documentation.

## Stack

- React, TypeScript, Vite, React Router
- Node.js, Express, TypeScript
- PostgreSQL with Prisma
- Redis for cache, queues, rate limits, and short-lived locks
- pnpm workspaces and Docker Compose

## Local setup

1. Install Node.js 22+ and pnpm 10+.
2. Copy `.env.example` to `.env`.
3. Run `docker compose up -d postgres redis`.
4. Run `pnpm install`.
5. Run `pnpm db:generate` and `pnpm db:migrate`.
6. Run `pnpm dev`.

Web: `http://localhost:5173`  
API health: `http://localhost:4000/api/v1/health`

See [AI_BRAIN.md](AI_BRAIN.md) and [PROJECT_STATUS.md](PROJECT_STATUS.md) before continuing implementation.

