# Changelog

## 2026-12-05 - Collapsible annual reservation calendar

- Added a collapsible Year view containing all 12 months in responsive calendar cards.
- Kept the expanded Month view for availability details and new-reservation selection.
- Added year navigation and date-to-month drill-down behavior.
- Retained visual state markers for reservations, holidays, closures, and fully reserved days.

## 2026-12-05 - Responsive header logout

- Moved Logout from the sidebar to the top-right header beside the Light/Dark mode control.
- Added a compact icon-only mobile presentation with accessible labeling and a desktop text label.
- Improved header action spacing for narrow phone layouts.

## 2026-12-05 - Current user role display

- Added role badges to the signed-in account card so Administrator, Cashier, Customer, and other accounts are immediately distinguishable.
- Displayed every assigned role in the profile dialog and standardized the User Management role presentation.
- Added responsive, role-specific badge colors without changing the API's authorization rules.

## 2026-12-03 - Cancelled deposit checkout release

- Pending deposit checkouts no longer appear as reserved calendar events.
- Cancelling or closing an unpaid reservation checkout now cancels its pending payment and reservation, immediately releasing the court schedule.


## 2026-12-03 - Reservations page rendering hotfix

- Fixed an automatic-semicolon-insertion issue that caused the Reservations component to return before rendering its calendar, account-credit panel, and reservation grid.

## 2026-12-03 - Customer credit, refunds, and loyalty points

- Added automatic credit reconciliation for confirmed reservations left unconsumed for at least 24 hours.
- Added reusable account credit for reservation deposits and customer-linked POS purchases.
- Added customer refund history and upcoming reservation notification details.
- Added an administrator-only Point System leaderboard with grid and KPI-card layouts.
- Added persistent points and account-credit ledgers to the Prisma schema.

## 2026-12-03 - Past reservation date protection

- Replaced the scheduler's full-width warning with a responsive notification bubble anchored above the calendar date that triggered it; it automatically closes after five seconds.
- Past calendar days are visibly disabled and show a warning instead of opening the reservation form.
- The reservation form prevents past start times, displays an inline explanation, and disables Continue to deposit.
- The API rejects past reservation timestamps so the rule cannot be bypassed from the client.

## 2026-12-03 - Administrator-managed holiday operations

- Changed newly imported holidays to remain open for reservations by default.
- Added editable holiday classifications: Public, Regular, Special Non-working, Special Working, and Observance.
- Added an administrator Open/Closed booking control for every holiday.
- Selecting Regular Holiday initially suggests Closed, but administrators can reopen it for holiday operations or promotions.
- Preserved administrator decisions across future automatic holiday synchronizations.
- Added a clear link between open holiday dates and the existing Promotions settings workflow.

## 2026-12-03 - Global holiday calendar and timezone settings

- Added global country, subdivision/state, and IANA timezone settings.
- Added automatic public-holiday synchronization for the previous, current, and next year.
- Stored synchronized regular and special holidays in PostgreSQL so calendar reads do not depend on a live provider call.
- Added manual special-date API support for business-specific holidays and events.
- Marked holidays in the reservation calendar with names, types, closure state, and hover details.
- Prevented reservation creation on holidays configured as closed, with server-side timezone-aware validation.
- Added a responsive Settings screen for holiday synchronization and the stored holiday list.

## 2026-12-03 - Multi-court reservation checkout

- Added multiple-court selection to one reservation checkout with toggle and remove controls.
- Added a selected-court grid showing hourly rate, duration, and calculated line total.
- Added a clear total breakdown for courts, promotion discount, products, final total, and 50% deposit.
- Added `ReservationCourt` records so every selected court is independently validated for hours, closures, and booking conflicts.
- Updated reservation lists, scheduler data, confirmation email court names, and printable receipts for grouped courts.

## 2026-12-03 - Searchable reservation product picker

- Replaced the always-visible reservation product cards with an Add Item workflow and compact item grid.
- Added product search by name, category, SKU, barcode, and description.
- Product search results show the image, full details, price, available stock, barcode/SKU, and an in-app generated QR code.
- Added selected-item quantity editing, line totals, removal, and responsive mobile layouts.

