# Project Status

## December 5, 2026 - Collapsible yearly reservation calendar

- Added a Month view / Year view toggle to the reservation scheduler.
- Added a responsive 12-card annual calendar with date-only month cards.
- Preserved color indicators for reservations, holidays, closures, and fully reserved dates.
- Selecting an annual date opens its detailed month without bypassing booking validation.

## December 5, 2026 - Responsive header logout

- Moved Logout from the bottom of the sidebar to the header beside the Light/Dark mode button.
- Added responsive behavior that retains the label on desktop and uses an accessible icon-only control on smaller screens.
- Kept notification, theme, and session actions aligned across desktop and mobile layouts.

## December 5, 2026 - Signed-in user role visibility

- Added authenticated role badges beneath the current user's name in the persistent sidebar account card.
- Updated the profile dialog and User Management grid to display all assigned roles consistently.
- Added responsive, role-specific styling for desktop, collapsed navigation, and mobile layouts.
- Kept authorization server-controlled; the new badges only present role data returned by the authenticated API.

## December 3, 2026 - Pending reservation checkout release

- Reservation calendar occupancy is now limited to confirmed, checked-in, or completed reservations.
- Cancelling an unpaid deposit checkout marks its payment and reservation as cancelled so the selected court is released.


## December 3, 2026 - Account credit and customer point system

- Added stored customer credit balances and auditable credit/refund transactions.
- Added 24-hour reconciliation for confirmed reservations that expired without check-in or completion, including restoration of unreleased product stock.
- Added customer refund history, available-credit summary, and detailed upcoming-reservation notifications.
- Added account-credit payment for reservation deposits and customer-linked POS purchases.
- Added administrator-only Point System navigation with descending leaderboard, grid view, and KPI-card view.
- Added loyalty point transaction history based on confirmed reservations and completed sales.
- Anchored past-date warnings directly above the clicked calendar date.

## December 3, 2026 - Past reservation date protection

- Past-date reservation validation is enforced in the scheduler, reservation form, and API.

## December 3, 2026 - Administrator holiday controls

- Automatic holidays now default to Open rather than closing reservations automatically.
- Per-holiday classification and Open/Closed controls are available to administrators and Court Managers.
- Regular Holiday selection suggests Closed while remaining overrideable.
- Special non-working holidays can remain open for customer bookings and holiday promotions.

## December 3, 2026 - Global holiday calendar

- Country, optional subdivision/state, and IANA timezone are persisted in the API database.
- Automatic holiday sync covers the previous, current, and next year and stores regular/special holiday records.
- Holidays appear in the reservation calendar and closed holidays cannot be booked.
- Admin/Court Manager Settings includes a responsive holiday and timezone screen.
- Deployment step: run `corepack pnpm db:generate` and `corepack pnpm db:push`, then restart API and web processes.

## December 3, 2026 - Multi-court reservations

- Multiple courts can be selected and removed in one reservation.
- Court pricing grid and transparent checkout breakdown implemented.
- Backend grouped-court persistence and per-court conflict validation implemented.
- Calendar, reservation list, email, and receipt flows updated for multiple courts.

## December 3, 2026 - Reservation product picker

- Searchable Add Item popup implemented for reservation products.
- Reservation product grid implemented with images, barcode/SKU, price, stock, quantity, totals, and removal.
- Responsive desktop and mobile layouts included.

## December 3, 2026 update

- New Product uses a responsive desktop landscape layout.
- Past/consumed reservation mutation is blocked at API level.
- Multiple reservation products are supported through `ReservationItem` records and shown in booking details/receipts.
- Post-deposit extras follow the separate POS-sale policy to avoid changing an existing payment obligation.

## v0.1.0 foundation

- [x] Barcode and QR product labels with product imagery
- [x] Reservation product pre-orders and cashier preparation visibility
- [x] Resumable deposit and balance payment actions
- [x] Scannable reservation claim ticket with full-payment validation

- [x] Four-minute session warning and five-minute inactivity logout
- [x] Searchable reservation court selector with starter court catalog
- [x] Brevo API and Brevo SMTP email delivery
- [x] Cash POS tender, change, receipt, and printer-driven drawer workflow

