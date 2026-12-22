# Relationship to nene2-js

## Split of responsibilities

| Concern                                 | nene2-node | nene2-js                              |
| --------------------------------------- | ---------- | ------------------------------------- |
| Serves HTTP APIs                        | Yes        | No                                    |
| Typed `fetch` client                    | No         | Yes (`@hideyukimori/nene2-client`)    |
| Problem Details **parsing** for app UIs | No         | **Primary** home for consumer helpers |
| OpenAPI types for **callers**           | No         | Yes                                   |
| Middleware / routing                    | Yes        | No                                    |

## Dependency direction

- **nene2-node does not depend on `@hideyukimori/nene2-client`** (a server should not import its own client).
- **nene2-js may target Node-hosted APIs** without depending on `@hideyukimori/nene2-framework` — only `baseUrl` and OpenAPI shapes matter.
- There is no shared Problem Details types package: each side defines its own copy of the RFC 9457 shape.

## Documentation audience

- **nene2-js README** — “I have a NENE2 API URL and want types + fetch.”
- **nene2-node README** — “I want to build and run a NENE2-style API on Node.”

The two remain separate repositories and packages, and their READMEs link to each other.

## Node server URL for client dev

Point nene2-js at the base URL of your nene2-node server (for example `http://localhost:3000` locally, or the deployed URL). nene2-node itself contains no client code.

## References

- nene2-js: https://github.com/hideyukiMORI/nene2-js
- nene2-js scope: https://github.com/hideyukiMORI/nene2-js/blob/main/docs/scope.md
