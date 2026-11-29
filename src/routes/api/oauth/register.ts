import { createFileRoute } from "@tanstack/react-router";
import { oauthRegisterHttp } from "@/lib/wallet/connector.server";

export const Route = createFileRoute("/api/oauth/register")({
  server: {
    handlers: {
      POST: ({ request }) => oauthRegisterHttp(request),
      OPTIONS: ({ request }) => oauthRegisterHttp(request),
    },
  },
});
