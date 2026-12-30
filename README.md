# trade-imports-routing-proxy

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_trade-imports-routing-proxy&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_trade-imports-routing-proxy)

The public entry point for the Import Notification Service (INS). It routes each request to the INS service its path
addresses, as CDP's nginx would route it from the same config, so that when CDP's nginx path routing is ready the config
copies into the INS front door's tenant file nearly unchanged. It answers `/health` and its own error pages itself, and
signs no one in and holds no session.

Built from the Core Delivery Platform Node.js Frontend Template.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Routing](#routing)
  - [The config file](#the-config-file)
  - [How the config maps onto nginx](#how-the-config-maps-onto-nginx)
  - [Adding a location](#adding-a-location)
  - [Paths the proxy keeps](#paths-the-proxy-keeps)
  - [Upstream addresses](#upstream-addresses)
  - [Headers](#headers)
  - [Start-up checks](#start-up-checks)
  - [Checking forwarded headers in an environment](#checking-forwarded-headers-in-an-environment)
  - [Where the proxy differs from nginx](#where-the-proxy-differs-from-nginx)
  - [Credits](#credits)
- [Proxy](#proxy)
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
  - [With the INS services](#with-the-ins-services)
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

## Routing

### The config file

The routing for each environment is one committed file, `cdp-nginx/<environment>/trade-imports-ins-frontend.json`. Its
content is the `"nginx"` block of a [CDP tenant file](https://github.com/DEFRA/cdp-tenant-config), so it copies across
to the INS front door's tenant file as it is. The proxy reads the file once, at start-up, for the environment CDP sets in
`ENVIRONMENT` (`local` when it is unset, as on the workspace stack and in the tests).

```json
{
  "nginx": {
    "additional_paths": [],
    "additional_locations": [
      {
        "location_path": "/administration",
        "location_upstream": "trade-imports-ins-administration",
        "nginx_location_options": [
          "proxy_set_header Host trade-imports-ins-administration.dev.cdp-int.defra.cloud",
          "proxy_set_header X-Forwarded-Prefix /administration",
          "proxy_set_header X-Forwarded-For $remote_addr",
          "proxy_set_header X-Forwarded-Proto $scheme",
          "proxy_set_header X-Forwarded-Host $http_host"
        ]
      }
    ],
    "server_options": [],
    "vanity_urls": [],
    "block_direct_vpn_access": false,
    "json_errors": false
  }
}
```

With this file, `/auth/next/sign-in` reaches the INS front door as `/auth/next/sign-in`, and
`/administration/next/session` reaches INS administration as `/next/session` with `X-Forwarded-Prefix: /administration`.

| Environment                                                | What the file routes                                                                                                                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local`, `dev`, `test`                                     | Every path to the INS front door, except `/administration/...` to INS administration. `local` sets no `Host` for the location, so INS administration gets its own address's host |
| `perf-test`, `ext-test`, `prod`, `infra-dev`, `management` | Nothing: `no_default_backend: true` and no locations, so every path but the proxy's own gets the not-found page, until INS goes live there                                       |

### How the config maps onto nginx

| nginx config                    | What the proxy does                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The file name, `<service>.json` | The default backend: the service every path no location matches goes to, with its path (normalised, see [Headers](#headers)) and query                                                                                                                                                                       |
| `no_default_backend: true`      | No default backend: a path no location matches gets the GOV.UK not-found page with a 404                                                                                                                                                                                                                     |
| `location_path`                 | Matches `<location_path>/...` and strips `<location_path>`, so `/administration/next` arrives as `/next` and `/administration/` as `/`. A bare `<location_path>` gets a 301 to `<location_path>/`. `<location_path>foo` goes to the default backend. A longer location wins over a shorter one it sits under |
| `location_upstream`             | The service the location forwards to (see [Upstream addresses](#upstream-addresses))                                                                                                                                                                                                                         |
| `nginx_location_options`        | Only `proxy_set_header <name> <value>` and `proxy_read_timeout <time>`. A value is literal text, or exactly one of `$remote_addr`, `$scheme` and `$http_host`. Anything else stops start-up                                                                                                                  |
| `proxy_read_timeout`            | The location's upstream timeout: a whole number with `ms`, `s`, `m` or `h`, or none for seconds, at most 2147483647 milliseconds (`596h` is accepted, `597h` stops start-up), the longest delay a Node timer holds. Without it, 180 seconds. A timeout answers the problem page with a 504                   |
| Every other key                 | `additional_paths`, `server_options` and `vanity_urls` must be empty or null; `block_direct_vpn_access` and `json_errors` false or left out; `rate_limit_zone` and `rate_limit_burst` null or left out. A key cdp-tenant-config does not know stops start-up                                                 |

Each option line is read as nginx reads a directive: arguments are split on any run of spaces or tabs, and a `"..."` or
`'...'` argument is one argument without its quotes. `\"`, `\'` and `\\` stand for the character escaped, `\t`, `\r`
and `\n` for a tab, carriage return and line feed, and any other `\` is kept with the character after it. So
`proxy_set_header X-Forwarded-For   $remote_addr` reads the same as with one space, and
`proxy_set_header Accept-Encoding ""` sets an empty value, which, as in nginx, means the header is not sent. A line needs
no closing `;`, as in a tenant file.

### Adding a location

Add an entry to `additional_locations` in each environment's file that should have it, and set the location's
`UPSTREAM_<SERVICE>_URL` on the workspace stack (see [Upstream addresses](#upstream-addresses)). No code changes. The
service behind the location must build its links, redirects and assets from `X-Forwarded-Prefix`, so give the location
the same `proxy_set_header` lines as `/administration` in that environment's file, with its own prefix, and its own `Host` where that file sets one: the proxy rewrites no
`Location`, cookie path or body, as nginx does not unless a location asks it to.

### Paths the proxy keeps

These never reach an upstream, matched as nginx matches a prefix location:

| Path                                                    | Answer                                                                                                                                                                                                          |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/upload-and-scan` and anything starting with it        | The not-found page with a 404                                                                                                                                                                                   |
| `/problem-with-service.html`, `/service-not-found.html` | The not-found page with a 404                                                                                                                                                                                   |
| `/nginx-error-assets/...`                               | The proxy's own error-page assets for a GET or HEAD of a known file; a 403 for a GET of `/nginx-error-assets/` itself, as nginx answers a folder with no index; the not-found page with a 404 for anything else |
| `GET /health`                                           | `200` with `{ "message": "success" }`, for CDP's health check                                                                                                                                                   |

Each run of `/` in a path is merged into one and dot segments are resolved before any matching, as nginx does, so
`//upload-and-scan` is kept too and `//administration/next` goes to the `/administration` location.

`/nginx-error-assets` without the slash, `/health/...` and any other method on `/health` follow the routing. Which
`location_path` values the kept paths refuse is in [Start-up checks](#start-up-checks).

### Upstream addresses

Each service is reached at `https://<service>.<ENVIRONMENT>.cdp-int.defra.cloud`, the default backend included. The
environment variable `UPSTREAM_<SERVICE>_URL` overrides it, with the service name in capitals and hyphens as
underscores: `UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL` and `UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL`. `local` has
no `cdp-int` host, so there every service needs its override or start-up stops. The workspace stack and the tests set
them; set them for `npm run dev`, `npm start` and `docker run` too (see [Local Development](#local-development)).

### Headers

- The request's method, query, body and cookies go through unchanged, as do `x-cdp-request-id`, `Origin`,
  `Sec-Fetch-*` and `Accept` unless a location's options set them. The path, or for a location its remainder, is normalised as hapi normalises it: repeated
  slashes merged, dot segments resolved, percent-encoded unreserved characters decoded and the hex digits of any other
  percent-encoding in capitals.
- A location sets each header its `proxy_set_header` lines set, replacing any value the browser sent, and sends no
  header whose value is empty.
- The default backend gets `Host` set to its own address's host, `X-Forwarded-Host` set to the browser's `Host`, and
  `X-Forwarded-For` and `X-Forwarded-Proto` set to the client's address and scheme.
- A browser's `X-Forwarded-Prefix` and `X-Forwarded-Port` are dropped wherever a location's options do not set them.
- A browser's `Connection`, `Proxy-Connection`, `Keep-Alive`, `TE`, `Upgrade` and `Expect` are dropped wherever a
  location's options do not set them, as nginx drops them.
- `$remote_addr` and `$scheme` come from the furthest hop the proxy trusts. `ROUTING_TRUSTED_HOPS` (default 1) is how
  many hops to trust, the connection counting as the first: behind one trusted hop, the client is the last
  `X-Forwarded-For` entry and the scheme the last `X-Forwarded-Proto` entry. With no forwarded headers, they are the
  connection's own address and scheme.
- The response's status, headers, `Location` and `Set-Cookie` come back unchanged. The proxy adds no security headers to
  a forwarded response.

### Start-up checks

The proxy refuses to start, logging one error line, `Server failed to start`, with the check that failed in
`event.reason` and where it failed in `tenant.message`, when:

- the environment's folder is missing or cannot be read, or holds no `.json` file or more than one
- the file is not JSON, holds a key the tenant model does not know, or a value of the wrong type
- a key the proxy does not support is set
- an option is not `proxy_set_header` or `proxy_read_timeout`, is malformed, sets a header value with a control
  character other than a tab, uses an unsupported variable, or sets one header or the timeout twice
- a `location_path` does not start with `/`, ends with `/`, is `/` alone, holds anything but letters, digits, `-`, `_`
  and `/`, matches another ignoring case, is exactly `/health`, or starts with a prefix in the first three rows of
  [Paths the proxy keeps](#paths-the-proxy-keeps) (`/nginx-error-assets` itself included). A `location_path` under
  `/health/` is accepted
- a `location_upstream`, or the file name, is not a CDP service name
- an `UPSTREAM_<SERVICE>_URL` is not an absolute `http` or `https` URL, or is missing in `local`

An invalid setting, such as an `ENVIRONMENT` that is not a CDP environment or a negative `ROUTING_TRUSTED_HOPS`, also
stops start-up with one `Server failed to start` line, whose `error.message` names the setting. Any other start-up
failure, such as a port already in use, writes the same line with the error alone.

### Checking forwarded headers in an environment

At `LOG_LEVEL=debug` the proxy writes one `Forwarding request` line for each request it forwards, before it forwards it. Its `tenant.message`
holds the upstream service, the `X-Forwarded-Proto` sent, whether an `X-Forwarded-For` was set, and how many entries
the inbound `X-Forwarded-For` held. It never holds an address. The number of entries says whether
`ROUTING_TRUSTED_HOPS` is right for the environment. The line is off at the default `info` level.

### Where the proxy differs from nginx

nginx's `location /` sets only `Host $http_host` and `X-cdp-request-id`, and passes every other browser header through.
The proxy differs on purpose in these ways. None changes what a service behind it must do after the changeover:

- The default backend gets its own `cdp-int` host as `Host`, not the browser's, and also gets `X-Forwarded-Host`,
  `X-Forwarded-For` and `X-Forwarded-Proto`.
- A browser's `X-Forwarded-Prefix` and `X-Forwarded-Port` are dropped wherever a location's options do not set them, so
  no service may rely on them being dropped.
- `/upload-and-scan` gets a 404; nginx forwards it to cdp-uploader.
- `/nginx-error-assets/` serves the proxy's own error-page assets, and answers any method but GET and HEAD with a 404
  where nginx answers 405.
- `/health` is answered by the proxy; nginx would send it to the default backend.
- The 301 for a bare `location_path` has a root-relative `Location` (`/administration/?q=1`); nginx's is absolute.
  Browsers treat both the same.
- A 504 gets the problem page; nginx has no error page for a 504.
- A `location_path` may hold only letters, digits, `-` and `_` between its slashes, which is stricter than nginx.
- Two `proxy_set_header` lines for one header in one location stop start-up; nginx would send both.
- A braced variable such as `${remote_addr}` stops start-up as an unsupported variable; nginx reads it as
  `$remote_addr`. Write `$remote_addr`.
- `proxy_read_timeout` takes one whole number with one unit of `ms`, `s`, `m` or `h`. A combined time such as `1m30s`,
  and the units `d`, `w`, `M` and `y`, stop start-up; nginx reads them. So does a timeout over 2147483647
  milliseconds, which nginx accepts.
- The default backend gets the normalised path (see [Headers](#headers)); nginx sends it the browser's path as it
  came. The services behind the proxy are hapi services, which normalise a path the same way.

### Credits

The option-line reader is written to nginx's own tokenising rules, as the lexer of
[nginxinc/crossplane](https://github.com/nginxinc/crossplane/blob/16de93a158661719f002c5f53711926176cedbc7/crossplane/lexer.py),
the parser CDP's tooling uses, applies them. Its test cases include the option lines of real tenants in
[DEFRA/cdp-tenant-config](https://github.com/DEFRA/cdp-tenant-config). The routing tests load fixtures from
[DEFRA/cdp-nginx-upstreams](https://github.com/DEFRA/cdp-nginx-upstreams); `test-helpers/fixtures/README.md` names each
fixture's source and commit. The trusted-hop address comes from [jshttp/proxy-addr](https://github.com/jshttp/proxy-addr).

## Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the proxy environment variables when deployed.

Node.js uses these variables to route outbound HTTP(S) requests made through its global agents and `fetch` through the
proxy:

NODE_USE_ENV_PROXY=1
HTTPS_PROXY=...
NO_PROXY=...

Forwarded requests go through `@hapi/h2o2`'s own HTTP and HTTPS agents rather than Node's global ones.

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

The proxy reads the `local` routing unless `ENVIRONMENT` says otherwise, and `local` needs an address for each upstream.
Put them in a `.env` file at the repo root, which `npm run dev` reads:

```bash
UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL=http://localhost:3002
UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL=http://localhost:3005
```

To run the application in `development` mode run:

```bash
npm run dev
```

Or set `ENVIRONMENT=dev` instead, to try the derived `cdp-int` addresses.

### Production

To mimic the application running in `production` mode locally, export the two `UPSTREAM_..._URL` variables above, or
`ENVIRONMENT=dev`, and run:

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
docker run -p 3000:3000 \
  -e UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL=http://host.docker.internal:3002 \
  -e UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL=http://host.docker.internal:3005 \
  trade-imports-routing-proxy:development
```

### Production image

Build:

```bash
docker build --no-cache --tag trade-imports-routing-proxy .
```

Run:

```bash
docker run -p 3000:3000 \
  -e UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL=http://host.docker.internal:3002 \
  -e UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL=http://host.docker.internal:3005 \
  trade-imports-routing-proxy
```

### With the INS services

The workspace stack in [DEFRA/trade-imports-workspace](https://github.com/DEFRA/trade-imports-workspace) runs the proxy
with the INS services behind it and sets its `UPSTREAM_..._URL` overrides.

### Dependabot

Dependabot is configured in [.github/dependabot.yml](.github/dependabot.yml), which the workspace's
`tim deps dependabot` generates.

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
