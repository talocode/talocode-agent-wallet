import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getSql } from "@/lib/db";
import {
  connectorDiscovery,
  mcpResult,
  mountBase,
  parseHours,
  parseScope,
  pkceS256,
  safeRedirect,
  type ConnectorScope,
} from "./connector.ts";
import {
  createAgent,
  createTransaction,
  getAgent,
  getTransaction,
  listAgents,
  listPolicies,
  listTransactions,
  listWallets,
  walletBalance,
} from "./store.server.ts";
import { signUrl } from "./sign-link.ts";
import { publicCapabilities, publicHealth } from "./public-api.ts";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const buckets = new Map<string, { count: number; reset: number }>();

function charge(digest: string) {
  const now = Date.now();
  const bucket = buckets.get(digest) ?? { count: 0, reset: now + 60_000 };
  if (now > bucket.reset) {
    bucket.count = 0;
    bucket.reset = now + 60_000;
  }
  bucket.count += 1;
  buckets.set(digest, bucket);
  if (bucket.count > 60) throw new Error("Rate limit exceeded. Wait a minute.");
}

export async function createConnectorGrant(userId: string, name: string, scope: ConnectorScope, hours: 1 | 24 | 168) {
  const secret = `cg_${randomBytes(24).toString("base64url")}`;
  const id = randomUUID();
  const expires = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  const sql = await getSql();
  await sql`insert into connector_grants (id, user_id, name, token_hash, prefix, scope, expires_at) values (${id}, ${userId}, ${name}, ${sha256(secret)}, ${secret.slice(0, 10)}, ${scope}, ${expires})`;
  return { id, secret, prefix: secret.slice(0, 10), scope, expiresAt: expires };
}

export async function listConnectorGrants(userId: string) {
  const sql = await getSql();
  return sql<{ id: string; name: string; prefix: string; scope: string; expires_at: string; revoked_at: string | null; created_at: string }>`select id, name, prefix, scope, expires_at, revoked_at, created_at from connector_grants where user_id = ${userId} order by created_at desc`;
}

export async function revokeConnectorGrant(userId: string, grantId: string) {
  const sql = await getSql();
  await sql`update connector_grants set revoked_at = now() where id = ${grantId} and user_id = ${userId}`;
}

export async function grantFromToken(token: string) {
  if (!token.startsWith("cg_")) return null;
  const digest = sha256(token);
  charge(digest);
  const sql = await getSql();
  const rows = await sql<{ id: string; user_id: string; scope: string; expires_at: string; revoked_at: string | null }>`select id, user_id, scope, expires_at, revoked_at from connector_grants where token_hash = ${digest}`;
  const grant = rows[0];
  if (!grant || grant.revoked_at) return null;
  if (new Date(grant.expires_at).getTime() <= Date.now()) return null;
  return { id: grant.id, userId: grant.user_id, scope: parseScope(grant.scope), expiresAt: grant.expires_at };
}

export async function registerOauthClient(name: string, redirectUris: string[]) {
  const uris = [...new Set(redirectUris.map((uri) => uri.trim()).filter(Boolean))].slice(0, 5);
  if (uris.length === 0 || uris.some((uri) => !safeRedirect(uri))) throw new Error("Redirect URI must be https, or http on localhost.");
  const id = `oc_${randomBytes(16).toString("base64url")}`;
  const sql = await getSql();
  await sql`insert into oauth_clients (id, name, redirect_uris) values (${id}, ${name.slice(0, 80) || "agent"}, ${uris.join("\n")})`;
  return { client_id: id, client_name: name.slice(0, 80) || "agent", redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] };
}

export async function issueOauthCode(input: {
  userId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: ConnectorScope;
  hours: 1 | 24 | 168;
}) {
  if (!safeRedirect(input.redirectUri)) throw new Error("Redirect URI rejected.");
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(input.codeChallenge)) throw new Error("PKCE S256 challenge required.");
  const sql = await getSql();
  const clients = await sql<{ redirect_uris: string }>`select redirect_uris from oauth_clients where id = ${input.clientId}`;
  const client = clients[0];
  if (!client) throw new Error("Unknown OAuth client.");
  if (!client.redirect_uris.split("\n").includes(input.redirectUri)) throw new Error("Redirect URI is not registered for this client.");
  const code = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  await sql`insert into oauth_codes (code_hash, client_id, user_id, scope, hours, redirect_uri, code_challenge, expires_at) values (${sha256(code)}, ${input.clientId}, ${input.userId}, ${input.scope}, ${input.hours}, ${input.redirectUri}, ${input.codeChallenge}, ${expires})`;
  return code;
}

