# Rally Court AI Brain

## Reservation calendar views

- The reservation scheduler has a detailed Month view and a collapsible Year view.
- Year view presents all 12 months as responsive cards containing weekday initials and date buttons only; reservation, holiday, closure, and fully reserved states remain color-coded.
- Year navigation moves one year at a time. Selecting a date card returns to Month view for that month and date, where normal availability and reservation validation continue.
- Month view remains the booking surface and retains past-date warnings, holiday restrictions, availability slots, and reservation details.

## Header session actions

- Logout belongs in the top-right header action group immediately after the Light/Dark mode control; it is no longer rendered in the sidebar.
- The desktop control shows the logout icon and label. At mobile widths it becomes an icon-only 40px touch target with `title` and `aria-label` preserved.
- The notification, theme, and logout controls remain grouped and right-aligned as the viewport changes.

## Authenticated role visibility

- The persistent sidebar account card displays the signed-in user's role directly beneath their name so test accounts can be distinguished immediately.
- The profile dialog displays every assigned role, not only the primary role. The User Management grid uses the same shared role-badge presentation.
- Role labels come from the authenticated API profile (`role` and `roles`) and must never be inferred from visible navigation items or client-side route access.
- Role badges are informational. API authorization remains the security boundary and the source of truth for permissions.
- Distinct, responsive badge colors identify Super Administrator, Administrator, Court Manager, Cashier, Inventory Staff, and Customer roles while remaining readable in light and dark themes.

## Reservation payment holds and cancellation

- `AWAITING_PAYMENT` reservations are checkout holds, not confirmed bookings, and must not appear as reserved calendar events.
- Closing or cancelling an unpaid reservation checkout calls the cancellation endpoint, cancels pending payment records, and changes the reservation to `CANCELLED`.
- Calendar occupancy is based on `CONFIRMED`, `CHECKED_IN`, and `COMPLETED` reservations only.


## Account credit, unconsumed refunds, and loyalty points

- A confirmed reservation that ended at least 24 hours ago is eligible for automatic account credit only when it was not checked in or completed. Released products and consumed reservations are excluded.
- Successful payments from an eligible unconsumed reservation are moved to the customer's stored `creditBalanceMinor`; the reservation becomes `REFUNDED`, its payments become `REFUNDED`, and committed but unreleased product stock is restored.
- `AccountCreditTransaction` is the immutable ledger for credits and spending. Account credit can fund reservation deposits and customer-linked POS sales.
- Loyalty points use one point per PHP 100 of confirmed reservation or completed customer-linked sale, with a minimum of one point. `LoyaltyPointTransaction` prevents duplicate awards and provides the administrator audit trail.
- Only Super Administrators and Administrators may access the Point System leaderboard. Customers receive upcoming-reservation and credit notifications but do not see internal point totals.
- Past-date calendar warnings are anchored above the exact date cell that triggered them and automatically disappear after five seconds.

## Past reservation date invariant

- A new reservation start time must be strictly later than the server's current time. Past calendar days remain visible for history, but cannot initiate a new booking.

## Administrator-managed holiday operations

- Imported holidays are informational calendar labels and default to Open; a provider record must not close bookings by itself.
- `Holiday.classification` supports `PUBLIC_HOLIDAY`, `REGULAR_HOLIDAY`, `SPECIAL_NON_WORKING`, `SPECIAL_WORKING`, and `OBSERVANCE`.
- Choosing `REGULAR_HOLIDAY` in Settings suggests Closed, but the administrator can immediately reopen it.
- `Holiday.adminManaged` protects the administrator's classification and Open/Closed choice from later provider synchronization.
- Only an active holiday with `closed = true` blocks reservation creation.
- Open holidays can use date-valid promotions configured under Settings > Promotions.

## Global holiday rules

- `GlobalSetting` is the single source of truth for the deployment country, optional ISO subdivision/state code, and IANA timezone.
- `Holiday` stores imported and manual dates, localized and English names, holiday types, origin, active state, and whether bookings are closed.
- Holiday data is synchronized from Nager.Date for the previous, current, and next year. The API stores the results; normal calendar loading uses PostgreSQL rather than calling the provider each time.
- The reservation calendar receives holidays from `/api/v1/reservations/calendar` and visually distinguishes public/special holidays from bookings and fully reserved dates.
- Reservation creation converts the requested start time into the configured timezone and rejects a date when an active `closed` holiday exists.
- Administrators and Court Managers configure this under Settings > Holidays & timezone. Use two-letter ISO country codes, optional subdivision codes, and IANA timezone names such as `Asia/Manila`.
- Manual company closure dates use source `MANUAL`; synchronized records use source `NAGER_DATE`.

