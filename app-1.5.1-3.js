  function fileRef(f){ return f ? { name: String(f.name || ""), size: +f.size || 0, type: String(f.type || "") } : null; }
  function pad2(n){ return (n < 10 ? "0" : "") + n; }
  function fmtTime(ms){
    var d = new Date(ms), now = new Date();
    var hm = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return "today " + hm;
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear() + ", " + hm;
  }
  function stampName(){ var d = new Date(); return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + pad2(d.getMinutes()); }
  function hashStr(t){ var h = 2166136261; for (var i = 0; i < t.length; i++){ h ^= t.charCodeAt(i); h = (h * 16777619) >>> 0; } return h.toString(36) + "." + t.length; }

  // The recipe's text, with its photos and videos only referred to by name/size/type.
  function textOf(r){
    var t = { k: r._key, title: r.title, name: r.name || "", handle: r.handle || "", email: r.email || "",
      description: r.description || "", tags: r.tags || "", prepTime: r.prepTime || "", cookTime: r.cookTime || "", servings: r.servings || "",
      ingredients: (r.ingredients || []).map(function(it){ return { qty: it.qty, unit: it.unit, name: it.name }; }),
      steps: (r.steps || []).slice(), savedAt: r.savedAt || 0,
      cover: fileRef(r.coverImageFile), video: fileRef(r.videoFile), extra: (r.extraFiles || []).map(fileRef) };
    if (r.from) t.from = r.from;
    if (r.mediaMissing && r.mediaMissing.length) t.mediaMissing = r.mediaMissing;
    return t;
  }
  function textFp(r){
    return JSON.stringify([String(r.title || ""), String(r.description || ""), String(r.tags || ""), String(r.prepTime || ""), String(r.cookTime || ""), String(r.servings || ""),
      (Array.isArray(r.ingredients) ? r.ingredients : []).map(function(it){ return it ? [String(it.qty == null ? "" : it.qty), String(it.unit || ""), String(it.name || "")] : []; }),
      (Array.isArray(r.steps) ? r.steps : []).map(String)]);
  }
  function fpHash(r){ return hashStr(textFp(r)); }
  function sameRef(a, f){ return !!a && !!f && String(a.name || "") === String(f.name || "") && (+a.size || 0) === (+f.size || 0); }
  var ROLE_LABEL = { cover: "cover photo", video: "video", extra: "extra file" };
  function mediaMissingText(list){
    return list.map(function(m){ return (ROLE_LABEL[m.role] || "file") + (m.name ? " “" + m.name + "”" : "") + (m.size ? " (" + humanSize(m.size) + ")" : ""); }).join(", ");
  }
  // Rebuilds a recipe from its text. src: a recipe whose photos/videos are kept (else none). Media the text
  // mentions but that isn't there is listed in mediaMissing ("please re-add from your Photos").
  function recipeFromText(t, src){
    t = (t && typeof t === "object") ? t : {};
    var r = fixStoredRecipe({ title: t.title, name: t.name, handle: t.handle, description: t.description, tags: Array.isArray(t.tags) ? t.tags.join(", ") : t.tags,
      prepTime: normalizeTime(t.prepTime), cookTime: normalizeTime(t.cookTime), servings: t.servings == null ? "" : t.servings,
      ingredients: t.ingredients, steps: t.steps,
      coverImageFile: src ? src.coverImageFile : null, videoFile: src ? src.videoFile : null, extraFiles: src ? (src.extraFiles || []).slice() : [] });
    r.email = String(t.email || "");
    var miss = [];
    function want(role, ref, have){
      if (!ref || typeof ref !== "object" || sameRef(ref, have)) return;
      miss.push({ role: role, name: String(ref.name || ""), size: +ref.size || 0, type: String(ref.type || "") });
    }
    want("cover", t.cover, r.coverImageFile); want("video", t.video, r.videoFile);
    (Array.isArray(t.extra) ? t.extra : []).forEach(function(ref, j){ want("extra", ref, r.extraFiles[j]); });
    (Array.isArray(t.mediaMissing) ? t.mediaMissing : []).forEach(function(m){
      if (!m || typeof m !== "object") return;
      if ((m.role === "cover" && r.coverImageFile) || (m.role === "video" && r.videoFile)) return;
      var dup = miss.some(function(x){ return x.role === m.role && x.name === String(m.name || "") && x.size === (+m.size || 0); });
      if (!dup) miss.push({ role: ROLE_LABEL[m.role] ? m.role : "extra", name: String(m.name || ""), size: +m.size || 0, type: String(m.type || "") });
    });
    if (miss.length) r.mediaMissing = miss;
    r.savedAt = Date.now();
    return r;
  }
  function importTextRecipe(raw){
    var r = recipeFromText(raw, null);
    if (el.f_name.value.trim()){ r.name = el.f_name.value.trim(); r.handle = el.f_handle.value.trim(); r.email = el.f_email.value.trim(); }
    return r;
  }
  function importTextTrash(list){
    var have = {}, out = [];
    savedRecipes.forEach(function(r){ have[textFp(r)] = true; });
    trashList.forEach(function(t){ have[textFp(t.r)] = true; });
    (Array.isArray(list) ? list : []).forEach(function(raw){
      if (!raw || typeof raw !== "object") return;
      var r = importTextRecipe(raw), fp = textFp(r);
      if (have[fp]) return;
      have[fp] = true; r._key = "R:" + newId();
      trashList.push({ k: r._key, removedAt: +raw.removedAt || Date.now(), title: r.title, r: r });
      out.push(r);
    });
    return out;
  }
  // A recipe edited while it still lacked re-added media keeps the reminder for what is still missing.
  function carryMediaMissing(old, rec){
    if (!old || !old.mediaMissing) return;
    var addedExtras = (rec.extraFiles || []).length > (old.extraFiles || []).length;
    var left = old.mediaMissing.filter(function(m){
      if (m.role === "cover") return !rec.coverImageFile;
      if (m.role === "video") return !rec.videoFile;
      return !addedExtras;
    });
    if (left.length) rec.mediaMissing = left;
  }

  // ----- history of each recipe (text) -----
  function cleanHist(list){
    return list.filter(function(h){ return h && typeof h === "object" && h.rec && typeof h.rec === "object"; })
      .map(function(h){ return { at: +h.at || 0, rec: h.rec }; }).slice(0, HIST_MAX);
  }
  // old: the version being replaced (stored under oldKey); rec: the new version, stored under k.
  function addHistory(k, old, rec, oldKey){
    var list = (histories[oldKey] || []).slice();
    if (textFp(old) !== textFp(rec)) list.unshift({ at: Date.now(), rec: textOf(old) });
    if (!list.length) return;
    histories[k] = list.slice(0, HIST_MAX);
    if (oldKey !== k) delete histories[oldKey];
    histDirty[k] = true;
  }
  function restoreVersion(k, h){
    if (saving) return;
    var at = findIndex(k); if (at === -1) return;
    var cur = savedRecipes[at];
    var r = recipeFromText(h.rec, cur);
    delete r.mediaMissing;                       // the photos and videos stay as they are now
    if (cur.mediaMissing) r.mediaMissing = cur.mediaMissing;
    r._key = k.indexOf("R:") === 0 ? k : "R:" + newId();
    if (r._key !== k) r.from = k;
    addHistory(r._key, cur, r, k);              // the current text goes into the history too
    savedRecipes[at] = r;
    if (editingKey === k) editingKey = r._key;
    renderSaved(); mirrorNow();
    setHistMsg("Restored the version of “" + r.title + "” from " + fmtTime(h.at) + ". The text it replaced is kept in its history.");
    commitRecipes([r]);
  }

  // ----- trash -----
  function trashEntry(k){ for (var i = 0; i < trashList.length; i++) if (trashList[i].k === k) return trashList[i]; return null; }
  function trashRecipe(r){
    if (!r) return null;
    var t = { k: r._key, removedAt: Date.now(), title: r.title, r: r };
    trashList.unshift(t);
    return t;
  }
  function trashRefs(include){
    return trashList.filter(function(t){ return t.k.indexOf("L:") === 0 || storedKeys[t.k] || t.k === include; })
      .map(function(t){ return { k: t.k, removedAt: t.removedAt, title: t.title }; }).concat(trashUnreadable);
  }
  function restoreFromTrash(t){
    if (saving) return;
    var i = trashList.indexOf(t); if (i === -1) return;
    trashList.splice(i, 1);
    savedRecipes.push(t.r);
    renderSaved(); mirrorNow();
    if (el.savedMsg._entry === t) el.savedMsg.hidden = true;
    setHistMsg("“" + t.r.title + "” is back in Saved recipes (at the end of the list).");
    // A stored record only needs "order" rewritten; one that was never stored is written now.
    commitRecipes(t.k.indexOf("L:") === 0 || storedKeys[t.k] ? [] : [t.r]);
  }
  function emptyTrash(){
    if (!trashList.length) return;
    trashList.forEach(function(t){
      tombstones.push(t.k);
      if (t.k.indexOf("R:") === 0){ pendingDels["rec:" + t.k.slice(2)] = true; if (!histBlocked[t.k]) pendingDels["hist:" + t.k.slice(2)] = true; }
      delete pendingRecs[t.k]; delete histories[t.k]; delete histDirty[t.k];
    });
    var n = trashList.length;
    trashList = [];
    lsSet("gone", JSON.stringify(tombstones.slice(-500)));
    el.savedMsg.hidden = true;
    renderSaved(); mirrorNow();
    setHistMsg(plural(n, "recipe") + " deleted for good.");
    commitRecipes();
  }
  function showRemoved(t){
    if (!t) return;
    el.savedMsgText.textContent = "Moved “" + t.title + "” to History & trash (with its photo and video).";
    el.savedMsg._entry = t; el.savedMsg.hidden = false;
  }
  el.undoRemoveBtn.addEventListener("click", function(){ var t = el.savedMsg._entry; el.savedMsg.hidden = true; if (t) restoreFromTrash(t); });
  var histMsgEl = null;
  function setHistMsg(text){
    if (!histMsgEl){ histMsgEl = document.createElement("p"); histMsgEl.className = "formMsg ok"; el.historyCard.appendChild(histMsgEl); }
    histMsgEl.textContent = text; histMsgEl.hidden = false;
  }
  function mediaSummary(r){
    return [r.coverImageFile ? "cover ✓" : "no cover", r.videoFile ? "video ✓" : "no video"].join(", ");
  }
  var openHist = {};
  function renderHistory(){
    el.trashList.innerHTML = "";
    trashList.forEach(function(t){
      var item = document.createElement("div"); item.className = "trashItem";
      var info = document.createElement("div");
      var h4 = document.createElement("h4"); h4.textContent = t.title;
      var meta = document.createElement("div"); meta.className = "meta";
      meta.textContent = "Removed " + (t.removedAt ? fmtTime(t.removedAt) : "earlier") + " · " + plural((t.r.ingredients || []).length, "ingredient") + " · " + mediaSummary(t.r)
        + (t.k.indexOf("R:") === 0 && !storedKeys[t.k] && !pendingRecs[t.k] ? " · only in the text copy" : "");
      info.appendChild(h4); info.appendChild(meta); item.appendChild(info);
      var btn = document.createElement("button"); btn.type = "button"; btn.className = "btn-ghost"; btn.textContent = "Restore";
      btn.addEventListener("click", function(){ restoreFromTrash(t); });
      var actions = document.createElement("div"); actions.className = "actions"; actions.appendChild(btn); item.appendChild(actions);
      el.trashList.appendChild(item);
    });
    el.trashEmpty.hidden = trashList.length > 0;
    el.emptyTrashBtn.hidden = trashList.length === 0;
    if (!trashList.length) disarm(el.emptyTrashBtn);
    el.versionList.innerHTML = "";
    var any = false;
    savedRecipes.forEach(function(r){
      var list = histories[r._key];
      if (!list || !list.length) return;
      any = true;
      var group = document.createElement("details"); group.className = "histGroup";
      if (openHist[r._key]) group.open = true;
      group.addEventListener("toggle", function(){ openHist[r._key] = group.open; });
      var sum = document.createElement("summary"); sum.textContent = r.title + " · " + plural(list.length, "earlier version");
      group.appendChild(sum);
      list.forEach(function(h){
        var row = document.createElement("div"); row.className = "histRow";
        var span = document.createElement("span");
        var v = h.rec || {};
        span.textContent = fmtTime(h.at) + " · “" + String(v.title || "") + "” · " + plural((v.ingredients || []).length, "ingredient") + ", " + plural((v.steps || []).length, "step");
        var b = document.createElement("button"); b.type = "button"; b.className = "btn-ghost"; b.textContent = "Restore this version";
        b.addEventListener("click", function(){ restoreVersion(r._key, h); });
        row.appendChild(span); row.appendChild(b); group.appendChild(row);
      });
      el.versionList.appendChild(group);
    });
    el.versionsEmpty.hidden = any;
  }
  el.emptyTrashBtn.addEventListener("click", function(){
    var b = el.emptyTrashBtn;
    if (saving || !trashList.length) return;
    if (!b._armed){
      b._armed = true; b._label = "Empty trash";
      b.textContent = "Delete " + plural(trashList.length, "recipe") + " for good? Tap again";
      b._timer = setTimeout(function(){ disarm(b); }, 3000);
      return;
    }
    disarm(b); emptyTrash();
  });

  // ----- draft history ("Restore previous draft") -----
  function draftHasText(d){
    return !!d && typeof d === "object" && !!(String(d.title || "").trim() || String(d.method || "").trim() || String(d.description || "").trim() || String(d.bulk || "").trim()
      || (Array.isArray(d.items) && d.items.some(function(it){ return it && String(it.name || "").trim(); })));
  }
  function draftLen(d){
    if (!d) return 0;
    var n = String(d.title || "").length + String(d.method || "").length + String(d.description || "").length + String(d.bulk || "").length;
    (d.items || []).forEach(function(it){ n += String((it && it.name) || "").length; });
    return n;
  }
  function draftSig(d){ var c = {}; for (var k in d) if (Object.prototype.hasOwnProperty.call(d, k) && k !== "editingIndex") c[k] = d[k]; return JSON.stringify(c); }
  function draftWithRefs(d){
    d.cover = fileRef(currentCoverFile); d.video = fileRef(currentVideoFile); d.extra = currentExtraFiles.map(fileRef);
    return d;
  }
  function pushDraftHist(d, media){
    if (!draftHasText(d) && !(media && (media.cover || media.video || (media.extra && media.extra.length)))) return;
    if (draftHist[0] && draftSig(draftHist[0].d) === draftSig(d)) return;
    var at = Math.max(Date.now(), draftHist[0] ? draftHist[0].at + 1 : 0);
    draftHist.unshift({ at: at, d: d });
    if (media) draftHistMedia[at] = media;
    draftHist = draftHist.slice(0, DRAFT_HIST_MAX);
    saveDraftHist(); renderDraftBtn();
  }
  function rememberDraft(){
    if (!formDirty()) return;   // a clean form shows a saved recipe (or nothing): no work to lose
    pushDraftHist(draftWithRefs(draftText()), { cover: currentCoverFile, video: currentVideoFile, extra: currentExtraFiles.slice() });
  }
  function watchDraftLoss(d){
    var base = draftBaseline, n = draftLen(d), b = draftLen(base);
    if (base && b >= 30 && n < b / 2) pushDraftHist(base, { cover: currentCoverFile, video: currentVideoFile, extra: currentExtraFiles.slice() });
    draftBaseline = draftWithRefs(JSON.parse(JSON.stringify(d)));
  }
  function saveDraftHist(){
    var keep = {};
    draftHist.forEach(function(e){ keep[e.at] = true; });
    Object.keys(draftHistMedia).forEach(function(a){ if (!keep[a]) delete draftHistMedia[a]; });
    if (!lsSet("drafts", JSON.stringify(draftHist))) noteMirrorProblem();
    if (ready && draftWritable) kvSet("draftHist", draftHist);
  }
  function mergeDraftHist(a, b){
    var all = [], seen = {};
    [a, b].forEach(function(list){
      (Array.isArray(list) ? list : []).forEach(function(e){
        if (!e || typeof e !== "object" || !e.d || typeof e.d !== "object" || seen[e.at]) return;
        seen[e.at] = true; all.push({ at: +e.at || 0, d: e.d });
      });
    });
    all.sort(function(x, y){ return y.at - x.at; });
    return all.slice(0, DRAFT_HIST_MAX);
  }
  function renderDraftBtn(){
    el.restoreDraftBtn.hidden = !draftHist.length;
    el.restoreDraftBtn.title = draftHist.length ? "“" + (String(draftHist[0].d.title || "").trim() || "untitled") + "”, " + fmtTime(draftHist[0].at) : "";
  }
  el.restoreDraftBtn.addEventListener("click", function(){
    if (saving || !draftHist.length) return;
    var e = draftHist.shift(), media = draftHistMedia[e.at] || null;
    delete draftHistMedia[e.at];
    rememberDraft();   // what the form holds now can be brought back the same way
    fillDraft(e.d, media);
    mediaDirty = true; cleanState = ""; persistDraft();
    saveDraftHist(); renderDraftBtn();
    var refs = [e.d.cover, e.d.video].concat(e.d.extra || []).filter(Boolean);
    showFormMsg("Previous draft restored" + (e.d.title ? " (“" + e.d.title + "”)" : "") + "." + (!media && refs.length ? " Choose its photo/video again: " + refs.map(function(f){ return f.name; }).join(", ") + "." : "") + " Tap Save recipe to keep it.", "ok");
  });

  // ----- text copy in localStorage (written synchronously after every change) -----
  function mirrorSnapshot(full){
    var s = { format: "recipe-intake-mirror", version: 1, at: Date.now(), count: savedRecipes.length,
      details: { name: el.f_name.value, handle: el.f_handle.value, email: el.f_email.value },
      recipes: savedRecipes.map(textOf) };
    if (full){
      s.trash = trashList.map(function(t){ var x = textOf(t.r); x.removedAt = t.removedAt; return x; });
      s.hist = {};
      Object.keys(histories).forEach(function(k){ if (histories[k] && histories[k].length && (findIndex(k) !== -1 || trashEntry(k))) s.hist[k] = histories[k].slice(0, 3); });
    }
    return s;
  }
  function noteMirrorProblem(){ mirrorProblem = "full"; renderBackupInfo(); }
  function mirrorNow(){
    if (!mirrorReady || mirrorFrozen) return false;
    var snap = mirrorSnapshot(true), recSig = JSON.stringify(snap.recipes), i;
    // Keep a few older copies, rotated only when the recipes themselves changed (not on every keystroke in Your details).
    if (lastMirrorRecSig !== null && recSig !== lastMirrorRecSig){
      for (i = MIRROR_SLOTS; i >= 1; i--){
        var older = lsGet(i === 1 ? "mirror" : "mirror." + (i - 1));
        if (older == null) continue;
        if (!lsSet("mirror." + i, older)){ for (var j = i; j <= MIRROR_SLOTS; j++) lsDel("mirror." + j); }
      }
    }
    var text = JSON.stringify(snap), ok = lsSet("mirror", text);
    if (!ok){
      // Full: drop our own older copies first, then leave out the trash and history.
      for (i = 1; i <= MIRROR_SLOTS; i++) lsDel("mirror." + i);
      ok = lsSet("mirror", text) || lsSet("mirror", JSON.stringify(mirrorSnapshot(false)));
    }
    if (ok){ lastMirrorRecSig = recSig; lsSet("count", String(savedRecipes.length)); mirrorProblem = ""; }
    else mirrorProblem = "full";
    renderBackupInfo();
    return ok;
  }
  function mirrorDraft(d){
    if (!mirrorReady || mirrorFrozen) return;
    d = draftWithRefs(d ? JSON.parse(JSON.stringify(d)) : draftText());
    if (!lsSet("mirror-draft", JSON.stringify({ at: Date.now(), d: d }))) noteMirrorProblem();
  }
  // The stored list couldn't be read: keep the last good copy aside so this visit can't replace it.
  function keepGoodMirror(){
    if (lsGet("rescue") != null) return;
    var cur = lsGet("mirror");
    if (cur != null && !lsSet("rescue", cur)) mirrorFrozen = true;
  }
  function mergeGone(a, b){
    var out = [], seen = {};
    [a, b].forEach(function(l){ (Array.isArray(l) ? l : []).forEach(function(k){ if (typeof k === "string" && !seen[k]){ seen[k] = true; out.push(k); } }); });
    return out.slice(-500);
  }
  function newerBackupInfo(a, b){
    var ok = function(x){ return x && typeof x === "object" && +x.at > 0; };
    if (!ok(a)) return ok(b) ? b : null;
    if (!ok(b)) return a;
    return +a.at >= +b.at ? a : b;
  }

  // ----- integrity check on load -----
  function snapshotOk(s){ return !!s && typeof s === "object" && s.format === "recipe-intake-mirror" && Array.isArray(s.recipes); }
  function checkIntegrity(storedCount, idbDraft){
    var latest = lsJson("mirror"), rescue = lsJson("rescue");
    if (latest && latest.recipes) lastMirrorRecSig = JSON.stringify(latest.recipes);
    var plan = { missing: [], changed: [], countGap: 0 };
    var haveKey = {}, haveFp = {}, gone = {}, seenM = {}, seenFp = {}, autoTrash = [];
    savedRecipes.forEach(function(r){ haveKey[r._key] = r; haveFp[textFp(r)] = true; });
    trashList.forEach(function(t){ haveKey[t.k] = t.r; haveFp[textFp(t.r)] = true; });
    unreadableRefs.concat(trashUnreadable).forEach(function(u){ haveKey[u.k] = true; });
    tombstones.forEach(function(k){ gone[k] = true; });
    var snaps = [latest, rescue].filter(snapshotOk);
    snaps.forEach(function(s){
      s.recipes.forEach(function(m, idx){
        if (!m || typeof m !== "object" || typeof m.k !== "string" || seenM[m.k] || gone[m.k]) return;
        seenM[m.k] = true;
        var fp = textFp(m), cur = haveKey[m.k] || (typeof m.from === "string" ? haveKey[m.from] : null);
        if (cur === true) return;             // referenced but unreadable right now: already reported
        if (cur){
          // Same recipe, but the copy is newer than what IndexedDB has (the last save never reached it).
          // A stored R: record without savedAt was rewritten by an older copy of the page after this copy was made:
          // that one is newer, so it is not reported. (L: recipes never change; their edits become R: records.)
          var curDated = typeof cur.savedAt === "number" || String(cur._key).indexOf("L:") === 0;
          if (curDated && textFp(cur) !== fp && (+m.savedAt || 0) > (+cur.savedAt || 0) && savedRecipes.indexOf(cur) !== -1 && !haveFp[fp] && !seenFp[fp]){
            seenFp[fp] = true; plan.changed.push({ m: m, k: cur._key, hist: s.hist && s.hist[m.k] });
          }
          return;
        }
        if (haveFp[fp] || seenFp[fp]) return;  // the same text is here (under another key)
        seenFp[fp] = true;
        // Where it was in the list: the recipe before it (a kept-aside copy remembers that explicitly).
        var prevM = idx > 0 ? s.recipes[idx - 1] : null, after = prevM && typeof prevM.k === "string" ? prevM.k : null;
        if (s.after && typeof s.after === "object" && Object.prototype.hasOwnProperty.call(s.after, m.k)) after = typeof s.after[m.k] === "string" ? s.after[m.k] : null;
        plan.missing.push({ m: m, after: after, hist: s.hist && s.hist[m.k] });
      });
      (Array.isArray(s.trash) ? s.trash : []).forEach(function(m){
        if (!m || typeof m !== "object" || typeof m.k !== "string" || seenM[m.k] || gone[m.k] || haveKey[m.k]) return;
        seenM[m.k] = true;
        var fp = textFp(m);
        if (haveFp[fp] || seenFp[fp]) return;
        seenFp[fp] = true; autoTrash.push(m);
      });
    });
    // Removed recipes that only the copy still has go back into the trash (nothing is overwritten by that).
    if (autoTrash.length){
      var back = autoTrash.map(function(m){
        var r = recipeFromText(m, null); r._key = "R:" + newId();
        trashList.push({ k: r._key, removedAt: +m.removedAt || Date.now(), title: r.title, r: r });
        return r;
      });
      commitRecipes(back);
    }
    // Without a usable copy, the stored count still tells whether recipes vanished.
    var expected = typeof storedCount === "number" ? storedCount : (snaps.length ? null : +lsGet("count"));
    var found = savedRecipes.length + unreadableRefs.length;
    if (!plan.missing.length && !plan.changed.length && expected > found) plan.countGap = expected - found;
    // The unsaved draft: if IndexedDB lost it but the copy has it, it goes into the draft history.
    var md = lsJson("mirror-draft");
    if (md && md.d && typeof md.d === "object" && draftHasText(md.d) && !draftHasText(idbDraft) && !draftHasText(draftText())){
      pushDraftHist(md.d, null);
      plan.draft = String(md.d.title || "").trim() || "untitled";
    }
    if (plan.missing.length || plan.changed.length){
      // Keep exactly what is needed to restore, aside from the rotating copies, until it has been restored.
      var keep = { format: "recipe-intake-mirror", version: 1, at: Date.now(), rescue: true, recipes: [], hist: {}, after: {} };
      plan.missing.forEach(function(x){ keep.recipes.push(x.m); keep.after[x.m.k] = x.after; if (x.hist) keep.hist[x.m.k] = x.hist; });
      plan.changed.forEach(function(c){ keep.recipes.push(c.m); if (c.hist) keep.hist[c.m.k] = c.hist; });
      if (!lsSet("rescue", JSON.stringify(keep))) mirrorFrozen = true;   // never overwrite the only good copy
      integrity = plan;
    } else {
      lsDel("rescue");
      integrity = plan.countGap ? plan : null;
    }
    renderIntegrity();
    if (plan.draft && !integrity) setBackupMsg("Your unfinished recipe (“" + plan.draft + "”) wasn't in this phone's storage, but its text was in the backup copy: tap Restore previous draft in the form to bring it back.", true);
  }
  function renderIntegrity(){
    var p = integrity;
    el.integrityList.innerHTML = "";
    if (!p){ el.integrityWarn.hidden = true; return; }
    var n = p.missing.length + p.changed.length;
    p.missing.forEach(function(x){ var li = document.createElement("li"); li.textContent = String(x.m.title || "Untitled recipe"); el.integrityList.appendChild(li); });
    p.changed.forEach(function(c){ var li = document.createElement("li"); li.textContent = String(c.m.title || "Untitled recipe") + " (newer text than what's stored)"; el.integrityList.appendChild(li); });
    if (n){
      el.integrityHead.textContent = plural(n, "recipe") + (n === 1 ? " is" : " are") + " missing from this phone's storage" + (p.changed.length && !p.missing.length ? " (an older version was found)" : "") + ":";
      el.integrityText.textContent = "A backup copy of the text is still on this phone. Tap Restore from backup copy to bring " + (n === 1 ? "it" : "them") + " back. Photos and videos have to be added again from your Photos: tap Edit on each recipe."
        + (p.draft ? " Your unfinished recipe (“" + p.draft + "”) can be brought back with Restore previous draft." : "");
      el.restoreMirrorBtn.hidden = false;
    } else {
      el.integrityHead.textContent = "Recipes are missing from this phone's storage.";
      el.integrityText.textContent = "This phone had " + plural(savedRecipes.length + p.countGap, "saved recipe") + ", but only " + savedRecipes.length + " could be found, and there's no backup copy of the missing ones here. If you sent a text backup, load it with Load from file (or Paste a text backup).";
      el.restoreMirrorBtn.hidden = true;
    }
    el.integrityWarn.hidden = false;
  }
  el.hideMirrorBtn.addEventListener("click", function(){ el.integrityWarn.hidden = true; });
  el.restoreMirrorBtn.addEventListener("click", function(){
    var p = integrity;
    if (!p || saving) return;
    var changedRecs = [], keyMap = {}, done = 0;
    p.changed.forEach(function(c){
      var at = findIndex(c.k); if (at === -1) return;
      var cur = savedRecipes[at];
      var r = recipeFromText(c.m, cur);
      r._key = c.k.indexOf("R:") === 0 ? c.k : "R:" + newId();
      if (r._key !== c.k) r.from = c.k;
      addHistory(r._key, cur, r, c.k);   // the older stored text is kept in the history
      if (editingKey === c.k) editingKey = r._key;
      savedRecipes[at] = r; changedRecs.push(r); keyMap[c.m.k] = r._key; done++;
    });
    p.missing.forEach(function(x){
      var r = recipeFromText(x.m, null);
      r._key = "R:" + newId();
      if (Array.isArray(x.hist)){ histories[r._key] = cleanHist(x.hist); histDirty[r._key] = true; }
      var after = x.after == null ? null : (keyMap[x.after] || x.after), pos;
      if (after == null) pos = 0;
      else { pos = findIndex(after); pos = pos === -1 ? savedRecipes.length : pos + 1; }
      savedRecipes.splice(pos, 0, r); keyMap[x.m.k] = r._key; changedRecs.push(r); done++;
    });
    integrity = null; renderIntegrity();
    renderSaved(); mirrorNow();
    setBackupMsg("Restoring " + plural(done, "recipe") + " from the backup copy… keep the page open.");
    commitRecipes(changedRecs).then(function(ok){
      var stored = changedRecs.every(function(r){ return storedKeys[r._key] && !pendingRecs[r._key]; });
      if (stored){ lsDel("rescue"); mirrorFrozen = false; mirrorNow(); }
      setBackupMsg(stored ? "Restored " + plural(done, "recipe") + " from the backup copy. Their photos and videos have to be added again: tap Edit on each recipe marked “Please re-add”, choose the files from your Photos, then Save recipe. Then tap Send text backup."
        : "Restored " + plural(done, "recipe") + " on screen, but they could NOT be stored on this phone (see the warning above). Tap Send text backup now.", !stored);
      smoothScroll(el.savedCard);
    });
  });

  // ----- text backup (off the phone) -----
  function backupFps(){ return savedRecipes.map(fpHash); }
  function textBackupData(){
    return { format: "recipe-intake-text-backup", version: 1, createdAt: new Date().toISOString(),
      note: "Text backup from Recipe intake 1.5. Photos and videos are not inside (they stay in your Photos). To bring the recipes back, open the form and use Load from file (or Paste a text backup).",
      name: el.f_name.value.trim(), handle: el.f_handle.value.trim(), email: el.f_email.value.trim(),
      recipes: savedRecipes.map(textOf),
      trash: trashList.map(function(t){ var x = textOf(t.r); x.removedAt = t.removedAt; return x; }),
      draft: draftWithRefs(draftText()) };
  }
  function noteTextBackup(how, fps){
    lastTextBackup = { at: Date.now(), how: how, fps: fps };
    lsSet("textBackup", JSON.stringify(lastTextBackup));
    if (ready && restoreOk) kvSet("textBackup", lastTextBackup);
    renderBackupInfo();
  }
  function renderBackupInfo(){
    var t = lastTextBackup, n = savedRecipes.length, newer = 0;
    savedRecipes.forEach(function(r){ if (!t || !Array.isArray(t.fps) || t.fps.indexOf(fpHash(r)) === -1) newer++; });
    el.textBackupInfo.textContent = t ? "Last text backup: " + fmtTime(t.at) + (t.how === "copied" ? " (copied; paste it somewhere safe)" : t.how === "download" ? " (download)" : "") + "."
                                      : "No text backup sent from this phone yet.";
    var nudge = "";
    if (n && newer) nudge = t ? plural(newer, "recipe") + (newer === 1 ? " is" : " are") + " new or changed since then." : "Send one now: it takes a second.";
    el.textBackupNudge.textContent = nudge; el.textBackupNudge.hidden = !nudge;
    el.mirrorWarn.textContent = mirrorProblem ? "The quick backup copy on this phone couldn't be updated (this browser's storage is full). Your recipes are still saved, but tap Send text backup now." : "";
    el.mirrorWarn.hidden = !mirrorProblem;
  }
  function sendTextBackup(btn, say){
    if (!savedRecipes.length && !trashList.length && !draftHasText(draftText())){ say("Nothing to back up yet: save a recipe first.", true); return; }
    var data = textBackupData(), json = JSON.stringify(data, null, 1), fps = backupFps(), n = savedRecipes.length;
    var base = "Recipes text backup - " + (sanitizeSegment(el.f_name.value) || "recipes") + " - " + stampName();
    var files = null;
    try {
      var f1 = makeFile(new Blob([json], { type: "application/json" }), base + ".json", "application/json");
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [f1] })) files = [f1];
      else {
        // Some share sheets only take known file types; the same text as .txt loads back just the same.
        var f2 = makeFile(new Blob([json], { type: "text/plain" }), base + ".txt", "text/plain");
        if (navigator.share && navigator.canShare && navigator.canShare({ files: [f2] })) files = [f2];
      }
    } catch(e){ files = null; }
    if (files && !inClaude){
      btn.disabled = true;
      var p;
      try { p = navigator.share({ files: files, title: base }); } catch(e){ p = Promise.reject(e); }
      Promise.resolve(p).then(function(){
        btn.disabled = false; noteTextBackup("shared", fps);
        say("Text backup sent (" + plural(n, "recipe") + "). Keep it somewhere safe, e.g. Telegram Saved Messages. To bring it back: Load from file.", false);
      }, function(err){
        btn.disabled = false;
        if (err && err.name === "AbortError") say("Not sent (cancelled). Tap Send text backup again, or Copy backup text and paste it into Saved Messages or Notes.", true);
        else say("The share sheet didn't open (" + errDetail(err) + "). Tap Copy backup text and paste it into Telegram Saved Messages or Notes instead.", true);
      });
      return;
    }
    // No share sheet for files: a download (Safari: Files › Downloads), or Claude's own save.
    var item = { blob: new Blob([json], { type: "application/json" }), filename: base + ".json" };
    saveBlob(item, btn, btn.textContent, "Text backup saved (" + plural(n, "recipe") + ").", function(text, isErr, how){
      say(text + (isErr || how === "ios-download" ? " You can also tap Copy backup text." : ""), isErr);
      if (!isErr && how !== "ios-download" && text !== "Connecting…") noteTextBackup("download", fps);
    });
  }
  function textBackupSay(text, isErr){ el.textBackupMsg.textContent = text; el.textBackupMsg.className = isErr ? "warnText" : "hintText"; el.textBackupMsg.hidden = false; }
  el.textBackupBtn.addEventListener("click", function(){ sendTextBackup(el.textBackupBtn, textBackupSay); });
  el.afterSaveBackupBtn.addEventListener("click", function(){
    sendTextBackup(el.afterSaveBackupBtn, function(text, isErr){ showFormMsg(text, isErr ? "err" : "ok"); if (!isErr) el.afterSaveBackup.hidden = true; });
  });
  function copyText(text){
    function viaSelection(){
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.top = "0"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.focus(); ta.select();
      try { ta.setSelectionRange(0, text.length); } catch(e){}
      var ok = false;
      try { ok = document.execCommand("copy"); } catch(e){ ok = false; }
      ta.parentNode.removeChild(ta);
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText){
      return navigator.clipboard.writeText(text).then(function(){ return true; }, function(){ return viaSelection(); });
    }
    return Promise.resolve(viaSelection());
  }
  el.copyBackupBtn.addEventListener("click", function(){
    var json = JSON.stringify(textBackupData(), null, 1), fps = backupFps(), n = savedRecipes.length;
    copyText(json).then(function(ok){
      if (ok){
        noteTextBackup("copied", fps);
        textBackupSay("Copied the text of " + plural(n, "recipe") + ". Paste it into Telegram Saved Messages or Notes now. To bring it back: Paste a text backup.", false);
      } else {
        el.pasteWrap.hidden = false; el.pasteText.value = json; el.pasteText.focus(); el.pasteText.select();
        textBackupSay("Couldn't copy automatically. The backup text is in the box below: select all of it, copy, and paste it into Saved Messages or Notes.", true);
      }
    });
  });
  el.pasteToggleBtn.addEventListener("click", function(){ el.pasteWrap.hidden = !el.pasteWrap.hidden; if (!el.pasteWrap.hidden) el.pasteText.focus(); });
  el.pasteLoadBtn.addEventListener("click", function(){
    var t = String(el.pasteText.value || "").trim();
    var a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a === -1){ setBackupMsg("That doesn't look like a text backup (it should start with {).", true); return; }
    t = b > a ? t.slice(a, b + 1) : t.slice(a);
    try { JSON.parse(t); } catch(e){ setBackupMsg("The pasted text is incomplete or changed (" + ((e && e.message) || "can't read it") + "). Copy the whole backup again.", true); return; }
    el.pasteText.value = ""; el.pasteWrap.hidden = true;
    importFile(makeFile(new Blob([t], { type: "application/json" }), "pasted text backup.json", "application/json"));
  });

  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function(){}); } catch(e){}
  restoreDone = Promise.all([kvRead("details"), kvRead("recipes"), kvRead("draftText"), kvRead("draftMedia"), kvRead("order"), listRecKeys(), kvRead("legacyCount"),
      kvRead("trash"), kvRead("draftHist"), kvRead("count"), kvRead("textBackup"), kvRead("gone"), kvRead("legacyFps")]).then(function(v){
    var legacy = Array.isArray(v[1].v) ? v[1].v : [];
    legacyLen = legacy.length;
    var hasOrder = Array.isArray(v[4].v);
    var order = hasOrder ? v[4].v.slice() : legacy.map(function(_, i){ return "L:" + i; });
    var seen = {}, recovered = 0, lc = v[6].v;
    legacyFpNow = legacy.map(function(r){ return r && typeof r === "object" ? fpHash(r) : ""; });
    var lf = v[12] && v[12].v, legacyMoved = 0, usedL = {}, fpMode = hasOrder && lf && typeof lf === "object" && Array.isArray(lf.all) && lf.refs && typeof lf.refs === "object";
    function remapL(k){
      if (!fpMode || typeof k !== "string" || k.indexOf("L:") !== 0 || typeof lf.refs[k] !== "string") return k;
      var want = lf.refs[k], i = +k.slice(2);
      if (legacyFpNow[i] === want && !usedL[i]){ usedL[i] = true; return k; }
      for (var j = 0; j < legacyFpNow.length; j++) if (!usedL[j] && legacyFpNow[j] === want){ usedL[j] = true; legacyMoved++; return "L:" + j; }
      legacyMoved++; return null;   // changed or removed by an older copy of the page: picked up below if changed
    }
    if (fpMode){ order = order.map(remapL).filter(Boolean); if (Array.isArray(v[7].v)) v[7].v.forEach(function(t){ if (t && typeof t === "object" && typeof t.k === "string"){ var nk = remapL(t.k); if (nk) t.k = nk; else t.k = "x"; } }); }
    order = order.filter(function(k){
      if (typeof k !== "string" || !/^[LR]:./.test(k) || seen[k]) return false;
      seen[k] = true; return true;
    });
    // v1.5: removed recipes (trash) and permanently deleted keys must not come back as "stored but not listed".
    var goneIn = {}, seenT = {}, trashIn = [];
    (Array.isArray(v[11].v) ? v[11].v : []).forEach(function(k){ if (typeof k === "string") goneIn[k] = true; });
    (Array.isArray(v[7].v) ? v[7].v : []).forEach(function(t){
      if (!t || typeof t !== "object" || typeof t.k !== "string" || !/^[LR]:./.test(t.k) || seen[t.k] || seenT[t.k]) return;
      seenT[t.k] = true; trashIn.push(t);
    });
    // Old-list entries added by a cached older copy of the page after "order" was written.
    if (fpMode) legacyFpNow.forEach(function(fp, i){ if (fp && !usedL[i] && lf.all.indexOf(fp) === -1 && !seen["L:" + i] && !goneIn["L:" + i]){ seen["L:" + i] = true; order.push("L:" + i); recovered++; legacyMoved++; } });
    else if (hasOrder && typeof lc === "number") for (var i = lc; i < legacy.length; i++){ if (!seen["L:" + i] && !seenT["L:" + i] && !goneIn["L:" + i]){ seen["L:" + i] = true; order.push("L:" + i); recovered++; } }
    // Records that are stored but not listed (an interrupted save, or a damaged list) are added back at the end, oldest first.
    v[5].v.slice().sort().forEach(function(dk){
      var k = "R:" + String(dk).slice(4);
      if (!seen[k] && !seenT[k] && !goneIn[k]){ seen[k] = true; order.push(k); recovered++; }
    });
    function readRec(k){
      if (k.charAt(0) === "L") return Promise.resolve({ k: k, ok: true, r: legacy[+k.slice(2)], h: { ok: true, v: null } });
      return Promise.all([kvRead("rec:" + k.slice(2)), kvRead("hist:" + k.slice(2))]).then(function(x){ return { k: k, ok: x[0].ok, r: x[0].v, h: x[1] }; });
    }
    return Promise.all([Promise.all(order.map(readRec)), Promise.all(trashIn.map(function(t){ return readRec(t.k); }))]).then(function(lists){
      var recipes = [], unreadable = [], prev = null, hists = {}, histBad = {}, trash = [], trashBad = [];
      function takeHist(e){
        if (!e.h.ok) histBad[e.k] = true;
        else if (Array.isArray(e.h.v)) hists[e.k] = cleanHist(e.h.v);
      }
      lists[0].forEach(function(e){
        var r = fixStoredRecipe(e.r);
        if (r){ r._key = e.k; recipes.push(r); prev = e.k; if (e.k.charAt(0) === "R") storedKeys[e.k] = true; takeHist(e); }
        else if (!e.ok || e.r != null) unreadable.push({ k: e.k, after: prev });   // couldn't read it, or it's damaged: keep the reference
        // ok and empty: the record really isn't there (e.g. a removed recipe), so the reference is dropped
      });
      lists[1].forEach(function(e, j){
        var r = fixStoredRecipe(e.r), t = trashIn[j];
        if (r){ r._key = e.k; trash.push({ k: e.k, removedAt: +t.removedAt || 0, title: r.title, r: r }); if (e.k.charAt(0) === "R") storedKeys[e.k] = true; takeHist(e); }
        else if (!e.ok || e.r != null) trashBad.push({ k: t.k, removedAt: +t.removedAt || 0, title: String(t.title || "") });
      });
      return {
        v: v, recipes: recipes, unreadable: unreadable, recovered: recovered, trash: trash, trashBad: trashBad, hists: hists, histBad: histBad,
        listOk: v[1].ok && v[4].ok && v[5].ok && v[7].ok && v[11].ok, draftOk: v[2].ok && v[3].ok,
        legacyShrank: (hasOrder && typeof lc === "number" && legacy.length < lc) || legacyMoved > 0
      };
    });
  }).then(function(res){
    var v = res.v, restored = false;
    unreadableRefs = res.unreadable;
    restoreOk = res.listOk; draftWritable = res.draftOk;
    trashList = res.trash; trashUnreadable = res.trashBad; histories = res.hists; histBlocked = res.histBad;
    tombstones = mergeGone(v[11].v, lsJson("gone"));
    draftHist = mergeDraftHist(v[8].v, lsJson("drafts"));
    lastTextBackup = newerBackupInfo(v[10].v, lsJson("textBackup"));
    if (v[0].v){ el.f_name.value = v[0].v.name || ""; el.f_handle.value = v[0].v.handle || ""; el.f_email.value = v[0].v.email || ""; restored = restored || !!(v[0].v.name); }
    // Recipes saved while this was loading are kept after the restored ones.
    if (res.recipes.length){ savedRecipes = res.recipes.concat(savedRecipes); restored = true; }
    renderSaved();
    var draftShown = false;
    if (v[2].v || v[3].v){
      fillDraft(v[2].v, v[3].v);
      if (v[2].v && (v[2].v.title || v[2].v.method)){ restored = true; draftShown = true; }
    }
    hideFormMsg();
    ready = true; mediaDirty = false;
    // v1.5: details lost from IndexedDB but still in the text copy come back (the fields are empty, so nothing is overwritten).
    var detailsBack = false;
    if (!v[0].v && v[0].ok && !el.f_name.value){
      var lm = lsJson("mirror");
      if (lm && lm.details && typeof lm.details.name === "string" && lm.details.name){
        el.f_name.value = lm.details.name; el.f_handle.value = String(lm.details.handle || ""); el.f_email.value = String(lm.details.email || "");
        detailsBack = true;
      }
    }
    if (restored) setBackupMsg("Picked up where you left off: your details, " + savedRecipes.length + " saved recipe" + (savedRecipes.length === 1 ? "" : "s") + (draftShown ? " and the unfinished one in the form" : "") + "."
      + (res.recovered ? " " + res.recovered + " recipe" + (res.recovered === 1 ? " that was" : "s that were") + " stored but missing from the list " + (res.recovered === 1 ? "is" : "are") + " back at the end." : ""));
    if (!res.listOk || !res.draftOk) storageWarn(true, "Some of what's stored on this phone couldn't be read just now, so nothing stored was changed. Close the page completely and open it again. If this keeps happening, make a backup file.");
    else if (res.unreadable.length) storageWarn(true, res.unreadable.length + " saved recipe" + (res.unreadable.length === 1 ? "" : "s") + " couldn't be read and " + (res.unreadable.length === 1 ? "is" : "are") + " hidden (still kept on the phone). Close the page completely and open it again.");
    else if (res.legacyShrank) storageWarn(true, "An older copy of this page (perhaps still open in another tab) changed the saved list. Recipes were matched up again and any it added or changed are at the end of the list. Close other copies of this page, check your recipes and tap Send text backup.");
    showStorageInfo();
    // v1.5: compare what was read with the text copy BEFORE the copy is rewritten.
    if (res.listOk) checkIntegrity(v[9].ok ? v[9].v : null, v[2].v);
    else keepGoodMirror();
    mirrorReady = true;
    if (detailsBack){ persistDetails(); if (!restored) setBackupMsg("Your details were brought back from the backup copy on this phone."); }
    mirrorNow(); mirrorDraft();
    renderDraftBtn(); renderSavedList();
    if (hasPending()) commitRecipes();
  })["catch"](function(){
    ready = true; restoreOk = false; draftWritable = false;
    keepGoodMirror(); mirrorReady = true; renderDraftBtn(); renderSavedList();
    storageWarn(true, "Your saved recipes couldn't be loaded, so nothing stored was changed. Close the page completely and open it again.");
  });

  // ---------- backup file: save everything, load it back ----------

  function mediaRef(zip, file, path){
    if (!file) return null;
    var full = "media/" + path + extFromFile(file);
    zip.push({ path: full, blob: file, optional: true, label: path });
    return { path: full, name: file.name || "", type: file.type || "" };
  }

  function buildBackup(onProgress){
    var zip = [];
    var d = draftText();
    d.cover = mediaRef(zip, currentCoverFile, "draft-cover");
    d.video = mediaRef(zip, currentVideoFile, "draft-video");
    d.extra = currentExtraFiles.map(function(f, j){ return mediaRef(zip, f, "draft-extra-" + (j+1)); });
    var data = {
      format: "recipe-intake-backup", version: 1,
      name: el.f_name.value.trim(), handle: el.f_handle.value.trim(), email: el.f_email.value.trim(),
      recipes: savedRecipes.map(function(r, i){
        var n = "recipe" + (i+1);
        return {
          title: r.title, description: r.description, tags: r.tags, prepTime: r.prepTime, cookTime: r.cookTime,
          servings: r.servings, ingredients: r.ingredients, steps: r.steps,
          cover: mediaRef(zip, r.coverImageFile, n + "-cover"),
          video: mediaRef(zip, r.videoFile, n + "-video"),
          extra: (r.extraFiles || []).map(function(f, j){ return mediaRef(zip, f, n + "-extra-" + (j+1)); })
        };
      }),
      draft: d
    };
    zip.unshift({ path: "backup.json", blob: new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }) });
    var skipped = [];
    // A missing media file just comes back empty when the backup is loaded.
    return makeZip(zip, onProgress, { skipped: skipped }).then(function(blob){ blob.skipped = skipped; return blob; });
  }

  var backupBuilt = null;
  el.backupBtn.addEventListener("click", function(){
    el.backupBtn.disabled = true; el.backupBtn.textContent = "Making backup…";
    el.backupSaveBtn.hidden = true;
    var startedAt = Date.now();
    Promise.resolve().then(function(){
      return buildBackup(function(meta){ el.backupBtn.textContent = "Making backup… " + progressLabel(meta); });
    }).then(function(blob){
      var who = sanitizeSegment(el.f_name.value) || "recipes";
      backupBuilt = { blob: blob, filename: "Recipe intake backup - " + who + ".zip" };
      el.backupBtn.disabled = false; el.backupBtn.textContent = "Make backup file";
      el.backupSaveBtn.textContent = "Save backup (" + humanSize(blob.size) + ")";
      el.backupSaveBtn.hidden = false;
      setBackupMsg("Backup ready. Tap the green button to save it." + skippedText(blob.skipped), !!(blob.skipped && blob.skipped.length));
    }).catch(function(err){
      el.backupBtn.disabled = false; el.backupBtn.textContent = "Make backup file";
      setBackupMsg("Couldn't make the backup on this device (" + errDetail(err) + ")." + (lastHiddenAt > startedAt ? " Keep this page open with the screen on while it's being made." : ""), true);
    });
  });
  el.backupSaveBtn.addEventListener("click", function(){
    if (!backupBuilt) return;
    saveBlob(backupBuilt, el.backupSaveBtn, el.backupSaveBtn.textContent,
      "Backup saved. Use \"Load from file\" to bring it back, here or on another device.", setBackupMsg);
  });

  function normalizeTime(t){
    if (t == null || t === "") return "";
    var s = String(t).trim().toLowerCase().replace(/([0-9]),([0-9])/g, "$1.$2");
    for (var i = 0; i < TIMES.length; i++) if (TIMES[i] === s) return TIMES[i];
    var mins = null, m, h, mm;
    if (/^[0-9.]+$/.test(s)) mins = parseFloat(s);
    else if ((m = s.match(/^pt(?:([0-9.]+)h)?(?:([0-9.]+)m)?$/))) mins = (parseFloat(m[1]) || 0) * 60 + (parseFloat(m[2]) || 0); // ISO 8601, e.g. PT1H30M
    else {
      // "1 hr 30 min", "1h30", "1 hour 15 minutes", "30 хв", "1,5 години"
      h = s.match(/([0-9.]+)\s*(?:hours?|hrs?|h|год[Ѐ-ӿ]*|ч)(?![a-z])/);
      mm = s.match(/([0-9.]+)\s*(?:minutes?|mins?|m|хв[Ѐ-ӿ]*|мин[Ѐ-ӿ]*)(?![a-z])/);
      if (h || mm){
        mins = (h ? parseFloat(h[1]) * 60 : 0) + (mm ? parseFloat(mm[1]) : 0);
        if (h && !mm && (m = s.match(/(?:h|hrs?|hours?)\s*([0-9]+)$/))) mins += parseFloat(m[1]);
      }
    }
    if (mins == null || !isFinite(mins) || !(mins > 0)) return "";
    var best = "", bestDiff = Infinity;
    TIMES.forEach(function(opt){
      var v = parseFloat(opt) * (opt.indexOf("hr") > -1 ? 60 : 1);
      var diff = Math.abs(v - mins);
      if (diff < bestDiff){ bestDiff = diff; best = opt; }
    });
    return best;
  }

  function normalizeIngredients(list){
    if (typeof list === "string") list = list.split(/\n+/);
    if (!Array.isArray(list)) return [];
    return list.map(function(it){
      if (typeof it === "string") return parseIngredientLine(it);
      if (!it) return null;
      return cleanParsedIngredient({ qty: it.qty != null ? it.qty : (it.quantity != null ? it.quantity : it.amount), unit: it.unit, name: it.name || it.ingredient });
    }).filter(function(it){ return it && it.name; });
  }

  function normalizeRecipe(raw, files){
    var stepList = raw.steps || raw.instructions || raw.recipeInstructions || raw.method;
    var steps = Array.isArray(stepList)
      ? stepList.map(function(x){ return parseMethodLine(String((x && typeof x === "object") ? (x.text || x.name || "") : (x == null ? "" : x))); }).filter(Boolean)
      : fallbackSplitSteps(String(stepList || ""));
    var ingredients = normalizeIngredients(raw.ingredients || raw.recipeIngredient).map(function(it){
      return { qty: it.unit === "pinch" ? "1-2" : it.qty, unit: it.unit, name: it.name };
    });
    return {
      title: String(raw.title || raw.name || "Untitled recipe").trim(),
      name: el.f_name.value.trim(), handle: el.f_handle.value.trim(), email: el.f_email.value.trim(),
      description: String(raw.description || "").trim(),
      tags: Array.isArray(raw.tags) ? raw.tags.filter(function(x){ return typeof x === "string" && x.trim(); }).join(", ") : String(raw.tags || ""),
      prepTime: normalizeTime(raw.prepTime || raw.prep), cookTime: normalizeTime(raw.cookTime || raw.cook),
      servings: raw.servings != null ? String(raw.servings) : (raw.recipeYield != null ? String(raw.recipeYield) : ""),
      coverImageFile: files.cover || null, videoFile: files.video || null, extraFiles: files.extra || [],
      ingredients: ingredients, steps: steps
    };
  }

  function readImport(file){
    var isZip = /\.zip$/i.test(file.name || "") || file.type === "application/zip" || file.type === "application/x-zip-compressed";
    if (!isZip){
      return readText(file).then(function(t){ return { data: JSON.parse(t), media: function(){ return Promise.resolve(null); } }; });
    }
    return readZipEntries(file).then(function(z){
      if (z.names.indexOf("backup.json") === -1) throw new Error("This zip isn't a backup from this form (no backup.json inside).");
      if (!z.allStored) return readImportJSZip(file);
      return z.get("backup.json").then(readText).then(function(t){
        return {
          data: JSON.parse(t),
          media: function(ref){
            if (!ref || !ref.path) return Promise.resolve(null);
            return z.get(ref.path).then(function(b){
              if (!b) return null;
              return makeFile(b, ref.name || ref.path.split("/").pop(), ref.type || "");
            });
          }
        };
      });
    });
  }

  function readText(b){ return b.text ? b.text() : readAB(b).then(function(ab){ return new TextDecoder().decode(ab); }); }

  function readImportJSZip(file){
    if (!window.JSZip) return Promise.reject(new Error("JSZip not loaded"));
    return window.JSZip.loadAsync(file).then(function(zip){
      var j = zip.file("backup.json");
      if (!j) throw new Error("This zip isn't a backup from this form (no backup.json inside).");
      return j.async("string").then(function(t){
        return {
          data: JSON.parse(t),
          media: function(ref){
            if (!ref || !ref.path || !zip.file(ref.path)) return Promise.resolve(null);
            return zip.file(ref.path).async("blob").then(function(b){
              var name = ref.name || ref.path.split("/").pop();
              return makeFile(b, name, ref.type || b.type || "");
            });
          }
        };
      });
    });
  }

  function loadFiles(media, raw){
    return Promise.all([media(raw && raw.cover), media(raw && raw.video), Promise.all(((raw && raw.extra) || []).map(media))]).then(function(f){
      return { cover: f[0], video: f[1], extra: f[2].filter(Boolean) };
    });
  }

  function recipeFingerprint(r){
    return [r.title, (r.ingredients || []).map(function(it){ return it.qty + " " + it.unit + " " + it.name; }).join(";"), (r.steps || []).join("\n"),
      r.coverImageFile ? r.coverImageFile.size : "", r.videoFile ? r.videoFile.size : "", (r.extraFiles || []).length].join("|");
  }

  el.importInput.addEventListener("change", function(){
    var file = el.importInput.files && el.importInput.files[0];
    el.importInput.value = "";
    if (!file) return;
    importFile(file);
  });
  function importFile(file){
    setBackupMsg("Loading " + file.name + "…");
    readImport(file).then(function(res){
      var data = res.data;
      if (Array.isArray(data)) data = { recipes: data };
      else if (data && !data.recipes && (data.title || data.ingredients || data.recipeIngredient)) data = { recipes: [data] };
      if (!data || typeof data !== "object") throw new Error("The file doesn't contain recipe data.");
      if (data.name && !el.f_name.value.trim()) el.f_name.value = String(data.name);
      if (data.handle && !el.f_handle.value.trim()) el.f_handle.value = String(data.handle);
      if (data.email && !el.f_email.value.trim()) el.f_email.value = String(data.email);
      persistDetails();
      var raws = Array.isArray(data.recipes) ? data.recipes : [];
      // v1.5: a text backup (or a copy of the backup copy) is read exactly as written: no re-parsing of steps or amounts.
      var exact = data.format === "recipe-intake-text-backup" || data.format === "recipe-intake-mirror";
      var fpOf = exact ? textFp : recipeFingerprint;
      return Promise.all(raws.map(function(raw){
        if (exact) return Promise.resolve(importTextRecipe(raw));
        return loadFiles(res.media, raw).then(function(files){ var r = normalizeRecipe(raw || {}, files); r.savedAt = Date.now(); return r; });
      }))
        .then(function(recipes){
          // Loading the same backup twice must not add every recipe twice.
          var have = {};
          savedRecipes.forEach(function(r){ have[fpOf(r)] = r; });
          var added = [], mapped = recipes.map(function(r){
            var same = have[fpOf(r)];
            if (same) return same;
            r._key = "R:" + newId(); have[fpOf(r)] = r; added.push(r); return r;
          });
          savedRecipes = savedRecipes.concat(added);
          // Removed recipes in a text backup go back into History & trash (unless they're already here).
          var trashed = exact ? importTextTrash(data.trash) : [];
          renderSaved();
          mirrorNow();
          // form #10: the form counts as empty only if every field and all media are empty.
          syncItemsFromDom();
          var formEmpty = !el.f_title.value.trim() && !el.f_methodText.value.trim() && !el.f_description.value.trim()
            && !el.f_bulkIngredients.value.trim() && !items.some(function(it){ return String(it.name || "").trim(); })
            && !currentCoverFile && !currentVideoFile && !currentExtraFiles.length && !coverPending && !saving;
          // The draft's editingIndex points into the backup's own recipes, so it's resolved against those.
          var draftP = (data.draft && formEmpty) ? loadFiles(res.media, data.draft).then(function(files){ fillDraft(data.draft, files, mapped); mediaDirty = true; persistDraft(); return true; }) : Promise.resolve(false);
          return draftP.then(function(draftLoaded){
            var skipped = recipes.length - added.length;
            setBackupMsg("Loading " + added.length + " recipe" + (added.length === 1 ? "" : "s") + "… keep the page open.");
            return commitRecipes(added.concat(trashed)).then(function(ok){
              setBackupMsg((ok ? "Loaded " : "Loaded but NOT stored on this phone (see the warning above): ") + added.length + " recipe" + (added.length === 1 ? "" : "s")
                + (skipped ? " (" + skipped + " already here, skipped)" : "") + (draftLoaded ? " and the unfinished recipe into the form" : "")
                + (trashed.length ? " (+ " + trashed.length + " removed one" + (trashed.length === 1 ? "" : "s") + " in History & trash)" : "")
                + ". Check them in Saved recipes; tap Edit, then Save recipe on any that need fixing."
                + (exact && added.some(function(r){ return r.mediaMissing; }) ? " Photos and videos aren't in a text backup: add them again with Edit." : ""), !ok);
            });
          });
        });
    }).catch(function(err){
      setBackupMsg("Couldn't load that file: " + ((err && err.message) || "unknown error"), true);
    });
  }

  if (inAppName){
    var realBrowser = isIOS ? "Safari" : "your browser";
    el.inAppWarn.textContent = "This page is open in " + inAppLabel + ", not in " + realBrowser + ". Files often can't be saved from here, and recipes added here are stored only inside that app ("
      + realBrowser + " can't see them). Before adding recipes, " + openInBrowserHint() + ". If you already added recipes here, save them first with the buttons at the bottom (in parts if the big zip fails).";
    el.inAppWarn.hidden = false;
  }
  markClean();
  renderSaved();
})();