## 2026-12-03 - Responsive product entry and reservation lifecycle protection

- Changed the New Product dialog to a wide two-column landscape form on desktop and a single-column responsive form on smaller screens.
- Added API-side lifecycle protection that rejects changes and payment actions for past, consumed, cancelled, refunded, or expired reservations.
- Reservation list responses now expose `locked` and `displayStatus` (`CONSUMED` for ended bookings) for consistent UI handling.
- Confirmed the reservation form supports multiple snack/drink products in one booking; each selected product is persisted as a separate reservation item and displayed in the reservation grid and receipt.
- Adopted an audit-safe POS rule: once a reservation has received payment, additional counter purchases should be a separate sale instead of rewriting the original reservation amount or deposit.

## 2026-12-02 - Product labels and reservation pre-orders

- Added unique product barcodes, product images, and printable QR inventory labels.
- Added product imagery and barcode/SKU identification to the POS selector.
- Added optional snacks and drinks to court reservations with stock validation and line-item pricing.
- Added resumable reservation deposits, remaining-balance payments, and clear paid/balance values for customers and cashiers.
- Upgraded reservation receipts into scannable claim tickets with add-ons and full-payment release guidance.

## 2026-12-02 - Session, POS, court search, and Brevo repairs

- Corrected the four-minute inactivity warning and five-minute automatic logout lifecycle.
- Restricted the sidebar Logout hit target to the visible Logout control.
- Standardized operational grid timestamps to long Asia/Manila date and time values.
- Added POS cash tendering, change calculation, cash payment records, automatic printable receipts, and printer-driver cash-drawer signaling.
- Added searchable court selection and starter courts when a new database has no court records.
- Added Brevo SMTP delivery support alongside the Brevo HTTPS API key integration.

## 2026-12-01 - Backend report center and invitation onboarding

- Added backend-owned Sales, Inventory, and Users report templates with report-specific dynamic parameters and live PostgreSQL results.
- Added a responsive report center with printable report output and interactive KPI cards.
- Fixed profile images in sidebar, Customer, and User Management avatars and synchronized the active profile after saving.
- Expanded Manage User Access into a responsive landscape desktop dialog.
- Added expiring email invitation links, backend invitation email template, assigned-role registration, and mandatory six-digit email verification.

## 2026-12-01 - Database command repair

- Added the root `db:push` command and API `prisma:push` script so `corepack pnpm db:push` synchronizes PostgreSQL with the Prisma schema.

## 2026-12-01 - Reservation scheduler and synchronized dashboard

- Fixed Customer Profiles so Customer-role accounts appear before completing optional profile information.
- Added a responsive monthly reservation scheduler with hover details and day highlighting.
- Added distinct reservation, holiday/closure, fully reserved, and vacant states.
- Added an hourly 9:00 AM-9:00 PM availability view with reserved and vacant slots.
- Enforced default 9:00 AM-9:00 PM operating hours in the API unless weekly hours override them.
- Added role-scoped calendar data: administrators see all reservations while customers see their own.
- Added live dashboard metrics, current-versus-previous-month percentage, interactive seven-day revenue bars, and upcoming reservations.
- Added sport-specific Unsplash court imagery as a fallback when a court has no uploaded image.
- Connected calendar date selection to the reservation form and retained the shared Sales/Reservation payment workflow.

## 2026-12-01 - User roles and least-privilege customer access

- Confirmed that public registration always creates a Customer account.
- Added six defined roles: Super Administrator, Administrator, Court Manager, Cashier, Inventory Staff, and Customer.
- Added a searchable User Management grid with multiple role badges.
- Added an admin role editor with checkboxes, account status controls, audit logging, and self-lockout protection.
- Hid modules outside the signed-in user's assigned roles and redirect blocked client routes to the dashboard.
- Protected customer, user, court, and inventory administration endpoints with server-side role checks.
- Associated customer-created sales with the authenticated customer instead of trusting a supplied email address.

