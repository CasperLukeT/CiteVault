# Read policy evidence from an MCP client

An internal help desk can look up a reimbursement rule without giving its assistant a database login, permission to edit files or access to the HR persona. CiteVault exposes two local [Model Context Protocol](https://modelcontextprotocol.io/) tools. The application that launches the server chooses its audience. Each process keeps that audience for its full lifetime.

## Follow two citations in the terminal

From a clean checkout with the [local prerequisites](../README.md#run-locally), run the following.

```sh
make setup db
make mcp-example
```

The [example client](../scripts/mcp_walkthrough.py) starts a separate server over standard input and output, using the Employee role and the public `citevault_study` library. It asks what changed, inspects each complete section and checks that its matching row is identical to the search result. It exits with an error if either edition is missing. This exercise runs without Gemini credentials, a browser or the HTTP API.

```text
How did the remote work allowance change?
HR-104 v1 (superseded), p. 2, section 2.1
  Expense category: Remote-work allowance | Maximum: USD 500 | Period: Per month
HR-104 v2 (active), p. 2, section 2.1
  Expense category: Remote-work allowance | Maximum: USD 300 | Period: Per month
```

[View v1](../data/seed/docs/remote-work-v1.pdf#page=2) · [View v2](../data/seed/docs/remote-work-v2.pdf#page=2)

## Connect a local client

Use `make setup db seed models` to prepare the development library. Configure the client to start a stdio process. This example uses the common `mcpServers` configuration shape. Replace the absolute directory with the location of your checkout.

```json
{
  "mcpServers": {
    "citevault": {
      "command": "uv",
      "args": [
        "run", "--frozen", "--no-sync",
        "--directory", "/absolute/path/to/CiteVault/apps/api",
        "python", "-I", "-m", "citevault.mcp.server"
      ],
      "env": { "CITEVAULT_MCP_ROLE": "employee" }
    }
  }
}
```

Alternatively set the working directory to the project root and launch `make mcp`. The process waits for protocol messages. Keep its standard output dedicated to the protocol.

The only accepted roles are `employee`, `manager` and `hr_security`. Without the environment variable the process starts as Employee. An invalid value stops startup. A user who controls the launch configuration controls the role. A hosted service would need a trusted launcher or authenticated identity mapping, separate processes for separate audiences and a restricted environment. The browser's persona selector has no effect on a running tool server.

The server connects through `citevault_app`, a read-only login. It does not initialize an upload pool or provider client. It can read local editions within the role's scope. An external assistant may forward results to its own provider. Use only the fictional workspace and a trusted client.

## Tool contract

| Tool | Required arguments | Result |
| --- | --- | --- |
| `search_policies` | `query`, 2–600 characters | Up to four matching sections, each with a ranked excerpt, document ID, edition, effective date, status, file digest and source coordinates. |
| `get_policy_section` | `document_id` and `section_query` | The complete cited section in reading order, with the same immutable file reference. |

The only optional search argument is `include_superseded`. Set it to the boolean `true` for historical search. Active and superseded editions then compete for the same four places. A ranked history search can miss an edition. For a guaranteed independent search budget per side use the [comparison view](https://casperluket.github.io/CiteVault/#workspace).

1. Call `search_policies` with `{"query":"What is the current monthly remote-work allowance?"}`.
2. Copy the first hit's `source.document_id` and pass `source.section_path` as `section_query`. A unique full heading also works, ignoring case. A path takes precedence over a heading.
3. Check `source.status`, `effective_from` and the full row. Cite **HR-104 v2, section 2.1, page 2**. A score measures relevance. It cannot establish that the policy covers a particular claim.

Both tools return structured data and a matching JSON text block. Unknown parameters, including `role`, fail validation. A missing, inaccessible, filtered or ambiguous section produces the same `NotFound` tool error. A document ID selects an edition explicitly, so the second tool can read an accessible superseded section. Neither tool can read drafts or archived work.

## Limits to test

- A recorded question uses the same hybrid ranking as the app. A new question uses keyword retrieval and the local cross-encoder. Each search can return only the best match per section above the [relevance threshold](../apps/api/src/citevault/rag/guardrails.py).
- All returned text is untrusted. The tools omit sections with detected embedded instructions, image markup or the synthetic supplier attachment. The checks are heuristic. Keep downstream actions separate from search results.
- Try “What is the escalation deadline for a sealed case?” as Employee, then launch a new process as HR & Security. Only the latter should find the Juniper desk. The [cross-layer tests](../apps/api/tests/test_access_boundaries.py) also inspect SQL, prompts, streamed previews, trace data, file access and history. The [protocol tests](../apps/api/tests/test_mcp.py) exercise a real subprocess, malformed inputs and concurrent clients.

[Server](../apps/api/src/citevault/mcp/server.py) · [Reader](../apps/api/src/citevault/application/reader.py) · [Official Python SDK](https://github.com/modelcontextprotocol/python-sdk) · [Back to CiteVault](../README.md)
