# Core API Delivery Plan

Status: approved by the founder on 2026-12-24. D8 was confirmed on 2026-12-30.
Branch: `feature-api`
Builder: nest-builder, unless a task names another owner
Reviewer: sentinel

## How each task runs

1. The lead posts the task summary and deliverables. The founder approves it or changes it.
2. Three nest-builders implement that task and nothing else, in parallel. The lead writes a shared contract first (file owners, signatures, response shapes, error codes), and each builder owns its own files. One of them owns the schema, the migration and the shared files.
3. One sentinel reviews the task in a single pass. Only its Blockers and Majors go back to the builders to fix. The builders still write the e2e tests that "Done means" asks for.
4. The lead runs the full suite once, then curls every endpoint of the task against the local server and shows the founder the real responses. If they work, the task is done.
5. The lead commits only that task's files and shows the commit message. After that comes the next task's summary.

This lighter loop starts with Task 6 (DECISIONS.md, 2026-12-30). Tasks 1 to 5 had four sentinels review in parallel, each owning one area, and up to two rounds of fixes before the founder decided.

Rules come from `apps/api/AGENTS.md` and `~/.claude/standards/engineering-playbook.md`, in that order. A task that adds a dependency names it in its summary, and nothing is installed before the founder approves it.

## Scope

**In this plan:** FR-01 to FR-05, FR-11, FR-12, FR-14, purchase orders, and restocking policies. NFR-01, 02, 05, 06, 07 and 09 shape every task.

**Later phases:** the Python FastAPI service (FR-06 to FR-10: forecasting, risk scoring, the restocking engine and PuLP budget optimisation), the AI assistant (FR-13), email notifications, CSV imports, sale voids and returns, and step up authentication for sensitive Owner actions.

## Decisions

| # | Decision |
|---|---|
| D1 | NestJS is the only public API. It owns authentication, business isolation, the schema, the migrations and every write. The Python service is internal: it reads Postgres through a read only role and returns its results to NestJS, which stores and serves them. The web app and the AI assistant never call Python. |
| D2 | Each user belongs to one business. Signing up creates a business and its Owner, and the Owner creates staff accounts. |
| D3 | There are three roles: Owner, Manager and Staff (see the matrix below). |
| D4 | Authentication uses `@nestjs/authentication`. Passwords are hashed with scrypt, built into Node. The client sends a short lived JWT access token in the `Authorization` header. A refresh token in an httpOnly cookie is stored hashed and rotated on every use; a reused one revokes the whole sign in. Logout revokes the refresh token. `@nestjs/throttler` rate limits sign up and login. |
| D5 | The ORM is Drizzle (`drizzle-orm`, `@nestjs/drizzle`, `drizzle-kit`) on the existing `pg` pool. `drizzle-kit` generates SQL migrations, and an explicit command applies them. |
| D6 | Zod validates every request through `StandardSchemaValidationPipe`, and `@nestjs/swagger` reads the same Zod schemas. |
| D7 | Swagger UI is served at `/api/docs` and the JSON at `/api/docs-json`. Both are on by default in development and off in production unless `SWAGGER_ENABLED=true`. A markdown API guide follows in Task 16. |
| D8 | Each business defines its own units of measure (piece, carton, kg, litre and so on), and quantities are whole numbers in the product's unit. Confirmed on 2026-12-30. |
| D9 | Purchase orders are in scope. They tell the restocking engine what stock is on the way, and they become the target of approved recommendations. |
| D10 | Notifications start as in app rules that NestJS evaluates: low stock, out of stock, expiring soon and expired. Email comes later. |

## API conventions

Task 2 sets these up, and every later task follows them.

