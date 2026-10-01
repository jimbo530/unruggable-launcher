// test-client-runtime.mjs — runs the ACTUAL gamewallet-door.js in a headless DOM-free shim against the
// LIVE staging service (:3094 via localhost). Proves the client module: connect -> derive child ->
// dual-sign -> POST /game/link -> seat with a working token. No browser, no puppeteer (estate law).
import fs from "node:fs";
import { ethers } from "/root/baseling-api/node_modules/ethers/lib.esm/index.js";

const BASE_URL = "http://127.0.0.1:3094";
let pass=0, fail=0;
function ok(n,c,x){ if(c){pass++;console.log("  PASS",n);} else {fail++;console.error("  FAIL",n,x!==undefined?JSON.stringify(x):"");} }

// ---- a fake EIP-1193 provider backed by a real EOA (the "parent wallet" the user connects) ----
const parent = ethers.Wallet.createRandom();
const fakeProvider = {
  async request({ method, params }){
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [parent.address];
    if (method === "personal_sign"){
      // params = [message, address]; sign with the parent EOA (what a real wallet does)
      const [message] = params;
      return await parent.signMessage(message);
    }
    throw new Error("unexpected rpc " + method);
  }
};

// ---- DOM / window shims the module touches ----
const buttons = {};
function fakeEl(id){ return buttons[id] || (buttons[id] = { id, style:{}, textContent:"", onclick:null, remove(){}, querySelector(){ return fakeEl(id+"-child"); }, querySelectorAll(){ return []; }, focus(){}, appendChild(){}, set innerHTML(v){}, get innerHTML(){ return ""; } }); }
let seatedHandle=null, seatedToken=null, lastToast=null;
const sessionBag = {};
const localBag = {};
const win = {
  ethers,
  ORK: { SETTLE_PREFIX: "/game" },               // door builds BASE+PREFIX+'/link'
  ORKANTS_SETTLE_BASE: "",                        // we set BASE directly below via the module's S.BASE
  addEventListener(){}, dispatchEvent(){},
  ethereum: fakeProvider,
  setTimeout: (fn,ms)=>setTimeout(fn,ms),
};
// the base modules the door depends on:
win.ORKANTS_SETTLE = {
  BASE: BASE_URL,                                 // point base-module calls straight at :3094 (no nginx here)
  setLogin(handle, token){ seatedHandle=handle; seatedToken=token; localBag.orkants_x_handle=handle; localBag.orkants_x_token=token; },
  refreshBtn(){},
  getToken(){ return localBag.orkants_x_token||""; },
};
win.ORKANTS_WC = { }; // the door extends this
const doc = {
  getElementById: (id)=> (id==="xLoginBtn"||id==="wcConnectBtn"||id==="wcNameBox") ? fakeEl(id) : null,
  createElement: ()=> fakeEl("tmp"),
  body: { appendChild(){} },
};
const sessionStorage = { getItem:k=>sessionBag[k]??null, setItem:(k,v)=>{sessionBag[k]=String(v);}, removeItem:k=>{delete sessionBag[k];} };
global.sessionStorage = sessionStorage;
global.fetch = fetch;
function toast(msg,color){ lastToast = msg; }

// ---- but the door reads window.ethers / window.ORKANTS_* via the closure arg `window`; also uses bare
//      `sessionStorage`, `toast`, `fetch`, `document`, `setTimeout`, `Promise`, `console`. Build a function. ----
const src = fs.readFileSync(new URL("./gamewallet-door.js", import.meta.url), "utf8");
const run = new Function("window","document","sessionStorage","toast","fetch","setTimeout","console","ethers", src + "\nreturn window.ORKANTS_WC;");
win.ethereum = fakeProvider;
const WC = run(win, doc, sessionStorage, toast, fetch, setTimeout, console, ethers);

console.log("== A. module upgraded the door (exposes connectUnified + getChild) ==");
ok("connectUnified exposed", typeof WC.connectUnified === "function");
ok("getChild exposed", typeof WC.getChild === "function");
ok("DERIVE_MSG exposed", typeof WC.DERIVE_MSG === "string" && WC.DERIVE_MSG.indexOf("Game Wallet v1") !== -1);

console.log("== B. full connect: derive child -> dual-sign -> /game/link -> needName ==");
await WC.connectUnified();            // new identity -> server replies needName; module opens name box (stubbed)
// after the first connect, the child must be derived + stored in sessionStorage
const childW = WC.getChild();
ok("child wallet derived + stored in session", !!childW && /^0x[0-9a-fA-F]{40}$/.test(childW.address), childW&&childW.address);
// the derived child must equal keccak256(parent.sign(DERIVE_MSG)) (determinism vs the parent)
const expectChildKey = ethers.keccak256(await parent.signMessage(WC.DERIVE_MSG));
ok("stored child == deterministic derivation", childW && new ethers.Wallet(expectChildKey).address === childW.address);

console.log("== C. connect WITH a name mints a seatable token ==");
const name = "orkrt" + Math.floor(Math.random()*1e6);
await WC.connectUnified(name);
ok("seated with a handle", seatedHandle === name.toLowerCase(), { seatedHandle });
const decoded = Buffer.from(seatedToken, "base64url").toString("utf8");
ok("seated with a token (decodes to handle|child:addr|exp|sig)", !!seatedToken && decoded.split("|").length>=3 && decoded.indexOf("child:0x")!==-1, { decoded });

console.log("== D. the seated token verifies at /game/verify ==");
const vr = await fetch(BASE_URL + "/game/verify", { method:"POST", headers:{'content-type':'application/json'}, body: JSON.stringify({ token: seatedToken }) }).then(r=>r.json());
ok("token verifies, same handle", vr.ok===true && vr.handle===name.toLowerCase(), vr);

console.log("== E. childSign auto-signs with the child (no parent prompt) ==");
const sig = await WC.childSign("hello from the game");
const rec = ethers.verifyMessage("hello from the game", sig);
ok("childSign recovers to the child address", rec === childW.address, { rec, child: childW.address });

console.log("\n== RESULT:", pass, "passed,", fail, "failed ==");
if (fail) process.exit(1);
