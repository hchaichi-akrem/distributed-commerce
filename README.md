<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ pnpm install
```

## Compile and run the project

Generate the Prisma client after installation or schema changes with
`pnpm exec prisma generate --config prisma7.config.ts`. The build also generates it.

```bash
# build
$ pnpm run build

# development
$ pnpm run start

# watch mode
$ pnpm run start:dev

# production mode
$ pnpm run start:prod
```

## Swagger / OpenAPI

- Swagger UI: `http://localhost:3000/api/docs`
- OpenAPI JSON: `http://localhost:3000/api/docs-json`
- Groups: Authentication, Users, Products, Categories, and the sample Application endpoint.

`src/common/swagger/swagger.config.ts` owns document metadata, the named HTTP
Bearer JWT scheme, global security, UI settings, and automatic examples.
Authorization persists in the browser; use **Logout** in Authorize on shared
machines. Log in, copy `data.accessToken`, click **Authorize**, and paste only
the token (no quotes and no `Bearer` prefix). Swagger adds the header itself.
Then call `GET /users/me`. Catalog reads remain public, and product/category
writes require ADMIN.

Security documentation follows the same method-over-controller `@Public()` and
`@Roles()` metadata as the existing guards. Protected operations inherit global
Bearer security; public operations explicitly override it with `security: []`.
ADMIN requirements and 401/403 responses are added automatically. No guards,
authentication behavior, response formats, or exception filters were changed.

**Existing authentication limitation:** `POST /auth/refresh` and
`POST /auth/logout` lack `@Public()` and therefore require an access JWT **and**
a `refreshToken` request body. They are deliberately documented as protected,
not falsely advertised as public. Making them public requires a separate,
explicit authentication behavior change. Register, login, forgot-password,
reset-password, and product/category reads are public.

### Adding or changing an endpoint

1. Use the existing `@Public()`/`@Roles()` decorators for runtime access policy.
2. Add a group with `@ApiTags()` and a concise `@ApiOperation()` summary.
3. Describe request DTO fields with `@ApiProperty()`/`@ApiPropertyOptional()`
   and meaningful, non-sensitive examples. Keep validation in class-validator:
   the Nest Swagger CLI plugin reflects supported constraints automatically.
   Specify unsupported rules explicitly (for example, UTF-8 byte limits), and
   override the plugin's integer-oriented `IsPositive` mapping for fractional
   prices with `minimum: 0, exclusiveMinimum: true`.
4. Use Swagger's `PartialType()` for update DTOs so validation and documentation
   both inherit the optional fields.
5. Add `@ApiDataResponse(Model, { status, array, paginated })` for the actual
   response contract. The helper documents `{ data }` and `{ data, meta }`
   without changing serialization. Message responses can override the example.
6. Add `@ApiStandardResponses(404, 409)` only for applicable domain errors, or
   native `@ApiResponse()` for more specific descriptions/contracts. Body/query
   validation errors and JWT/role errors are supplied centrally.

Request and response examples are assembled from DTO schema examples, including
nested models and arrays. Response models match service selections: user
responses exclude passwords and token hashes; Prisma Decimal prices are JSON
strings; category counts occur on reads, category relations on product reads/
writes (except soft deletion), and product deletion includes its deletion time.
The existing Prisma filter's errors include `timestamp` and `path`; ordinary
Nest errors do not. Both are documented, including validation message arrays.
There is no 422 response because this application uses 400 for validation.

Run `pnpm run build` to apply the Swagger CLI plugin, then `pnpm test`.
`src/common/swagger/swagger.config.spec.ts` verifies generated OpenAPI, every
body example, response examples, UI/JSON routes, public reads, JWT headers, and
CUSTOMER-versus-ADMIN access with isolated service fixtures (no database writes).
Domain-specific response models, examples and nonstandard errors still need
updating when their runtime contracts change.

## Run tests

```bash
# unit tests
$ pnpm run test

# e2e tests
$ pnpm run test:e2e

# test coverage
$ pnpm run test:cov

# isolated Products HTTP tests and coverage
$ pnpm exec vitest run --config vitest.config.e2e.ts test/products.e2e-spec.ts
$ pnpm exec vitest run --config vitest.config.e2e.ts test/products.e2e-spec.ts --coverage
```