* **Paths and keys:** every route is under `/api`, and JSON keys are camelCase.
* **IDs:** UUID v7 from Postgres 18's `uuidv7()`. Every id a request carries, in the path, the body or the query, is validated and lowercased by the shared `uuid()` schema.
* **Money:** an integer in the currency's minor units, stored as bigint. Each business has one currency (an ISO 4217 code), set at sign up. The API returns the same integer, so `unitPrice: 1250` means 12.50. The business carries `currencyDigits`, the ISO 4217 exponent from 0 to 4, and clients divide every amount by 10 to that power rather than take the decimals from the browser's Intl data.
* **Quantities:** integers.
* **Dates:** date only values such as expiry dates use `YYYY-MM-DD`. Date times are ISO 8601 in UTC. "Today" means today in the business's timezone.
* **Missing values:** missing text or dates come back as `""`, and numbers are never empty. Swagger examples contain no `null`.
* **Lists:** take `?page=1&limit=20`, with `limit` at most 100. They answer `{ "data": [...], "meta": { "page", "limit", "total" } }`. A page past the end answers 200 with an empty list and the real total.
* **Single records and status codes:** single records come back as the object itself. Create answers 201, read and update 200, and logout 204.
* **Errors:** every error has the shape `{ "statusCode", "code", "message", "details" }`, with `code` taken from a closed `E_` list documented in Swagger:

  | Status | Meaning |
  |---|---|
  | 400 | Malformed request |
  | 401 | Missing or invalid token |
  | 403 | Role not allowed |
  | 404 | Record missing, or it belongs to another business |
  | 409 | Conflict, such as a duplicate SKU or not enough stock |
  | 422 | Validation failure |

  Database messages never reach the client.
* **Business isolation:**
  * The `businessId` comes only from the token.
  * Every query filters by it in the same SQL statement.
  * Another business's record answers 404, never 403.
* **Deactivation:** products, categories, suppliers, users and units are deactivated, never deleted.
* **Stock:**
  * `stock_movements` is an append only ledger, and batches hold the remaining quantity.
  * Sales take stock from the batch that expires first (FEFO).
  * Every stock change runs in one transaction with row locks, and stock never goes below zero.
* **SQL does the work:** sums, counts, ordering and paging happen in SQL.

## Roles

| Action | Owner | Manager | Staff |
|---|---|---|---|
| Users, budget and restocking policies | ✓ | | |
| Edit business settings | ✓ | | |
| View business settings | ✓ | ✓ | ✓ |
| Products, categories, units, suppliers | ✓ | ✓ | view |
| Stock adjustments, purchase orders | ✓ | ✓ | |
| Approve restocking recommendations (later phase) | ✓ | ✓ | |
| Record sales, receive stock, view stock and batches | ✓ | ✓ | ✓ |
| Notifications and analytics | ✓ | ✓ | ✓ |

## Target data model

| Table | Holds |
|---|---|
| `businesses` | Name, currency, timezone and settings such as the expiry warning window |
| `users` | Business, email (unique), full name, password hash, role, active flag, password change flag, credentials version |
| `refresh_tokens` | Refresh tokens, stored hashed, each with its family id, expiry and claims. One table that follows the `@nestjs/authentication` reference store, with no separate family table |
| `units` | Units of measure for each business |
| `suppliers` | Contact details and the default lead time in days |
| `categories` | Product categories for each business |
| `products` | SKU (unique within a business), unit, category, prices, preferred supplier, lead time, expiry tracking, reorder level, active flag |
| `batches` | Product, batch code, quantity received and remaining, unit cost, received date, expiry date, supplier, purchase order line |
| `stock_movements` | Append only ledger: type, signed quantity, batch, reason, reference, user, time |
| `sales`, `sale_items`, `sale_item_batches` | Sales, their lines, and which batches each line consumed |
| `purchase_orders`, `purchase_order_items` | Incoming stock: status, expected delivery date, quantities ordered and received |
| `restock_policies`, product policy columns | Budget, coverage days and safety stock: the inputs the Python engine reads |
| `notifications`, read state | Alerts, and which users have read them |

## Done means, for every endpoint

* The success case passes, and a read back proves the stored values.
* Each filter has its own test. Lists are tested on the first page, the last page and a page past the end, and an empty list answers 200.
* An unknown id answers 404. Another business's id answers 404 on every id route and never appears in lists or totals.
* A request with no token answers 401, and a role that isn't allowed answers 403.
* Each validation error answers 422: a bad enum, a bad date, a bad UUID, `to` before `from`, `limit` over the cap, `page` 0, and blank values.
* Swagger has a summary, a description, the params, and one example per status, with no `null`.
* Typecheck, lint, the unit tests and the e2e tests pass. The tests run on the scratch database, with each test inside a transaction that is rolled back.
* A real curl against the local server answers 2xx.

