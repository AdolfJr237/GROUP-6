# Architecture Decisions

Record significant technical decisions here, including context, options considered, decision, and consequences.

## 2026-12-08 Monorepo and container setup

**Context.** We need a Next.js frontend and a NestJS API that run the same way on every machine, with Postgres and local email testing.

**Decision.**
* pnpm workspaces with Turborepo. `apps/web`, `apps/api`, room for `packages/*`.
* Docker Compose with a shared `compose.yaml` and per environment overrides (`compose.dev.yaml`, `compose.prod.yaml`).
* Multi stage Dockerfiles per app with `dev` and `prod` targets, `turbo prune` for small build contexts, non root runtime, Next.js standalone output.
* Postgres 18, Adminer and Mailpit in dev. Mailpit is not part of prod; prod uses a real SMTP provider.
* The NestJS generator's `@nestjs/observe` telemetry module was removed; observability will be chosen separately.

**Open.** Closed on 2026-12-24: the ORM and migration tooling is Drizzle, see D5 below.

**Consequences.** One command brings up the full stack. Changing `NEXT_PUBLIC_*` values needs a web image rebuild.

## 2026-12-24 D1 NestJS is the only public API

**Context.** A Python FastAPI service will later forecast demand, score stockout and expiry risk, and recommend restocking. If it also took requests from clients or wrote to Postgres, authentication, business isolation and schema ownership would be split across two codebases.

**Decision.**
* NestJS is the only public API. It owns authentication, business isolation, the database schema, the migrations and every write.
* The Python service is internal. It reads Postgres through a read only role and returns its results to NestJS, which stores and serves them.
* The web app and the AI assistant never call the Python service.

**Consequences.** Business isolation is enforced in one place. Schema changes happen only through NestJS migrations, and the Python service follows them. The read only role is created together with the Python service in a later phase.

## 2026-12-24 D5 Drizzle ORM with SQL migrations

**Context.** The API needs an ORM and migration tooling, left open on 2026-12-08. The candidates were Prisma, Drizzle and TypeORM. The API already has a `pg` pool with connection and query timeouts and an idle error listener.

**Decision.**
* Drizzle ORM through Nest's first party `@nestjs/drizzle` module, built on the existing `pg` pool, so each app instance has one pool.
* `drizzle-kit` generates SQL migrations from the TypeScript schema in `apps/api/src/database/schema`. They are committed in `apps/api/drizzle` and never written by hand.
* Migrations are applied only by an explicit command: `pnpm docker:db:migrate` for the dev Docker stack, or `pnpm --filter @inventory/api db:migrate` when the API runs on the host. Nothing migrates on container or app start.
* `drizzle-orm` and `drizzle-kit` are pinned to exact versions and upgraded together, because each `drizzle-kit` release only accepts the matching `drizzle-orm` API version.
* e2e tests run on a scratch database (`inventory_test`) on the same server. Each test runs inside a transaction that is rolled back.

**Consequences.** Queries are typed from the schema with no code generation step, and the generated SQL is reviewed in the merge request like any other code. Several app instances never race to migrate on start. After pulling new migrations, run the migrate command.

## 2026-12-24 Exception to the engineering playbook: forward only migrations

**Context.** The engineering playbook asks for a `down()` that undoes exactly what `up()` did, and for migrations that are safe to run twice. Drizzle has no down migrations.

**Decision.** An agreed exception, approved by the founder on 2026-12-24.
* A bad migration is fixed by a new forward migration, or by restoring a dump taken with `pnpm docker:db:dump` (`pnpm docker:db:restore backups/<file>.dump`).
* Drizzle's migrator records every applied migration in `drizzle.__drizzle_migrations` and only applies migrations newer than the last one recorded, all in one transaction. Running the migrate command twice is therefore a no op, which covers the playbook's "safe to run twice" rule without `information_schema` guards inside each migration.
* The migrator also skips any migration whose timestamp is earlier than the last one applied. When two branches both add migrations, the branch merged second deletes its migration and generates it again after merging. Its developer then resets the local database (`pnpm docker:db:reset`) or restores a dump taken before the old migration, because the old migration was already applied there. The `inventory_test` scratch database is simply dropped; the next e2e run creates and migrates it again.

**Consequences.** Take a dump before applying a risky migration. A migration that has run anywhere shared is never edited; write a new one instead.

## 2026-12-28 Snake case column names

**Context.** Postgres folds unquoted names to lower case, so camelCase columns would need quotes in every hand written query, in Adminer and in the Python service's read only SQL. The API's JSON keys are camelCase.

