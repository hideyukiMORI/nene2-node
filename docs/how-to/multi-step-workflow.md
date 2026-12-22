---
category: product
---

# Multi-Step Workflow

A sequential approval workflow in which each step must be approved before the run advances to the next one. Steps are ordered and tracked; each run has a status governed by a state machine.

## Schema

```sql
CREATE TABLE workflows (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE,
  description TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL
);

CREATE TABLE workflow_steps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  step_order  INTEGER NOT NULL,
  UNIQUE (workflow_id, step_order)
);

CREATE TABLE workflow_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id     INTEGER NOT NULL REFERENCES workflows(id),
  title           TEXT    NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'in_progress', 'completed', 'rejected')),
  current_step_id INTEGER REFERENCES workflow_steps(id),
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL
);

CREATE TABLE workflow_actions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     INTEGER NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_id    INTEGER NOT NULL REFERENCES workflow_steps(id),
  action     TEXT    NOT NULL CHECK (action IN ('approve', 'reject')),
  actor      TEXT    NOT NULL,
  comment    TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL
);
```

## Endpoints

| Method | Path                   | Auth  |
| ------ | ---------------------- | ----- |
| `POST` | `/workflows`           | Admin |
| `GET`  | `/workflows/:id`       | Any   |
| `POST` | `/workflows/:id/steps` | Admin |
| `POST` | `/runs`                | Any   |
| `GET`  | `/runs/:id`            | Any   |
| `POST` | `/runs/:id/approve`    | Any   |
| `POST` | `/runs/:id/reject`     | Any   |

## State machine

```
pending   → start()   → in_progress (step 1)
in_progress → approve → in_progress (next step) | completed (last step)
in_progress → reject  → rejected
completed/rejected → 409 on further actions
```

## Step auto-ordering

```ts
async addStep(workflowId: number, name: string): Promise<WorkflowStep> {
  const maxRow = await executor.fetchOne(
    'SELECT COALESCE(MAX(step_order), 0) AS max_order FROM workflow_steps WHERE workflow_id = ?',
    [workflowId],
  );
  const nextOrder = Number(maxRow?.['max_order'] ?? 0) + 1;
  // insert() returns the new id; execute() returns the affected-row count.
  const id = await executor.insert(
    'INSERT INTO workflow_steps (workflow_id, name, step_order) VALUES (?, ?, ?)',
    [workflowId, name, nextOrder],
  );
  return { id, workflowId, name, stepOrder: nextOrder };
}
```

Two concurrent `addStep` calls can compute the same `nextOrder`; the second INSERT then violates `UNIQUE (workflow_id, step_order)` and the framework responds with `409 Conflict`, so the client can retry.

## Errors

A missing run is reported with the framework's `ResourceNotFoundError` (404, registered by default). "Run already finished" is an app error, so it needs its own handler in `createApp({ domainHandlers })`; without one it becomes a 500. See [Errors](../reference/errors.md).

```ts
import {
  DomainError,
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

export class RunAlreadyFinishedError extends DomainError {
  constructor(readonly runId: number) {
    super(`Workflow run ${runId} is not in progress`);
    this.name = 'RunAlreadyFinishedError';
  }
}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app } = await createApp({
  settings,
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: RunAlreadyFinishedError,
      problemType: 'run-already-finished',
      title: 'Run Already Finished',
      status: 409,
      detailFromError: (error) => error.message,
    }),
  ],
});
```

## Approve action

Record the action and advance the run in one transaction. The UPDATE only matches while the run is still `in_progress` on the same step, so two concurrent approvals cannot both advance it: the loser updates 0 rows and gets a 409.

```ts
import { ResourceNotFoundError, runTransaction, utcNowIso } from '@hideyukimori/nene2-framework';

async approve(runId: number, actor: string, comment: string): Promise<WorkflowRun> {
  return runTransaction(transactionManager, async (tx) => {
    const run = await findRunById(tx, runId);
    if (!run) throw new ResourceNotFoundError('workflow run', runId);
    if (run.status !== 'in_progress' || run.currentStepId === null) {
      throw new RunAlreadyFinishedError(runId); // 409
    }

    const nextStep = await tx.fetchOne(
      `SELECT s.id FROM workflow_steps s
         JOIN workflow_steps cur ON cur.id = ?
        WHERE s.workflow_id = ? AND s.step_order > cur.step_order
        ORDER BY s.step_order LIMIT 1`,
      [run.currentStepId, run.workflowId],
    );
    const nextStepId = nextStep ? Number(nextStep['id']) : null;
    const status = nextStepId === null ? 'completed' : 'in_progress';
    const now = utcNowIso();

    // Compare-and-set: only advance from the step we read.
    const updated = await tx.execute(
      `UPDATE workflow_runs SET status = ?, current_step_id = ?, updated_at = ?
        WHERE id = ? AND status = 'in_progress' AND current_step_id = ?`,
      [status, nextStepId, now, runId, run.currentStepId],
    );
    if (updated === 0) throw new RunAlreadyFinishedError(runId);

    await tx.insert(
      'INSERT INTO workflow_actions (run_id, step_id, action, actor, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [runId, run.currentStepId, 'approve', actor, comment, now],
    );

    return { ...run, status, currentStepId: nextStepId, updatedAt: now };
  });
}
```

## Reject action

```ts
async reject(runId: number, actor: string, comment: string): Promise<void> {
  await runTransaction(transactionManager, async (tx) => {
    const run = await findRunById(tx, runId);
    if (!run) throw new ResourceNotFoundError('workflow run', runId);
    if (run.status !== 'in_progress' || run.currentStepId === null) {
      throw new RunAlreadyFinishedError(runId); // 409
    }

    const now = utcNowIso();
    const updated = await tx.execute(
      `UPDATE workflow_runs SET status = 'rejected', current_step_id = NULL, updated_at = ?
        WHERE id = ? AND status = 'in_progress' AND current_step_id = ?`,
      [now, runId, run.currentStepId],
    );
    if (updated === 0) throw new RunAlreadyFinishedError(runId);

    await tx.insert(
      'INSERT INTO workflow_actions (run_id, step_id, action, actor, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [runId, run.currentStepId, 'reject', actor, comment, now],
    );
  });
}
```

`actor` should come from the verified token (`authSubFromContext(c.get('authClaims'))`), not from the request body. The routes must be listed in `createApp({ bearerIncludePaths: ['/runs'] })`, or no claims are set.

## Framework features used

| Feature           | Import                                                              |
| ----------------- | ------------------------------------------------------------------- |
| JWT sub           | `authSubFromContext`                                                |
| UTC timestamps    | `utcNowIso`                                                         |
| Atomic multi-step | `runTransaction`                                                    |
| Errors            | `ResourceNotFoundError`, `DomainError`, `createSimpleDomainHandler` |
| Validation        | `ValidationException`, `ValidationError`                            |
