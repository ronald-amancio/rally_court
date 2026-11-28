# System Architecture

```mermaid
flowchart TD
  W[React Web] --> A[Express API]
  A --> P[(PostgreSQL)]
  A --> R[(Redis)]
  A --> Q[BullMQ Worker]
  Q --> P
  Q --> E[Brevo and Payment Providers]
```

The modular monolith keeps business transactions in one deployable API while isolating domain modules. PostgreSQL owns durable state. Redis accelerates reads and coordinates jobs but is not authoritative.