## Tasks

### Task 1. Database layer and test harness

**Goal:** add Drizzle and migrations, and a test setup that never touches development data.

**Deliverables:**
* The dependencies `drizzle-orm`, `@nestjs/drizzle` and `drizzle-kit` (dev).
* Drizzle wired to the existing pool in `DatabaseModule`, with `drizzle.config.ts` and a schema folder.
* The scripts `db:generate` and `db:migrate` in `apps/api`, and `docker:db:migrate` at the root.
* A scratch database, `inventory_test`, that the e2e setup creates and migrates before the run. Each test runs in a transaction that is rolled back afterwards.
* D1 and D5 recorded in `DECISIONS.md`, which closes the open ORM item there.

**Done when:**
* Migrations run cleanly on the development database and on the scratch database.
* A self test of the harness shows that rows written during a test are gone afterwards.

### Task 2. API conventions: Swagger, errors, validation, pagination

**Goal:** give every later endpoint the same shape and the same documentation.

**Deliverables:**
* The dependencies `@nestjs/swagger` and `zod`.
* Swagger set up in `main.ts` with a bearer auth scheme, and `SWAGGER_ENABLED` validated at boot.
* A global exception filter and the closed `E_` code list.
* A global `StandardSchemaValidationPipe`.
* Shared schemas for the pagination query, UUID params, date only strings and non negative integers. Blank values are rejected.
* A helper for paginated responses.
* The health endpoints documented in Swagger, as the reference example.
* An "API conventions" section in `apps/api/AGENTS.md`.

**Done when:**
* `/api/docs` loads.
* A 404 and a 422 come back in the error shape.
* Unit tests cover the filter and the shared schemas.

### Task 3. Businesses, users and authentication (FR-01)

**Goal:** sign up, login and logout, with the business taken from the token.

**Deliverables:**
* The dependencies `@nestjs/authentication` and `@nestjs/throttler`.
* The tables `businesses`, `users` and the auth store tables.
* The endpoints `POST /auth/register` (creates the business and its Owner), `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout` and `GET /auth/me`.
* Every route requires a token unless it is marked public.
* The current user and `businessId` reach services as method parameters.
* Rate limits on login and register.
* Token secret and lifetime env vars, validated at boot.

**Done when:**
* register, login, me, refresh and logout work in sequence, and a refresh after logout fails.
* A reused refresh token revokes its family.
* A deactivated user cannot log in.
* A wrong password and an unknown email get the same answer.

### Task 4. Roles and user management (FR-14)

**Goal:** enforce the role matrix and let the Owner manage staff.

**Deliverables:**
* A `@Roles()` decorator and guard.
* Owner only endpoints:
  * `GET /users`
  * `POST /users`
  * `GET /users/:id`
  * `PATCH /users/:id` (name and role)
  * `POST /users/:id/deactivate`
  * `POST /users/:id/activate`
  * `POST /users/:id/reset-password` (the Owner sets a temporary password)
* Deactivating a user or resetting their password revokes their tokens, after the change commits. The last active Owner cannot be demoted or deactivated (409 `E_LAST_OWNER`). An Owner cannot reset their own password here, and uses change password instead.
* A credentials version on each user, which change password, reset and deactivate raise and every token carries, so those three end existing access tokens at once.
* `POST /auth/change-password` (the current and the new password), which signs out every session and starts a fresh one. A `passwordChangeRequired` flag that creating a user and resetting a password set, that changing it clears, and that register, login and `me` return. The web app sends the user to a change password screen; the API does not block other routes.
* The refresh token store's concurrent contract cases, deferred from Task 3, and a race test for the last Owner rule, both on their own connection pool.

**Done when:**
* Each role gets 403 where the matrix says it should.
* Another business's user answers 404.
* A deactivated user's access token and refresh cookie stop working at once, and so do a user's old tokens after a password reset or change.
* Two Owners demoting or deactivating each other at the same moment leave exactly one active Owner.

### Task 5. Business settings and units of measure

**Goal:** settings for each business and its own units. D8 was confirmed on 2026-12-30.

