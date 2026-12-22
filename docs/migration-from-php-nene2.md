# Migration notes — PHP NENE2 → nene2-node

High-level mapping for teams moving an example app from the PHP runtime to the Node framework port.

## Runtime

| PHP NENE2                         | nene2-node                                               |
| --------------------------------- | -------------------------------------------------------- |
| `RuntimeApplicationFactory`       | `createApp()`                                            |
| `ProblemDetailsResponseFactory`   | `createProblemDetailsFactory()`                          |
| `ErrorHandlerMiddleware`          | `app.onError` + `resolveHttpError()`                     |
| `DomainExceptionHandlerInterface` | `DomainExceptionHandler` / `createSimpleDomainHandler()` |
| `ValidationException`             | `ValidationException` (same Problem Details shape)       |

## Middleware

See [middleware-pipeline.md](development/middleware-pipeline.md). Environment variables mostly use the `NENE2_NODE_*` prefix (see [environment-variables.md](development/environment-variables.md)).

## Database

| PHP                                   | Node                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `DatabaseQueryExecutorInterface`      | `DatabaseQueryExecutor`                                                                                      |
| `DatabaseTransactionManagerInterface` | `DatabaseTransactionManager`                                                                                 |
| `PdoDatabaseQueryExecutor`            | `SqliteQueryExecutor`, `MysqlQueryExecutor`, `PostgresQueryExecutor` (chosen from `NENE2_NODE_DATABASE_URL`) |
| `DatabaseHealthCheck`                 | `createDatabaseHealthCheck()`                                                                                |

Set `NENE2_NODE_DATABASE_URL` to `mysql://…`, `postgresql://…`, `:memory:`, or `file:./var/dev.sqlite` (persistent local SQLite). `createApp()` then exposes the executor as `database.queryExecutor`.

**Migrations:** Schema changes for a PHP NENE2 app stay with the PHP runtime and your deployment process. On Node, version your **application** schema with your own migration tool; the framework only bootstraps the example `notes`/`tags` tables — see [development/database-migrations.md](development/database-migrations.md).

## Example domain

| PHP `Nene2\Example\Note` | nene2-node                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------- |
| `*UseCase` + `*Handler`  | Your use-case functions + routes registered on the `app` returned by `createApp()` |
| `PdoNoteRepository`      | Your repository class over `DatabaseQueryExecutor`                                 |

The Node package also ships the notes/tags example as built-in routes (`/examples/notes`, `/examples/tags`, enabled by `includeExamples`); its classes are not exported.

## MCP

PHP `LocalMcpHttpClientInterface` → `FetchMcpHttpClient`. Stdio MCP remains in nene-mcp / NENE2 PHP tooling.

## Client applications

Use [nene2-js](https://github.com/hideyukiMORI/nene2-js) for browser/Node fetch clients — not this package.
