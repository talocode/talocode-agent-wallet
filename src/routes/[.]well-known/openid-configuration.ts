import { createFileRoute } from "@tanstack/react-router";
import { discoveryResponse } from "@/lib/wallet/connector.server";

export const Route = createFileRoute("/.well-known/openid-configuration")({
  server: {
    handlers: {
      GET: ({ request }) => discoveryResponse(request, "authorization"),
    },
  },
});