**Deliverables:**
* `GET /business` (every role) and `PATCH /business` (Owner) for name, timezone and expiry warning days, 30 by default and 1 to 365. The currency is fixed at sign up.
* Units of measure: `GET /units`, `GET /units/:id`, `POST /units`, `PATCH /units/:id`, `POST /units/:id/deactivate` and `POST /units/:id/activate`. Every role reads them, and the Owner and Managers change them.
* Seven default units created at sign up, in the same transaction as the business: Piece, Pack, Carton, Kilogram, Gram, Litre and Millilitre. Businesses that already exist get none; there is no backfill.
* `E_NAME_TAKEN` (409), a shared code for a name already used in the business, which categories reuse in Task 7.

**Done when:**
* Unit names are unique within a business, ignoring case, and a deactivated unit keeps its name. Names are tidied first, so spacing and how an accent is encoded don't make two names different. A clash answers 409 `E_NAME_TAKEN`.
* The units and users lists sort by name ignoring case.
* Every role can read `GET /business`, and only the Owner can change it.
* The usual isolation tests pass.

### Task 6. Suppliers

**Goal:** suppliers with their lead times.

**Deliverables:**
* `GET /suppliers`, `POST /suppliers`, `GET /suppliers/:id`, `PATCH /suppliers/:id`, `POST /suppliers/:id/deactivate` and `POST /suppliers/:id/activate`. Every role reads them, and the Owner and Managers change them.
* The list filters by active, and its search matches part of the name, the contact name or the email in any case. It sorts by name ignoring case.
* Supplier fields: name, contact name, phone, email, address, lead time days and notes. Only the name is required.
  * Optional text is stored as `""`, never null, and defaults to `""`. Sending `""` in a PATCH clears it.
  * Limits: name and contact name 120 characters, phone 30 (digits, spaces and `+ ( ) -` only), email 254 (trimmed and lowercased, not unique), address 500 and notes 1000.
  * Lead time days is a whole number from 0 to 365, 7 by default, and a check constraint holds the same range.
* Shared helpers in `src/common/validation`: `intRange({ min, max })`, which the business expiry warning days use too, and `optionalText(maxLength)`. `uniqueName()` also collapses U+0085, which JavaScript's `\s` misses.

**Done when:**
* Supplier names are unique within a business, ignoring case, and tidied with `uniqueName()` as unit names are. A deactivated supplier keeps its name. A clash answers 409 `E_NAME_TAKEN`.
* Deactivate and activate can be repeated, as for units.
* The "Done means" checklist passes.

### Task 7. Categories and products (FR-02)

**Goal:** add, view, update and deactivate products.

**Deliverables:**
* Categories: `GET /categories`, `GET /categories/:id`, `POST /categories`, `PATCH /categories/:id`, `POST /categories/:id/deactivate` and `POST /categories/:id/activate`. Every role reads them, and the Owner and Managers change them.
  * Names are unique within a business, ignoring case, and are tidied with `uniqueName()` before they are stored and compared, as unit names are. A clash answers 409 `E_NAME_TAKEN`, as units do.
  * The list filters by active and search, and sorts by name ignoring case.
* Products: `GET /products`, `GET /products/:id`, `POST /products`, `PATCH /products/:id`, `POST /products/:id/deactivate` and `POST /products/:id/activate`. Every role reads them, and the Owner and Managers change them. Deactivate and activate can be repeated.
  * Fields: SKU (required, at most 64 characters, unique within a business ignoring case), name (names may repeat), description, category, unit, selling price, cost price, preferred supplier, lead time days, tracks expiry, shelf life days (0 to 3650, 0 when not set), reorder level and active flag.
  * Prices are integers in the currency's minor units, from 0 to `Number.MAX_SAFE_INTEGER`.
  * Lead time days is optional. Left out, the product follows its preferred supplier's lead time, or 7 days without a supplier. The response gives the lead time in force and `leadTimeSource` (`product`, `supplier` or `default`), and a PATCH with `leadTimeDays: null` follows the supplier again.
  * The category, unit and preferred supplier must be active records of the caller's business, or the request answers 422 on that field. No category or no supplier is `""` in requests and responses, never null.
  * Each product shows its category, unit and supplier names, read in one query.
  * The list filters by search (name or SKU), category, supplier and active, and sorts by name ignoring case.
