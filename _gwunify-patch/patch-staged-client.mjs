import fs from "node:fs";
const F = "/var/www/tasern/orkants-gw-staging/index.html";
let s = fs.readFileSync(F, "utf8");
const before = s.length;
function must(find, replace, label){
  if (s.indexOf(find) === -1) { console.error("ANCHOR NOT FOUND:", label); process.exit(2); }
  s = s.replace(find, replace); // first occurrence
  console.log("patched:", label);
}

// 1) right after <head>: staging config (point the base module + door at :3094 via /gw) + ethers UMD.
must(
  `<head>`,
  `<head>
  <!-- ⛓️ GAME-WALLET UNIFY — STAGED (task #55). Base module + door talk to orkants-settle DRY :3094 via /gw. -->
  <script>
    window.ORKANTS_SETTLE_BASE = '/gw';          // base ORKANTS_SETTLE/WC calls: '/gw'+'/game/...' -> :3094/game/...
    window.ORK = window.ORK || {};
    window.ORK.SETTLE_PREFIX = '/game';          // door builds BASE+PREFIX+'/link' = /gw/game/link -> :3094/game/link
  </script>
  <script src="https://cdn.jsdelivr.net/npm/ethers@6.13.4/dist/ethers.umd.min.js" crossorigin="anonymous" integrity="sha384-6Zl0Pc8zjSz8KvmNeXRvUQgY4ryFb+BwDvKCmLYcBME0joAaru491tQgi9B7zsMM"></script>`,
  "head config + ethers"
);

// 2) right before </body>: load the door upgrade AFTER the inline ORKANTS_WC module has defined itself.
must(
  `</body>`,
  `  <!-- ⛓️ game-wallet door upgrade: retires 𝕏, derives the child, dual-signs, registers at /game/link -->
  <script src="gamewallet-door.js?v=20261001"></script>
</body>`,
  "door script tag"
);

fs.writeFileSync(F, s);
console.log("DONE. size", before, "->", s.length);