## Multi-court reservation pricing

- A single reservation checkout may contain one or more `ReservationCourt` lines. The legacy `Reservation.courtId` remains the primary court for backward compatibility.
- Each court line snapshots its hourly rate and calculated line total. Selecting the same court again toggles/removes it; it must never accumulate duplicate charges.
- Court subtotal is the sum of selected-court lines for the chosen duration. Promotions apply to court charges, then product add-ons are added. The deposit is 50% of the final total.
- Availability, closure, and overlap checks must pass for every selected court before the grouped reservation is created.

## Reservation product selection UX

- Reservation add-ons use a grid plus an `Add item` picker instead of rendering the entire inventory in the booking form.
- Search covers product name, category, SKU, barcode, and description. The picker shows product imagery, pricing, stock, barcode/SKU, and QR identity before selection.
- Only selected products appear in the reservation grid. Quantity changes immediately recalculate line totals, add-on totals, reservation totals, and the required deposit.

## Reservation lifecycle and add-on policy (December 3, 2026)

- A reservation becomes immutable when its end time has passed or it is completed/consumed, cancelled, refunded, or expired. Enforce this in the API even when the UI hides actions.
- Reservation creation may contain multiple `ReservationItem` rows. Product quantity, unit price, and line total are snapshotted so later catalog price changes do not alter the booking.
- A paid deposit is an accounting record and must never be silently recalculated. Products requested after deposit/payment are processed as a separate POS sale (optionally referencing the reservation in a future enhancement), preserving both receipts and the payment audit trail.
- Products attached before the initial reservation payment are part of the reservation total. Inventory is committed when the reservation becomes fully paid.

## Purpose

Build a production-grade court reservation platform using the supplied Rally Court/SportHub screenshots as the visual reference. Replace legacy branding with Rally Court.

## Non-negotiable decisions

- A reservation may contain product add-ons; the server owns pricing, stock validation, payment totals, and inventory commitment.
- Reservation deposits confirm the booking but add-on release requires the reservation to be fully paid.
- Customers can resume a pending deposit or initiate a balance payment from their reservation grid.
- Product barcode and QR label values are unique operational identifiers; product images reduce POS selection errors.

- Session inactivity is enforced client-side at four minutes warning and five minutes logout; server sessions remain revocable.
- Email delivery accepts either Brevo HTTPS API credentials or Brevo SMTP relay credentials and remains API-side only.
- Browser cash sales calculate tender/change server-side and open an auto-print receipt; a physical drawer is triggered by the configured POS printer driver.
- Court selection is searchable and a fresh empty database receives a safe starter court catalog.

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

Authenticated, PostgreSQL-backed create and list workflows for customers, users/invitations, courts, products, reservations, and sales. The admin shell also includes role visibility, inactivity timeout, login redirect, responsive authentication, and collapsible navigation.

## Transaction contracts

- Reservation prices are calculated by the API from the court hourly rate and duration.
- Reservation creation uses a serializable transaction and rejects schedule overlaps for the same court.
- Sale totals are calculated by the API from stored product prices.
- A sale and its inventory deduction happen in one serializable PostgreSQL transaction; insufficient stock rejects the sale.
- Sales support multiple product lines; the API merges duplicate products, recalculates every line from authoritative product prices, and atomically deducts all inventory or rolls the entire sale back.
- Financial, inventory, reservation, and administrative creates write audit records.
- Failed sale payments restore inventory; retrying them reclaims stock transactionally before opening a new checkout. Pending payments reuse their existing stock hold.
- Reservations validate court overlap, configured weekly hours, and exceptional closure periods before persisting.
- A reservation requires a 50% deposit. It remains `AWAITING_PAYMENT` until the deposit succeeds, then becomes `CONFIRMED`.
- Promotion validity and discount percentage are server-authoritative; the API calculates discount, total, and deposit.

## Session timeout contract

- Warn after 4 minutes of inactivity and show a 60-second countdown.
- Logout at 5 minutes and redirect to `/login`.
- Mouse, keyboard, scroll, click, and touch activity reset the timer while no warning is open.
- Continue Session resets the full timeout; Logout Now immediately clears the local session.
- Server-side session revocation will accompany the authentication API.

## Development login and mobile testing

- Authentication is database-backed. The shell identity must always come from `GET /api/v1/auth/me`; no hard-coded account name or email may appear.
- Use `admin@rallycourt.local` / `RallyCourt!123` only for the seeded administrator.
- Vite permits Cloudflare Quick Tunnel subdomains only; host validation remains enabled for other domains.
- Authentication pages use a compact mobile card capped at 340px, retain 44px touch targets, and tighten further on screens below 380px wide or 700px tall.

