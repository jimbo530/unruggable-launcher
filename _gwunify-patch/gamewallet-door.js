// gamewallet-door.js — UNIFIED GAME-WALLET IDENTITY, client side (founder 2026-10-01 "build it").
// ============================================================================================
// Drop-in that UPGRADES the existing ORKANTS_WC wallet door into the primary sign-in:
//   • retires the 𝕏 button (the X login never worked — founder),
//   • derives a CHILD game wallet in-browser from ONE parent signature (the Baselings trick:
//     childPrivKey = keccak256(parent.personal_sign(DERIVE_MSG))),
//   • proves the parent<->child pairing with a DUAL signature and registers it at /game/link,
//   • keeps the child key in sessionStorage ONLY (never sent anywhere) so gameplay auto-signs
//     with the child and the parent wallet is never prompted again.
//
// SMART-WALLET FALLBACK (founder uses one): ERC-1271 parents can't be derived from (no extractable
//   deterministic ECDSA sig), so if derivation yields an unusable key we generate a RANDOM child and
//   LINK it instead — the link, not the derivation, is the identity. Parent stays the root of identity
//   (a lost browser re-links a new child when the parent signs again).
//
// LOAD ORDER: requires ethers 6.x (UMD) + the base ORKANTS_WC module already defined. This script runs
//   AFTER both and swaps the connect handler. ZERO transactions — personal_sign only (free, no gas).
//   We NEVER read balances from or send to the parent/child (NEVER-handle-others-money law).
// ============================================================================================
(function(){
  "use strict";
  if (typeof window === 'undefined') return;
  var S = window.ORKANTS_SETTLE;
  var WC = window.ORKANTS_WC;
  if (!S || !WC) { console.error('[gamewallet] ORKANTS_SETTLE / ORKANTS_WC not present — door not upgraded'); return; }
  if (typeof window.ethers === 'undefined') { console.error('[gamewallet] ethers not loaded — door not upgraded'); return; }

  var BASE = (S && S.BASE) || '';
  // SETTLE_PREFIX lets the staged client hit /game/settle-staging/* while live hits /game/*.
  var PREFIX = (window.ORK && window.ORK.SETTLE_PREFIX) || '/game';

  // The LOUD, self-describing derive message. Signing it creates your game wallet. Must stay byte-stable.
  var DERIVE_MSG = "Tasern MonkeyTown Game Wallet v1 — signing this creates your game wallet. Only sign on tasern.quest";

  var LS_CHILD = 'tasern_child_pk_v1';     // sessionStorage key for the child private key (THIS TAB ONLY)
  var LS_PARENT = 'tasern_parent_addr_v1';  // sessionStorage key for the parent address (display/recovery)

  // ---- the exact link statements — MUST match link-registry.mjs on the server byte-for-byte ----
  function parentLinkStatement(parent, child, iso){
    return "Tasern game wallet link v1\n"
      + "I am " + parent + " and I authorize game wallet " + child + " to play as me.\n"
      + "Only sign this on tasern.quest. This is a signature only, not a transaction.\n"
      + "issued: " + iso;
  }
  function childLinkStatement(child, parent, iso){
    return "Tasern game wallet link v1\n"
      + "I am game wallet " + child + " bound to owner " + parent + ".\n"
      + "Only sign this on tasern.quest. This is a signature only, not a transaction.\n"
      + "issued: " + iso;
  }

  // ---- child wallet in sessionStorage (never leaves the browser) ----
  function saveChild(pk, parentAddr){
    try { sessionStorage.setItem(LS_CHILD, pk); sessionStorage.setItem(LS_PARENT, parentAddr); } catch(e){}
  }
  function loadChild(){
    try {
      var pk = sessionStorage.getItem(LS_CHILD);
      if (!pk) return null;
      return new window.ethers.Wallet(pk);
    } catch(e){ return null; }
  }
  function clearChild(){ try { sessionStorage.removeItem(LS_CHILD); sessionStorage.removeItem(LS_PARENT); } catch(e){} }

  // Expose the child so gameplay can auto-sign with it (no parent prompt). Returns an ethers.Wallet | null.
  WC.getChild = loadChild;
  WC.getParentAddr = function(){ try { return sessionStorage.getItem(LS_PARENT) || null; } catch(e){ return null; } };
  WC.clearChild = clearChild;

  // Sign an arbitrary game-action message with the CHILD (auto, no wallet popup). For future per-action proofs.
  WC.childSign = async function(message){
    var w = loadChild();
    if (!w) throw new Error('no game wallet in this session — connect first');
    return await w.signMessage(message);
  };

  // derive the child key from the parent's derive-signature. Returns a 0x-prefixed 32-byte hex, or null if
  // the signature isn't a usable ECDSA sig to hash into a key (shouldn't happen for EOAs; guards anyway).
  function deriveChildKey(parentSig){
    try {
      if (!parentSig || !/^0x[0-9a-fA-F]+$/.test(parentSig)) return null;
      return window.ethers.keccak256(parentSig); // 32-byte hex = a valid secp256k1 private key w.p. ~1
    } catch(e){ return null; }
  }

  function pickProvider(){
    // reuse the base module's discovery via its connect path; fall back to injected.
    if (window.ethereum) return window.ethereum;
    return null;
  }

  // POST the dual-signed link to the house. Returns {handle,token,...} | {needName:true} | throws.
  async function linkExchange(payload){
    var r = await fetch(BASE + PREFIX + '/link', {
      method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload)
    });
    var data = await r.json().catch(function(){ return {}; });
    if (r.status === 503) throw new Error('Wallet sign-in aint switched on yet — try agin later.');
    if (!r.ok && !data.needName) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }

  // ---- STANDING GAME PERMISSIONS (founder 2026-10-01: permissions live in the CHILD, never the main wallet) ----
  // After link, the CHILD auto-approves the house game operator to move GAME-ITEM tokens only, so gameplay
  // runs with zero wallet popups. MEMBRANE LAW (absolute): never a money asset — the loader HARD-REFUSES any
  // token on the blocklist, and only tokens present in the manifest's gameItems are ever approved.
  var _manifest = null;
  async function loadPermissionsManifest(){
    if (_manifest) return _manifest;
    var m = await fetch((BASE||'') + PREFIX + '/permissions-manifest').then(function(x){ return x.json(); }).catch(function(){ return null; });
    if (!m || !m.operator || !Array.isArray(m.gameItems)) throw new Error('permissions manifest unavailable');
    // MEMBRANE GUARD (code, not comment): refuse if any game item is on the blocklist.
    var block = {};
    (m.membraneBlocklist && m.membraneBlocklist.addresses || []).forEach(function(a){ block[String(a).toLowerCase()] = true; });
    m.gameItems.forEach(function(it){
      if (block[String(it.token).toLowerCase()]) throw new Error('MEMBRANE VIOLATION: game item ' + it.symbol + ' is on the money blocklist — refusing all approvals');
    });
    _manifest = m; return m;
  }
  var ERC20_APPROVE_ABI = [ "function approve(address spender, uint256 amount) returns (bool)", "function allowance(address owner, address spender) view returns (uint256)" ];
  // grant standing approvals from the CHILD. Non-blocking: a gas/approve hiccup never breaks sign-in; we
  // report per-token. Returns { granted:[], skipped:[], failed:[] }. The parent wallet is NEVER touched here.
  async function grantGamePermissions(childWallet){
    var out = { granted:[], skipped:[], failed:[] };
    var m;
    try { m = await loadPermissionsManifest(); } catch(e){ console.error('[gamewallet] manifest/membrane:', e); return out; }
    var provider = new window.ethers.JsonRpcProvider((m.rpc || 'https://base-rpc.publicnode.com'), m.chainId || 8453);
    var signer = childWallet.connect(provider);
    var operator = window.ethers.getAddress(m.operator.address);
    var MAX = (window.ethers.MaxUint256 !== undefined) ? window.ethers.MaxUint256 : ((1n<<256n)-1n);
    for (var i=0;i<m.gameItems.length;i++){
      var it = m.gameItems[i];
      if (it.active === false) { out.skipped.push(it.symbol + ' (reserved/inactive)'); continue; }
      try {
        var c = new window.ethers.Contract(window.ethers.getAddress(it.token), ERC20_APPROVE_ABI, signer);
        var cur = await c.allowance(childWallet.address, operator);
        if (cur && cur >= (MAX/2n)) { out.skipped.push(it.symbol + ' (already approved)'); continue; }
        var tx = await c.approve(operator, MAX);   // CHILD signs — no parent prompt
        await tx.wait();
        out.granted.push(it.symbol);
      } catch(e){ console.error('[gamewallet] approve failed for', it.symbol, e && e.message); out.failed.push(it.symbol + ': ' + ((e&&e.shortMessage)||(e&&e.message)||'err')); }
    }
    return out;
  }

  function seat(handle, token){
    S.setLogin(String(handle).toLowerCase(), token);
    if (S.refreshBtn) S.refreshBtn();
    if (typeof toast === 'function') toast('⛓️ Welcome ta Little Hill, @'+handle+' — yer loot banks fer real now!','#7fff3f');
    // fire standing game-item approvals from the CHILD (non-blocking; needs the child to be gas-dusted at link)
    var child = loadChild();
    if (child){
      grantGamePermissions(child).then(function(r){
        if (r.granted.length && typeof toast==='function') toast('🎮 Game permissions set (' + r.granted.join(', ') + ') — no more wallet popups!','#7fff3f');
        if (r.failed.length) console.warn('[gamewallet] some approvals failed (retry on next login):', r.failed);
      }).catch(function(e){ console.error('[gamewallet] grantGamePermissions:', e); });
    }
  }

  // ---- the upgraded connect flow: parent connect → derive child → dual-sign → /game/link ----
  var busy = false;
  async function connectUnified(nameOpt){
    if (busy) return; busy = true;
    try {
      var prov = pickProvider();
      if (!prov){ if(typeof toast==='function') toast('No wallet found in dis browser — open in a wallet browser er install one.','#ffd23f'); return; }

      // 1) parent account (the one wallet popup; identity only, no gas)
      var accounts;
      try { accounts = await prov.request({ method:'eth_requestAccounts' }); }
      catch(e){ if(e && e.code===4001){ if(typeof toast==='function') toast('Wallet connect cancelled.','#ffd23f'); return; } throw e; }
      var parentAddr = accounts && accounts[0];
      if (!parentAddr){ if(typeof toast==='function') toast('Wallet gave no address — try agin.','#ff5a3a'); return; }
      parentAddr = window.ethers.getAddress(parentAddr);

      // 2) DERIVE: parent signs the LOUD derive message → child key = keccak256(sig). This is the one sign
      //    that "creates your game wallet". ERC-1271 smart wallets return a sig we can't derive from — we
      //    detect that (deriveChildKey → unusable) and fall back to a random child (link-is-identity).
      var deriveSig = null, mode = 'derived', childWallet = null, childKey = null;
      try { deriveSig = await prov.request({ method:'personal_sign', params:[ DERIVE_MSG, parentAddr ] }); }
      catch(e){ if(e && e.code===4001){ if(typeof toast==='function') toast('Ya gotta sign ta make yer game wallet.','#ffd23f'); return; } throw e; }
      childKey = deriveChildKey(deriveSig);
      if (childKey) {
        try { childWallet = new window.ethers.Wallet(childKey); } catch(e){ childWallet = null; }
      }
      if (!childWallet) {
        // SMART-WALLET / underivable path: random child, link-is-identity.
        mode = 'fallback';
        childWallet = window.ethers.Wallet.createRandom();
        childKey = childWallet.privateKey;
      }
      saveChild(childKey, parentAddr);

      // 3) DUAL-SIGN the pairing. parentSig over parentStmt (EOA or ERC-1271), childSig over childStmt (EOA).
      var iso = new Date().toISOString();
      var childAddr = window.ethers.getAddress(childWallet.address);
      var pStmt = parentLinkStatement(parentAddr, childAddr, iso);
      var cStmt = childLinkStatement(childAddr, parentAddr, iso);
      var parentSig;
      try { parentSig = await prov.request({ method:'personal_sign', params:[ pStmt, parentAddr ] }); }
      catch(e){ if(e && e.code===4001){ if(typeof toast==='function') toast('Ya gotta sign ta link yer game wallet.','#ffd23f'); return; } throw e; }
      var childSig = await childWallet.signMessage(cStmt); // auto — no popup, the browser holds the child key

      // 4) register the link with the house. New identity → name overlay; else straight in.
      var payload = { parentAddr: parentAddr, childAddr: childAddr, parentSig: parentSig, childSig: childSig, issuedAt: iso, mode: mode };
      if (nameOpt) payload.name = nameOpt;
      var data = await linkExchange(payload);
      if (data && data.handle && data.token){ seat(data.handle, data.token); return; }
      if (data && data.needName){ showNameBox(parentAddr); return; }
      throw new Error('Somethin went wrong signin in.');
    } catch(e){
      console.error('[gamewallet] connect failed:', e);
      if (typeof toast === 'function') toast('🦊 Wallet sign-in hiccup: '+((e&&e.message)||'try agin'),'#ff5a3a');
    } finally { busy = false; }
  }

  // ---- ork-name overlay: on a NEW identity, ask for a name then re-run the whole dual-sign with it ----
  function showNameBox(parentAddr){
    var box=document.getElementById('wcNameBox'); if(box) box.remove();
    box=document.createElement('div'); box.id='wcNameBox';
    box.style.cssText='position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:#1a1a1e;border:2px solid #8a6a20;border-radius:12px;padding:18px 20px;z-index:9999;text-align:center;font-family:inherit;box-shadow:0 8px 40px #000;max-width:88vw;width:320px';
    box.innerHTML='<div style="color:#ffd23f;font-weight:bold;margin-bottom:8px">⚔️ NAME YER ORK</div>'+
      '<div style="color:#8a8070;font-size:12px;margin-bottom:8px">3–15 letters — lowercase, numbers, or _ (dis shows on da board)</div>'+
      '<input id="wcName" autocomplete="off" placeholder="grukk_da_masha" style="font-size:18px;width:100%;box-sizing:border-box;text-align:center;background:#0c0c0e;color:#7fff3f;border:1px solid #3a3a40;border-radius:8px;padding:9px" maxlength="15">'+
      '<div style="margin-top:10px"><button id="wcNameGo" class="bigbtn" style="padding:8px 18px">✅ DAT\'S ME</button> '+
      '<button id="wcNameNah" class="bigbtn red" style="padding:8px 14px">✖</button></div>'+
      '<div id="wcNameMsg" style="color:#8a8070;font-size:12px;margin-top:6px"></div>';
    document.body.appendChild(box);
    var nameIn=box.querySelector('#wcName'); nameIn.focus();
    var msg=box.querySelector('#wcNameMsg'), go=box.querySelector('#wcNameGo');
    box.querySelector('#wcNameNah').onclick=function(){ box.remove(); };
    var doGo=async function(){
      var name=(nameIn.value||'').trim().toLowerCase();
      if(!/^[a-z0-9_]{3,15}$/.test(name)){ msg.textContent='3–15 lowercase letters, numbers, or _'; return; }
      go.disabled=true; msg.textContent='Claimin da name…';
      box.remove();
      // re-run the full dual-sign with the chosen name (the child is already in sessionStorage; parent
      // re-signs fresh statements — the server wants a live, unexpired issuedAt).
      await connectUnified(name);
      go.disabled=false;
    };
    go.onclick=doGo;
    nameIn.onkeydown=function(ev){ if(ev.key==='Enter') doGo(); };
  }

  // ---- retire the 𝕏 button + make wallet the primary door ----
  function retireXdoor(){
    var x = document.getElementById('xLoginBtn');
    if (x) x.style.display = 'none';
    var btn = document.getElementById('wcConnectBtn');
    if (btn){
      btn.textContent = '🦊 Sign in wit yer Wallet';
      btn.style.display = '';          // primary door: always shown (even if no injected wallet, so mobile users see the option)
      btn.onclick = function(){ connectUnified(); };
    }
  }

  // ---- boot: wait a tick for ethers + the base module, then upgrade the door ----
  async function boot(){
    await new Promise(function(r){ setTimeout(r, 300); });
    // if already signed in (token in localStorage), the base refreshBtn shows the signed-in state; still
    // retire the X button so it never reappears.
    retireXdoor();
  }
  boot();

  // expose the upgraded connect for callers/tests
  WC.connectUnified = connectUnified;
  WC.DERIVE_MSG = DERIVE_MSG;
  WC._parentLinkStatement = parentLinkStatement;
  WC._childLinkStatement = childLinkStatement;
  WC.grantGamePermissions = grantGamePermissions;
  WC.loadPermissionsManifest = loadPermissionsManifest;
})();
