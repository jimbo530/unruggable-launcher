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

// ── EDIT 1: import the link-registry module (after the settle-journal import) ──
must(
  `import { appendAction, drainJournal, readJournal, JOURNAL_ACTIONS } from "./settle-journal.mjs";`,
  `import { appendAction, drainJournal, readJournal, JOURNAL_ACTIONS } from "./settle-journal.mjs";
import * as linkReg from "./link-registry.mjs"; // ⛓️ UNIFIED GAME-WALLET IDENTITY (parent<->child link, founder 2026-10-01)`,
  "import link-registry"
);

// ── EDIT 2: registry instance + RPC list, right after WC_USERS_FILE const ──
must(
  `const WC_USERS_FILE = process.env.ORKANTS_WC_USERS || path.join(__dir, "wc-users.json");`,
  `const WC_USERS_FILE = process.env.ORKANTS_WC_USERS || path.join(__dir, "wc-users.json");

// ⛓️ PARENT<->CHILD LINK REGISTRY (founder 2026-10-01 "build it"). Keyed by the canonical in-game HANDLE;
// byChild/byParent reverse indexes resolve prizes + future withdrawals. See link-registry.mjs header for
// the full design + the NEVER-handle-others-money guard (the child key lives only in the browser).
const LINK_REGISTRY_FILE = process.env.ORKANTS_LINK_REGISTRY || path.join(__dir, "link-registry.json");
const LINK_RPCS = (process.env.ORKANTS_LINK_RPCS || RPC || "https://base-rpc.publicnode.com").split(",").map(x=>x.trim()).filter(Boolean);
const linkStore = linkReg.makeRegistry(LINK_REGISTRY_FILE);`,
  "link registry instance"
);

