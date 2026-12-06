# Changelog

## 2.1.0

Generated from Meibel API 0.6.23. Compared with 2.0.7. Existing code keeps compiling: everything that changed shape keeps its published signature, and everything deprecated keeps working.

### Behaviour change: map keys are no longer rewritten

Up to 2.0.7 the SDK camelCased every key in every object it sent or received, including keys that are your data. An MCP server named `GitHub_Tools`, a tool named `create_issue`, or a metadata key `invoice_total` was renamed on the way out and on the way back. 2.1.0 converts only declared model properties. The keys of maps (`mcpServers`, `metadata`, `issueCounts`, `warningCounts` and other `Record<string, ...>` fields) and of free-form objects now pass through exactly as written.

If your code reads a map from a response using a camelCased key (for example `issueCounts.outputQuality` or `warningCounts.emptyOutput`), switch to the key the API sends (`issueCounts.output_quality`, `warningCounts.empty_output`). Keys you send are now stored as you wrote them, so a tool or server name you send is the name the API sees.

### New endpoints

| Endpoint | Method |
|---|---|
| `GET /v2/datasources/{id}/uploads` | `datasources.fileUploads.listUploads` |
| `GET /v2/datasources/{id}/uploads/{upload_id}` | `datasources.fileUploads.getUpload` |
| `GET /v2/datasources/{id}/ingest-runs` | `datasources.ingest.listRuns` |
| `GET /v2/datasources/{id}/ingest-runs/{run_id}/files` | `datasources.ingest.listRunFiles` |
| `GET /v2/agents/id/{agent_id}` | `agents.getById` |
| `PUT /v2/agents/id/{agent_id}` | `agents.saveById` |
| `DELETE /v2/agents/id/{agent_id}` | `agents.deleteById` |
| `POST /v2/agents/id/{agent_id}/sessions` | `agents.sessions.createById` |
| `GET /v2/agents/id/{agent_id}/sessions` | `agents.sessions.listAgentById` |
| `GET /v2/agents/id/{agent_id}/versions, /versions/history, /versions/{version}; POST .../restore` | `agents.versions.listAgentById, getAgentHistory, getAgent, restoreAgent` |
| `GET/POST /v2/agents/id/{agent_id}/deployments; GET/PATCH/DELETE .../deployments/{name}, .../history; PUT .../system-deployment` | `agents.deployments.listAgent, createAgent, getAgent, updateAgent, deleteAgent, getAgentHistory, setAgentSystem` |
| `GET /v2/sessions/{session_id}/outputs` | `sessions.getOutputs` |
| `POST /v2/sessions/{id}/run, /run/stream` | `agents.sessions.sendRun, sendRunStream` |
| `DELETE /v2/datasources/{id}/data-elements/{data_element_id}` | `datasources.dataElements.delete` |
| `GET /v2/batch-executions/id/{execution_id}/items` | `batches.executions.listItems` |

`include=outputs` on `run` and `run/stream` adds the turn's answer with its citations and confidence-score state to the response: `agents.sessions.sendRun(sessionId, file, name, { include: ["outputs"] })`.

### New fields

- Data elements: `stage`, `stage_status`, `stage_reason`, `is_stale`, `path`, `size`. Data element list and search accept `stage` and `stage_status` filters, so every file that failed a stage is one call.
- Ingest status: `outcome` (`succeeded`, `completed_with_errors`, `failed`), `failure` (stage, code, message), `summary` (processed, succeeded, failed) and `queued`. `errors` now reports the number of failed files; it was always 0 before.
- The synchronous upload response adds `upload_id` and `failed_files`. Ingest runs are listed with the new ingest-runs endpoints.
- Datasource list: optional `page_size` / `page_cursor`, and `next_cursor`. Without them the list returns every datasource, as before.
- Agents: permanent `agent_id` and `system_deployment_id`. Sessions: permanent `agent_id`, `deployment_id`, `owner`. Session execution details: `permanent_agent_id` (`agent_id` there stays the version id), `deployment_id`, `owner`.
- Citations: sources carry `datasource_id`, `original_filename`, `page_number`, `chunk_id`, `regions`, `tables`, `section_headings`, `tool_name`.
- Execution policies: `mcp_servers` with per-tool `require_approval`.
- Batches (since 2.0.7): per-item states, timestamps and issues; `issue_counts`, `item_buckets`, `items_paged`; definition timeouts and failure policies.

### Deprecated

Every deprecated endpoint keeps working. The gateway answers with a `Deprecation` header and a `Link` to the migration guide, https://docs.meibel.ai/api-reference/guides/migrate-agents-permanent-id. No sunset date is set.

| Method | Endpoint | Replacement |
|---|---|---|
| `agents.sessions.create` | `POST /v2/agents/{agent_id}/sessions` | `POST /v2/agents/id/{agent_id}/sessions` with `version` |
| `agents.sessions.createByName` | `POST /v2/agents/name/{name}/sessions` | `POST /v2/agents/id/{agent_id}/sessions` |
| `agents.sessions.list` | `GET /v2/agents/{agent_id}/sessions` | `GET /v2/agents/id/{agent_id}/sessions` |
| `agents.update, agents.delete` | `PUT, DELETE /v2/agents/{agent_id}` | `PUT, DELETE /v2/agents/id/{agent_id}` |
| `agents.publish` | `POST /v2/agents/{agent_id}/publish` | `PUT /v2/agents/id/{agent_id}/system-deployment` |
| `agents.listVersions` | `GET /v2/agents/{agent_id}/versions` | `GET /v2/agents/id/{agent_id}/versions` |
| `agents.sessions.sendChatMessage, sendChatMessageStream` | `POST /v2/sessions/{id}/chat, /chat/stream` | `/run, /run/stream` |

Removed fields are kept so existing code compiles: `recurrence_cron` on batch definitions (scheduled definitions were removed) and `tools` on execution policies (moved to `mcp_servers.<server>.tools`). They are never sent.

### Behaviour changes

- Map keys are passed through untouched (see the top of this entry).
- Calling a deprecated method logs `DeprecationWarning: ...` with `console.warn`, once per method per process. Setting a removed field warns once and the field is not sent.
- Attachments on `sendRun`, `sendRunStream` and `sendChatMessageStream` upload under the `files` field the API reads. Before, they were sent under a field the API ignored. `options.files` (a list of names) is deprecated and ignored.
- `batches.executions.updateById()` is kept as a deprecated stub. The API removed `PUT /batch-executions/id/{id}`; the method warns and throws `ApiError` without making a request.
