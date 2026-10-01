// test-client-server-parity.mjs — proves the CLIENT (gamewallet-door.js) and SERVER (link-registry.mjs)
// build byte-identical statements + derive the SAME child, so signatures made on one verify on the other.
// We extract the client's statement builders + DERIVE_MSG from the JS source and exercise them.
import fs from "node:fs";
import * as SRV from "./link-registry.mjs";
import { privateKeyToAccount } from "viem/accounts";
import { keccak256 } from "viem";
import { ethers } from "ethers"; // client uses ethers; prove ethers.keccak256 === viem.keccak256 for the same bytes

let pass=0, fail=0;
function ok(n,c,x){ if(c){pass++;console.log("  PASS",n);} else {fail++;console.error("  FAIL",n,x!==undefined?JSON.stringify(x):"");} }

const CLIENT = fs.readFileSync(new URL("./gamewallet-door.js", import.meta.url), "utf8");

// 1) DERIVE_MSG parity — pull the literal from the client source, compare to the test constant used server-side.
const dm = CLIENT.match(/var DERIVE_MSG = "([^"]+)"/);
ok("DERIVE_MSG literal found in client", !!dm);
const CLIENT_DERIVE_MSG = dm ? dm[1].replace(/\\u2014/g,"—") : "";
// the server test used this exact string; keep them identical
const EXPECTED = "Tasern MonkeyTown Game Wallet v1 — signing this creates your game wallet. Only sign on tasern.quest";
ok("DERIVE_MSG matches expected", CLIENT_DERIVE_MSG === EXPECTED, { client: CLIENT_DERIVE_MSG });

// 2) statement parity — reproduce the client builders by eval-free literal reconstruction, then diff vs server.
const parent = "0x1111111111111111111111111111111111111111";
const child  = "0x2222222222222222222222222222222222222222";
const iso = "2026-10-01T12:00:00.000Z";
// client parent statement (reconstructed from the client's exact template literal in source)
const clientParent = "Tasern game wallet link v1\n"
  + "I am " + parent + " and I authorize game wallet " + child + " to play as me.\n"
  + "Only sign this on tasern.quest. This is a signature only, not a transaction.\n"
  + "issued: " + iso;
const clientChild = "Tasern game wallet link v1\n"
  + "I am game wallet " + child + " bound to owner " + parent + ".\n"
  + "Only sign this on tasern.quest. This is a signature only, not a transaction.\n"
  + "issued: " + iso;
ok("parent statement parity (client==server)", clientParent === SRV.parentLinkStatement(parent, child, iso), { s: SRV.parentLinkStatement(parent,child,iso) });
ok("child statement parity (client==server)",  clientChild  === SRV.childLinkStatement(child, parent, iso), { s: SRV.childLinkStatement(child,parent,iso) });
// Also assert the client SOURCE actually contains these exact templates (guards against future drift).
ok("client source carries the parent template", CLIENT.indexOf('"I am " + parent + " and I authorize game wallet " + child + " to play as me.\\n"') !== -1);
ok("client source carries the child template",  CLIENT.indexOf('"I am game wallet " + child + " bound to owner " + parent + ".\\n"') !== -1);

// 3) derivation parity — ethers.keccak256(sig) (client) === viem.keccak256(sig) (server-test), and both
//    produce the SAME child address from the same parent derive-signature.
const PARENT_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const vParent = privateKeyToAccount(PARENT_PK);
const sig = await vParent.signMessage({ message: EXPECTED });
const childKeyViem   = keccak256(sig);
const childKeyEthers = ethers.keccak256(sig);
ok("keccak256(sig) identical ethers vs viem", childKeyViem === childKeyEthers, { viem: childKeyViem, ethers: childKeyEthers });
const childViem   = privateKeyToAccount(childKeyViem).address.toLowerCase();
const childEthers = new ethers.Wallet(childKeyEthers).address.toLowerCase();
ok("derived child address identical ethers vs viem", childViem === childEthers, { viem: childViem, ethers: childEthers });

// 4) a round trip: ethers child signs the childStmt, server verifyAnySig accepts it (EOA path).
const childW = new ethers.Wallet(childKeyEthers);
const cStmt = SRV.childLinkStatement(ethers.getAddress(childW.address), ethers.getAddress(vParent.address), iso);
const childSig = await childW.signMessage(cStmt);
const v = await SRV.verifyAnySig(ethers.getAddress(childW.address), cStmt, childSig, []);
ok("ethers-signed child stmt verifies on server", v.ok && v.via==="eoa", v);

console.log("\n== RESULT:", pass, "passed,", fail, "failed ==");
if (fail) process.exit(1);