The HTTP tests replace Prisma with mocks; they do not connect to a database.
They verify the query sent to Prisma, not PostgreSQL's filtering or ordering.
Four expected-failure cases document invalid product IDs and null updates; they
should be converted to ordinary passing tests when those validation gaps are fixed.

## Password management

Apply the additive migration (no data reset), then generate the client:

```powershell
pnpm exec prisma migrate deploy --config prisma7.config.ts
pnpm exec prisma generate --config prisma7.config.ts
```

The existing `DATABASE_URL` and `JWT_SECRET` are still required. No new secrets
or dependencies are needed. All password operations accept at least 8 characters
and at most 72 UTF-8 bytes, preventing bcrypt truncation. Confirmation must match.

| Endpoint | Authentication | Success |
| --- | --- | --- |
| `PATCH /auth/change-password` | Bearer access token | 200 |
| `POST /auth/forgot-password` | Public | 200, identical message for unknown/inactive accounts |
| `POST /auth/reset-password` | Public | 200 |

Change/reset update the password using bcrypt with 12 rounds, revoke all
unrevoked refresh tokens, and invalidate outstanding reset tokens in one
transaction. Reset tokens are random 32-byte values, stored only as SHA-256
hashes, expire after 20 minutes, and are consumed conditionally to prevent reuse.
Roles and existing auth response contracts are unchanged. Existing access JWTs
remain valid until their normal 15-minute expiry; clients must log in again to
obtain refresh tokens.

### Reset delivery configuration

`PasswordResetDelivery` is an injectable provider in `AuthModule`; replace its
development implementation with a production email delivery adapter before
enabling production password recovery. Its `ensureConfigured()` method must
check readiness independently of the email/account; `send()` receives the
recipient, raw token, and expiry for delivery, never for persistence or logs.
Production adapters should use their provider's secure delivery facilities and
must not expose per-recipient delivery results to API callers.

The bundled adapter deliberately rejects **all** forgot-password requests with
503 unless both development settings below are explicitly enabled. Other auth
operations are unaffected. It never logs reset tokens in production, even when
`PASSWORD_RESET_DEV_LOG=true`.

For local development only:

```powershell
$env:NODE_ENV = 'development'
$env:PASSWORD_RESET_DEV_LOG = 'true'
pnpm run start:dev
```

Request a reset and inspect the server terminal for the one-use token. Use only
local test accounts; do not capture, forward, or retain these sensitive terminal
logs. Leave the opt-in unset elsewhere. Tokens are never returned by any API.
Do not commit `.env` or credentials.

### Bruno requests

Create Bruno variables `baseUrl` (e.g. `http://localhost:3000`), `accessToken`
(from the existing login response), and `resetToken` (from local delivery or
the production reset email). Use JSON bodies:

**Change password**: `PATCH {{baseUrl}}/auth/change-password`, Bearer auth
`{{accessToken}}`.

```json
{
  "currentPassword": "Original-password-123",
  "newPassword": "Changed-password-123",
  "confirmPassword": "Changed-password-123"
}
```

**Forgot password**: `POST {{baseUrl}}/auth/forgot-password`, no auth.

```json
{ "email": "customer@example.com" }
```

**Reset password**: `POST {{baseUrl}}/auth/reset-password`, no auth.

```json
{
  "token": "{{resetToken}}",
  "newPassword": "Reset-password-123",
  "confirmPassword": "Reset-password-123"
}
```

Expected change/reset bodies are
`{"data":{"message":"Password changed successfully"}}` and
`{"data":{"message":"Password reset successfully"}}`. Forgot always returns
`{"data":{"message":"If an account with that email exists, password reset instructions will be sent."}}`
when delivery is configured.

Verify that an unknown email produces the same forgot response, reusing a reset
token returns 400, an incorrect current password returns 401, and a mismatched or
invalid new password returns 400. After a successful change/reset, the previous
password must fail login and prior refresh tokens must fail refresh. The existing
refresh endpoint's JWT requirement is unchanged.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ pnpm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

To add it to this project, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It installs `@nestjs/observe`, wires it into `AppModule` and `main.ts`, and writes the app key and secret into `.env`, which every `nest start` script (`start`, `start:dev`, `start:debug`) then loads. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand:

```bash
$ pnpm install @nestjs/observe
```

Then follow the [setup guide](https://docs.nestjs.com/observability/sdk) - it takes a single import and an app key.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