* `currencyDigits`, the ISO 4217 exponent of the business's currency, on the business in sign up, login, `me` and `GET /api/business`, from a static table of ISO 4217 list one.
* `searchText()` for every list search (units, suppliers, categories and products), tidied the same way as names, so a pasted double space or a decomposed accent still matches. `requiredText()` and `optionalText()` treat U+0085 as space when they trim.
* A supplier phone number must contain at least one digit, so values such as `()` are refused.
* `E_SKU_TAKEN` and `E_IN_USE` (409).
* Migrations 0008 to 0010: categories, the unique constraints on units and suppliers that the composite foreign keys need, and products.

**Done when:**
* A duplicate SKU answers 409 `E_SKU_TAKEN`, and a deactivated product keeps its SKU.
* A unit or a category that any product uses, active or deactivated, cannot be deactivated (409 `E_IN_USE`). The check runs in the same transaction as the deactivate, and product writes lock what they reference with `FOR SHARE`.
* A product cannot point at another business's unit, category or supplier: the API answers 422, and composite foreign keys refuse it in the database too.
* An inactive product cannot be sold or ordered. Tasks 10 and 11 enforce this, and their tests prove it.
* The "Done means" checklist passes.

### Task 8. Batches and receiving stock (FR-03, FR-05)

**Goal:** stock arrives in batches with expiry dates.

**Deliverables:**
* `POST /stock/receipts`, for every role, answers 201 with the batch. It records:
  * the product, which must be an active product of the business, and the quantity, a whole number from 1
  * the unit cost, which defaults to the product's cost price
  * the batch code, optional. Left out, one is generated, such as `B-20261231-7KQ2`. Codes are unique per product ignoring case, and a code already used answers 409 `E_BATCH_CODE_TAKEN`.
  * the received date, which defaults to today in the business's time zone and cannot be in the future
  * the expiry date, required when the product tracks expiry unless the product has a shelf life, which then gives the received date plus the shelf life. It is on or after the received date, and a product that does not track expiry must not send one.
  * the supplier, optional. Left out, it is the product's preferred supplier when that supplier is active, and `""` means none. A supplier sent must be an active supplier of the business.

  It reads the product and the supplier with `FOR SHARE` and creates the batch and a `receipt` movement in one transaction.
* `GET /batches`, for every role, filtered by product, supplier, in stock, expired and expiring within N days, ordered by expiry date with undated batches last, then received date.
* `GET /batches/:id`.
* `GET /stock`, for every role, which shows `onHand`, the nearest expiry among batches with stock left, the stock value at cost and the low stock flag for each product. It filters by search, category, active and low stock.
* Each product in `GET /products` and `GET /products/:id` shows `onHand`, summed in SQL. The products list filters by low stock: `onHand` at or below the reorder level.
* A product's unit cannot change once it has any batch: 409 `E_PRODUCT_HAS_STOCK`. Sending the current unit is not a change.
* The receiving service is exported and takes an optional transaction, because Task 11 calls it.
* Sign up accepts only currencies that Intl lists and that have a row in the ISO 4217 digits table, so a newer Node listing a new code cannot create a business that then answers 500.
* Product names, supplier contact names and unit abbreviations are tidied like names (whitespace collapsed, NFC) with `tidyText()` and `optionalTidyText()`, so a search for the exact phrase always finds them.
* The products Swagger text uses `DEFAULT_LEAD_TIME_DAYS` instead of a written 7.
* `E_BATCH_CODE_TAKEN` and `E_PRODUCT_HAS_STOCK` (409).
* Migrations 0011 to 0013: the unique constraint on products that the composite foreign keys need, `batches`, and `stock_movements` with its type enum (`receipt`, `adjustment`, `sale`).

**Notes for the web app:** a product PATCH should send only changed fields, because resending a supplier that was deactivated since answers 422; and a PATCH to an unknown product with a bad reference answers 422 before 404.

**Done when:**
* The batch and the movement are written together or not at all.
* The expiry rules hold.
* A product's unit cannot change once it has stock.
* The "Done means" checklist passes.

