// tasern-identity.js — SHARED game-wallet identity seam for BOTH games (ORKants + Little Hill).
// ============================================================================================
// One parent wallet -> one deterministic CHILD game wallet, identical across every Tasern game.
// Drop this into any client that already has ethers 6.x; it gives you:
//   • TasernIdentity.deriveChild(provider, parentAddr)  -> { child(ethers.Wallet), mode, parentSig }
//   • TasernIdentity.link(base, prefix, provider, parentAddr, child, mode, name?) -> server link result
//   • TasernIdentity.getChild() / clearChild()          -> sessionStorage-only child (never sent anywhere)
//
// The child key = keccak256( parent.personal_sign(DERIVE_MSG) ) — the Baselings trick. Because DERIVE_MSG
// is byte-stable and shared, ORKants and Little Hill derive the SAME child for the same parent, so the two
// games share one identity. Smart-wallet parents (ERC-1271) can't be derived from → fallback = random child
// linked via the dual-signature registry (the link, not the derivation, is the identity).
//
// ZERO transactions. personal_sign only (free). The child key lives ONLY in sessionStorage — never POSTed,
// never logged. We never read balances from / send to the parent or child (NEVER-handle-others-money law).
// ============================================================================================
(function(root){
  "use strict";
  if (typeof root.ethers === "undefined") { console.error("[tasern-identity] ethers not loaded"); return; }
  var E = root.ethers;

  var DERIVE_MSG = "Tasern MonkeyTown Game Wallet v1 — signing this creates your game wallet. Only sign on tasern.quest";
  var LS_CHILD = "tasern_child_pk_v1", LS_PARENT = "tasern_parent_addr_v1";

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

  function saveChild(pk, parentAddr){ try { sessionStorage.setItem(LS_CHILD, pk); sessionStorage.setItem(LS_PARENT, parentAddr); } catch(e){} }
  function getChild(){ try { var pk = sessionStorage.getItem(LS_CHILD); return pk ? new E.Wallet(pk) : null; } catch(e){ return null; } }
  function clearChild(){ try { sessionStorage.removeItem(LS_CHILD); sessionStorage.removeItem(LS_PARENT); } catch(e){} }

  // derive (or fall back to) the child for a connected parent. `provider` is an EIP-1193 object.
  async function deriveChild(provider, parentAddr){
    parentAddr = E.getAddress(parentAddr);
    var parentSig = await provider.request({ method:"personal_sign", params:[ DERIVE_MSG, parentAddr ] });
    var mode = "derived", child = null;
    try { if (parentSig && /^0x[0-9a-fA-F]+$/.test(parentSig)) child = new E.Wallet(E.keccak256(parentSig)); } catch(e){ child = null; }
    if (!child){ mode = "fallback"; child = E.Wallet.createRandom(); }
    saveChild(child.privateKey, parentAddr);
    return { child: child, mode: mode, parentSig: parentSig };
  }

  // dual-sign + POST to <base><prefix>/link. Returns the server JSON ({handle,token}|{needName}|{error}).
  async function link(base, prefix, provider, parentAddr, child, mode, name){
    parentAddr = E.getAddress(parentAddr);
    var childAddr = E.getAddress(child.address);
    var iso = new Date().toISOString();
    var parentSig = await provider.request({ method:"personal_sign", params:[ parentLinkStatement(parentAddr, childAddr, iso), parentAddr ] });
    var childSig  = await child.signMessage(childLinkStatement(childAddr, parentAddr, iso)); // auto — browser holds child key
    var payload = { parentAddr:parentAddr, childAddr:childAddr, parentSig:parentSig, childSig:childSig, issuedAt:iso, mode:mode };
    if (name) payload.name = name;
    var r = await fetch((base||"") + (prefix||"/game") + "/link", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(payload) });
    return await r.json().catch(function(){ return {}; });
  }

  root.TasernIdentity = {
    DERIVE_MSG: DERIVE_MSG,
    deriveChild: deriveChild,
    link: link,
    getChild: getChild,
    clearChild: clearChild,
    parentLinkStatement: parentLinkStatement,
    childLinkStatement: childLinkStatement,
  };
})(typeof window !== "undefined" ? window : this);
