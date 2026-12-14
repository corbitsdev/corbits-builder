# Wire captures of the release 0.3.0 hub

What the web read from the hub of `main` at commit 8e08799a (release 0.3.0, on vendored
Interchange) in six scenarios. Each folder is the output of one run of the real served hub with
local sidecars, Postgres and every model turn scripted through an OpenAI-compatible model server.
Nothing in them was written by hand but one turn, below. They are the reference the wire contract
test replays against the hub on Corbits Core.

`tool-approvals/script.json` has one coder turn more than the capture: a fourth reply to a held
reply, the same as the third. In the capture the coder run was ended after its third reply by
Interchange's loop detector, on a third identical batch of checks; the hub's held-reply limit ends
it on the fourth, as designed, and the replay needs a reply to give it.

The capture scripts are in `tmp/core-migration/capture/` (`run.sh` re-runs them against a clone of
`main`, see `tmp/core-migration/BASELINE.md`).

## Scenarios

| Folder | What happens |
|---|---|
| `coordinator-turn` | The person mails; the coordinator's reply streams text and calls `discover`; the result comes back and it answers in text. |
| `specialist-delegated` | The coordinator starts `writer write`; the writer streams, files a document with `write_artifact` and ends; its end notice reaches the coordinator. |
| `question-answered` | The coordinator calls `question`; the person answers through the answers route; the coordinator reads the answer as the call's result. |
| `tool-approvals` | On the seeded habit-tracker app, with the project's "ask me first" for new packages, the coordinator starts `coder change`; the coder's `install_packages` waits on a tool approval the person approves once, then a second one the person rejects with a note. The change's builds check fails on the seeded app (no `typecheck` script), so the coder's replies are held until it ends as not finished. |
| `screen-rerun-credential` | `execute keyholder use-key` while the plugin's key is missing pauses on the plugin's key form (`resume: "rerun"`); the person saves the key and answers the form; the call runs again and the keyholder specialist's tool reaches the API with the key. Uses the hub's `keyholder` test plugin. |
| `specialist-model-failure` | The coordinator starts `writer write`; the provider answers the writer's call 401 `invalid_api_key`; the writer run fails; the end notice reaches the coordinator. |

Every scenario but `tool-approvals` opens with a warm-up turn: the coordinator answers the idea
with text before the person's mail starts the scenario, so its stream is open before the
scenario's first model call. A seeded project's coordinator gets no opening mail.

## Files

Model text streams in four content deltas and each tool call's arguments in three fragments.

- `script.json`: the inputs, replayable. `start` (the idea and title, or the seed), `model.runs`
  (per run key: its role and its turns, each `when` the request it answers and the `reply`, or
  `refuse` for a role whose every call the provider refuses), `person` (the person's actions in
  order: `mail`, `answer`, `approve`, `reject`, `save-credential`, `save-project-settings`, each
  with how a replay finds its ids), and `observed` (every model request in arrival order with what
  it was sent last, refusals, the specialist runs, the run ids each stream followed).
- `stream.coordinator.sse`, `stream.specialist.sse`: the bytes of
  `GET /api/tenants/:tenantId/workflows/runs/:runId/stream` from before the run's first model
  call until 2.5 s after the scenario ended. The specialist stream exists where one ran.
- `steps.json`: `GET …/workflows/runs/:runId/steps` for each followed run, at each moment the
  scenario took a reading: `[{ moment, runs: { coordinator|specialist: { runId, status, body } } }]`.
- `conversation-events.json`: `GET …/projects/:projectId/conversation/events` at each moment:
  `[{ moment, status, body }]`.
- `approvals.json`: `{ readings: [{ moment, pending, decided }], decisions }`. `pending` is
  `GET /api/tenants/:tenantId/approvals` (the web's open approvals), `decided` is
  `GET …/projects/:projectId/approvals`; `decisions` are the responses of
  `POST /api/tenants/:tenantId/approvals/:approvalId/{approve|reject}`.
- `mail-response.json`: each `POST …/workflows/runs/:runId/mail` the person sent:
  `[{ moment, content, status, body }]`.
- `answer-response.json`: each `POST …/projects/:projectId/answers`: `[{ moment, request, status, body }]`;
  empty where the scenario answers nothing.
- `live-run-states.json`: `GET …/projects/:projectId/run-states` at each moment: `[{ moment, status, body }]`.

Ids (`run_…`, tenants, approvals, signal names, message ids), timestamps and `seq` are those of
the capture run.
