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

// handler: insert right before handleLink (which sits before the "// GET /game/login/wc/nonce" comment we
// anchored earlier — so anchor on the handleLink signature we added).
must(
  `async function handleLink(res, body) {`,
  `// GET /game/link/resolve?handle=|?child=|?parent= → the linked identity for prize/withdrawal resolution.
//   Returns { handle, parent, child, mode } for a given handle/child/parent. PUBLIC READ (no secrets; the
//   registry holds only addresses + the ork-name). Prize paths resolve a winner's handle -> linked child
//   (game-side wallet) or parent (root of identity / on-chain target). ZERO transactions.
async function handleLinkResolve(res, url) {
  const q = url.searchParams;
  const reg = linkStore.load();
  let handle = (q.get("handle") || "").trim().toLowerCase();
  const child = (q.get("child") || "").trim().toLowerCase();
  const parent = (q.get("parent") || "").trim().toLowerCase();
  if (!handle && child && reg.byChild) handle = reg.byChild[child] || "";
  if (!handle && parent && reg.byParent && reg.byParent[parent] && reg.byParent[parent].length) handle = reg.byParent[parent][0];
  if (!handle) return sendJson(res, 404, { error: "no linked identity for that query", linked: false });
  const row = reg.byHandle[normHandle(handle)];
  if (!row) return sendJson(res, 404, { error: "handle has no wallet link", handle, linked: false });
  return sendJson(res, 200, { linked: true, handle: normHandle(handle), parent: row.parent, child: row.child, mode: row.mode, linkedAt: row.linkedAt });
}

async function handleLink(res, body) {`,
  "handleLinkResolve function"
);

// route registration: beside the /game/link POST
must(
  `    if (p === "/game/link" && req.method === "POST") return await handleLink(res, await readBody(req));`,
  `    if (p === "/game/link" && req.method === "POST") return await handleLink(res, await readBody(req));
    if (p === "/game/link/resolve" && req.method === "GET") return await handleLinkResolve(res, url);`,
  "resolve route"
);

fs.writeFileSync(F, s);
console.log("DONE. size", before, "->", s.length);