- [x] TypeScript monorepo definition
- [x] Responsive React shell based on supplied dashboard screenshots
- [x] Express API with secure defaults, validation, error handling, and health/version routes
- [x] Initial PostgreSQL/Prisma domain model
- [x] Prisma schema enum validation corrected
- [x] React 19 theme-effect rendering issue corrected
- [x] PostgreSQL and Redis Docker services
- [x] Environment template and baseline documentation
- [x] Functional routes for every admin sidebar module
- [x] User Management with interactive role and status controls
- [x] Four-minute inactivity warning and five-minute login redirect
- [x] Compact mobile authentication layout for narrow and short phone screens
- [x] Brevo API email verification with secure six-digit codes and local development fallback
- [x] Persistent cookie authentication and database-backed sessions
- [x] Database-backed customer, invitation, court, product, reservation, and sale creation
- [x] Transactional reservation overlap validation and inventory-safe sales
- [x] Granular role assignment with Customer-by-default registration, searchable users, multi-role checkboxes, audited access updates, and protected administrative APIs
- [x] Hosted checkout initialization for PayMongo GCash, Stripe/Card, and PayPal, with server-side return verification
- [ ] Signed provider webhooks and automated failed-payment stock release
- [ ] Reservation ticket and QR workflow
- [ ] Customer profiling and dashboards
- [ ] Expanded reports and background worker
- [x] Clickable user and customer profiles with responsive identity QR presentation
- [x] Responsive notification center with unread badge and icon-only theme control
- [x] Multi-item point-of-sale checkout with transactional inventory deductions
- [x] User self-profile editing with photo, phone, address, biography, and birth date
- [x] Rally Court visual assets applied to authentication, reservations, sales, and courts
- [x] Five-megabyte profile-photo intake with browser-side validation, resizing, and WebP compression
- [x] Authenticated shell identity loaded from the active database session
- [x] Provider-styled demo checkout for GCash, Stripe/Card, PayPal, and bank transfer
- [x] API-owned 80 mm printable POS receipt
- [x] Empty sales cart support with checkout blocked until an item is selected
- [x] Vite host validation for Cloudflare and ngrok development tunnels
- [x] Resumable pending and failed sale payments with inventory-safe retry
- [x] Database-synchronized report metrics
- [x] Role-aware court reservation experience with court imagery, amenities, schedule, and server pricing
- [x] Promotion validity, weekly court hours, and exceptional closure management
- [x] Fifty-percent reservation deposit through the reusable demo checkout
- [x] Printable reservation acknowledgment and backend reservation email templates
- [x] Reservation/admin notification feed with page navigation
- [x] Four-minute session warning with countdown and progress bar; automatic logout at five minutes
- [x] Customer listing corrected to use Customer role membership instead of requiring a completed profile
- [x] Role-aware reservation calendar with reservation, closure, fully reserved, and vacant indicators
- [x] Daily 09:00-21:00 default court hours with configurable weekly overrides and exceptional closures
- [x] Live dashboard metrics, upcoming reservations, revenue percentage, and interactive seven-day trend
- [x] Backend report catalog for Sales, Inventory, and Users with unique dynamic parameters and printable results
- [x] Tokenized user invitation email, assigned-role onboarding, and verification-code activation
- [x] Profile image rendering in shell and management grids
- [x] Searchable reservation customer selection, court imagery, calendar/date-time controls, and reusable deposit checkout

## Known constraint

The execution workspace cannot write directly to `E:\Projects\Other\RallyCourt`. GitHub is the authoritative copy; clone it into that path locally.

## December 3, 2026 - Deployment repository separation

- Published standalone `rally-court-web` and `rally-court-api` repositories while preserving this monorepo.
- Added Vercel SPA/API proxy configuration to the web repository.
- Added Render Blueprint, injected-port support, Neon PostgreSQL guidance, and Brevo HTTPS API guidance to the API repository.
- Both standalone projects pass type checking, their no-test suites, and production builds.

