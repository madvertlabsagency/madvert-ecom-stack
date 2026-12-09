# Meta Ads MCP server — optional, not used by Madvert Growth

**Status: not built into Madvert, by design.** Growth reads Meta through its own server-side Marketing API adapter
(`META_INTEGRATION.md`), with an encrypted read-only token, idempotent storage and tests.

Meta publishes an official Ads MCP server that lets an AI client (for example Claude Desktop) query your ad accounts
directly: https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-overview
(announcement: https://developers.facebook.com/blog/post/2026/07/16/meta-ads-mcp-server/).

Why Madvert Intelligence does not use it:
- the assistant must only see figures computed by the Growth engine, so it cannot mix platform ROAS with delivered
  ROAS or contribution, or invent numbers;
- Madvert's assistant has no write tools at all, while an MCP connection could expose write operations.

If you want to use it for ad-hoc analysis in Claude Desktop, follow Meta's "get started" page, grant read access only,
and treat Madvert Growth as the source of truth for profitability. No change in this repo is needed.
