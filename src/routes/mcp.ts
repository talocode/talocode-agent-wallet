import { createFileRoute } from "@tanstack/react-router";
import { mcpHttp } from "@/lib/wallet/connector.server";

export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      GET: ({ request }) => mcpHttp(request),
      POST: ({ request }) => mcpHttp(request),
      OPTIONS: ({ request }) => mcpHttp(request),
    },
  },
});
