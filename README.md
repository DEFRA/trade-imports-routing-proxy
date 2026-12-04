# trade-imports-routing-proxy

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)

The public entry point for the Import Notification Service (INS). It signs the user in with Defra ID, keeps their
tokens in its server-side session, and forwards every other request to the INS frontend with the user's Defra ID access
token as a Bearer token. The INS frontend never runs the sign-in itself.

## Sign-in and forwarding

| Path                                             | Served by                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------ |
| `/auth/sign-in`, `/auth/sign-in-oidc`            | Defra ID sign-in. `?redirect=/path` sets where the user returns to       |
| `/auth/sign-out`                                 | Ends the session here, then sends the user to the Defra ID sign-out page |
| `/auth/signed-in`                                | Diagnostic page listing the claims Defra ID returned                     |
| `/health`, `/cookies`, `/routing-proxy-public/*` | This service                                                             |
| everything else                                  | Forwarded to `INS_FRONTEND_URL`, same path and query                     |

- A forwarded request needs a signed-in user, except paths starting with one of `INS_FRONTEND_PUBLIC_PATH_PREFIXES`
  (default `/public/`, `/assets/`, `/favicon.ico`), which are forwarded with no Authorization header.
- With no signed-in user, a GET or HEAD is redirected to `/auth/sign-in?redirect=<path>`. Any other method gets 401.
- The access token is refreshed with the refresh token when it expires within `DEFRA_ID_TOKEN_REFRESH_WINDOW_SECONDS`
  (default 60). If the refresh fails, the user is signed out.
- Any Authorization header sent by the browser is dropped. Cookies are passed through both ways, so the INS frontend's
  own session and CSRF cookies keep working. Both services share one `crumb` cookie, which @hapi/crumb allows because the
  token is the same unsigned value for both.
- This service's own cookies are `routing-proxy-session` and `routing-proxy-bell`, so they never clash with the INS
  frontend's cookies on the same origin. Its assets are served under `/routing-proxy-public`, leaving `/public` to the
  INS frontend.

| Variable                                                                                 | Default                                   | Purpose                                               |
| ---------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------- |
| `INS_FRONTEND_URL`                                                                       | `http://localhost:3002`                   | Where requests are forwarded                          |
| `INS_FRONTEND_PUBLIC_PATH_PREFIXES`                                                      | `/public/,/assets/,/favicon.ico`          | Forwarded without sign-in                             |
| `DEFRA_ID_OIDC_CONFIGURATION_URL`                                                        | the local stub                            | Defra ID discovery document                           |
| `DEFRA_ID_CLIENT_ID`, `DEFRA_ID_CLIENT_SECRET`, `DEFRA_ID_SERVICE_ID`, `DEFRA_ID_POLICY` | stub values                               | Defra ID client registration. The secret is sensitive |
| `DEFRA_ID_REDIRECT_URL`                                                                  | `http://localhost:3000/auth/sign-in-oidc` | Registered callback URL                               |
| `DEFRA_ID_SIGN_OUT_REDIRECT_URL`                                                         | `http://localhost:3000/`                  | Where Defra ID returns the user after sign-out        |
| `DEFRA_ID_TOKEN_REFRESH_WINDOW_SECONDS`                                                  | `60`                                      | How early the access token is refreshed               |
| `SESSION_COOKIE_NAME`, `SESSION_COOKIE_PASSWORD`                                         | `routing-proxy-session`, dev value        | Session cookie. Set a real password outside local     |

The INS frontend must run with `AUTH_MODE=proxy` (see its README).

Built from the Core Delivery Platform Node.js Frontend Template.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Server-side Caching](#server-side-caching)
- [Redis](#redis)
- [Local Development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Signing in locally](#signing-in-locally)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Update dependencies](#update-dependencies)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [Docker](#docker)
  - [Development image](#development-image)
  - [Production image](#production-image)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Requirements

### Node.js

Please install Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd trade-imports-routing-proxy
nvm use
```

## Server-side Caching

We use Catbox for server-side caching. By default the service will use CatboxRedis when deployed and CatboxMemory for
local development.
You can override the default behaviour by setting the `SESSION_CACHE_ENGINE` environment variable to either `redis` or
`memory`.

Please note: CatboxMemory (`memory`) is _not_ suitable for production use! The cache will not be shared between each
instance of the service and it will not persist between restarts.

## Redis

Redis is an in-memory key-value store. Every instance of a service has access to the same Redis key-value store similar
to how services might have a database (or MongoDB). All frontend services are given access to a namespaced prefixed that
matches the service name. e.g. `my-service` will have access to everything in Redis that is prefixed with `my-service`.

If your service does not require a session cache to be shared between instances or if you don't require Redis, you can
disable setting `SESSION_CACHE_ENGINE=false` or changing the default value in `src/config/index.js`.

## Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the proxy environment variables when deployed.

Node.js 24 uses these variables to route outbound HTTP(S) requests through the proxy:

NODE_USE_ENV_PROXY=1
HTTPS_PROXY=...
NO_PROXY=...

No additional proxy configuration is required in the service.

## Local Development

### Setup

Install application dependencies:

```bash
npm install
```

### Git hooks

Install git hooks (optional)

```bash
npm run git:hooks
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

### Signing in locally

Sign-in needs the Defra ID stub answering on port 3007. Either:

- start the workspace stack, which runs `trade-imports-defra-id-stub`, or
- run [trade-imports-defra-id-stub](https://github.com/DEFRA/trade-imports-defra-id-stub) natively with `npm run dev`

The redirect URL must be on the port this service listens on. By default the service listens on port 3000 and
redirects to `http://localhost:3000/auth/sign-in-oidc`. If you set `PORT`, set `DEFRA_ID_REDIRECT_URL` to match.

To point at a different stub or policy, set `DEFRA_ID_OIDC_CONFIGURATION_URL`.

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json)
To view them in your command line run:

```bash
npm run
```

### Update dependencies

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## Docker

### Development image

> [!TIP]
> For Apple Silicon users, you may need to add `--platform linux/amd64` to the `docker run` command to ensure
> compatibility fEx: `docker build --platform=linux/arm64 --no-cache --tag trade-imports-routing-proxy`

Build:

```bash
docker build --target development --no-cache --tag trade-imports-routing-proxy:development .
```

Run:

```bash
docker run -p 3000:3000 trade-imports-routing-proxy:development
```

### Production image

Build:

```bash
docker build --no-cache --tag trade-imports-routing-proxy .
```

Run:

```bash
docker run -p 3000:3000 trade-imports-routing-proxy
```

### Docker Compose

A local environment with:

- Floci (replacing Localstack) for AWS services (S3, SQS)
- Redis
- MongoDB
- This service, signing in through the Defra ID stub on the host's port 3007 (see
  [Signing in locally](#signing-in-locally)).
- A commented out backend example.

```bash
docker compose up --build -d
```

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

Instructions for setting up SonarCloud can be found in [sonar-project.properties](./sonar-project.properties).

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