**Decision.** Approved by the founder on 2026-12-28.
* Tables and columns are snake_case in Postgres.
* The TypeScript schema uses camelCase keys with no explicit column names. Drizzle's `casing: 'snake_case'` maps them, set both where the app builds its Drizzle instance and in `drizzle.config.ts`, so queries and generated migrations agree.

**Consequences.** `unitPrice` in code is `unit_price` in SQL. Raw `sql` templates are not mapped and spell columns in snake_case. Changing the casing later would rename every column, so it stays fixed.

## 2026-12-29 Sign in, refresh cookie and throttling

**Context.** FR-01 adds businesses, users and sign in. The API uses Nest's first party `@nestjs/authentication` (short lived JWT access tokens, rotating refresh tokens, scrypt password hashes) and `@nestjs/throttler`, both approved by the founder. Some choices around them are not obvious from the code.

**Decision.** Approved by the founder with the task on 2026-12-29.
* Passwords are 12 to 128 characters, never trimmed, and may not contain the null character. There is no rule about character classes. They must also fit in the 4096 bytes the hasher takes after NFKC normalization, which only exotic characters reach. Emails are trimmed and lowercased before they are stored or compared, and the `users_email_normalized` check keeps them that way.
* Passwords are hashed with scrypt at N=2^15, r=8, p=3, one of OWASP's recommended settings, instead of the package's N=2^17, r=8, p=1. It costs about 200 ms and 32 MiB a hash instead of 260 ms and 128 MiB: four logins at once took the API to 568 MiB at the old cost, past the 512 MiB production limit. A hash stored with other parameters is replaced at its owner's next login.
* A business's currency must be in Node's list and in ISO 4217 List One with a minor unit, because it never changes after sign up and money is stored in integer minor units. Node's list still has six codes ISO has withdrawn (ANG, BGN, CUC, HRK, SLL and ZWL) and two that have no minor unit (XDR and XSU), and the API refuses them, along with the other codes ISO gives no minor unit.
* A time zone is accepted when it is `UTC`, in Node's list (`Intl.supportedValuesOf('timeZone')`), or one of 19 current IANA names that this list carries only under an old one (`Asia/Kolkata` for `Asia/Calcutta`, `Europe/Kyiv` for `Europe/Kiev`). Old names Node itself lists, such as `Asia/Calcutta`, are still accepted. The short list is hard coded in the validator, built from tzdata 2026f against Node 22 and 24, and the value is stored as sent. It must match exactly, in its IANA spelling (`America/New_York`, never `America/NEW_YORK` or `America/New_york`), because the Python service reads it with zoneinfo, which is case sensitive on Linux, while Node matches any case. Other old aliases, such as `Asia/Tel_Aviv`, `US/Eastern`, `Australia/NSW` and `EST`, are refused, so a zone is stored only under its current name or the name Node lists, never under any other alias. Offsets such as `+01:00` are refused because Postgres reads an offset with the opposite sign to Node, and the same business would get two different clocks.
* The access token is returned in the response body. The refresh token is only ever in the httpOnly `__Host-refresh_token` cookie: `Secure` in every environment, `Path=/`, no `Domain`, `SameSite=Lax` and a `Max-Age` equal to `REFRESH_TOKEN_TTL`, so page scripts cannot read it. The `__Host-` prefix is there because a sibling subdomain could otherwise plant `refresh_token` with `Domain=example.com` and a longer path such as `/api/auth/refresh`, which the browser would send first, so the trusted app would refresh into the attacker's session; browsers let no other site set a `__Host-` cookie. As a second guard, a request that carries the cookie twice counts as carrying none. The trade off of `Path=/` is that the cookie now goes with every request to the API, though only refresh and logout read it. Chrome and Firefox accept a Secure cookie from `http://localhost`, so dev needs no HTTPS. Because the cookie is `SameSite=Lax`, the web app and the API must share a registrable domain, such as `app.example.com` and `api.example.com`. CORS allows credentials, so `CORS_ORIGIN` must list exact origins and the API refuses `*`; it is required in production.
* A sign in lasts at most 30 days, however often it refreshes (the package's `refreshToken.absoluteTtl`, down from its 90 day default), so a stolen refresh token cannot be kept alive forever. `REFRESH_TOKEN_TTL` may not be longer than that.
* Nest's built in CSRF protection is on, with the `CORS_ORIGIN` list as trusted origins. SameSite=Lax already keeps the cookie off cross site requests from other sites, but not from sibling subdomains, which count as the same site. The check refuses any write a browser marks as cross origin and not trusted with 403 `E_FORBIDDEN`. Same origin pages such as Swagger UI and clients that send no browser headers, such as curl, are not affected.
* A wrong password and an unknown email give the same 401 `E_INVALID_CREDENTIALS`, and the unknown email still pays for a hash, so neither the answer nor its timing tells whether an account exists.
* A deactivated user who gives the right password gets 403 `E_ACCOUNT_DEACTIVATED`, so they know to contact their business owner. With a wrong password they get the generic 401, so the 403 only tells someone who already knows the password. Their access tokens stop working on the next request, and refresh refuses them without spending the token.
* Registering an email that is already used answers 409 `E_EMAIL_TAKEN`. This does reveal that the account exists; we accept that for a clear sign up, and register is limited to 5 an hour per IP.
* Login is limited to 5 a minute per IP. The counters are in memory, which is correct for the single API instance we run; more instances would need shared storage.
* Behind the reverse proxy every request comes from the proxy's address, so `TRUST_PROXY_HOPS` tells Express how many proxies to look past in `X-Forwarded-For`: 1 in production, 0 by default. It is a count, never `true`, which would believe whatever address a client writes. The proxy must put the client's address last in that header.
* Refresh tokens live in one `refresh_tokens` table that follows the package's reference store, with no separate family table. Its `user_id` is text with no foreign key, so the package's store contract tests run against it unchanged. The contract's concurrent cases are deferred to Task 4: they need several connections writing at once, and the e2e harness runs every test on one connection inside a transaction it rolls back.

**Consequences.** Clients keep the access token in memory and call `POST /api/auth/refresh` when it expires; a refresh token used twice revokes its whole family. `JWT_SECRET` is required everywhere and the API will not start without it. A refresh token used twice is logged as a warning with the user id and the family id, never the token. Deactivating a user or resetting a password (Task 4) must call `TokenService.revokeAll(userId)` after the transaction commits, never inside its callback, and a reset fails loudly if the revoke fails.

## 2026-12-29 Roles guard, password change and repeatable deactivate

**Context.** FR-14 adds the three roles and lets the Owner manage staff accounts. Nest has a first party `@nestjs/authorization`, an Owner sets a temporary password for new and reset accounts, and the web app needs to know when to ask for a new one.

**Decision.** Approved by the founder with the task on 2026-12-29.
* Roles are checked by a small hand written `@Roles()` decorator and `RolesGuard`, with no new dependency. Three fixed roles and a role read from the user's row on every request need nothing more than that, so `@nestjs/authorization` is not added. A route without `@Roles` lets every signed in role through.
* `POST /api/auth/change-password` takes the current and the new password. It ends every sign in of the user and starts a fresh one, so a password someone else knew stops working everywhere at once. It is limited like login, to 5 a minute per IP, because it checks a password.
* A `passwordChangeRequired` flag is set when the Owner creates a user or resets a password, and cleared when the user changes it. Register, login and `me` return it. The API does not block other routes while it is set; the web app sends the user to its change password screen. This keeps the API simple and leaves the flow to the client.
* Deactivate and activate can be repeated: calling either on a user already in that state answers 200 with the user. A client that lost the first answer can simply retry.
* Deactivate always runs the last Owner check first, even when the user is already inactive, so the target is locked with the Owner rows in id order, in one statement.
* A repeated deactivate calls `revokeAll` again. When the revoke failed after the first call committed, a retry still finishes the sign out.

**Consequences.** A password change, a reset and a deactivation end the user's refresh cookies and access tokens at once (see the credentials version below). If a later feature needs finer permissions than three roles, it can move to `@nestjs/authorization` then.

## 2026-12-29 Credentials version, no self reset and the Owner lock

**Context.** The Task 4 review found three things. An access token kept working for up to 15 minutes (`ACCESS_TOKEN_TTL`) after its user's password was changed or reset. An Owner could reset their own password through the users routes. And the last Owner check locked rows with `FOR UPDATE`, which also blocks the foreign key checks of rows that point at users.

**Decision.** Approved by the founder on 2026-12-29.
* Every user has a `credentialsVersion`, starting at 0. Change password, reset and deactivate add one to it in the same UPDATE that makes the change. Tokens carry the version they were issued with, and the guard and refresh refuse any other, so a stolen or forgotten session ends the moment the credentials change, not 15 minutes later. Deactivate adds one too, so activating the user again does not bring their old tokens back. `revokeAll` stays as well; the version is a second line of defence. Tokens issued before this change carry no version, so dev sessions from before need to log in again.
* An Owner cannot reset their own password through `POST /api/users/:id/reset-password`; it answers 422 on `id` and points to change password, which asks for the current one. A reset needs no current password, so without this a stolen Owner access token could set a password only the thief knows and lock the real Owner out in one step. It does not close every path: the same token can still create a second Owner with a password the thief knows, sign in as them and deactivate the first. Step up authentication, recorded below as a follow up, is what would close that.
* The last Owner check takes its locks in one `SELECT ... FOR NO KEY UPDATE`, ordered by id, over the business's active Owners and the target row, before any write to the user's row. Writers that go through it still wait in line and take their locks in the same order. Before, the target row was locked on its own and outside id order, so a deactivate repeated during an activate could deadlock and answer 500; `test/last-owner-race.e2e-spec.ts` now covers that case. `FOR NO KEY UPDATE` was chosen over `FOR UPDATE` because it does not block the foreign key checks on rows that reference users, such as sales recorded while an Owner changes a role.

**Consequences.** The guard's one query per request also compares the version, so this costs no extra round trip. Every future write that changes or ends a user's credentials must add one to the version too.

## 2026-12-29 Lowercase ids, and step up authentication later

**Context.** The second Task 4 review found that `uuid()` passed an id through in whatever case it was sent. Postgres matches a uuid in any case, but the checks in JavaScript compare ids with `===`, so an Owner who sent their own id in capitals got past the self reset refusal and the last Owner rule. `revokeAll` also matched no refresh tokens for such an id, because `refresh_tokens.user_id` is text. The review also showed that a stolen Owner access token can lock the real Owner out without any reset, by creating a second Owner and deactivating the first.

**Decision.** Approved by the founder on 2026-12-29.
* `uuid()` lowercases every id it accepts. Fixing it in the one shared schema covers every route at once, and code can keep comparing ids as strings.
* Step up authentication is a deliberate follow up for a later security task, not part of Task 4. That task will ask for the caller's current password before creating, promoting or activating an Owner, deactivating or demoting an Owner, and resetting a password. Activating is on the list because a thief could otherwise bring back a deactivated Owner whose password they know. It is listed under Later phases in `docs/plans/core-api.md`.

**Consequences.** Until step up authentication lands, anyone holding an Owner's access token can do on those routes everything the Owner's password allows.

## 2026-12-30 D8 units of measure and business settings

**Context.** Task 5 adds business settings and units of measure. D8 in `docs/plans/core-api.md` was waiting to be confirmed before this task. Who may read the settings, how unit names clash and what a new business starts with are not obvious from the code. The Task 5 review then found that two unit names that look identical could both be saved, and that the units list put lowercase names after every capital.

**Decision.** Approved by the founder on 2026-12-30.
* D8 is confirmed as written. Each business defines its own units, and every quantity is a whole number in the product's own unit. Most shop stock is counted in pieces, packs and cartons, and allowing fractions would touch every stock task: receipts, adjustments, sales, batch allocation and the ledger.
* Every signed in role may read `GET /api/business`, and only the Owner may change it through `PATCH /api/business`. Staff need the expiry warning window, and `me` already gives every role the business's name, currency and timezone, so reading the settings shows them nothing they should not see. The window is 30 days unless the Owner changes it, and may be 1 to 365 days, which a check constraint on `businesses` also holds.
* Unit names are unique within a business, ignoring case, through a unique index on the business id and the lowercased name. A deactivated unit keeps its name, so the way back to it is to activate it rather than create a second one. Abbreviations may repeat, and two businesses may each have a unit called Piece.
* A name that is already used answers 409 `E_NAME_TAKEN`. It is one code shared by every kind of record whose names must be unique, so clients handle a name clash the same way everywhere: units use it now and categories will in Task 7. The unique index decides, with no lookup before the write, so two requests at once get the same answer as two in a row.
* Names that must be unique are tidied before they are stored and compared: Unicode NFC normalisation, then every run of whitespace of any kind becomes one space, then the ends are trimmed. Without it two names that look identical on screen could both be saved, such as "Café" written with a single é character and with an e followed by a combining accent, or "Piece Box" with one space and with two, because the unique index compares the text, not what it looks like. `uniqueName()` in `src/common/validation` does the tidying and counts the length after it. Units use it now and categories will in Task 7.
* Lists ordered by a name sort by the lowercased name, then the id. The `postgres:18-alpine` image sorts text by code point, so a plain `order by name` puts every capital before any lowercase letter and "bottle" would list after "Piece".
* Every business created from now on starts with seven active units: Piece (pc), Pack (pk), Carton (ctn), Kilogram (kg), Gram (g), Litre (L) and Millilitre (ml). Register inserts them in the same transaction as the business and its Owner, so a failed sign up leaves none of them behind. Migration 0006 does not add them to businesses that already exist; those add their own units through the API.
* The rule that a unit products use cannot be deactivated moves to Task 7, because products do not exist yet. Task 7 checks it in the same transaction as the deactivate, and until then deactivating a unit has no such check.

**Consequences.** Goods sold loose by weight or volume need a unit small enough to count in whole numbers, such as the gram or the millilitre. Tests that count a business's units allow for the seven defaults.

## 2026-12-30 Suppliers and a lighter task loop

**Context.** Task 6 adds suppliers. How their names clash, how missing contact details are stored and what lead time a new supplier gets are not obvious from the code. After five tasks, four reviewers and up to two rounds of fixes also cost more than they found on a task that follows an existing module.

**Decision.** Approved by the founder on 2026-12-30.
* Supplier names are unique within a business, ignoring case, exactly like unit names: tidied with `uniqueName()`, held by a unique index on the business id and the lowercased name, and a clash answers 409 `E_NAME_TAKEN`. A deactivated supplier keeps its name.
* Optional text (contact name, phone, email, address and notes) is stored as `""`, never null, in a not null column that defaults to `""`. Sending `""` clears a field. Responses already give missing text as `""`, so the database and the API say the same thing.
* Lead time days is a whole number from 0 to 365, and 7 when a create leaves it out. A check constraint on `suppliers` holds the same range. Zero covers a supplier who delivers the same day.
* From Task 6 on, each task gets one sentinel pass, and only its Blockers and Majors are fixed. Then the lead curls every endpoint of the task against the local server before the commit. Builders still write the e2e tests that "Done means" asks for.

**Consequences.** Minor findings and nits stay as they are unless a later task picks them up. The curl run is the check that a fix made after the single review still works.

## 2026-12-30 Categories, products and currency digits

**Context.** Task 7 adds categories and products. How clients show a price, where a product's lead time comes from, what stops a unit or category from being deactivated, and how a product stays inside its own business are not obvious from the code.

**Decision.** Approved by the founder on 2026-12-30.
* Prices are bigint integers in the currency's ISO 4217 minor units. The business in sign up, login, `me` and `GET /api/business` carries `currencyDigits`, the ISO 4217 exponent from 0 to 4, computed from the currency and never stored. Clients divide every amount by 10 to that power and never take the decimals from the browser, because `Intl.NumberFormat` disagrees with ISO 4217 on 16 of the currencies sign up accepts, such as HUF (ISO 2, Intl 0) and IQD (ISO 3, Intl 0). Trusting Intl would show a forint price stored as 1250 as 1,250 instead of 12.50. The table in `src/common/currency` comes from ISO 4217 list one as SIX Group published it on 2026-09-17, and its spec names every code where ISO and Intl differ.
* A product's lead time is optional. Left out, the product follows its preferred supplier's lead time, or 7 days when it has no supplier, so changing a supplier's lead time moves every product that follows it. The API returns the lead time in force with `leadTimeSource` (`product`, `supplier` or `default`), and a PATCH with `leadTimeDays: null` goes back to following the supplier. The column holds null for "follow the supplier", because 0 is a real lead time for a supplier who delivers the same day.
* A unit or a category cannot be deactivated while any product uses it, active or deactivated, and the attempt answers 409 `E_IN_USE`. A deactivated product can be activated again, and it would come back pointing at a record nobody can choose. The deactivate runs in one transaction: it sets the record inactive, then looks for a product that uses it and rolls back with 409 when it finds one. A product write reads each unit, category and supplier it points at with `FOR SHARE` inside its own transaction. So a product saved at the same moment as a deactivate either waits and then sees the record inactive (422), or commits first and the deactivate then sees it (409). The foreign key's own lock is not enough, because its `FOR KEY SHARE` does not conflict with the update's `FOR NO KEY UPDATE`.
* Products point at their unit, category and preferred supplier through composite foreign keys on the business id and the record id, backed by a unique constraint on those two columns in units, categories and suppliers. The service already checks each reference against the caller's business. The keys are defence in depth: a bug in a later query still cannot link a product to another business's record. Migrations 0008 to 0010 add them. The constraints on units and suppliers have a migration of their own, 0009, because drizzle-kit writes a new table's foreign keys before the constraints it adds to existing tables, so one migration would fail.
* A product with no category or no preferred supplier answers `""` for that id and its name, never null, as the API conventions ask. The columns are null in the database, because a foreign key needs null to mean none. Requests use `""` for none too, so sending it clears the field.
* `onHand` and the low stock filter move to Task 8, where batches exist. Showing 0 for every product until then would state a fact the API does not know.

**Consequences.** Every client reads `currencyDigits` before it shows an amount. A unit or category with products, even deactivated ones, stays active until they move to another. A product's lead time changes with its supplier's unless the product sets its own.

## 2026-12-31 Batches, receiving stock and the stock ledger

**Context.** Task 8 adds batches, receiving stock and the stock view. Who may receive, which dates a receipt needs, how batches are labelled, which day counts as today and when a product's unit may change are not obvious from the code.

**Decision.** Approved by the founder on 2026-12-31.
* Every role, Staff included, may receive stock and read batches and stock. Staff are usually the ones at the door when a delivery arrives, and the Roles matrix already lists receiving beside recording sales.
* A product that tracks expiry needs an expiry date on every receipt, so FEFO and the expiry alerts always have a date to work with. When the product has a shelf life, a receipt that leaves the date out gets the received date plus the shelf life. The expiry date can never be before the received date, which a check constraint on `batches` also holds. A product that does not track expiry must not send one, and its batches store null, so a stored date always means the product tracks expiry.
* The batch code is optional. Most small shops get no lot number from their supplier, so the API generates one such as `B-20261231-7KQ2`: the received date and four random Crockford base32 characters, which leave out I, L, O and U so a code read aloud or copied by hand is not misread. Codes are unique per product ignoring case, held by a unique index, and a code already used answers 409 `E_BATCH_CODE_TAKEN`. Two products may share a code, because suppliers reuse lot numbers across their products.
* A receipt's supplier is optional. Left out, it is the product's preferred supplier when that supplier is active, because most deliveries come from the usual supplier; an inactive one is never filled in on its own. `""` means no supplier.
* The received date defaults to today in the business's time zone and cannot be in the future. Every "today" comes from `businessToday()`, which reads the database clock in the business's IANA zone, never the server's clock: the server runs in UTC, so at half past midnight in Lagos it would still say yesterday. The unit cost defaults to the product's cost price, and only an active product can receive stock.
* A product's unit cannot change once the product has any batch, even an empty one, and the attempt answers 409 `E_PRODUCT_HAS_STOCK`. Every stored quantity of the product was counted in its current unit, so a change from carton to piece would misstate them all. The PATCH updates the row, then looks for a batch in the same transaction and rolls back when it finds one, as the `E_IN_USE` check does. The lock relies on Postgres 18's `RETURNING old.unit_id`: the PATCH reads the unit it replaced from the row its own update locked, so no other write can slip in between. Postgres 18 was already a fixed choice, and this adds a dependency on it. A receipt reads its product with `FOR SHARE`, so a receipt and a unit change at the same moment cannot both succeed.
* `stock_movements` is an append only ledger: rows are inserted and never updated or deleted. Batches hold the quantity left, so reads stay fast, and the ledger holds every change with its signed quantity, user and time. Its type is an enum of three values, `receipt`, `adjustment` and `sale`, created now so Tasks 9 and 10 need no enum migration.
* Sign up accepts a currency only when Intl lists it and the ISO 4217 digits table has its row. `currencyDigits()` throws for a code with no row, so a newer Node listing a new code could otherwise create a business whose login and `me` answer 500. The table already leaves out withdrawn codes and codes with no minor unit, so the two lists that refused them by hand are gone.
* Product names, supplier contact names and unit abbreviations are tidied like unique names (NFC, whitespace runs collapsed, trimmed) through `tidyText()` and `optionalTidyText()`, so a search for the exact phrase always finds them.
* The real pool race test for the `FOR SHARE` rule, carried over from the Task 7 review, is dropped to keep testing light. The rule itself stays as Task 7 wrote it, and receipts follow it too.

**Consequences.** A product's unit is fixed once stock arrives, so a product entered with the wrong unit is replaced by a new one. Batches with no expiry date list after every dated batch. Tasks 9 to 11 write their stock changes as ledger rows and take today from `businessToday()`.
