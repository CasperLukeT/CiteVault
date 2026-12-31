"""A local MCP client that follows two search hits back to their complete policy sections."""

import asyncio
import sys

from mcp import Client, StdioServerParameters

from citevault.domain.tools import PolicySection, SearchResults

QUESTION = "How did the remote work allowance change?"


async def run() -> None:
    process = StdioServerParameters(
        command=sys.executable,
        args=["-I", "-m", "citevault.mcp.server"],
        env={"CITEVAULT_MCP_ROLE": "employee", "CITEVAULT_DB_NAME": "citevault_study"},
    )
    async with Client(process, read_timeout_seconds=45) as client:
        response = await client.call_tool(
            "search_policies", {"query": QUESTION, "include_superseded": True}
        )
        if response.is_error:
            raise SystemExit("Cannot read the sample library. Run make study models first.")
        results = SearchResults.model_validate(response.structured_content)
        print(QUESTION)
        verified = set()
        for hit in sorted(results.hits, key=lambda item: item.source.version):
            ref = hit.source
            if ref.family != "remote-work" or hit.match.kind != "table_row":
                continue
            result = await client.call_tool(
                "get_policy_section",
                {
                    "document_id": str(ref.document_id),
                    "section_query": ref.section_path,
                },
            )
            if result.is_error:
                raise SystemExit("The cited section is unavailable.")
            section = PolicySection.model_validate(result.structured_content)
            if ref != section.source or hit.match not in section.passages:
                raise SystemExit("The match differs from its source.")
            verified.add(ref.version)
            print(
                f"{ref.code} v{ref.version} ({ref.status}), p. {hit.match.page}, section {ref.section_path}"
            )
            print(f"  {hit.match.text}")
        if verified != {1, 2}:
            raise SystemExit("The comparison needs matching rows from both editions.")


if __name__ == "__main__":
    asyncio.run(run())
