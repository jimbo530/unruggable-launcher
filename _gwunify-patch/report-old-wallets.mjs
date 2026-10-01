// report-old-wallets.mjs — READ-ONLY holdings report for the pre-unification mt-<handle> CDP wallets.
// Enumerates every known game handle (cdp-users + wc-users + settlement rows), resolves its mt-<handle>
// CDP house wallet address, and reads on-chain loot-token balances. REPORT ONLY — no sweeps, no tx.
// (Migration path, if any holdings: house holds these keys -> sweep to the LINKED child on first link,
//  FOUNDER-GATED, never executed here.)
import fs from "node:fs";
import { CdpClient } from "@coinbase/cdp-sdk";
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import dotenv from "dotenv";
import { acctNameFor } from "./acct-name.mjs";

dotenv.config({ path: "/root/monkey-town/wallet-service/.env" });
const RPC = process.env.CDP_RPC_URL || "https://base-rpc.publicnode.com";

const LOOT = {
  TIN:    "0xe2defb345adA9acB7371613ee297D1926be3b9fF",
  COPPER: "0x0197896c617f20d61E73E06eC8b2A95eef176bee",
  TINORE: "0x9e85298ac2394B4850D193157e0e398925B08732",
  AMEAT:  "0x945a45558Ec2AF6d28123ae3B4ECe2c56Bbc0f04",
  STICK:  "0x004C6513408AF4E18FFe9b64948119CbDcDDeE2A",
  LOG:    "0x8E0e2be20c574745bBfE8474f42f2FAa28C01A8c",
};
const ERC20 = [{ type:"function", name:"balanceOf", stateMutability:"view", inputs:[{name:"a",type:"address"}], outputs:[{name:"",type:"uint256"}] }];

function readJson(p){ try { return JSON.parse(fs.readFileSync(p,"utf8")); } catch { return null; } }

// gather every distinct handle
const handles = new Set();
const cdp = readJson("/root/monkey-town/wallet-service/cdp-users.json") || {};
for (const k in cdp) if (cdp[k] && cdp[k].handle) handles.add(String(cdp[k].handle).toLowerCase());
const wc = readJson("/root/monkey-town/wallet-service/wc-users.json") || {};
for (const k in wc) if (wc[k] && wc[k].handle) handles.add(String(wc[k].handle).toLowerCase());
const settle = readJson("/root/monkey-town/wallet-service/settlements.json") || [];
for (const r of (Array.isArray(settle)?settle:[])) if (r && r.handle) handles.add(String(r.handle).toLowerCase());

const pub = createPublicClient({ chain: base, transport: http(RPC) });
const cdpClient = new CdpClient();

console.log("# OLD mt-<handle> CDP WALLET HOLDINGS REPORT (read-only)\n");
console.log("distinct handles:", [...handles].join(", "), "\n");

let anyValue = false;
for (const h of handles) {
  const name = acctNameFor(h);
  let addr = null;
  try { const acct = await cdpClient.evm.getOrCreateAccount({ name }); addr = acct && acct.address; }
  catch (e) { console.log(`- ${h}  (cdpName ${name})  ADDRESS-RESOLVE-FAILED: ${e.message}`); continue; }
  const bals = [];
  for (const [sym, token] of Object.entries(LOOT)) {
    try {
      const raw = await pub.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [addr] });
      if (raw > 0n) { bals.push(`${sym}=${(Number(raw)/1e18).toLocaleString()}`); anyValue = true; }
    } catch (e) { bals.push(`${sym}=ERR(${e.shortMessage||e.message})`); }
  }
  const native = await pub.getBalance({ address: addr }).catch(()=>0n);
  const nativeStr = native > 0n ? `  ETH=${(Number(native)/1e18).toFixed(6)}` : "";
  console.log(`- ${h}  ${addr}  ${bals.length ? bals.join("  ") : "(no loot-token balance)"}${nativeStr}`);
}
console.log(`\n# VERDICT: ${anyValue ? "SOME wallets hold loot tokens — see rows above. Migration = sweep-to-linked-child, FOUNDER-GATED, NOT executed." : "No loot-token balances found in any old mt-<handle> wallet. Nothing to migrate."}`);