## 2026-12-01

- Replaced the hard-coded sidebar account with the authenticated session user.
- Replaced fragile cropped branding with a scalable Rally Court logo component.
- Added safe local demo checkout screens for GCash, Stripe/Card, PayPal, and bank transfer.
- Added an API-side 80 mm receipt template with browser/POS printing.
- Allowed the final sale item to be removed while preventing empty-cart checkout.
- Allowed official ngrok and Cloudflare development-tunnel host suffixes in Vite.
- Added resumable pending/failed checkout and transactional inventory reacquisition.
- Replaced report placeholders with live PostgreSQL metrics.
- Added role-aware reservations, rich court selection, promotions, operating hours, closures, and a 50% deposit.
- Added printable reservation acknowledgments and customer/admin reservation emails.
- Added destination-aware notifications and a visual session-expiry progress bar.

## 2026-12-01

- Corrected Rally Court icon rendering on authentication and sidebar branding.
- Increased profile-photo intake to 5 MB with client-side type validation, resizing, and WebP compression.
- Added hosted payment initialization for PayMongo GCash, Stripe/Card, and PayPal.
- Added pending bank-transfer instructions and server-side payment return verification.
- Prevented electronic sales from being marked completed before provider confirmation.

## 2026-11-30

- Added pointer cursors for buttons, clickable account/customer/user profiles, and QR identity cards.
- Added a responsive notification menu with unread counts and an icon-only theme toggle.
- Replaced the single-SKU sale dialog with a responsive multi-item POS checkout.
- Updated sale creation to calculate totals server-side and deduct every product line inside one serializable PostgreSQL transaction.

## 2026-12-01

- Removed automatic first-product selection from new sales.
- Added password confirmation and email-code verification to registration.
- Added secure Brevo API delivery with a development-only local-code fallback when mail is not configured.
- Added editable self-profiles with profile photo and personal information.
- Applied approved Rally Court imagery to authentication, reservations, sales checkout, and court management.

## Unreleased

- Reduced the mobile authentication card, typography, controls, and vertical spacing, with an additional compact layout for narrow or short phone screens.
- Added authenticated PostgreSQL-backed workflows for New Reservation, Add Customer, Invite User, New Sale, New Product, and Add Court.
- Added transactional reservation overlap checks, server-calculated booking prices, and inventory-safe sales with server-calculated totals.
- Added persistent listing and responsive create dialogs for reservations, customers, users, sales, products, and courts.
- Corrected the `pino-http` NodeNext import so strict API type-checking recognizes the middleware as callable.
- Corrected the User Management collection mapping JSX syntax that blocked the web TypeScript build.

## [0.1.0] - 2026-11-29

### Added

- Initial Rally Court monorepo foundation.
- Responsive web dashboard shell and theme toggle.
- Express health and version endpoints with security middleware.
- PostgreSQL/Prisma domain schema and Redis-ready local infrastructure.
- Architecture, security, version, and project-memory documentation.

### Fixed

- Corrected Prisma enum declarations so schema generation and migrations validate successfully.
- Corrected the theme effect so React does not treat an assigned theme string as an effect cleanup function.
- Made Philippine peso labels encoding-safe across Windows and Git operations.

### Added

- Routed pages for Reservations, Customers, User Management, Sales, Inventory, Reports, and Settings.
- Interactive admin role assignment and account activation/suspension controls.
- Login page and Celestial Meadows-style inactivity warning at four minutes with automatic logout at five minutes.
- Denser desktop sizing so 100% browser zoom matches the approved 90% reference layout.
- Allowed Cloudflare Quick Tunnel hostnames for mobile responsive-layout testing without disabling Vite host validation globally.

## 2026-12-03 - Standalone deployment repositories

- Published independent React/Vite and Express/Prisma repositories for Vercel and Render.
- Added production proxy, runtime, environment, database, email, and deployment documentation.
- Preserved the original monorepo as the integration and history source.

