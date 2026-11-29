import assert from "node:assert/strict";
import test from "node:test";
import { allowedTool, connectorDiscovery, mcpResult, mountBase, parseHours, parseScope, pkceS256, safeRedirect, toolsFor } from "./connector.ts";

test("questions cannot request a payment and nothing can sign", async () => {
  assert.equal(allowedTool("questions", "list_agents"), true);
  assert.equal(allowedTool("questions", "request_payment"), false);
  assert.equal(allowedTool("actions", "request_payment"), true);
  assert.equal(allowedTool("actions", "sign_transaction"), false);
  assert.equal(toolsFor("public").map((tool) => tool.name).includes("request_payment"), false);
  const signed = await mcpResult({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sign_transaction" } }, "actions", async () => {
    throw new Error("should not run");
  });
  assert.match(JSON.stringify(signed.body), /cannot sign/);
});

test("a question grant refuses a payment without calling the tool", async () => {
  let called = false;
  const result = await mcpResult({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "request_payment", arguments: {} } }, "questions", async () => {
    called = true;
    return {};
  });
  assert.equal(called, false);
  assert.match(JSON.stringify(result.body), /actions grant/);
});

test("pkce, scope, and redirect rules", () => {
  assert.equal(parseScope("actions"), "actions");
  assert.equal(parseScope("nope"), "questions");
  assert.equal(parseHours(24), 24);
  assert.throws(() => parseHours(2));
  assert.equal(pkceS256("a".repeat(50)).length > 20, true);
  assert.equal(safeRedirect("https://chatgpt.com/callback"), true);
  assert.equal(safeRedirect("http://localhost:8080/cb"), true);
  assert.equal(safeRedirect("javascript:alert(1)"), false);
  assert.equal(mountBase("/mcp"), "");
  assert.equal(mountBase("/agent-wallet/.well-known/oauth-protected-resource"), "/agent-wallet");
  assert.equal(mountBase("/.well-known/oauth-protected-resource/mcp"), "");
  assert.equal(mountBase("/agent-wallet/api/v1/transactions"), "/agent-wallet");
  assert.equal(mountBase("/sign/d884ad50-8e7e-4e0a-9426-cacee0ee4a61"), "");
  const doc = connectorDiscovery("https://wallet.example");
  assert.equal(doc.resource.resource, "https://wallet.example/mcp");
  assert.equal(doc.authorization.authorization_endpoint, "https://wallet.example/connect");
  assert.deepEqual(doc.authorization.code_challenge_methods_supported, ["S256"]);
});

test("ping answers and initialize stays unsigned", async () => {
  const ping = await mcpResult({ jsonrpc: "2.0", id: 3, method: "ping" }, "public", async () => {
    throw new Error("should not run");
  });
  assert.equal(ping.status, 200);
  const hello = await mcpResult({ jsonrpc: "2.0", id: 4, method: "initialize", params: { protocolVersion: "2025-06-18" } }, "public", async () => ({}));
  assert.match(JSON.stringify(hello.body), /2025-06-18/);
});