## Role and access contract

- Public registration always assigns the `Customer` role; clients cannot choose a privileged role during sign-up.
- Supported roles are Super Administrator, Administrator, Court Manager, Cashier, Inventory Staff, and Customer.
- Super Administrators and Administrators manage user roles and account status from the searchable User Management grid.
- Users may have multiple roles. Role updates replace the complete assignment set, require at least one role, and write an audit record.
- The active Super Administrator cannot remove their own Super Administrator role or suspend their own account.
- Customer access is limited to reservations, purchases, their own profile, and personal appearance settings. Administrative APIs enforce permissions independently of navigation visibility.

## Next work

Brevo invitation delivery, edit/delete workflows, payment adapters, reservation tickets, and expanded reports.

## Admin experience

- All interactive buttons use a pointer cursor and accessible labels or hover titles.
- Customer and user identities open a responsive profile card with contact, activity, role, status, and QR identity data.
- The responsive header includes an unread notification badge and an icon-only theme switch.
- The sales screen is a multi-line POS grid. Cash completes immediately; GCash uses PayMongo hosted checkout; Stripe/Card uses Stripe Checkout; PayPal uses Orders checkout; bank transfer remains pending with configured instructions. Electronic payments stay pending until server-side provider verification succeeds.
- Local development defaults to `PAYMENT_MODE=demo`, which displays provider-specific simulated checkout without charging money. Production must use `PAYMENT_MODE=live`.
- Completed sales expose an API-rendered, escaped 80 mm receipt suitable for the browser print dialog and installed POS printers.
- Confirmed reservations expose an API-rendered 80 mm acknowledgment containing schedule, court amenities, deposit paid, and remaining balance.
- Reports always query current PostgreSQL products, completed sales, revenue, and bookings; the UI contains no placeholder counts.
- Admin reservations can search/select a customer. Customer-role reservations automatically use the authenticated account.
- Court setup supports descriptions, locations, amenities, image URLs, weekly operating hours, and exceptional closures.
- Reservation creation sends a backend-owned acknowledgment email to the customer and an operational notification to `ronsynt@yahoo.com` when Brevo is configured.
- Notification items contain a destination path and navigate to the relevant module when clicked.
- New sales begin with an empty product selector; inventory products are never silently preselected.
- Authentication uses the Rally Court app icon. Reservation, sales-cart, and court-management imagery use the approved branded assets.
- Registration requires password confirmation and six-digit email verification. Verification codes are hashed, expire after 15 minutes, and lock after five failed attempts.
- Authenticated users can edit their own profile details and upload JPEG, PNG, or WebP photos up to 5 MB; the browser validates, resizes to 1024px, and compresses to WebP before persistence.
- Customer Management is role-driven. Every user assigned the Customer role appears even when their optional profile record is incomplete.
- The Reservations page contains a role-scoped monthly calendar: administrators see all reservations and customers see only their own records. Calendar dates distinguish reservations, closures/holidays, fully reserved days, and vacancies.
- Courts default to daily operating hours of 09:00-21:00 unless an administrator configures a different weekly schedule. Exceptional closures override weekly availability.
- Dashboard cards, current-month metrics, seven-day revenue trend, percentage change, and upcoming reservations are loaded from PostgreSQL and are scoped to the signed-in user where appropriate.
- Reservation checkout and Sales checkout share the same client payment event and provider-styled payment modal.
- Reports are defined by the API in `reports.ts`; the web client renders only the report catalog, parameters, summaries, and table data returned by the backend.
- Invitations are for unregistered email addresses. They expire after 72 hours, carry the assigned role, lead to registration/password setup, and still require a six-digit email verification before sign-in.

## Commands

- `pnpm install`
- `pnpm dev`
- `pnpm build`
- `pnpm typecheck`
- `pnpm test`
- `pnpm db:generate`
- `pnpm db:migrate`

## Repository separation and production topology

- The original `ronald-amancio/rally_court` repository remains the historical monorepo and local integration workspace.
- Production source is split into `ronald-amancio/rally-court-web` for React/Vite and `ronald-amancio/rally-court-api` for Express/Prisma.
- The web application targets Vercel and keeps browser calls under same-origin `/api/v1`; `vercel.json` proxies `/api/*` to Render.
- The API targets Render, binds Render's injected `PORT` on `0.0.0.0`, and uses Neon PostgreSQL through `DATABASE_URL`.
- `WEB_ORIGIN` must match the final Vercel origin. Brevo delivery on Render should use `BREVO_API_KEY`; SMTP credentials remain optional.

