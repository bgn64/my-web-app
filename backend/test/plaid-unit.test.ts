import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { decryptToken, encryptToken } from "../src/plaid/crypto.js";
import { convertAmount, normalizeTransaction } from "../src/plaid/normalize.js";

test("Plaid token encryption round-trips and rejects tampering", () => {
  const key = randomBytes(32);
  const encrypted = encryptToken(key, "access-sandbox-secret-token");
  assert.notEqual(encrypted.toString("utf8"), "access-sandbox-secret-token");
  assert.equal(decryptToken(key, encrypted), "access-sandbox-secret-token");
  assert.notDeepEqual(encryptToken(key, "same"), encryptToken(key, "same"));
  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => decryptToken(key, tampered));
  assert.throws(() => decryptToken(key, Buffer.alloc(4)));
});

test("Plaid amounts convert to exact positive debit and credit strings", () => {
  assert.deepEqual(convertAmount(12.34), { type: "debit", amount: "12.34" });
  assert.deepEqual(convertAmount(-0.01), { type: "credit", amount: "0.01" });
  assert.deepEqual(convertAmount(0.1 + 0.2), { type: "debit", amount: "0.30" });
  assert.deepEqual(convertAmount(9999999999.99), { type: "debit", amount: "9999999999.99" });
  assert.equal(convertAmount(0), null);
  assert.equal(convertAmount(-0), null);
  assert.equal(convertAmount(Number.NaN), null);
  assert.equal(convertAmount(Number.POSITIVE_INFINITY), null);
  assert.equal(convertAmount(10000000000), null);
});

test("Plaid transactions normalize posted rows and skip pending or invalid rows", () => {
  const base = {
    transactionId: "txn-1", accountId: "acc-1", date: "2026-12-05",
    name: "COFFEE SHOP", merchantName: "Coffee Shop", amount: 4.5, pending: false,
  };
  assert.deepEqual(normalizeTransaction(base), {
    ok: true, value: { date: "2026-12-05", description: "Coffee Shop", type: "debit", amount: "4.50" },
  });
  assert.deepEqual(normalizeTransaction({ ...base, merchantName: null, amount: -100 }),
    { ok: true, value: { date: "2026-12-05", description: "COFFEE SHOP", type: "credit", amount: "100.00" } });
  assert.deepEqual(normalizeTransaction({ ...base, pending: true }), { ok: false, reason: "pending" });
  assert.equal(normalizeTransaction({ ...base, date: "2026-02-30" }).ok, false);
  assert.equal(normalizeTransaction({ ...base, amount: 0 }).ok, false);
});