export async function exchangeOauthCode(input: { code: string; clientId: string; redirectUri: string; verifier: string }) {
  const sql = await getSql();
  const rows = await sql<{ client_id: string; user_id: string; scope: string; hours: number; redirect_uri: string; code_challenge: string; expires_at: string; used_at: string | null }>`select client_id, user_id, scope, hours, redirect_uri, code_challenge, expires_at, used_at from oauth_codes where code_hash = ${sha256(input.code)}`;
  const row = rows[0];
  if (!row || row.used_at) throw new Error("Authorization code rejected.");
  if (new Date(row.expires_at).getTime() <= Date.now()) throw new Error("Authorization code expired.");
  if (row.client_id !== input.clientId || row.redirect_uri !== input.redirectUri) throw new Error("Authorization code rejected.");
  if (pkceS256(input.verifier) !== row.code_challenge) throw new Error("PKCE verification failed.");
  await sql`update oauth_codes set used_at = now() where code_hash = ${sha256(input.code)}`;
  const hours = parseHours(row.hours);
  const grant = await createConnectorGrant(row.user_id, "oauth-agent", parseScope(row.scope), hours);
  const expiresIn = Math.max(0, Math.floor((new Date(grant.expiresAt).getTime() - Date.now()) / 1000));
  return { access_token: grant.secret, token_type: "Bearer", expires_in: expiresIn, scope: grant.scope };
}

async function callTool(userId: string, grantId: string, scope: ConnectorScope, expiresAt: string, origin: string, name: string, args: Record<string, unknown>) {
  const text = (key: string) => typeof args[key] === "string" ? String(args[key]).trim() : "";
  if (name === "api_health") return publicHealth();
  if (name === "api_capabilities") return publicCapabilities();
  if (name === "connector_status") {
    return { principal: grantId, scope, expiresAt, signing: "owner-device-only", cannot: ["sign", "export a key", "submit a signature"] };
  }
  if (name === "list_agents") return { agents: await listAgents(userId) };
  if (name === "get_agent") return { agent: await getAgent(userId, text("id")) };
  if (name === "list_wallets") return { wallets: await listWallets(userId) };
  if (name === "get_wallet_balance") return walletBalance(userId, text("id"));
  if (name === "get_spending_policy") return { policies: await listPolicies(userId) };
  if (name === "get_transaction") {
    const transaction = await getTransaction(userId, text("id"));
    return { transaction, signUrl: signUrl(origin, transaction.id) };
  }
  if (name === "list_transactions") {
    const transactions = await listTransactions(userId, { status: text("status") || undefined, agentId: text("agentId") || undefined });
    return { transactions: transactions.map((transaction) => ({ ...transaction, signUrl: signUrl(origin, transaction.id) })) };
  }
  if (scope !== "actions") throw new Error("This grant can only ask questions.");
  if (name === "create_agent") return { agent: await createAgent(userId, text("name"), text("description")) };
  if (name === "request_payment") {
    const token = text("token") || "SOL";
    if (token !== "SOL" && token !== "USDC") throw new Error("Token must be SOL or USDC.");
    const created = await createTransaction(userId, {
      agentId: text("agentId"),
      walletId: text("walletId"),
      recipient: text("recipient"),
      amount: text("amount"),
      token,
      idempotencyKey: text("idempotencyKey") || null,
    });
    return {
      ...created,
      signUrl: signUrl(origin, created.transaction.id),
      note: "Open signUrl on the owner's phone. They sign there. This call did not sign or submit.",
    };
  }
  throw new Error("Unknown tool.");
}

function json(body: unknown, status: number, extra: Record<string, string> = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
      "access-control-expose-headers": "WWW-Authenticate",
      ...extra,
    },
  });
}

function publicBase(request: Request) {
  const url = new URL(request.url);
  return `${url.origin}${mountBase(url.pathname)}`;
}

function challenge(request: Request) {
  const base = publicBase(request);
  return `Bearer realm="talocode-agent-wallet", resource_metadata="${base}/.well-known/oauth-protected-resource", scope="questions"`;
}

