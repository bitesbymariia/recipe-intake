  }

  // XML 1.0 can't contain most control characters, even escaped (pasted text sometimes has them).
  function xmlSafe(t){ return String(t == null ? "" : t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, ""); }
  function xmlEsc(t){ return xmlSafe(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

  // Plain Word document written without the docx library: used if the library didn't load (blocked CDN,
  // flaky connection) or threw, so the zip is never lost because of the documents.
  function simpleDocx(r){
    function p(text, bold){
      return "<w:p><w:r>" + (bold ? "<w:rPr><w:b/></w:rPr>" : "") + "<w:t xml:space=\"preserve\">" + xmlEsc(text) + "</w:t></w:r></w:p>";
    }
    var who = contributor(r); // same Author lines as the docx library version (form #11)
    var body = [p(r.title, true), p(""), p(""), p("Author: " + who.name + (who.handle ? " (" + who.handle + ")" : "")), p("Author Email: " + who.email), p(""), p("Description", true), p(r.description || ""), p(""),
      p("Prep Time: " + (r.prepTime || "")), p("Cook Time: " + (r.cookTime || "")), p("Servings: " + (r.servings || "")),
      p("Tags:", true), p(r.tags || "(add before publishing)"), p(""), p("Ingredients:", true), p("")];
    (r.ingredients || []).forEach(function(it){ body.push(p(((it.qty || "") + " " + (it.unit || "") + " " + (it.name || "")).trim())); });
    body.push(p(""), p("Method:", true));
    (r.steps || []).forEach(function(st, i){ body.push(p("Step " + (i + 1) + ":", true), p("●  " + st)); });
    var W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    var files = [
      { path: "[Content_Types].xml", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
      { path: "_rels/.rels", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { path: "word/document.xml", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '"><w:body>' + body.join("") + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>' }
    ];
    return makeZip(files.map(function(f){ return { path: f.path, blob: new Blob([f.text], { type: "application/xml" }) }; }))
      .then(function(z){ return new Blob([z], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }); });
  }
  var docxFallbacks = 0;
  function recipeDocx(r){
    return Promise.resolve().then(function(){
      if (!window.docx || !window.docx.Packer) throw new Error("docx library not loaded");
      return window.docx.Packer.toBlob(makeDoc(buildDocxForRecipe(r)));
    }).catch(function(){ docxFallbacks++; return simpleDocx(r); });
  }

  function makeDoc(children){
    var D = window.docx;
    var base = { run: { font: "Playfair Display", size: 21, color: "0C1014" }, paragraph: { spacing: { before: 0, after: 0, line: 240, lineRule: "auto" } } };
    return new D.Document({
      styles: { default: { document: base }, paragraphStyles: [{ id: "Normal", name: "Normal", quickFormat: true, run: base.run, paragraph: base.paragraph }] },
      sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1800, bottom: 1440, left: 1800 } } }, children: children }]
    });
  }

  // Folder numbering is worked out over all recipes, so a single-recipe zip keeps the same path it would have in the full zip.
  function recipePaths(){
    var usedPaths = {}, counters = {};
    return savedRecipes.map(function(r){
      var who = contributor(r);
      var nameFolder = sanitizeSegment(who.name) || "Unknown Contributor";
      var handleFolder = sanitizeSegment(who.handle);
      var rawTitle = sanitizeSegment(r.title) || "Untitled Recipe";
      var key = nameFolder + "|" + handleFolder;
      counters[key] = (counters[key] || 0) + 1;
      var titleFolder = counters[key] + ". " + rawTitle;
      var base = (handleFolder ? handleFolder + "/" + nameFolder : nameFolder) + "/" + titleFolder;
      var finalPath = base, n = 2;
      while (usedPaths[finalPath]){ finalPath = base + " (" + n + ")"; n++; }
      usedPaths[finalPath] = true;
      return { path: finalPath, titleFolder: titleFolder };
    });
  }

  // ---------- low-memory zip ----------
  // The zip is assembled as a Blob that only *points at* the photo and video files on the phone.
  // Videos are read once in small chunks for the checksum and never held in memory, so big videos
  // no longer crash the iPhone tab (the old library copied everything into memory).

  var CRC_TABLE = (function(){
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++){ var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
    return t;
  })();
  function readAB(b){
    if (b.arrayBuffer) return b.arrayBuffer();
    return new Promise(function(res, rej){ var fr = new FileReader(); fr.onload = function(){ res(fr.result); }; fr.onerror = function(){ rej(fr.error); }; fr.readAsArrayBuffer(b); });
  }
  function crcUpdate(u, crc){
    var tb = CRC_TABLE;
    for (var i = 0, n = u.length; i < n; i++) crc = tb[(crc ^ u[i]) & 0xff] ^ (crc >>> 8);
    return crc;
  }
  // Checksums are kept per file object, so Rebuild, parts and backups don't read the videos again.
  var crcCache = typeof WeakMap === "function" ? new WeakMap() : null;
  // The cache is keyed by the File/Blob object itself. Blobs never change, and a recipe whose photo or video is
  // replaced (Edit, restore from storage, backup import) gets a new object, so a cached checksum can't belong to other
  // content. A cache hit still reads one byte, so a file iOS has purged since is found now (and left out with a
  // message) instead of failing later in the share sheet.
  function blobCrc(blob, onBytes){
    if (crcCache && crcCache.has(blob)){
      if (!blob.size){ if (onBytes) onBytes(0); return Promise.resolve(crcCache.get(blob)); }
      return readAB(blob.slice(0, 1)).then(function(ab){
        if (ab && ab.byteLength === 1){ if (onBytes) onBytes(blob.size); return crcCache.get(blob); }
        crcCache["delete"](blob); return blobCrcRead(blob, onBytes);
      }, function(){ crcCache["delete"](blob); return blobCrcRead(blob, onBytes); });
    }
    return blobCrcRead(blob, onBytes);
  }
  function blobCrcRead(blob, onBytes){
    var CH = 8 * 1024 * 1024, off = 0, crc = 0xFFFFFFFF;
    return new Promise(function(res, rej){
      (function next(){
        if (off >= blob.size){
          var v = (crc ^ 0xFFFFFFFF) >>> 0;
          if (crcCache) crcCache.set(blob, v);
          return res(v);
        }
        readAB(blob.slice(off, off + CH)).then(function(ab){
          var u = new Uint8Array(ab);
          if (!u.length){ var e = new Error("the file ended after " + off + " of " + blob.size + " bytes"); e.name = "NotReadableError"; return rej(e); }
          crc = crcUpdate(u, crc);
          off += u.length;
          if (onBytes) onBytes(u.length);
          setTimeout(next, 0);
        }, rej);
      })();
    });
  }
  function errDetail(err){
    if (!err) return "unknown error";
    var n = err.name || "Error", m = err.message || (typeof err === "string" ? err : "");
    return m && m !== n ? n + ": " + m : n;
  }
  function utf8(str){ return new TextEncoder().encode(str); }
  function dosDateTime(d){
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    };
  }
  // entries: [{ path, blob }]. Resolves a Blob made of small headers plus references to the original files.
  // Archives over 4 GB use the ZIP64 extension (read by iPhone Files, macOS, Windows and 7-Zip).
  var ZIP64_AT = 0xFFFFFFFF;
  function setU64(dv, pos, n){ dv.setUint32(pos, n % 4294967296, true); dv.setUint32(pos + 4, Math.floor(n / 4294967296), true); }
  function getU64(dv, pos){ return dv.getUint32(pos, true) + dv.getUint32(pos + 4, true) * 4294967296; }
  // opts.skipped (array): entries marked optional whose file can't be read are left out and listed there,
  // so one broken video doesn't block getting everything else out.
  function makeZip(entries, onProgress, opts){
    opts = opts || {};
    var total = 0;
    entries.forEach(function(e){ total += e.blob.size; });
    if (entries.length > 65000) return Promise.reject(new Error("too_many"));
    var done = 0, crcs = [], keep = [];
    var chain = Promise.resolve();
    entries.forEach(function(e, i){
      chain = chain.then(function(){
        var before = done;
        return blobCrc(e.blob, function(n){ done += n; if (onProgress) onProgress({ percent: total ? done / total * 100 : 100, index: i, count: entries.length, label: e.label || e.path }); })
          .then(function(c){ crcs[i] = c; keep.push(i); }, function(err){
            done = before + e.blob.size;
            if (e.optional && opts.skipped){ opts.skipped.push({ path: e.path, label: e.label || e.path, error: errDetail(err) }); return; }
            var w = new Error("couldn't read " + (e.label || e.path) + " (" + errDetail(err) + ")");
            w.name = (err && err.name) || "Error"; w.path = e.path;
            throw w;
          });
      });
    });
    return chain.then(function(){
      crcs = keep.map(function(i){ return crcs[i]; });
      entries = keep.map(function(i){ return entries[i]; });
      var dt = dosDateTime(new Date());
      var parts = [], central = [], offset = 0;
      entries.forEach(function(e, i){
        var name = utf8(e.path), size = e.blob.size;
        var bigSize = size >= ZIP64_AT, bigOff = offset >= ZIP64_AT, z64 = bigSize || bigOff;
        // local header: an entry of 4 GB or more carries a ZIP64 extra with both sizes. The local header has no
        // offset field, so entries that only *start* past 4 GB keep a plain local header (as Info-ZIP and Python write it).
        var lx = bigSize ? 20 : 0;
        var lh = new DataView(new ArrayBuffer(30 + lx));
        lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, bigSize ? 45 : 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
        lh.setUint16(10, dt.time, true); lh.setUint16(12, dt.date, true); lh.setUint32(14, crcs[i], true);
        lh.setUint32(18, bigSize ? 0xFFFFFFFF : size, true); lh.setUint32(22, bigSize ? 0xFFFFFFFF : size, true);
        lh.setUint16(26, name.length, true); lh.setUint16(28, lx, true);
        if (bigSize){ lh.setUint16(30, 0x0001, true); lh.setUint16(32, 16, true); setU64(lh, 34, size); setU64(lh, 42, size); }
        // the name sits between the fixed header and the extra field
        var lhFixed = lh.buffer.slice(0, 30), lhExtra = lh.buffer.slice(30);
        parts.push(lhFixed, name, lhExtra, e.blob);
        // central directory entry
        var cx = (bigSize ? 16 : 0) + (bigOff ? 8 : 0), cxLen = cx ? cx + 4 : 0;
        var ch = new DataView(new ArrayBuffer(46 + cxLen));
        ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, z64 ? 45 : 20, true); ch.setUint16(6, z64 ? 45 : 20, true); ch.setUint16(8, 0x0800, true);
        ch.setUint16(10, 0, true); ch.setUint16(12, dt.time, true); ch.setUint16(14, dt.date, true); ch.setUint32(16, crcs[i], true);
        ch.setUint32(20, bigSize ? 0xFFFFFFFF : size, true); ch.setUint32(24, bigSize ? 0xFFFFFFFF : size, true);
        ch.setUint16(28, name.length, true); ch.setUint16(30, cxLen, true);
        ch.setUint32(42, bigOff ? 0xFFFFFFFF : offset, true);
        if (cxLen){
          var q = 46;
          ch.setUint16(q, 0x0001, true); ch.setUint16(q + 2, cx, true); q += 4;
          if (bigSize){ setU64(ch, q, size); setU64(ch, q + 8, size); q += 16; }
          if (bigOff){ setU64(ch, q, offset); }
        }
        central.push(ch.buffer.slice(0, 46), name, ch.buffer.slice(46));
        offset += 30 + name.length + lx + size;
      });
      var cdSize = 0;
      central.forEach(function(c){ cdSize += c.byteLength; });
      var cdOff = offset, tail = [];
      if (cdOff >= ZIP64_AT || cdSize >= ZIP64_AT){
        var z = new DataView(new ArrayBuffer(56));
        z.setUint32(0, 0x06064b50, true); setU64(z, 4, 44); z.setUint16(12, 45, true); z.setUint16(14, 45, true);
        setU64(z, 24, entries.length); setU64(z, 32, entries.length); setU64(z, 40, cdSize); setU64(z, 48, cdOff);
        var loc = new DataView(new ArrayBuffer(20));
        loc.setUint32(0, 0x07064b50, true); setU64(loc, 8, cdOff + cdSize); loc.setUint32(16, 1, true);
        tail.push(z.buffer, loc.buffer);
      }
      var end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
      end.setUint32(12, cdSize >= ZIP64_AT ? 0xFFFFFFFF : cdSize, true); end.setUint32(16, cdOff >= ZIP64_AT ? 0xFFFFFFFF : cdOff, true);
      tail.push(end.buffer);
      return new Blob(parts.concat(central, tail), { type: "application/zip" });
    });
  }

  // Reads a zip without loading it (ZIP64 too): returns lazy Blob slices for uncompressed entries.
  function readZipEntries(blob){
    var tailLen = Math.min(blob.size, 65557 + 76);
    var tailStart = blob.size - tailLen;
    return readAB(blob.slice(tailStart)).then(function(ab){
      var dv = new DataView(ab), eocd = -1;
      for (var i = ab.byteLength - 22; i >= 0; i--){ if (dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; } }
      if (eocd < 0) throw new Error("This isn't a zip file.");
      var count = dv.getUint16(eocd + 10, true), cdSize = dv.getUint32(eocd + 12, true), cdOff = dv.getUint32(eocd + 16, true);
      if ((cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF || count === 0xFFFF) && eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50){
        var z64At = getU64(dv, eocd - 12) - tailStart;
        if (z64At >= 0 && dv.getUint32(z64At, true) === 0x06064b50){
          count = getU64(dv, z64At + 32); cdSize = getU64(dv, z64At + 40); cdOff = getU64(dv, z64At + 48);
        }
      }
      return readAB(blob.slice(cdOff, cdOff + cdSize)).then(function(cd){
        var d = new DataView(cd), p = 0, out = {}, dec = new TextDecoder();
        for (var n = 0; n < count; n++){
          if (d.getUint32(p, true) !== 0x02014b50) throw new Error("The zip file looks damaged.");
          var nl = d.getUint16(p + 28, true), xl = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true);
          var csize = d.getUint32(p + 20, true), usize = d.getUint32(p + 24, true), lho = d.getUint32(p + 42, true);
          var x = p + 46 + nl, xEnd = x + xl;
          while (x + 4 <= xEnd){
            var id = d.getUint16(x, true), len = d.getUint16(x + 2, true), q = x + 4;
            if (id === 0x0001){
              if (usize === 0xFFFFFFFF){ usize = getU64(d, q); q += 8; }
              if (csize === 0xFFFFFFFF){ csize = getU64(d, q); q += 8; }
              if (lho === 0xFFFFFFFF){ lho = getU64(d, q); }
            }
            x += 4 + len;
          }
          out[dec.decode(new Uint8Array(cd, p + 46, nl))] = { method: d.getUint16(p + 10, true), csize: csize, lho: lho };
          p += 46 + nl + xl + cl;
        }
        return out;
      });
    }).then(function(index){
      return {
        names: Object.keys(index),
        allStored: Object.keys(index).every(function(k){ return index[k].method === 0; }),
        get: function(name){
          var e = index[name];
          if (!e) return Promise.resolve(null);
          return readAB(blob.slice(e.lho, e.lho + 30)).then(function(ab){
            var d = new DataView(ab), start = e.lho + 30 + d.getUint16(26, true) + d.getUint16(28, true);
            return blob.slice(start, start + e.csize);
          });
        }
      };
    });
  }

  // Resolves the zip Blob; blob.skipped lists media that couldn't be read and were left out.
  function buildZip(indexes, onProgress){
    return Promise.resolve().then(function(){
      var paths = recipePaths();
      var entries = [], jobs = [], skipped = [];
      indexes.forEach(function(i){
        var r = savedRecipes[i], p = paths[i], dir = p.path + "/", t = "\"" + r.title + "\"";
        var docEntry = { path: dir + p.titleFolder + ".docx", blob: null, label: "the Word document of " + t };
        entries.push(docEntry);
        jobs.push(recipeDocx(r).then(function(blob){ docEntry.blob = blob; }));
        if (r.coverImageFile) entries.push({ path: dir + "cover" + extFromFile(r.coverImageFile), blob: r.coverImageFile, optional: true, label: "the cover photo of " + t });
        if (r.videoFile) entries.push({ path: dir + "video" + extFromFile(r.videoFile), blob: r.videoFile, optional: true, label: "the video of " + t });
        (r.extraFiles || []).forEach(function(file, idx){ entries.push({ path: dir + "extra-" + (idx + 1) + extFromFile(file), blob: file, optional: true, label: "extra file " + (idx + 1) + " of " + t }); });
      });
      return Promise.all(jobs).then(function(){ return makeZip(entries, onProgress, { skipped: skipped }); })
        .then(function(blob){ blob.skipped = skipped; return blob; });
    });
  }

  function zipFilename(indexes, partNo, partCount){
    var names = {};
    indexes.forEach(function(i){ names[sanitizeSegment(contributor(savedRecipes[i]).name) || "Unknown Contributor"] = true; });
    var keys = Object.keys(names);
    var base = keys.length === 1 ? "Sauce.it - " + keys[0] : "Sauce.it Recipes";
    if (partCount > 1) base += " - part " + partNo + " of " + partCount;
    else if (indexes.length === 1 && savedRecipes.length > 1) base += " - " + (sanitizeSegment(savedRecipes[indexes[0]].title) || "Recipe");
    return base + ".zip";
  }

  // ---------- export: build, then save on a separate tap ----------

  var built = null;           // { blob, filename } for the full zip
  var partBuilt = {};         // part number -> { blob, filename }
  // iPhone's share sheet loads the whole file into memory (WebKit ShareDataReader reads it as one ArrayBuffer
  // and copies it), and anything of 4 GB or more always fails there. Parts are sized to stay well under that.
  var SHARE_HARD_LIMIT = 4294967295;
  var IOS_SHARE_SOFT_LIMIT = 1024 * 1024 * 1024;
  var PART_TARGET = isIOS ? 700 * 1024 * 1024 : 2 * 1024 * 1024 * 1024;
  var lastHiddenAt = 0;
  document.addEventListener("visibilitychange", function(){ if (document.hidden) lastHiddenAt = Date.now(); });

  function showExportMsg(text, isErr){
    el.exportMsg.textContent = text;
    el.exportMsg.className = "exportMsg" + (isErr ? " err" : "");
    el.exportMsg.hidden = false;
  }

  // What a zip was built from: the recipe objects (an edited recipe is a new object, even with the same storage
  // key) and the contributor details (they name the folders). A zip whose inputs changed is never offered.
  function exportSig(){
    return { recs: savedRecipes.slice(), who: [el.f_name.value.trim(), el.f_handle.value.trim(), el.f_email.value.trim()].join("\n") };
  }
  function sigCurrent(sig){
    if (!sig || sig.recs.length !== savedRecipes.length || sig.who !== exportSig().who) return false;
    for (var i = 0; i < sig.recs.length; i++) if (sig.recs[i] !== savedRecipes[i]) return false;
    return true;
  }
  var buildingAll = false;
  function resetExport(){
    built = null; partBuilt = {};
    if (!buildingAll){
      el.finishBtn.disabled = false;
      el.finishBtn.textContent = "1. Build zip file";
    }
    el.saveZipBtn.hidden = true;
    el.exportMsg.hidden = true;
    el.partList.hidden = true;
    el.partRows.innerHTML = "";
    if (savedRecipes.length > 1) showParts();
  }

  function showFallback(){
    el.fallbackWrap.hidden = false;
    el.fallbackText.value = buildTextForAll();
  }
  el.copyFallbackBtn.addEventListener("click", function(){
    el.fallbackText.focus(); el.fallbackText.select();
    try { el.fallbackText.setSelectionRange(0, el.fallbackText.value.length); } catch(e){}
    var done = function(){ el.copyFallbackBtn.textContent = "Copied"; setTimeout(function(){ el.copyFallbackBtn.textContent = "Copy text"; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(el.fallbackText.value).then(done).catch(function(){ try { document.execCommand("copy"); done(); } catch(e){} });
    } else { try { document.execCommand("copy"); done(); } catch(e){} }
  });

  function explainSaveError(err){
    var code = err && err.code;
    if (code === "declined") return { text: "Saving was cancelled. Tap Save again when ready.", retry: true };
    if (code === "rate_limited") return { text: "A save prompt is already open or was just shown. Wait a few seconds and tap Save again.", retry: true };
    if (code === "too_large") return { text: "This file is too big to save here. Save it in parts below.", retry: false, parts: true };
    if (code === "host_unavailable") return { text: "This app can't save files. Open the link in Safari (or on a computer) and try again.", retry: false };
    return { text: "Couldn't save the file here (" + (code || errDetail(err)) + "). Try opening the link in Safari, or save it in parts below.", retry: true, parts: true };
  }

  function openInBrowserHint(){
    return isIOS ? "open this page in Safari (tap ⋯ or the compass/share icon, then “Open in Safari”)"
                 : "open this page in your browser (Chrome/Safari) from the app's menu";
  }

  // Outside Claude. Resolves { how: "shared" | "download" | "ios-download" | "unverified" }.
  // Only "shared" is confirmed: a download started from <a download> can't be checked from the page.
  function nativeSave(item){
    var size = item.blob.size, file = null, canFiles = false;
    try {
      file = makeFile(item.blob, item.filename, "application/zip");
      canFiles = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
    } catch(e){}
    // iPhone: share sheet ("Save to Files"), except that real Safari downloads big blobs straight to
    // Files > Downloads without loading them into memory. Computers: a normal download (on a Mac the share
    // sheet has no "Save to Files"). In-app browsers elsewhere: share sheet if they have one.
    var useShare = canFiles && size < SHARE_HARD_LIMIT && (isIOS ? !(!inAppName && size > IOS_SHARE_SOFT_LIMIT) : !!inAppName);
    if (useShare){
      return navigator.share({ files: [file] }).then(function(){ return { how: "shared" }; }, function(err){
        var e = new Error((err && err.message) || "share failed");
        e.name = (err && err.name) || "Error"; e.share = true;
        // WebKit reports a file it couldn't load (too big, unreadable video) as AbortError too.
        e.readFailed = e.name === "AbortError" && /read/i.test(e.message);
        throw e;
      });
    }
    return anchorDownload(item);
  }
  function anchorDownload(item){
    try {
      var url = URL.createObjectURL(item.blob);
      var a = document.createElement("a");
      a.href = url; a.download = item.filename; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 10 * 60 * 1000);
      return Promise.resolve({ how: inAppName ? "unverified" : (isIOS ? "ios-download" : "download") });
    } catch(e){ return Promise.reject(e); }
  }

  function saveResultText(res, item, okText){
    if (res.how === "shared") return { text: okText + " (If you chose “Save to Files”, it's in the Files app.)", err: false };
    if (res.how === "ios-download") return { text: "Safari should now ask to download “" + item.filename + "”. Tap Download; the file goes to Files › Downloads (big files take a minute). If nothing was asked, tap Save again.", err: false };
    if (res.how === "download") return { text: "Download of “" + item.filename + "” started; check your Downloads folder.", err: false };
    return { text: "NOT confirmed: " + inAppLabel + " was asked to download “" + item.filename + "”, but it usually ignores this, so it was probably not saved. "
      + (navigator.share ? "If no file appeared, save in parts below (smaller files can go through the share sheet), or " + openInBrowserHint() + "."
                         : "This browser has no share sheet either, so files can't be saved from it: copy the recipe text below, then " + openInBrowserHint() + " and add the photos and videos there."), err: true };
  }
  function saveErrorText(err, item){
    var size = humanSize(item.blob.size), d = errDetail(err);
    if (err && err.name === "AbortError" && !err.readFailed) return "Cancelled. Tap Save again when ready.";
    if (err && err.readFailed) return "The phone couldn't load the " + size + " file for the share sheet (" + d + "). It's usually too big for the phone's memory, or a video can no longer be read. Save it in parts below.";
    if (err && err.name === "NotAllowedError") return "The phone blocked the share sheet (" + d + "). Tap Save again; if it keeps happening, save in parts below" + (inAppName ? " or " + openInBrowserHint() : "") + ".";
    return "Couldn't save the file (" + d + ")." + (inAppName ? " Try saving in parts below, or " + openInBrowserHint() + "." : " Try saving in parts below.");
  }

  // Called directly from the tap, with the zip already built, so iPhone treats it as a user action.
  function saveBlob(item, btn, labelReady, doneMsg, msgFn){
    var say = msgFn || showExportMsg;
    var okText = doneMsg || ("Saved \"" + item.filename + "\". Please send this file back the same way you received the link.");
    if (!inClaude){
      // In an in-app browser on iPhone the share sheet is the only way out, and it can't take very big files.
      if (isIOS && inAppName && item.blob.size > IOS_SHARE_SOFT_LIMIT && !item.sizeWarned){
        item.sizeWarned = true;
        btn.textContent = "Try saving anyway (" + humanSize(item.blob.size) + ")";
        say("This file is " + humanSize(item.blob.size) + ". In " + inAppLabel + ", files over about 1 GB usually fail to save" + (item.blob.size >= SHARE_HARD_LIMIT ? " and 4 GB or more never works" : "") + ". Save in parts below (recommended), or tap again to try anyway.", true);
        if (!msgFn && savedRecipes.length > 1) showParts();
        return;
      }
      btn.disabled = true;
      var p;
      try { p = nativeSave(item); } catch(e){ p = Promise.reject(e); }
      p.then(function(res){
        btn.disabled = false; btn.textContent = labelReady;
        var r = saveResultText(res, item, okText);
        say(r.text, r.err, res.how);
        if (res.how === "unverified" && !navigator.share) showFallback();
      }).catch(function(err){
        btn.disabled = false; btn.textContent = labelReady;
        var cancelled = err && err.name === "AbortError" && !err.readFailed;
        say(saveErrorText(err, item), true);
        if (!cancelled && !msgFn && savedRecipes.length > 1) showParts();
      });
      return;
    }
    if (!downloadsNs){
      // Try once more, then save straight away (the zip is already built, so this is quick).
      btn.disabled = true;
      say("Connecting…", false);
      loadDownloads().then(function(ns){
        btn.disabled = false;
        if (ns){ saveBlob(item, btn, labelReady, doneMsg, msgFn); return; }
        say("Claude doesn't allow saving files from this page on this device. Open the Safari version of this form instead (your recipes can be carried over with a backup file), or copy the text below.", true);
        showFallback();
      });
      return;
    }
    btn.disabled = true;
    var pc;
    try { pc = downloadsNs.save({ filename: item.filename, data: item.blob }); }
    catch(e){ pc = Promise.reject(e); }
    Promise.resolve(pc).then(function(res){
      btn.disabled = false;
      btn.textContent = labelReady;
      say(res && res.status === "delivered" ? "Sent." : okText, false);
    }).catch(function(err){
      btn.disabled = false;
      btn.textContent = labelReady;
      var info = explainSaveError(err);
      say(info.text, true);
      if (msgFn) return;
      if (info.parts && savedRecipes.length > 1) showParts();
      if (!info.retry && !info.parts) showFallback();
    });
  }

  function skippedText(skipped){
    if (!skipped || !skipped.length) return "";
    return " BUT " + skipped.length + " file" + (skipped.length === 1 ? " couldn't" : "s couldn't") + " be read on this phone and " + (skipped.length === 1 ? "was" : "were") + " left out: "
      + skipped.map(function(s){ return s.label + " (" + s.error + ")"; }).join("; ")
      + ". Open that recipe with Edit, choose the photo/video again, tap Save recipe, then build again.";
  }
  function buildFailText(err, startedAt){
    return "Couldn't build the zip (" + errDetail(err) + "). "
      + (lastHiddenAt > startedAt ? "The page went to the background while building, which can stop it on iPhone: keep this page open with the screen on and try again. " : "")
      + (savedRecipes.length > 1 ? "Try saving in parts below." : "");
  }
  // form #13: say what the zip may be missing (incomplete imported recipes, an unsaved recipe in the form).
  function buildNotes(){
    var notes = [];
    var incomplete = savedRecipes.filter(function(r){ return recipeProblems(r).length; }).length;
    if (incomplete) notes.push(plural(incomplete, "recipe") + " in it " + (incomplete === 1 ? "is" : "are") + " missing details (see Saved recipes).");
    if (saving) notes.push("A recipe is still being saved, so it's not in this zip: build again once it says Saved.");
    else if (formDirty() && el.f_title.value.trim()) notes.push("The recipe in the form isn't saved, so it's not in this zip.");
    return notes.length ? " Note: " + notes.join(" ") : "";
  }
  function progressLabel(meta){
    return Math.max(0, Math.min(100, Math.round(meta.percent || 0))) + "%" + (meta.count ? " (file " + (meta.index + 1) + " of " + meta.count + ")" : "");
  }

  el.finishBtn.addEventListener("click", function(){
    if (savedRecipes.length === 0){ showExportMsg("Save at least one recipe first.", true); return; }
    if (!el.f_name.value.trim()){ showExportMsg("Enter your name under \"Your details\" first; it goes into every recipe.", true); smoothScroll(el.f_name); return; }
    var all = savedRecipes.map(function(_, i){ return i; });
    var startedAt = Date.now(), sig = exportSig();
    buildingAll = true;
    el.finishBtn.disabled = true;
    el.finishBtn.textContent = "Building… 0%";
    el.saveZipBtn.hidden = true;
    showExportMsg("Reading the photos and videos. Keep this page open and the screen on; big videos take a while.", false);
    docxFallbacks = 0;
    buildZip(all, function(meta){
      el.finishBtn.textContent = "Building… " + progressLabel(meta);
    }).then(function(blob){
      buildingAll = false;
      if (!sigCurrent(sig)){
        built = null; el.saveZipBtn.hidden = true;
        el.finishBtn.disabled = false; el.finishBtn.textContent = "1. Build zip file";
        showExportMsg("Your recipes or details changed while the zip was being built, so that zip wasn't kept. Tap Build zip file again.", true);
        return;
      }
      built = { blob: blob, filename: zipFilename(all), sig: sig };
      el.finishBtn.disabled = false;
      el.finishBtn.textContent = "Rebuild zip file";
      el.saveZipBtn.textContent = "2. Save zip file (" + humanSize(blob.size) + ")";
      el.saveZipBtn.hidden = false;
      var note = docxFallbacks ? " (The Word documents were made in a simpler format because the Word library didn't load.)" : "";
      showExportMsg("Zip ready. Now tap the green Save button." + note + buildNotes() + skippedText(blob.skipped), !!(blob.skipped && blob.skipped.length));
    }).catch(function(err){
      buildingAll = false;
      el.finishBtn.disabled = false;
      el.finishBtn.textContent = "1. Build zip file";
      showExportMsg(buildFailText(err, startedAt), true);
      if (savedRecipes.length > 1) showParts(); else showFallback();
    });
  });

  el.saveZipBtn.addEventListener("click", function(){
    if (!built) return;
    if (!sigCurrent(built.sig)){ resetExport(); showExportMsg("Your recipes changed since the zip was built. Tap Build zip file again.", true); return; }
    saveBlob(built, el.saveZipBtn, "2. Save zip file (" + humanSize(built.blob.size) + ")");
  });

  function fileBytes(f){ return (f && f.size) || 0; }
  function recipeBytes(r){
    var n = 20000 + fileBytes(r.coverImageFile) + fileBytes(r.videoFile);
    (r.extraFiles || []).forEach(function(f){ n += fileBytes(f); });
    return n;
  }
  // Recipes in order, grouped into parts of about PART_TARGET (a recipe bigger than that is a part on its own).
  // If everything fits in one part, offer one zip per recipe instead.
  function partGroups(){
    var groups = [], cur = null;
    savedRecipes.forEach(function(r, i){
      var b = recipeBytes(r);
      if (!cur || (cur.indexes.length && cur.bytes + b > PART_TARGET)){ cur = { indexes: [], bytes: 0 }; groups.push(cur); }
      cur.indexes.push(i); cur.bytes += b;
    });
    if (groups.length === 1) groups = savedRecipes.map(function(r, i){ return { indexes: [i], bytes: recipeBytes(r) }; });
    return groups;
  }

  function showParts(){
    if (!el.partList.hidden && el.partRows.childNodes.length) return; // keep parts that are already built
    el.partList.hidden = false;
    el.partRows.innerHTML = "";
    var groups = partGroups();
    groups.forEach(function(g, k){
      var row = document.createElement("div"); row.className = "partRow";
      var label = document.createElement("span");
      var first = g.indexes[0], last = g.indexes[g.indexes.length - 1];
      label.textContent = (groups.length === savedRecipes.length ? "" : "Part " + (k + 1) + ": ")
        + (first === last ? (first + 1) + ". " + savedRecipes[first].title : "recipes " + (first + 1) + "–" + (last + 1))
        + " (about " + humanSize(g.bytes) + ")";
      var btn = document.createElement("button"); btn.type = "button"; btn.className = "btn-ghost"; btn.textContent = "Build";
      // A part kept across a quiet re-render (storage status update) is offered for saving straight away.
      if (partBuilt[k] && sigCurrent(partBuilt[k].sig)){ btn.className = "btn-primary btn-save"; btn.textContent = "Save (" + humanSize(partBuilt[k].blob.size) + ")"; }
      btn.addEventListener("click", function(){
        if (partBuilt[k] && sigCurrent(partBuilt[k].sig)){ saveBlob(partBuilt[k], btn, "Save again"); return; }
        if (!el.f_name.value.trim()){ showExportMsg("Enter your name under \"Your details\" first; it goes into every recipe.", true); smoothScroll(el.f_name); return; }
        var startedAt = Date.now(), sig = exportSig();
        btn.disabled = true; btn.textContent = "Building…";
        buildZip(g.indexes, function(meta){ btn.textContent = "Building… " + progressLabel(meta); }).then(function(blob){
          if (!sigCurrent(sig)){
            btn.disabled = false; btn.textContent = "Build";
            showExportMsg("Your recipes or details changed while part " + (k + 1) + " was being built, so it wasn't kept. Build it again.", true);
            return;
          }
          partBuilt[k] = { blob: blob, filename: zipFilename(g.indexes, k + 1, groups.length), sig: sig };
          btn.disabled = false;
          btn.className = "btn-primary btn-save";
          btn.textContent = "Save (" + humanSize(blob.size) + ")";
          if (blob.skipped && blob.skipped.length) showExportMsg("Part " + (k + 1) + " is ready," + skippedText(blob.skipped), true);
        }).catch(function(err){
          btn.disabled = false; btn.textContent = "Build";
          showExportMsg("Couldn't build part " + (k + 1) + " (" + errDetail(err) + ")." + (lastHiddenAt > startedAt ? " Keep this page open with the screen on while building." : ""), true);
        });
      });
      row.appendChild(label); row.appendChild(btn);
      el.partRows.appendChild(row);
    });
  }

  // ---------- autosave on this device (IndexedDB keeps photos and videos too) ----------

  var ready = false, mediaDirty = false, draftTimer = null, dbPromise = null;
  // restoreOk: the saved list was read completely, so it is safe to write "order". draftWritable: same for the draft.
  var restoreOk = false, draftWritable = false;
  function idb(){
    if (dbPromise) return dbPromise;
    var p = new Promise(function(res){
      var settled = false;
      function done(db){ if (settled){ if (db) try { db.close(); } catch(e){} return; } settled = true; if (!db) setTimeout(function(){ if (dbPromise === p) dbPromise = null; }, 0); res(db); }
      // Some iPhone versions never answer indexedDB.open; give up after a while so the page can say so.
      setTimeout(function(){ done(null); }, 6000);
      try {
        var r = indexedDB.open("recipe-intake", 1);
        r.onupgradeneeded = function(){ r.result.createObjectStore("kv"); };
        r.onsuccess = function(){
          var db = r.result;
          // iOS can drop the connection while the app is in the background; open a fresh one next time.
          db.onclose = function(){ if (dbPromise === p) dbPromise = null; };
          db.onversionchange = function(){ try { db.close(); } catch(e){} if (dbPromise === p) dbPromise = null; };
          done(db);
        };
        r.onerror = function(){ done(null); };
        r.onblocked = function(){ done(null); };
      } catch(e){ done(null); }
    });
    dbPromise = p;
    return p;
  }
  var lastStorageError = "";
  // Runs puts and deletes in ONE transaction: all of them are stored, or none. ops: [{ put: key, v: value } | { del: key }]
  function kvTx(ops, retried){
    return idb().then(function(db){
      if (!db){ lastStorageError = "storage unavailable"; return false; }
      return new Promise(function(res){
        var tx = null;
        try {
          tx = db.transaction("kv", "readwrite");
          var store = tx.objectStore("kv");
          ops.forEach(function(o){ if (o.del != null) store["delete"](o.del); else store.put(o.v, o.put); });
        } catch(e){
          lastStorageError = (e && e.name) || "write failed";
          try { if (tx) tx.abort(); } catch(e2){}
          res(e && e.name === "InvalidStateError" ? "reopen" : false);
          return;
        }
        tx.oncomplete = function(){ res(true); };
        tx.onabort = function(){
          var n = (tx.error && tx.error.name) || "write failed";
          lastStorageError = n;
          res(n === "UnknownError" || n === "InvalidStateError" ? "reopen" : false);
        };
      });
    }).then(function(r){
      if (r === "reopen" && !retried){ dbPromise = null; return kvTx(ops, true); }
      return r === true;
    });
  }
  function kvSet(k, v){ return kvTx([{ put: k, v: v }]); }
  function kvDel(k){ return kvTx([{ del: k }]); }
  // Resolves { ok, v }: ok is false when the value could not be READ (not the same as "not there").
  function kvRead(k, retried){
    return idb().then(function(db){
      if (!db) return { ok: false, v: null, noDb: true };
      return new Promise(function(res){
        try {
          var rq = db.transaction("kv", "readonly").objectStore("kv").get(k);
          rq.onsuccess = function(){ res({ ok: true, v: rq.result == null ? null : rq.result }); };
          rq.onerror = function(ev){ if (ev && ev.preventDefault) ev.preventDefault(); res({ ok: false, v: null }); };
        } catch(e){ res({ ok: false, v: null }); }
      });
    }).then(function(r){
      if (!r.ok && !r.noDb && !retried){ dbPromise = null; return kvRead(k, true); }
      return r;
    });
  }
  function kvGet(k){ return kvRead(k).then(function(r){ return r.v; }); }
  // Lists the "rec:" keys actually in storage, to find recipes that are stored but missing from "order".
  function listRecKeys(){
    return idb().then(function(db){
      if (!db) return { ok: false, v: [] };
      return new Promise(function(res){
        try {
          var store = db.transaction("kv", "readonly").objectStore("kv");
          var range = IDBKeyRange.bound("rec:", "rec:￿");
          if (store.getAllKeys){
            var rq = store.getAllKeys(range);
            rq.onsuccess = function(){ res({ ok: true, v: rq.result || [] }); };
            rq.onerror = function(ev){ if (ev && ev.preventDefault) ev.preventDefault(); res({ ok: false, v: [] }); };
          } else {
            var out = [], cur = store.openCursor(range);
            cur.onsuccess = function(){ var c = cur.result; if (c){ out.push(c.key); c["continue"](); } else res({ ok: true, v: out }); };
            cur.onerror = function(ev){ if (ev && ev.preventDefault) ev.preventDefault(); res({ ok: false, v: [] }); };
          }
        } catch(e){ res({ ok: false, v: [] }); }
      });
    });
  }

  // ---------- per-recipe storage ----------
  // Each recipe (with its photo and video) is its own record, and "order" lists them. Saving one recipe
  // writes only that recipe, in the same transaction as the updated "order", so a save is either fully
  // stored or not at all (an app switch can no longer leave a stored recipe that the list doesn't mention).
  // Recipes stored by versions up to 1.2 stay in the old "recipes" list untouched and are referenced as "L:<index>".
  function newId(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  var pendingRecs = {};      // key -> recipe not yet stored (kept until a write succeeds, retried on the next commit)
  var clearDraftWith = {};   // QA FIX: key -> true: the form was cleared by this save; store the empty draft with the recipe
  var pendingDels = {};      // "rec:<id>" records to delete once "order" no longer lists them
  var storedKeys = {};       // "R:<id>" keys known to exist in storage
  var unreadableRefs = [];   // [{ k, after }]: refs in "order" that couldn't be read this time; kept in "order" (in place) so they aren't dropped
  var legacyLen = 0;         // length of the old "recipes" list when it was read
  var legacyFpNow = [];      // QA FIX: text fingerprint of each old-list entry as read, so an older copy of the page that shifts the list is noticed
  function legacyFpInfo(refs){ var m = {}; refs.forEach(function(k){ k = k && k.k ? k.k : k; if (typeof k === "string" && k.indexOf("L:") === 0) m[k] = legacyFpNow[+k.slice(2)] || ""; }); return { all: legacyFpNow.slice(), refs: m }; }
  var commitQueue = Promise.resolve(true);
  var restoreDone = null;    // set below; commits wait for it so an early save can't be overwritten by the restore

  // The order to store. Unstored new recipes are left out except "include", so "order" never points at a missing record.
  function orderRefs(include){
    var out = savedRecipes.map(function(r){ return r._key; }).filter(function(k){
      return k.indexOf("L:") === 0 || storedKeys[k] || k === include;
    });
    unreadableRefs.forEach(function(u){
      var at = u.after ? out.indexOf(u.after) : -1;
      if (at === -1 && u.after) out.push(u.k); else out.splice(at + 1, 0, u.k);
    });
    return out;
  }
  // v1.5: the trash list, the permanently deleted keys and the recipe count are written with "order", in the same transaction.
  function orderOps(include){
    var oR = orderRefs(include), tR = trashRefs(include);
    return [{ put: "order", v: oR }, { put: "legacyCount", v: legacyLen }, { put: "trash", v: tR }, { put: "legacyFps", v: legacyFpInfo(oR.concat(tR)) },
      { put: "gone", v: tombstones.slice(-500) }, { put: "count", v: savedRecipes.length }];
  }
  function hasPending(){ return Object.keys(pendingRecs).length > 0 || Object.keys(pendingDels).length > 0; }

  function storageWarn(on, text){
    if (on){
      el.storageWarn.textContent = text || ("Couldn't store the latest changes on this phone (" + (lastStorageError || "storage error") + "). The phone may be out of space for this page. Don't close the page: build the zip (or a backup) now, then free up space.");
      el.storageWarn.hidden = false;
    } else {
      el.storageWarn.hidden = true;
    }
    showStorageInfo();
  }
  // Queues the given recipes (and a removal) and stores everything still pending, one commit at a time.
  // Resolves true only if everything pending is stored.
  function commitRecipes(changed, removedKey){
    (changed || []).forEach(function(r){ pendingRecs[r._key] = r; });
    // v1.5: a removed recipe is not deleted; "order" drops it and "trash" lists it (same transaction).
    // One that was never stored (e.g. too big for the phone) is not retried; its text stays in the trash and the backup copy.
    if (removedKey) delete pendingRecs[removedKey];
    commitQueue = commitQueue.then(flushStorage, flushStorage);
    return commitQueue;
  }
  function flushStorage(){
    return restoreDone.then(function(){
      // Each recipe is tried on its own: one that doesn't fit (a huge video) must not keep the others off the phone.
      var chain = Promise.resolve(true), allOk = true;
      Object.keys(pendingRecs).forEach(function(k){
        chain = chain.then(function(){
          var r = pendingRecs[k];
          if (!r || (findIndex(k) === -1 && !trashEntry(k))){ delete pendingRecs[k]; return true; }
          var ops = [{ put: "rec:" + k.slice(2), v: r }];
          if (clearDraftWith[k]){ delete clearDraftWith[k]; if (draftWritable && !formDirty()){ ops.push({ put: "draftText", v: draftText() }, { put: "draftMedia", v: {} }); mediaDirty = false; } }
          // The recipe's earlier versions are stored with it.
          var hist = histories[k];
          if (histDirty[k] && hist && !histBlocked[k]) ops.push({ put: "hist:" + k.slice(2), v: hist });
          // Without a complete read of the list, only add records (the next load picks them up); never rewrite "order".
          if (restoreOk) ops = ops.concat(orderOps(k));
          return kvTx(ops).then(function(ok2){
            if (ok2){ storedKeys[k] = true; if (pendingRecs[k] === r) delete pendingRecs[k]; if (histories[k] === hist) delete histDirty[k]; }
            else allOk = false;
            return ok2;
          });
        });
      });
      return chain.then(function(){
        if (!restoreOk){ lastStorageError = "the saved list couldn't be read"; return false; }
        var ops = orderOps(null), dels = Object.keys(pendingDels);
        dels.forEach(function(d){ ops.push({ del: d }); });
        return kvTx(ops).then(function(ok2){
          if (ok2) dels.forEach(function(d){ delete pendingDels[d]; if (d.indexOf("rec:") === 0) delete storedKeys["R:" + d.slice(4)]; });
          return ok2 && allOk;
        });
      }).then(function(ok){
        if (!restoreOk) storageWarn(true, "Your saved recipes couldn't be read on this load, so the list was not changed on the phone. New recipes are kept as separate records and will reappear after you reopen the page. Make a backup now, then close and reopen the page.");
        else storageWarn(!ok);
        renderSavedQuietly();
        return ok;
      });
    });
  }
  // Re-renders the list (to show or clear "NOT stored") without throwing away a zip that is already built.
  function renderSavedQuietly(){ renderSavedList(); }
  function showStorageInfo(){
    try {
      if (!(navigator.storage && navigator.storage.estimate)) return;
      Promise.all([navigator.storage.estimate(), navigator.storage.persisted ? navigator.storage.persisted().catch(function(){ return false; }) : Promise.resolve(false)]).then(function(r){
        var e = r[0];
        if (!e || !e.usage) { el.storageInfo.textContent = ""; return; }
        el.storageInfo.textContent = "Stored on this phone: " + humanSize(e.usage) + (e.quota ? " (this page may use up to about " + humanSize(e.quota) + ")" : "") + "."
          + (r[1] ? "" : " The phone may clear this page's storage if it runs low on space or the page isn't opened for a while, so make a backup file now and then.");
      }).catch(function(){});
    } catch(e){}
  }

  function persistDetails(){ if (ready){ kvSet("details", { name: el.f_name.value, handle: el.f_handle.value, email: el.f_email.value }); mirrorNow(); } }
  function draftText(){
    syncItemsFromDom();
    return {
      title: el.f_title.value, description: el.f_description.value, prep: el.f_prep.value, cook: el.f_cook.value,
      servings: el.f_servings.value, bulk: el.f_bulkIngredients.value, method: el.f_methodText.value,
      items: items.map(function(it){ return { qty: it.qty, unit: it.unit, name: it.name }; }),
      // editingKey is what this version reads; editingIndex is kept for backups (it matches the backup's recipe order).
      editingKey: editingKey, editingIndex: editingKey ? findIndex(editingKey) : null
    };
  }
  function sameMedia(r){
    var ex = r.extraFiles || [];
    if (r.coverImageFile !== currentCoverFile || r.videoFile !== currentVideoFile || ex.length !== currentExtraFiles.length) return false;
    for (var i = 0; i < ex.length; i++) if (ex[i] !== currentExtraFiles[i]) return false;
    return true;
  }
  function persistDraft(){
    if (!ready) return;
    var dt = draftText();
    watchDraftLoss(dt);   // v1.5: a big deletion keeps the previous text in the draft history
    mirrorDraft(dt);      // v1.5: synchronous text copy of the draft
    if (!draftWritable) return;
    kvSet("draftText", dt).then(function(ok){ if (!ok) storageWarn(true); });
    if (mediaDirty){
      mediaDirty = false;
      var m = { cover: currentCoverFile, video: currentVideoFile, extra: currentExtraFiles.slice() };
      // Editing a stored recipe without changing its media: point at it instead of storing another copy of the video.
      var at = findIndex(editingKey), r = at === -1 ? null : savedRecipes[at];
      if (r && (r._key.indexOf("L:") === 0 || storedKeys[r._key]) && !pendingRecs[r._key] && sameMedia(r)) m = { sameAs: r._key };
      kvSet("draftMedia", m).then(function(ok){ if (!ok){ mediaDirty = true; storageWarn(true); } });
    }
  }
  function scheduleDraft(){ if (!ready) return; clearTimeout(draftTimer); draftTimer = setTimeout(persistDraft, 500); }
  function markMedia(){ mediaDirty = true; scheduleDraft(); }

  el.formCard.addEventListener("input", scheduleDraft);
  el.formCard.addEventListener("change", scheduleDraft);
  el.formCard.addEventListener("click", function(){ setTimeout(scheduleDraft, 0); });
  el.f_name.addEventListener("input", persistDetails);
  el.f_handle.addEventListener("input", persistDetails);
  el.f_email.addEventListener("input", persistDetails);
  // Details shown in Saved recipes and in the zip follow the fields, so refresh the list when they change.
  // Only zips that were built with the old details are dropped; with nothing built the parts list is left alone,
  // so a tap on a part's Build button right after typing (which fires "change" first) still lands on that button.
  function detailsChanged(){
    var stale = !!(built && !sigCurrent(built.sig));
    Object.keys(partBuilt).forEach(function(k){ if (!sigCurrent(partBuilt[k].sig)) stale = true; });
    if (stale) resetExport();
    renderSavedList();
  }
  [el.f_name, el.f_handle, el.f_email].forEach(function(f){ f.addEventListener("change", detailsChanged); });
  window.addEventListener("pagehide", function(){ if (ready){ clearTimeout(draftTimer); persistDraft(); } });
  document.addEventListener("visibilitychange", function(){
    if (!ready) return;
    if (document.hidden){ clearTimeout(draftTimer); persistDraft(); }
    else if (hasPending()) commitRecipes();   // retry anything that failed earlier
  });

  function setBackupMsg(text, isErr){ el.backupMsg.textContent = text; el.backupMsg.className = isErr ? "warnText" : "hintText"; }

  function isBlob(b){ return !!b && typeof b === "object" && typeof b.size === "number" && typeof b.slice === "function"; }
  // Makes a stored recipe safe to show; returns null if it isn't a recipe at all.
  function fixStoredRecipe(r){
    if (!r || typeof r !== "object" || Array.isArray(r)) return null;
    r.title = String(r.title || "Untitled recipe"); r.name = String(r.name || ""); r.handle = String(r.handle || "");
    r.description = String(r.description || ""); r.tags = String(r.tags || "");
    r.prepTime = String(r.prepTime || ""); r.cookTime = String(r.cookTime || ""); r.servings = String(r.servings || "");
    r.ingredients = (Array.isArray(r.ingredients) ? r.ingredients : []).filter(function(it){ return it && typeof it === "object"; })
      .map(function(it){ return { qty: String(it.qty == null ? "" : it.qty), unit: String(it.unit || ""), name: String(it.name || "") }; });
    r.steps = (Array.isArray(r.steps) ? r.steps : []).map(function(s){ return String(s == null ? "" : s); }).filter(Boolean);
    if (!isBlob(r.coverImageFile)) r.coverImageFile = null;
    if (!isBlob(r.videoFile)) r.videoFile = null;
    r.extraFiles = (Array.isArray(r.extraFiles) ? r.extraFiles : []).filter(isBlob);
    if (r.mediaMissing != null && !Array.isArray(r.mediaMissing)) delete r.mediaMissing;
    if (Array.isArray(r.mediaMissing)) r.mediaMissing = r.mediaMissing.filter(function(m){ return m && typeof m === "object"; });
    return r;
  }

  // list: recipes the draft's editingIndex refers to (a backup's own recipes when importing).
  function fillDraft(d, media, list){
    d = d || {};
    el.f_title.value = d.title || ""; el.f_description.value = d.description || "";
    el.f_prep.value = normalizeTime(d.prep); el.f_cook.value = normalizeTime(d.cook);
    el.f_servings.value = d.servings || ""; el.f_bulkIngredients.value = d.bulk || ""; el.f_methodText.value = d.method || "";
    var ilist = normalizeIngredients(d.items);
    items = ilist.length ? ilist.concat(ilist[ilist.length-1].name ? [emptyItem()] : []) : [emptyItem()];
    renderIngredients();
    media = (media && typeof media === "object") ? media : {};
    if (media.sameAs){
      var src = savedRecipes[findIndex(media.sameAs)];
      media = src ? { cover: src.coverImageFile, video: src.videoFile, extra: src.extraFiles } : {};
    }
    if (isBlob(media.cover)) showCoverPreview(media.cover, "Restored."); else clearCoverPreview();
    if (isBlob(media.video)) showVideoPreview(media.video); else clearVideoPreview();
    currentExtraFiles = (Array.isArray(media.extra) ? media.extra : []).filter(isBlob);
    renderExtraMediaList();
    var key = null;
    if (list){
      var byIndex = typeof d.editingIndex === "number" ? list[d.editingIndex] : null;
      key = byIndex ? byIndex._key : null;
    } else if (typeof d.editingKey === "string"){
      key = d.editingKey;
    } else if (typeof d.editingIndex === "number"){
      // drafts written by versions up to 1.3 stored a position in the list as it was then
      key = savedRecipes[d.editingIndex] ? savedRecipes[d.editingIndex]._key : null;
    }
    editingKey = findIndex(key) !== -1 ? key : null;
    formGen++;
    draftBaseline = null;
    el.formHeading.textContent = editingKey ? "Editing: " + savedRecipes[findIndex(editingKey)].title : "New recipe";
  }

  // ---------- v1.5: nothing gets lost ----------
  // 1. Remove = move to History & trash (record, photo and video kept). Editing keeps the previous TEXT
  //    (media is never copied: a version only refers to its files by name and size).
  // 2. A text-only copy of every recipe is written to localStorage synchronously after every change, so it
  //    survives an app switch in the middle of an IndexedDB write.
  // 3. On every load the stored recipes are compared with that copy; anything missing can be restored with one tap.
  // 4. "Send text backup" puts a small .json of all recipe text off the phone (share sheet / copy).
  var trashList = [];        // [{ k, removedAt, title, r }] newest first
  var trashUnreadable = [];  // trash refs whose record couldn't be read this time (written back unchanged)
  var histories = {};        // key -> [{ at, rec: text }] earlier versions, newest first
  var histDirty = {};        // key -> true: store the history together with the recipe
  var histBlocked = {};      // key -> true: the stored history couldn't be read, so it is never overwritten
  var tombstones = [];       // keys emptied from the trash on purpose (not "missing")
  var draftHist = [];        // [{ at, d }] earlier drafts (text), newest first
  var draftHistMedia = {};   // at -> { cover, video, extra }: this visit only, files are never copied
  var draftBaseline = null;  // last draft written, to notice a big deletion
  var lastTextBackup = null; // { at, how, fps }
  var integrity = null;      // what the load-time check found
  var mirrorReady = false, mirrorFrozen = false, mirrorProblem = "", lastMirrorRecSig = null;
  var HIST_MAX = 10, DRAFT_HIST_MAX = 5, MIRROR_SLOTS = 3, LSP = "recipe-intake:";
  var MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  function lsGet(k){ try { return window.localStorage.getItem(LSP + k); } catch(e){ return null; } }
  function lsJson(k){ var t = lsGet(k); if (!t) return null; try { return JSON.parse(t); } catch(e){ return null; } }
  function lsSet(k, t){ try { window.localStorage.setItem(LSP + k, t); return true; } catch(e){ return false; } }
  function lsDel(k){ try { window.localStorage.removeItem(LSP + k); } catch(e){} }

