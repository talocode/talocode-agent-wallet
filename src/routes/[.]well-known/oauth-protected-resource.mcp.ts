import { createFileRoute } from "@tanstack/react-router";
import { discoveryResponse } from "@/lib/wallet/connector.server";

export const Route = createFileRoute("/.well-known/oauth-protected-resource/mcp")({
  server: {
    handlers: {
      GET: ({ request }) => discoveryResponse(request, "resource"),
    },
  },
});