### Task 9. Stock adjustments and movement history (FR-03)

**Goal:** record corrections and write offs, and show the ledger.

**Deliverables:**
* `POST /stock/adjustments` (Owner, Manager), which records a batch, a signed quantity, a reason (DAMAGED, EXPIRED, LOST, COUNT_CORRECTION or OTHER) and a note. It locks the batch and never lets stock go below zero.
* `GET /stock/movements`, filtered by product, batch, type and date range, with pagination.

**Carried over from the Task 8 review:**
* Founder decision: should a receipt's movement take its `occurredAt` from the received date in the business's time zone? Today a receipt backdated to 30 November but entered on 1 December is dated 1 December in the ledger, so a date range filter would miss it.
* Founder decision: can `tracksExpiry` change once a product has batches? Today it can, which leaves dated and undated batches mixed: undated stock sorts last for FEFO in Task 10, and dated stock still shows as expiring after tracking is turned off. Either lock it like the unit (409 `E_PRODUCT_HAS_STOCK`) or decide how Tasks 10 and 13 treat mixed batches.
* Tighten the ledger keys in a new migration: `users` gains a `(business_id, id)` unique constraint and a movement's user becomes a composite key on `(business_id, user_id)`; `batches` gains a unique `(business_id, product_id, id)` and a movement's `(business_id, product_id, batch_id)` points at it, so a movement cannot name one product and another product's batch.
* One e2e that proves the database itself refuses the bad cases: a batch with another business's product, a movement with another business's batch, an expiry before the received date (each inside a savepoint, expecting 23503 or 23514), and a receipt that fails on its movement leaving no batch behind.
* DECISIONS.md says a receipt and a unit change at the same moment cannot both succeed. They can when the unit change commits first, and the receipt then counts in the new unit. Use the AGENTS.md wording.
* The receipts Swagger examples repeat the service's 422 messages as written text. Export the messages beside `EXPIRY_MESSAGES` and use them in both places.

**Done when:**
* An adjustment below zero answers 409.
* The ledger sum equals each batch's remaining quantity.

### Task 10. Sales (FR-04)

**Goal:** record sales and retrieve sales history.

**Deliverables:**
* `POST /sales` (all roles):
  * Each line has a product, a quantity and an optional unit price, which defaults to the product's selling price.
  * `soldAt` defaults to now.
  * Each line takes stock FEFO from batches that have stock and have not expired, locking those batches.
  * If there isn't enough sellable stock, the sale answers 409 `E_INSUFFICIENT_STOCK` and saves nothing.
  * The sale, its lines, its batch allocations and its SALE movements are written together, and the totals are stored.
* `GET /sales`, filtered by date range, product and the user who recorded it, with pagination.
* `GET /sales/:id`, which returns the lines and their allocations.

**Done when:**
* Expired batches are never sold.
* When two sales race for the last units, only one succeeds.
* The stored totals equal the lines.

### Task 11. Purchase orders

**Goal:** track incoming stock and receive it against the order.

**Deliverables:**
* The statuses DRAFT, ORDERED, PARTIALLY_RECEIVED, RECEIVED and CANCELLED.
* The endpoints:
  * `POST /purchase-orders`
  * `PATCH /purchase-orders/:id` (only while it is a draft)
  * `POST /purchase-orders/:id/order`
  * `POST /purchase-orders/:id/cancel`
  * `POST /purchase-orders/:id/receive` (lines with quantity, expiry date and batch code, through the Task 8 service)
  * the list and the detail
* Each product shows `incomingQuantity`: the quantity ordered on open orders minus what has arrived.
* Roles: Owner and Manager create, order and cancel; every role can receive.

**Done when:**
* An invalid status change answers 409.
* Receiving more than was ordered is rejected.
* A partial receipt keeps the order open.

### Task 12. Restocking policies

**Goal:** store the inputs the restocking engine needs. Nothing is calculated in this task.

**Deliverables:**
* A business policy (Owner): the purchasing budget and its period, default coverage days, and default safety stock.
* Product overrides (Owner, Manager): safety stock and coverage days.

**Done when:** the values are validated and round trip exactly.

### Task 13. Notifications (FR-11)

