import assert from "node:assert/strict";
import test from "node:test";
import { access, readFile } from "node:fs/promises";

test("public product surface is limited to trade and inheritance", async () => {
  const home = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const nav = await readFile(new URL("../app/components/SiteNav.tsx", import.meta.url), "utf8");
  assert.match(home, /TradeDesk/);
  assert.doesNotMatch(home, /ContractStudio/);
  assert.match(nav, /买卖托管/);
  assert.match(nav, /继承保险库/);
  assert.doesNotMatch(nav, /AI Studio|AI 契约/);
  await assert.rejects(access(new URL("../app/api/generate/route.ts", import.meta.url)));
  await assert.rejects(access(new URL("../app/api/compile/route.ts", import.meta.url)));
  await assert.rejects(access(new URL("../app/components/ContractStudio.tsx", import.meta.url)));
  const escrow = await readFile(new URL("../app/lib/escrow.ts", import.meta.url), "utf8");
  assert.match(escrow, /entrypoint function release/);
  assert.match(escrow, /entrypoint function mutualRefund/);
  assert.match(escrow, /entrypoint function timeoutRefund/);
});

test("escrow room enforces D1 persistence and two-party signing states", async () => {
  const route = await readFile(new URL("../app/api/rooms/route.ts", import.meta.url), "utf8");
  const client = await readFile(new URL("../app/components/EscrowRoom.tsx", import.meta.url), "utf8");
  assert.match(route, /buyerTokenHash/);
  assert.match(route, /sellerTokenHash/);
  assert.match(route, /buyerFundingSigned/);
  assert.match(route, /sellerFundingSigned/);
  assert.match(route, /mark_broadcasted/);
  assert.match(route, /confirm_locked/);
  assert.match(route, /scope === "open"/);
  assert.match(route, /escrowRooms\.buyerAddress/);
  assert.match(route, /mutual_refund/);
  assert.match(route, /action === "leave_room"/);
  assert.match(route, /action === "delete_room"/);
  assert.match(route, /已有不可撤销的锁仓签名或广播交易/);
  assert.match(client, /signPskt/);
  assert.match(client, /preflightTransaction/);
  assert.match(client, /broadcastTransaction/);
  assert.match(client, /confirmFundingUtxo/);
  assert.match(client, /我的房间/);
  assert.match(client, /编译成功不代表资金生效/);
  assert.match(client, /disconnectWallet/);
  assert.match(client, /断开钱包/);
  assert.match(client, /https:\/\/kascov\.io\/testnet-10\/c\//);
});

test("inheritance vault uses UTXO age, immutable payout, and a bound heartbeat continuation", async () => {
  const contract = await readFile(new URL("../app/lib/inheritance.ts", import.meta.url), "utf8");
  const client = await readFile(new URL("../app/lib/kaspa-client.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/inheritance/route.ts", import.meta.url), "utf8");
  const page = await readFile(new URL("../app/components/InheritanceVault.tsx", import.meta.url), "utf8");
  assert.match(contract, /require\(this\.age >= heartbeatDaa\)/);
  assert.match(contract, /tx\.outputs\[0\]\.scriptPubKey == byte\[\]\(beneficiarySPK\)/);
  assert.match(contract, /inheritanceVaultSource/);
  assert.match(contract, /require\(\$\{shareTotal\} == 10000\)/);
  assert.match(contract, /tx\.outputs\[\$\{index\}\]\.scriptPubKey/);
  assert.match(contract, /computeInheritancePayouts/);
  assert.match(contract, /entrypoint function refresh\(sig ownerSig\)/);
  assert.match(contract, /tx\.outputs\[0\]\.scriptPubKey == tx\.inputs\[this\.activeInputIndex\]\.scriptPubKey/);
  assert.match(client, /new sdk\.CovenantBinding\(0, new sdk\.Hash\(vault\.covenantId\)\)/);
  assert.match(route, /action === "heartbeat"/);
  assert.match(route, /action === "claim"/);
  assert.match(route, /beneficiariesJson/);
  assert.match(route, /继承人钱包不能重复/);
  assert.match(page, /区块链不会自己发起交易/);
  assert.match(page, /Trigger inheritance/);
  assert.match(page, /MAX_INHERITANCE_BENEFICIARIES/);
  assert.match(page, /断开钱包/);
  assert.match(page, /份额合计/);
});

test("pinned Kaspa browser SDK carries v1 covenant bindings", async () => {
  const sdkSource = await readFile(new URL("../public/kaspa/kaspa.js", import.meta.url), "utf8");
  const license = await readFile(new URL("../public/kaspa/LICENSE", import.meta.url), "utf8");
  assert.match(sdkSource, /populateGenesisCovenants/);
  assert.match(sdkSource, /computeBudget/);
  assert.match(sdkSource, /submitTransaction/);
  assert.match(license, /ISC License/);
});