function rpcResponse(request: Request, body: unknown, status: number, extra: Record<string, string> = {}) {
  const accept = request.headers.get("accept") ?? "";
  const sseOnly = status === 200 && body !== null && accept.includes("text/event-stream") && !accept.includes("application/json");
  if (!sseOnly) return json(body, status, extra);
  return new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "WWW-Authenticate",
      ...extra,
    },
  });
}

export function discoveryResponse(request: Request, kind: "resource" | "authorization") {
  const doc = connectorDiscovery(publicBase(request));
  return json(kind === "resource" ? doc.resource : doc.authorization, 200);
}

export async function mcpHttp(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return json({ ok: true }, 200);
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  let grant: Awaited<ReturnType<typeof grantFromToken>> = null;
  if (token) {
    try {
      grant = await grantFromToken(token);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Rate limit exceeded.";
      return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }, 429);
    }
    if (!grant) {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "This grant is missing, revoked, or expired. Open /connect and allow a new one." } }, 401, { "www-authenticate": challenge(request) });
    }
  }
  if (request.method === "GET") {
    const accept = request.headers.get("accept") ?? "";
    if (!grant && accept.includes("text/event-stream")) {
      return json({ error: { message: "Connect a grant at /connect." } }, 401, { "www-authenticate": challenge(request) });
    }
    const base = publicBase(request);
    return json({
      name: "talocode-agent-wallet",
      transport: "streamable-http",
      url: `${base}/mcp`,
      consent: `${base}/connect`,
      signing: "owner-device-only",
      note: "POST JSON-RPC here. No bearer returns 401 so ChatGPT or Claude can open /connect. questions reads. actions can request a payment. Nothing here can sign.",
    }, 200);
  }
  if (request.method === "DELETE") return json({ ok: true }, 200);
  if (request.method !== "POST") return json({ error: { message: "POST JSON-RPC to this URL." } }, 405);
  let message: { jsonrpc?: string; id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };
  try {
    message = JSON.parse(await request.text()) as typeof message;
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } }, 400);
  }
  if (!grant) {
    return json({
      jsonrpc: "2.0",
      id: message.id ?? null,
      error: { code: -32001, message: "Connect a grant at /connect. Questions read. Actions can request a payment. Neither can sign." },
    }, 401, { "www-authenticate": challenge(request) });
  }
  const active = grant;
  const result = await mcpResult(message, active.scope, (name, args) => callTool(active.userId, active.id, active.scope, active.expiresAt, publicBase(request), name, args));
  return rpcResponse(request, result.body, result.status);
}

export async function oauthTokenHttp(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return json({ ok: true }, 200);
  if (request.method !== "POST") return json({ error: "invalid_request" }, 405);
  const type = request.headers.get("content-type") ?? "";
  let fields: Record<string, string> = {};
  const raw = await request.text();
  try {
    if (type.includes("application/json")) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) if (typeof value === "string") fields[key] = value;
    } else {
      fields = Object.fromEntries(new URLSearchParams(raw));
    }
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  if (fields.grant_type !== "authorization_code") return json({ error: "unsupported_grant_type" }, 400);
  if (fields.resource) {
    const expected = `${publicBase(request)}/mcp`;
    const got = fields.resource.replace(/\/$/, "");
    if (got !== expected && got !== publicBase(request)) return json({ error: "invalid_target", error_description: "Unknown resource." }, 400);
  }
  try {
    const token = await exchangeOauthCode({
      code: fields.code ?? "",
      clientId: fields.client_id ?? "",
      redirectUri: fields.redirect_uri ?? "",
      verifier: fields.code_verifier ?? "",
    });
    return json(token, 200);
  } catch (error) {
    return json({ error: "invalid_grant", error_description: error instanceof Error ? error.message : "Rejected." }, 400);
  }
}

export async function oauthRegisterHttp(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return json({ ok: true }, 200);
  if (request.method !== "POST") return json({ error: "invalid_request" }, 405);
  let body: { client_name?: string; redirect_uris?: unknown };
  try {
    body = JSON.parse(await request.text()) as { client_name?: string; redirect_uris?: unknown };
  } catch {
    return json({ error: "invalid_client_metadata", error_description: "JSON body required." }, 400);
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((item): item is string => typeof item === "string") : [];
  try {
    return json(await registerOauthClient(body.client_name ?? "agent", uris), 201);
  } catch (error) {
    return json({ error: "invalid_client_metadata", error_description: error instanceof Error ? error.message : "Rejected." }, 400);
  }
}
