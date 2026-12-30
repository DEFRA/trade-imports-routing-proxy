# trade-imports-routing-proxy

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)

The public entry point for the Import Notification Service (INS). It will serve the public INS URLs and forward each
request to the INS service the path addresses. For now it forwards `/auth/next` and every path under it to the INS front
door, and `/administration/next` and every path under it to INS administration, and serves the template's pages and
`/health`. It signs no one in and holds no session.

Built from the Core Delivery Platform Node.js Frontend Template.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Forwarding](#forwarding)
- [Local Development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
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

## Forwarding

Each forwarded path has its own setting, through [`@hapi/h2o2`](https://hapi.dev/module/h2o2/). With the setting unset,
that path is not forwarded and answers 404. The forwarded paths live in `src/server/routes/forwarding/index.js`.

| Path and every path under it | Setting                                         | Forwarded as                                                          |
| ---------------------------- | ----------------------------------------------- | --------------------------------------------------------------------- |
| `/auth/next`                 | `TRADE_IMPORTS_INS_FRONTEND_INTERNAL_URL`       | The same path                                                         |
| `/administration/next`       | `TRADE_IMPORTS_INS_ADMINISTRATION_INTERNAL_URL` | Without `/administration`, with `X-Forwarded-Prefix: /administration` |

- The request's method, query, body and cookies go through unchanged, including cookies whose names this service
  also uses, such as `crumb`. `X-Forwarded-For`, `-Port`, `-Proto` and `-Host` are added.
- The response's status, headers and `Set-Cookie` come back unchanged. This service adds no content security policy and
  sets no `crumb` cookie on them, and does not check a crumb on a forwarded POST: the service it forwards to does its
  own.
- When the service a path is forwarded to does not answer, the request gets this service's 502 error page.

## Proxy

CDP sets `NODE_USE_ENV_PROXY=1` and the proxy environment variables on every service, so Node sends its own `fetch` and
global agent requests through the proxy, for calls out to the internet. This service makes no such calls: its only
outbound requests forward a path to an INS service's internal URL, and `@hapi/h2o2` sends those straight there through its
own agents, which read no proxy settings. So the service reads no proxy configuration. A test starts the service in its
own Node process with `NODE_USE_ENV_PROXY=1` and every proxy environment variable naming a proxy, and proves a forwarded
request goes straight to the internal URL.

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
- MongoDB
- This service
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
