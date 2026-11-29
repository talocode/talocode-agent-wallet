import { createHash } from "node:crypto";
import { parseHours, parseScope, safeRedirect, type ConnectorScope } from "./connector-scope.ts";

export { parseHours, parseScope, safeRedirect };
export type { ConnectorScope };

export const QUESTION_TOOLS = [
  "api_health",
  "api_capabilities",
  "connector_status",
  "list_agents",
  "get_agent",
  "list_wallets",
  "get_wallet_balance",
  "get_spending_policy",
  "get_transaction",
  "list_transactions",
] as const;

export const ACTION_TOOLS = ["create_agent", "request_payment"] as const;

const REFUSED = new Set([
  "sign_transaction",
  "export_key",
  "submit_signed",
  "approve_transaction",
  "reject_transaction",
]);

const SCHEMAS: Record<string, { description: string; inputSchema: object }> = {
  api_health: { description: "Public liveness. No Devnet call and no signature.", inputSchema: { type: "object", properties: {} } },
  api_capabilities: { description: "Public route list. No key required.", inputSchema: { type: "object", properties: {} } },
  connector_status: { description: "This grant's scope, expiry, and principal. It cannot sign.", inputSchema: { type: "object", properties: {} } },
  list_agents: { description: "List the owner's agents.", inputSchema: { type: "object", properties: {} } },
  get_agent: { description: "Get one agent by id.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  list_wallets: { description: "List wallet public keys. Private keys are not returned.", inputSchema: { type: "object", properties: {} } },
  get_wallet_balance: { description: "Read a live Solana Devnet balance.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  get_spending_policy: { description: "List spending policies.", inputSchema: { type: "object", properties: {} } },
  get_transaction: { description: "Get one transaction.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  list_transactions: { description: "List recent transactions.", inputSchema: { type: "object", properties: { status: { type: "string" }, agentId: { type: "string" } } } },
  create_agent: { description: "Create an agent. Actions scope only.", inputSchema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" } }, required: ["name"] } },
  request_payment: { description: "Create an awaiting_approval Devnet payment and return signUrl for the owner. Does not sign or submit. Actions scope only.", inputSchema: { type: "object", properties: { agentId: { type: "string" }, walletId: { type: "string" }, recipient: { type: "string" }, amount: { type: "string" }, token: { type: "string" }, idempotencyKey: { type: "string" } }, required: ["agentId", "walletId", "recipient", "amount"] } },
};

export function toolsFor(scope: ConnectorScope | "public") {
  const names = scope === "public"
    ? ["api_health", "api_capabilities"]
    : scope === "questions"
      ? [...QUESTION_TOOLS]
      : [...QUESTION_TOOLS, ...ACTION_TOOLS];
  return names.map((name) => ({ name, ...SCHEMAS[name] }));
}

export function allowedTool(scope: ConnectorScope | "public", name: string): boolean {
  if (REFUSED.has(name)) return false;
  return toolsFor(scope).some((tool) => tool.name === name);
}

export function mountBase(pathname: string): string {
  const wellKnown = pathname.indexOf("/.well-known");
  if (wellKnown >= 0) return pathname.slice(0, wellKnown).replace(/\/$/, "");
  const markers = ["/mcp", "/api/oauth", "/api/v1", "/connect", "/sign"];
  for (const marker of markers) {
    const index = pathname.indexOf(marker);
    if (index >= 0) return pathname.slice(0, index).replace(/\/$/, "");
  }
  return "";
}

export function pkceS256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function connectorDiscovery(origin: string) {
  const base = origin.replace(/\/$/, "");
  return {
    resource: {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
      scopes_supported: ["questions", "actions"],
      resource_name: "Talocode Agent Wallet",
      resource_documentation: `${base}/docs`,
    },
    authorization: {
      issuer: base,
      authorization_endpoint: `${base}/connect`,
      token_endpoint: `${base}/api/oauth/token`,
      registration_endpoint: `${base}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["questions", "actions"],
      service_documentation: `${base}/docs`,
    },
  };
}

type Rpc = {
  jsonrpc?: string;
  id?: unknown;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string };
};

const PROTOCOLS = ["2025-03-26", "2025-06-18"];

export async function mcpResult(message: Rpc, scope: ConnectorScope | "public", call: (name: string, args: Record<string, unknown>) => Promise<unknown>) {
  if (!message || message.jsonrpc !== "2.0") {
    return { status: 400, body: { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request." } } };
  }
  if (message.method === "initialize") {
    const requested = message.params?.protocolVersion ?? "";
    const protocolVersion = PROTOCOLS.includes(requested) ? requested : "2025-03-26";
    return {
      status: 200,
      body: {
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "talocode-agent-wallet", version: "0.2.0" },
          instructions: "Devnet only. This connector cannot sign, export a key, or submit a signature. questions reads. actions can also request a payment, which stays awaiting_approval.",
        },
      },
    };
  }
  if (message.method === "ping") {
    return { status: 200, body: { jsonrpc: "2.0", id: message.id, result: {} } };
  }
  if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") {
    return { status: 202, body: null };
  }
  if (message.method === "tools/list") {
    return { status: 200, body: { jsonrpc: "2.0", id: message.id, result: { tools: toolsFor(scope) } } };
  }
  if (message.method === "tools/call") {
    const name = message.params?.name ?? "";
    if (REFUSED.has(name) || name === "sign_transaction") {
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id: message.id,
          result: { isError: true, content: [{ type: "text", text: "This connector cannot sign, export a key, or submit a signature." }] },
        },
      };
    }
    if (!allowedTool(scope, name)) {
      const messageText = scope === "public"
        ? "This tool needs a connector grant."
        : scope === "questions"
          ? "This grant can only ask questions. Request a payment needs an actions grant."
          : "Unknown tool.";
      return {
        status: 200,
        body: { jsonrpc: "2.0", id: message.id, result: { isError: true, content: [{ type: "text", text: messageText }] } },
      };
    }
    try {
      const result = await call(name, message.params?.arguments ?? {});
      return {
        status: 200,
        body: { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] } },
      };
    } catch (error) {
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id: message.id,
          result: { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Tool failed." }] },
        },
      };
    }
  }
  if (message.id !== undefined) {
    return { status: 200, body: { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found." } } };
  }
  return { status: 202, body: null };
}
