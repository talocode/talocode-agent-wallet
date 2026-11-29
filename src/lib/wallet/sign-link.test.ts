import assert from "node:assert/strict";
import test from "node:test";
import { isPaymentId, originBase, signPath, signUrl } from "./sign-link.ts";

test("a sign link is a path for one payment id", () => {
  const id = "d884ad50-8e7e-4e0a-9426-cacee0ee4a61";
  assert.equal(isPaymentId(id), true);
  assert.equal(signPath(id), `/sign/${id}`);
  assert.equal(signUrl("https://wallet.example/", id), `https://wallet.example/sign/${id}`);
  assert.equal(isPaymentId("sign"), false);
  assert.throws(() => signPath("../admin"));
  assert.equal(originBase(new URL("https://wallet.example/agent-wallet/api/v1/transactions")), "https://wallet.example/agent-wallet");
});
