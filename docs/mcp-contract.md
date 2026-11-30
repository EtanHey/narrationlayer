# MCP Contract

The SpokenLayer MCP server (formerly NarrationLayer's), `spokenlayer-mcp`, runs on stdin/stdout and follows
JSON-RPC 2.0 with MCP tool calls. It also starts as `narrationlayer-mcp`.

## Tools

### `spokenlayer_create_job`

Create a queued narration job from an inline job or job JSON path.

- Input:
  - `job` (object) or
  - `job_path` (string path to narration-job JSON)
- Output:
  - `job_id`
  - `job_path`
  - `status_path`
  - `manifest_path`

### `spokenlayer_render_job`

Render a queued narration job and return final status plus manifest.

- Input:
  - `job_id` (string)
- Output:
  - `status`
  - `manifest`

### `spokenlayer_get_status`

Get stable status for one narration job.

- Input:
  - `job_id` (string)
- Output:
  - `status` payload from `status.json`
  - `done`
  - `failed`
  - `manifest_exists`
  - `manifest`

### `spokenlayer_get_result`

Get the stored job and render manifest for one narration job.

- Input:
  - `job_id` (string)
- Output:
  - `job`
  - `manifest`

### `spokenlayer_list_jobs`

List stored narration job IDs.

- Input: empty
- Output:
  - list of job IDs

## NarrationLayer tool names (deprecated aliases)

The server still lists and answers every NarrationLayer tool name, with the same input and output as its
SpokenLayer name, so a client calling an old name keeps working.

| Old name | SpokenLayer name | Description |
|---|---|---|
| `create_narration_job` | `spokenlayer_create_job` | Deprecated alias of spokenlayer_create_job (its NarrationLayer name). Create a queued narration job from an inline job or job JSON path. |
| `render_narration_job` | `spokenlayer_render_job` | Deprecated alias of spokenlayer_render_job (its NarrationLayer name). Render a queued narration job and return final status plus manifest. |
| `get_narration_status` | `spokenlayer_get_status` | Deprecated alias of spokenlayer_get_status (its NarrationLayer name). Get stable status for one narration job. |
| `get_narration_result` | `spokenlayer_get_result` | Deprecated alias of spokenlayer_get_result (its NarrationLayer name). Get the stored job and render manifest for one narration job. |
| `list_narration_jobs` | `spokenlayer_list_jobs` | Deprecated alias of spokenlayer_list_jobs (its NarrationLayer name). List stored narration job IDs. |

## Error contract

Errors are returned as JSON-RPC `error` entries with human-readable messages.

## Drift Contract

`src/contract.ts` is the shared MCP source of truth. `docs/mcp-tools.json` must
match it exactly, and this Markdown file must include each shared tool name and
description.