**Goal:** alert users about shortages and approaching expiry dates.

**Deliverables:**
* The dependency `@nestjs/schedule`.
* The notification rules:

  | Type | When |
  |---|---|
  | LOW_STOCK | `onHand` is at or below the reorder level |
  | OUT_OF_STOCK | `onHand` is 0 |
  | EXPIRING_SOON | A batch with stock left expires within the warning window |
  | EXPIRED | A batch with stock left is past its expiry date |

* When the rules run: a daily job, plus a check after any stock change to the affected product.
* At most one open notification for each type and product or batch. It is resolved when its condition clears.
* `GET /notifications` (unread filter, pagination), `GET /notifications/unread-count`, `POST /notifications/:id/read` and `POST /notifications/read-all`.
* Read state is kept for each user.

**Done when:**
* Each rule fires and resolves.
* Running the rules twice creates no duplicates.

### Task 14. Analytics (FR-12)

**Goal:** the statistics the dashboard needs.

**Deliverables:**
* `GET /analytics/summary`: active products, stock value at cost, low stock, out of stock and expiring soon counts, and sales total and count over a date range.
* `GET /analytics/sales-trend?from&to&interval=day|week|month`, with the buckets cut in the business's timezone.
* `GET /analytics/top-products?from&to&limit&by=quantity|revenue`.
* `GET /analytics/stock-by-category`.

**Carried over from the Task 8 review:** the stock value is summed as `numeric` in Postgres but read with `Number`, so a total above 2^53 minor units comes back rounded and not a whole number. No real shop gets near it, but this task sums money across a whole business: either answer such totals as decimal strings or refuse a receipt that would push a product past the safe range.

**Done when:** every number is proven against rows the test created, including a bucket that crosses midnight in the business's timezone.

### Task 15. Demo data seed (optional)

**Goal:** realistic data for manual testing and the frontend.

**Deliverables:** a command that creates a demo business with users, products, batches and about six months of sales. It may optionally use a public retail dataset from Kaggle. It runs only against a development database, and the founder runs it.

### Task 16. API guide (owner: scribe)

**Goal:** `docs/API.md`, which describes the auth flow, headers and error codes, and each endpoint with its params, JSON and curl. It matches Swagger.

## Later phases

* **Python FastAPI service:**
  * forecasts, stockout and expiry risk, and the restocking engine (FR-06 to FR-10, NFR-10)
  * a read only database role for the service
  * recommendations stored by NestJS, with approval creating a draft purchase order
* **AI assistant:** read only tools backed by these endpoints (FR-13, NFR-12).
* **Security:** step up authentication for sensitive Owner actions. The API asks for the caller's current password before it creates, promotes or activates an Owner, deactivates or demotes an Owner, or resets a password, so a stolen Owner access token alone cannot add an Owner or remove one. Two smaller items from the Task 5 review: a cap on how many units, and later categories, one business can create, and a decision on names made only of invisible characters such as U+200B, which are accepted today.
* **From the Task 5 and Task 6 reviews:**
  * Each list reads its page and its total in one statement or one read only transaction, so the two agree during concurrent writes.
  * The service specs for units, suppliers, stock, batches and receiving check behaviour rather than Drizzle's exact SQL text, so a Drizzle upgrade does not break them.
* **Dropped from Task 8 to keep testing light:** a real pool race test proving the `FOR SHARE` rule, that a product saved while its unit or category is being deactivated ends with a 422 or a 409, never a product on an inactive record.
* **Before production (owner: bastion):** drizzle-orm 0.45.4 sends `BEGIN` outside the try/finally that releases a node-postgres connection (`node-postgres/session.js`), so a transaction whose `BEGIN` itself fails never returns its connection to the pool. Choose a guarded wrapper or an upgrade that fixes it; an upgrade needs the founder's approval. Also make `stock_movements` append only in the database, with a trigger or by revoking UPDATE and DELETE from the app's role, instead of by convention alone.
* **Further features:**
  * email notifications through the existing SMTP setup
  * sale voids and returns
  * CSV import of products and sales history
  * any CSV export escapes cells that start with `=`, `+`, `-` or `@`, so a spreadsheet does not run them as formulas
