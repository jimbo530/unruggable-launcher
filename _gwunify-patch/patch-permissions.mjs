import fs from "node:fs";
const F = "/root/monkey-town/wallet-service/staging/orkants-settle.mjs";
let s = fs.readFileSync(F, "utf8");
const before = s.length;
function must(find, replace, label){
  if (s.indexOf(find) === -1) { console.error("ANCHOR NOT FOUND:", label); process.exit(2); }
  if (s.indexOf(find) !== s.lastIndexOf(find)) { console.error("ANCHOR NOT UNIQUE:", label); process.exit(3); }
  s = s.replace(find, replace);
  console.log("patched:", label);
}

// 1) consts: manifest path + gas-dust policy (OFF unless GAME_GAS_DUST=1; DRY staging never dusts mainnet).
must(
  `const LINK_REGISTRY_FILE = process.env.ORKANTS_LINK_REGISTRY || path.join(__dir, "link-registry.json");`,
  `const LINK_REGISTRY_FILE = process.env.ORKANTS_LINK_REGISTRY || path.join(__dir, "link-registry.json");
// ⛓️ STANDING GAME PERMISSIONS (founder 2026-10-01). Manifest served to the client; gas-dust lets the CHILD
// pay for its own game-item approvals. DUST IS OFF BY DEFAULT (GAME_GAS_DUST!=1) so the DRY staging service
// never broadcasts a mainnet tx; production turns it on with a funding key. MEMBRANE LAW: dust = tiny ETH only.
const GAME_PERMISSIONS_FILE = process.env.GAME_PERMISSIONS_FILE || path.join(__dir, "game-permissions.json");
const GAME_GAS_DUST = process.env.GAME_GAS_DUST === "1";
const GAME_DUST_WEI = BigInt(process.env.GAME_DUST_WEI || "400000000000000"); // 0.0004 ETH (~a few approvals)`,
  "permissions consts"
);

// 2) handler: serve the manifest (inject rpc) + a gas-dust helper. Insert before handleLinkResolve.
must(
  `// GET /game/link/resolve?handle=|?child=|?parent= → the linked identity for prize/withdrawal resolution.`,
  `// GET /game/permissions-manifest → the STANDING GAME PERMISSIONS manifest (what the child may approve +
//   the money blocklist). PUBLIC READ (no secrets). The client's membrane guard re-checks the blocklist.
//   rpc is injected so the client signs approvals against the same chain endpoint.
function handlePermissionsManifest(res) {
  let m;
  try { m = JSON.parse(fs.readFileSync(GAME_PERMISSIONS_FILE, "utf8")); }
  catch (e) { return sendJson(res, 503, { error: "permissions manifest unavailable" }); }
  m.rpc = RPC; // the client approves against the same endpoint the service reads
  // DEFENSE-IN-DEPTH: refuse to serve a manifest whose gameItems collide with the blocklist (membrane law).
  const block = new Set((m.membraneBlocklist && m.membraneBlocklist.addresses || []).map(a => String(a).toLowerCase()));
  const bad = (m.gameItems || []).filter(i => block.has(String(i.token).toLowerCase()));
  if (bad.length) return sendJson(res, 500, { error: "manifest membrane violation — refusing to serve", bad: bad.map(b => b.symbol) });
  return sendJson(res, 200, m);
}

// gas-dust the CHILD so it can pay for its own approvals (founder: child grants, not parent). OFF unless
// GAME_GAS_DUST=1 + a funding key present → DRY staging returns {dusted:false,reason:"dry"} and broadcasts
// NOTHING. Tiny ETH only (membrane law). Idempotent: skips if the child already has >= floor.
async function dustChildForGas(childAddr) {
  if (!GAME_GAS_DUST) return { dusted: false, reason: "dry (GAME_GAS_DUST off)" };
  const fundPk = process.env.GAME_DUST_PRIVATE_KEY || process.env.AGENT_PRIVATE_KEY;
  if (!fundPk) return { dusted: false, reason: "no funding key configured" };
  try {
    const { createPublicClient: cpc, createWalletClient, http: vh } = await import("viem");
    const { privateKeyToAccount } = await import("viem/accounts");
    const pub = cpc({ chain: base, transport: vh(RPC) });
    const have = await pub.getBalance({ address: childAddr });
    if (have >= GAME_DUST_WEI) return { dusted: false, reason: "child already funded" };
    const acct = privateKeyToAccount(fundPk.startsWith("0x") ? fundPk : "0x" + fundPk);
    const wc = createWalletClient({ account: acct, chain: base, transport: vh(RPC) });
    const hash = await wc.sendTransaction({ to: childAddr, value: GAME_DUST_WEI });
    await pub.waitForTransactionReceipt({ hash });
    return { dusted: true, hash, wei: GAME_DUST_WEI.toString() };
  } catch (e) { return { dusted: false, reason: "dust failed: " + (e.shortMessage || e.message) }; }
}

// GET /game/link/resolve?handle=|?child=|?parent= → the linked identity for prize/withdrawal resolution.`,
  "manifest handler + dust helper"
);

// 3) wire dust into the link success path: dust the child right before minting the token (both the
//    returning-player and new-player branches end at mintLoginToken with child: tag). We add dust just
//    before the final return in handleLink.
must(
  `  // 7) mint the SAME token shape every door mints; identity tag = child:<addr>
  return sendJson(res, 200, { handle, token: mintLoginToken(handle, "child:" + cLc), childAddr, parentAddr, mode });`,
  `  // 7) gas-dust the child so it can pay for its own game-item approvals (OFF on DRY staging — no mainnet tx)
  const dust = await dustChildForGas(childAddr);
  // 8) mint the SAME token shape every door mints; identity tag = child:<addr>
  return sendJson(res, 200, { handle, token: mintLoginToken(handle, "child:" + cLc), childAddr, parentAddr, mode, gasDust: dust });`,
  "dust in link path"
);

// 4) routes: serve the manifest.
must(
  `    if (p === "/game/link/resolve" && req.method === "GET") return await handleLinkResolve(res, url);`,
  `    if (p === "/game/link/resolve" && req.method === "GET") return await handleLinkResolve(res, url);
    if (p === "/game/permissions-manifest" && req.method === "GET") return handlePermissionsManifest(res);`,
  "manifest route"
);

fs.writeFileSync(F, s);
console.log("DONE. size", before, "->", s.length);
