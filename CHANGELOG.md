# Changelog

## 2.1.0

Generated from Meibel API 0.6.24. Compared with 2.0.7. Existing code keeps compiling: everything that changed shape keeps its published signature, and everything deprecated keeps working.

### Behaviour change: map keys are no longer rewritten

Up to 2.0.7 the SDK camelCased every key in every object it sent or received, including keys that are your data. An MCP server named `GitHub_Tools`, a tool named `create_issue`, or a metadata key `invoice_total` was renamed on the way out and on the way back. 2.1.0 converts only declared model properties. The keys of maps (`mcpServers`, `metadata`, `issueCounts`, `warningCounts` and other `Record<string, ...>` fields) and of free-form objects now pass through exactly as written.

If your code reads a map from a response using a camelCased key (for example `issueCounts.outputQuality` or `warningCounts.emptyOutput`), switch to the key the API sends (`issueCounts.output_quality`, `warningCounts.empty_output`). Keys you send are now stored as you wrote them, so a tool or server name you send is the name the API sees.

### Agents by permanent id

Every agent has a permanent id, returned as `agent_id` on agent responses. The agent methods now accept it wherever they take an agent id. A version id (the `id` on agent responses) still works there and behaves exactly as before; that use is deprecated, and the API marks those responses with `Deprecation` and `Link` headers. Migration guide: https://docs.meibel.ai/api-ref-guides/migrate-agents-permanent-id

With a permanent id:

- `agents.get` returns the agent's current version, with `agent_id` and `system_deployment_id`.
- `agents.update` saves a new version from the agent's current version.
- `agents.delete` deletes the whole agent: every version, deployment and share. It is refused (409 `agent_has_enabled_deployments`) while a deployment other than the system deployment is enabled. **With a version id it still deletes only that version.**
- `agents.listVersions` lists the agent's versions.
- `agents.sessions.create` takes an optional `deployment` (by name) or `version` (an id, a number or `"latest"`). With neither, the agent's system deployment runs. An agent that was never deployed has no system deployment, and the call is refused (409 `agent_not_deployed`); pass `version="latest"` to run the newest saved version. Session settings default to the deployment's own, else 20 iterations per message and a 259200-second wait.
- `agents.sessions.list` gains optional `where`, `deployment` and `since`: the agent's sessions across all its versions, filtered by kind (`all`, `latest`, `tests`), deployment and start time.

Two new sub-resources take the permanent id only: `agents.versions` (version history, one version by id or number, restore) and `agents.deployments` (named deployments, their history, and the system deployment).

### New endpoints

| Endpoint | Method |
|---|---|
| `GET /v2/datasources/{id}/uploads` | `datasources.fileUploads.listUploads` |
| `GET /v2/datasources/{id}/uploads/{upload_id}` | `datasources.fileUploads.getUpload` |
| `GET /v2/datasources/{id}/ingest-runs` | `datasources.ingest.listRuns` |
| `GET /v2/datasources/{id}/ingest-runs/{run_id}/files` | `datasources.ingest.listRunFiles` |
| `GET /v2/agents/{agent_id}/versions/history` | `agents.versions.getAgentHistory` |
| `GET /v2/agents/{agent_id}/versions/{version}` | `agents.versions.getAgent` |
| `POST /v2/agents/{agent_id}/versions/{version}/restore` | `agents.versions.restoreAgent` |
| `GET, POST /v2/agents/{agent_id}/deployments` | `agents.deployments.listAgent, createAgent` |
| `GET, PATCH, DELETE /v2/agents/{agent_id}/deployments/{name}` | `agents.deployments.getAgent, updateAgent, deleteAgent` |
| `GET /v2/agents/{agent_id}/deployments/{name}/history` | `agents.deployments.getAgentHistory` |
| `PUT /v2/agents/{agent_id}/system-deployment` | `agents.deployments.setAgentSystem` |
| `GET /v2/sessions/{session_id}/outputs` | `sessions.getOutputs` |
| `POST /v2/sessions/{id}/run, /run/stream` | `agents.sessions.sendRun, sendRunStream` |
| `DELETE /v2/datasources/{id}/data-elements/{data_element_id}` | `datasources.dataElements.delete` |
| `GET /v2/batch-executions/id/{execution_id}/items` | `batches.executions.listItems` |

`include=outputs` on `run` and `run/stream` adds the turn's answer with its citations and confidence-score state to the response: `agents.sessions.sendRun(sessionId, file, name, { include: ["outputs"] })`.

### New fields

- Session creation: `deployment` and `version` (permanent id only).
- Agents: permanent `agent_id` and `system_deployment_id`. Sessions: permanent `agent_id`, `deployment_id`, `owner`. Session execution details: `permanent_agent_id` (`agent_id` there stays the version id), `deployment_id`, `owner`.
- Data elements: `stage`, `stage_status`, `stage_reason`, `is_stale`, `path`, `size`. Data element list and search accept `stage` and `stage_status` filters, so every file that failed a stage is one call.
- Ingest status: `outcome` (`succeeded`, `completed_with_errors`, `failed`), `failure` (stage, code, message), `summary` (processed, succeeded, failed) and `queued`. `errors` now reports the number of failed files; it was always 0 before.
- The synchronous upload response adds `upload_id` and `failed_files`.
- Datasource list: optional `page_size` / `page_cursor`, and `next_cursor`. Without them the list returns every datasource, as before.
- Citations: sources carry `datasource_id`, `original_filename`, `page_number`, `chunk_id`, `regions`, `tables`, `section_headings`, `tool_name`.
- Execution policies: `mcp_servers` with per-tool `require_approval`.
- Batches (since 2.0.7): per-item states, timestamps and issues; `issue_counts`, `item_buckets`, `items_paged`; definition timeouts and failure policies.

### Deprecated

Everything deprecated keeps working. Responses carry a `Deprecation` header and a `Link` to the migration guide. No removal date is set.

- Passing a version id where an agent id is expected. Use the agent's permanent id (`agent_id`).

| Method | Endpoint | Replacement |
|---|---|---|
| `agents.publish` | `POST /v2/agents/{agent_id}/publish` | `PUT /v2/agents/{agent_id}/system-deployment` |
| `agents.sessions.createByName` | `POST /v2/agents/name/{name}/sessions` | `POST /v2/agents/{agent_id}/sessions with the permanent id` |
| `agents.sessions.sendChatMessage` | `POST /v2/sessions/{id}/chat` | `POST /v2/sessions/{id}/run` |
| `agents.sessions.sendChatMessageStream` | `POST /v2/sessions/{id}/chat/stream` | `POST /v2/sessions/{id}/run/stream` |

Removed fields are kept so existing code compiles: `recurrence_cron` on batch definitions (scheduled definitions were removed) and `tools` on execution policies (moved to `mcp_servers.<server>.tools`). They are never sent.

### Behaviour changes

- Map keys are passed through untouched (see the top of this entry).
- Calling a deprecated method logs `DeprecationWarning: ...` with `console.warn`, once per method per process. Setting a removed field warns once and the field is not sent.
- Attachments on `sendRun`, `sendRunStream` and `sendChatMessageStream` upload under the `files` field the API reads. Before, they were sent under a field the API ignored. `options.files` (a list of names) is deprecated and ignored.
- `batches.executions.updateById()` is kept as a deprecated stub. The API removed `PUT /batch-executions/id/{id}`; the method warns and throws `ApiError` without making a request.
