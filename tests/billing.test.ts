import assert from "node:assert/strict";
import test from "node:test";

import type { Prisma } from "../generated/prisma/client.ts";
import { chargeGeneration } from "../lib/billing.server.ts";
import { OUT_OF_CREDITS } from "../lib/billing.ts";

test("a failed debit rejects the generation without creating a ledger entry", async () => {
  let recorded = false;
  const tx = {
    $queryRaw: async () => [{ credits: 0, periodEndsAt: new Date(Date.now() + 60_000) }],
    billingAccount: { updateMany: async () => ({ count: 0 }) },
    creditTransaction: {
      create: async () => {
        recorded = true;
      },
    },
  } as unknown as Prisma.TransactionClient;

  await assert.rejects(chargeGeneration(tx, "account", "run"), {
    status: 402,
    details: { code: OUT_OF_CREDITS },
  });
  assert.equal(recorded, false);
});
