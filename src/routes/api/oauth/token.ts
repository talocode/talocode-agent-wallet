import { createFileRoute } from "@tanstack/react-router";
import { oauthTokenHttp } from "@/lib/wallet/connector.server";

export const Route = createFileRoute("/api/oauth/token")({
  server: {
    handlers: {
      POST: ({ request }) => oauthTokenHttp(request),
      OPTIONS: ({ request }) => oauthTokenHttp(request),
    },
  },
});