// ── EDIT 3: the /game/link handler — insert right before handleWcNonce ──
must(
  `// GET /game/login/wc/nonce → { nonce, message, exp }`,
  `// ============================================================================================
// ⛓️ POST /game/link { parentAddr, childAddr, parentSig, childSig, issuedAt, mode, name? }
//   The DUAL-SIGNATURE pairing proof (founder 2026-10-01). Verifies BOTH directions server-side:
//     • parentSig over parentLinkStatement(parent, child, issuedAt)  [EOA or ERC-1271]
//     • childSig  over childLinkStatement(child, parent, issuedAt)    [EOA — child is always a fresh key]
//   On success records the link (keyed by HANDLE) + mints the SAME login token every door mints, tagged
//   child:<childAddr> so downstream (bank/score/smelt/leaderboard) is identical. ZERO transactions.
//   mode: "derived" (child = keccak256(parentSig-of-derive)) or "fallback" (random child) — recorded, not trusted.
//   NEW handle flow mirrors the WC door: no name yet -> {needName:true}; name given -> validate+register.
//   RE-LINK: if the handle already exists, the PARENT must match the recorded parent (parent is root of
//   identity) — then a NEW child re-points the link (lost-browser recovery). A different parent is REJECTED.
async function handleLink(res, body) {
  if (!wcConfigured()) return sendJson(res, 503, { error: "link login not configured" });
  let p; try { p = JSON.parse(body || "{}"); } catch { return sendJson(res, 400, { error: "invalid JSON body" }); }
  const parentAddr = String(p.parentAddr || "").trim();
  const childAddr  = String(p.childAddr  || "").trim();
  const parentSig  = String(p.parentSig  || "").trim();
  const childSig   = String(p.childSig   || "").trim();
  const issuedAt   = String(p.issuedAt   || "").trim();
  const mode       = (p.mode === "fallback") ? "fallback" : "derived";
  if (!parentAddr || !childAddr || !parentSig || !childSig || !issuedAt)
    return sendJson(res, 400, { error: "need parentAddr, childAddr, parentSig, childSig, issuedAt" });
  if (parentAddr.toLowerCase() === childAddr.toLowerCase())
    return sendJson(res, 400, { error: "parent and child must be different addresses" });
  // 1) freshness (anti-replay) — both statements embed issuedAt
  if (!linkReg.linkTimestampFresh(issuedAt)) return sendJson(res, 401, { error: "link request is stale or future-dated — reconnect and sign again" });
  // 2) verify BOTH signatures over the EXACT statements (server rebuilds the bytes; never trusts client text)
  const pStmt = linkReg.parentLinkStatement(parentAddr, childAddr, issuedAt);
  const cStmt = linkReg.childLinkStatement(childAddr, parentAddr, issuedAt);
  const vP = await linkReg.verifyAnySig(parentAddr, pStmt, parentSig, LINK_RPCS);
  if (!vP.ok) return sendJson(res, 401, { error: "parent signature rejected: " + (vP.reason || "invalid") });
  const vC = await linkReg.verifyAnySig(childAddr, cStmt, childSig, LINK_RPCS);
  if (!vC.ok) return sendJson(res, 401, { error: "child signature rejected: " + (vC.reason || "invalid") });
  const pLc = parentAddr.toLowerCase(), cLc = childAddr.toLowerCase();
  // 3) resolve the HANDLE (canonical in-game identity). Existing child -> its handle. Else WC registry by
  //    parent (legacy wc door stored parent->handle). Else NEW -> need an ork-name.
  const reg = linkStore.load();
  const wc = loadWcUsers();
  let handle = (reg.byChild && reg.byChild[cLc]) || null;
  if (!handle) {
    // parent already owns a handle (via a prior link OR the legacy WC door)?
    const parentHandles = (reg.byParent && reg.byParent[pLc]) || [];
    if (parentHandles.length) handle = parentHandles[0];
    else if (wc[pLc] && wc[pLc].handle) handle = normHandle(wc[pLc].handle);
  }
  // 4) NEW identity — need an ork-name (same prompt contract as the WC door)
  if (!handle) {
    if (p.name === undefined || p.name === null || String(p.name).trim() === "") return sendJson(res, 200, { needName: true });
    try { handle = validateOrkName(p.name); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (orkNameTaken(handle, wc) || orkNameTaken(handle, loadCdpUsers()) || orkNameTaken(handle, loadGoogleUsers()))
      return sendJson(res, 409, { error: "name taken", taken: true });
  }
  handle = normHandle(handle);
  if (RESERVED_HANDLES.has(handle)) return sendJson(res, 403, { error: "reserved system handle" });
  // 5) PARENT IS ROOT OF IDENTITY: if this handle already has a parent, it MUST be this parent (re-link only
  //    re-points the CHILD). A different parent trying to grab an existing handle is REJECTED.
  const existing = reg.byHandle[handle];
  if (existing && existing.parent && existing.parent.toLowerCase() !== pLc)
    return sendJson(res, 403, { error: "this game identity is owned by a different wallet" });
  // 6) record the link (history keeps every prior child for audit/recovery)
  const now = new Date().toISOString();
  const prior = existing || { history: [] };
  if (prior.child && prior.child.toLowerCase() !== cLc) { prior.history = (prior.history||[]); prior.history.push({ child: prior.child, unlinkedAt: now, via: prior.via }); if (reg.byChild) delete reg.byChild[prior.child.toLowerCase()]; }
  reg.byHandle[handle] = { parent: parentAddr, child: childAddr, mode, via: { parent: vP.via, child: vC.via }, linkedAt: prior.linkedAt || now, updatedAt: now, history: prior.history || [] };
  reg.byChild[cLc] = handle;
  reg.byParent[pLc] = Array.from(new Set([...(reg.byParent[pLc]||[]), handle]));
  linkStore.save(reg);
  // also keep the legacy WC registry pointed at the parent (future withdrawal target), harmless + back-compat
  if (!wc[pLc] || wc[pLc].handle !== handle) { wc[pLc] = { handle, createdAt: (wc[pLc] && wc[pLc].createdAt) || now }; saveWcUsers(wc); }
  // 7) mint the SAME token shape every door mints; identity tag = child:<addr>
  return sendJson(res, 200, { handle, token: mintLoginToken(handle, "child:" + cLc), childAddr, parentAddr, mode });
}

// GET /game/login/wc/nonce → { nonce, message, exp }`,
  "handleLink function"
);

// ── EDIT 4: register the route (beside the wc routes) ──
must(
  `    if (p === "/game/login/wc" && req.method === "POST") return await handleWcLogin(res, await readBody(req));`,
  `    if (p === "/game/login/wc" && req.method === "POST") return await handleWcLogin(res, await readBody(req));
    // ── ⛓️ UNIFIED GAME-WALLET LINK (parent<->child dual-sig pairing; the primary door, founder 2026-10-01) ──
    if (p === "/game/link" && req.method === "POST") return await handleLink(res, await readBody(req));`,
  "route registration"
);

// ── EDIT 5: export for tests/introspection ──
must(
  `export { wcConfigured, loadWcUsers, saveWcUsers, WC_USERS_FILE, mintWcNonce, consumeWcNonce, verifyWcSignature, wcSignInMessage };`,
  `export { wcConfigured, loadWcUsers, saveWcUsers, WC_USERS_FILE, mintWcNonce, consumeWcNonce, verifyWcSignature, wcSignInMessage };
// ⛓️ link-identity helpers exported for the local smoke (dual-sig registry + the child token tag).
export { linkStore, LINK_REGISTRY_FILE, LINK_RPCS };`,
  "link exports"
);

fs.writeFileSync(F, s);
console.log("DONE. size", before, "->", s.length);
