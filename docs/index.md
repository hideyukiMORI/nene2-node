---
layout: home

hero:
  name: 'nene2-node'
  text: 'NENE2-compatible API framework for Node.js'
  tagline: Build JSON APIs on Hono with the same shape as NENE2 (PHP) — layered use cases and repositories, RFC 9457 errors, OpenAPI-aligned contracts and explicit security defaults.
  actions:
    - theme: brand
      text: Get Started →
      link: /tutorial/getting-started
    - theme: alt
      text: How-to Guides
      link: /how-to/
    - theme: alt
      text: API Reference
      link: /reference/
    - theme: alt
      text: npm
      link: https://www.npmjs.com/package/@hideyukimori/nene2-framework

features:
  - title: One createApp() call
    details: Request id, logging, security headers, CORS, body limits, rate limiting and error handling are wired in a fixed, documented order.

  - title: Errors as Problem Details
    details: Domain errors, validation failures, 404 and version conflicts are all returned as RFC 9457 application/problem+json.

  - title: Database without an ORM
    details: Small executors for SQLite, MySQL and PostgreSQL, transactions with runTransaction, optimistic concurrency helpers and read replicas.

  - title: Same contract as NENE2
    details: Endpoints, error bodies and OpenAPI conventions match the PHP framework, so clients such as nene2-js work against either.
---

## Which package do I need?

| You want to…                                      | Use                                               |
| ------------------------------------------------- | ------------------------------------------------- |
| **build and run** an API server on Node.js        | `@hideyukimori/nene2-framework` (this manual)     |
| **call** an existing NENE2-compatible API         | [nene2-js](https://ayane.co.jp/en/docs/nene2-js/) |
| build the API in PHP                              | [NENE2](https://ayane.co.jp/en/docs/nene2/)       |
| expose an API's OpenAPI operations as an MCP tool | [nene-mcp](https://ayane.co.jp/en/docs/nene-mcp/) |

## Install

```bash
npm install @hideyukimori/nene2-framework @hono/node-server
```

Requires Node.js 24 and npm 11. The package is ESM only. Continue with the [Getting Started tutorial](./tutorial/getting-started.md).
