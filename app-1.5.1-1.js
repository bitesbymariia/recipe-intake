(function(){
  "use strict";

  var UNITS = ["grams","ounces","liters","milliliters","tablespoon","teaspoon","cup","piece","slice","pinch"];
  var TIMES = ["5 min","10 min","15 min","20 min","30 min","45 min","1 hr","1.5 hr","2 hr","3 hr","4 hr"];

  function emptyItem(){ return { qty:"", unit:"", name:"" }; }

  var items = [emptyItem()];
  var currentSteps = [];
  var currentTags = "";
  var savedRecipes = [];
  // The recipe being edited is tracked by its storage key, not its position: positions shift when a recipe is removed.
  var editingKey = null;
  var formGen = 0;
  var showRowErrors = false;
  function findIndex(key){
    if (!key) return -1;
    for (var i = 0; i < savedRecipes.length; i++) if (savedRecipes[i]._key === key) return i;
    return -1;
  }

  // Capabilities are resolved once at load, so the save call can run directly inside a tap.
  var sampleNs = null, downloadsNs = null, downloadsChecked = false;
  // window.claude can be injected after this script runs, so wait for it instead of checking once.
  // Inside Claude the page runs in a frame; opened directly in Safari it doesn't, and then it uses the iOS share sheet.
  var inClaude = (function(){ try { return window.self !== window.top; } catch(e){ return true; } })();
  // In-app browsers (Telegram, Instagram, ...) are WKWebView / Android WebView: <a download> is often ignored
  // there, and what is stored here stays inside that app (Safari can't see it).
  var UA = navigator.userAgent || "";
  var isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var inAppName = (function(){
    if (inClaude) return "";
    if (/Telegram/i.test(UA) || window.TelegramWebviewProxy || (window.Telegram && window.Telegram.WebView)) return "Telegram";
    if (/Instagram/.test(UA)) return "Instagram";
    if (/FBAN|FBAV|FB_IAB|FBIOS/.test(UA)) return "Facebook";
    if (/WhatsApp/i.test(UA)) return "WhatsApp";
    if (/MicroMessenger/.test(UA)) return "WeChat";
    if (/Line\//.test(UA)) return "LINE";
    if (/musical_ly|TikTok|BytedanceWebview/i.test(UA)) return "TikTok";
    if (/Snapchat/i.test(UA)) return "Snapchat";
    if (/GSA\//.test(UA)) return "the Google app";
    if (isIOS && !/Safari\//.test(UA)) return "this app";
    if (/; wv\)/.test(UA)) return "this app";
    return "";
  })();
  var inAppLabel = inAppName === "this app" ? "this app's built-in browser" : inAppName + "'s built-in browser";
  function waitForClaude(ms){
    if (!inClaude && !(window.claude && window.claude.use)) return Promise.resolve(false);
    return new Promise(function(resolve){
      var start = Date.now();
      (function tick(){
        if (window.claude && typeof window.claude.use === "function") return resolve(true);
        if (Date.now() - start > ms) return resolve(false);
        setTimeout(tick, 150);
      })();
    });
  }
  function useCap(name){
    return waitForClaude(15000).then(function(ok){
      if (!ok) return null;
      try { return Promise.resolve(window.claude.use(name)).catch(function(){ return null; }); }
      catch(e){ return null; }
    });
  }
  var samplePromise = useCap("sample").then(function(ns){ sampleNs = ns; return ns; });
  function loadDownloads(){
    return useCap("downloads").then(function(ns){ if (ns) downloadsNs = ns; downloadsChecked = true; return ns; });
  }
  loadDownloads();

  var UNIT_ALIASES = {
    "g":"grams","gram":"grams","grams":"grams","gr":"grams",
    "oz":"ounces","ounce":"ounces","ounces":"ounces",
    "l":"liters","liter":"liters","liters":"liters","litre":"liters","litres":"liters",
    "ml":"milliliters","milliliter":"milliliters","milliliters":"milliliters","millilitre":"milliliters","millilitres":"milliliters",
    "tbsp":"tablespoon","tbsps":"tablespoon","tbs":"tablespoon","tablespoon":"tablespoon","tablespoons":"tablespoon",
    "tsp":"teaspoon","tsps":"teaspoon","teaspoon":"teaspoon","teaspoons":"teaspoon",
    "cup":"cup","cups":"cup",
    "piece":"piece","pieces":"piece","pc":"piece","pcs":"piece",
    "slice":"slice","slices":"slice",
    "pinch":"pinch","pinches":"pinch",
    // Ukrainian / Russian abbreviations (dots and spaces are removed before lookup, so "ст. л." is "стл")
    "г":"grams","гр":"grams","грам":"grams","грами":"grams","грамів":"grams",
    "мл":"milliliters","л":"liters","літр":"liters","літра":"liters","літри":"liters","літрів":"liters",
    "стл":"tablespoon","чл":"teaspoon",
    "склянка":"cup","склянки":"cup","склянок":"cup","стакан":"cup","стакана":"cup",
    "шт":"piece","штука":"piece","штуки":"piece","штук":"piece",
    "скибка":"slice","скибки":"slice","скибок":"slice",
    "дрібка":"pinch","дрібки":"pinch","щіпка":"pinch","щіпки":"pinch","щепотка":"pinch"
  };
  // Units that aren't in the dropdown but convert exactly into one that is.
  var UNIT_SCALE = {
    "kg":["grams",1000],"kgs":["grams",1000],"kilo":["grams",1000],"kilos":["grams",1000],"kilogram":["grams",1000],"kilograms":["grams",1000],"кг":["grams",1000],
    "lb":["ounces",16],"lbs":["ounces",16],"pound":["ounces",16],"pounds":["ounces",16]
  };
  var FRACTION_CHARS = "½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞";
  var FRACTION_VALUES = [1/2,1/3,2/3,1/4,3/4,1/5,2/5,3/5,4/5,1/6,5/6,1/8,3/8,5/8,7/8];
  var NUM_SRC = "(?:[0-9]+\\s+[0-9]+\\/[0-9]+|[0-9]+\\/[0-9]+|[0-9]+(?:[.,][0-9]+)?\\s?[" + FRACTION_CHARS + "]?|[" + FRACTION_CHARS + "])";
  var WORD_SRC = "[A-Za-z\\u0400-\\u04FF]+";
  var QTY_RE = new RegExp("^(" + NUM_SRC + ")(?:\\s*(?:-|–|—|to|до)\\s*(" + NUM_SRC + "))?\\s*(" + WORD_SRC + "\\.?(?:\\s?[A-Za-z\\u0400-\\u04FF]{1,2}\\.)?)?\\s*(.*)$");

  // "1 1/2", "1½", "1 ½", "3/4", "0,5", "0.5" -> number; anything else (incl. "1,000") -> NaN
  function parseQtyText(t){
    t = String(t == null ? "" : t).replace(/\s+/g, " ").trim();
    if (!t) return NaN;
    var total = 0, fi = FRACTION_CHARS.indexOf(t.charAt(t.length - 1)), m;
    if (fi > -1){ total = FRACTION_VALUES[fi]; t = t.slice(0, -1).trim(); if (!t) return total; }
    if ((m = t.match(/^([0-9]+) ([0-9]+)\/([0-9]+)$/))) return +m[3] ? total + (+m[1]) + (+m[2]) / (+m[3]) : NaN;
    if ((m = t.match(/^([0-9]+)\/([0-9]+)$/))) return +m[2] ? total + (+m[1]) / (+m[2]) : NaN;
    if (/^[0-9]+,[0-9]{3}$/.test(t)) return NaN; // "1,000" or "1,500": thousands or decimal? Let the cook decide.
    t = t.replace(",", ".");
    return /^[0-9]+(\.[0-9]+)?$/.test(t) ? total + parseFloat(t) : NaN;
  }
  // Fit a number into the 4-character qty box without changing its size (12500 -> "" rather than "1250").
  function fitQty(n){
    if (!(n > 0) || !isFinite(n)) return "";
    for (var d = 2; d >= 0; d--){
      var f = Math.pow(10, d), txt = String(Math.round(n * f) / f);
      if (txt.length <= 4 && +txt > 0) return txt;
    }
    return "";
  }
  function unitKey(u){ return String(u == null ? "" : u).toLowerCase().replace(/[.\s]/g, ""); }

  function ingredientFromParts(qtyRaw, unitRaw, name){
    var key = unitKey(unitRaw), unit = "", factor = 1;
    if (UNIT_SCALE[key]){ unit = UNIT_SCALE[key][0]; factor = UNIT_SCALE[key][1]; }
    else if (UNITS.indexOf(key) > -1) unit = key;
    else if (UNIT_ALIASES[key]) unit = UNIT_ALIASES[key];
    name = String(name == null ? "" : name).trim();
    if (key && !unit) name = (String(unitRaw).trim() + " " + name).trim(); // not a unit (e.g. "large"): keep the word
    else if (unit) name = name.replace(/^of\s+/i, "");
    var n = parseQtyText(qtyRaw);
    name = name.replace(/^[,\-–]\s*/, "").replace(/\s+([,.;:])/g, "$1").trim();
    return { qty: isNaN(n) ? "" : fitQty(n * factor), unit: unit, name: name };
  }

  function parseIngredientLine(line){
    // drop list bullets and "1)" / "1." numbering that people paste with their lists
    line = String(line == null ? "" : line).replace(/^\s*(?:[-–—•●*·▪]|[0-9]+[.)](?=\s))\s*/, "").trim();
    if (!line) return null;
    var m = line.match(QTY_RE), qtyRaw = "", unitRaw = "", rest = line;
    if (m){
      qtyRaw = m[1]; unitRaw = m[3] || ""; rest = m[4] || "";
      if (m[2]){ // a range such as "2-3": use the higher number, like the AI parser does
        var a = parseQtyText(m[1]), b = parseQtyText(m[2]);
        qtyRaw = (isNaN(a) || isNaN(b)) ? "x" : String(Math.max(a, b));
      }
    } else {
      // "a pinch of salt", "a cup of milk", "дрібка солі"
      var w = line.match(new RegExp("^(?:(a|an|one)\\s+)?(" + WORD_SRC + "\\.?)\\s+(.+)$", "i"));
      var al = w && UNIT_ALIASES[unitKey(w[2])];
      if (al && (w[1] || al === "pinch")){ qtyRaw = "1"; unitRaw = w[2]; rest = w[3]; }
    }
    var it = ingredientFromParts(qtyRaw, unitRaw, rest);
    // If the amount couldn't be read, keep the line exactly as typed so nothing is lost; the row shows red.
    if (qtyRaw && !it.qty) return { qty: "", unit: "", name: line };
    if (!it.name) it.name = line;
    return it;
  }

  function parseMethodLine(line){
    return line.replace(/^\s*(step\s*[0-9]+\s*[:.)-]?|[0-9]+\s*[.):-]|[-•●])\s*/i, "").trim();
  }

  function cleanParsedIngredient(it){
    it = it || {};
    return ingredientFromParts(it.qty, it.unit, it.name);
  }

  function withTimeout(p, ms){
    return Promise.race([p, new Promise(function(res){ setTimeout(function(){ res(null); }, ms); })]);
  }

  function askJson(prompt){
    return withTimeout(samplePromise.then(function(s){
      if (!s || typeof s.json !== "function") return null;
      return s.json(prompt, { modelTier: "quick" }).catch(function(){ return null; });
    }).catch(function(){ return null; }), 45000);
  }
  function askText(prompt){
    return withTimeout(samplePromise.then(function(s){
      if (!s) return null;
      return s(prompt, { modelTier: "quick" }).then(function(r){ return r && r.text ? r.text : null; }).catch(function(){ return null; });
    }).catch(function(){ return null; }), 45000);
  }

  function parseIngredientsWithAI(rawText){
    var prompt = "Parse this pasted list of recipe ingredients into a JSON array of objects, one per ingredient "
      + "line, each shaped exactly as {\"qty\": string, \"unit\": string, \"name\": string}.\n\n"
      + "Rules:\n"
      + "- \"unit\" must be exactly one of these words: " + UNITS.join(", ") + ".\n"
      + "- \"qty\" is a plain number written as a string, at most 4 characters, e.g. \"100\", \"0.5\", \"2.5\", \"12\".\n"
      + "- If a line gives a range such as \"5-6\", use the higher number as qty.\n"
      + "- If a line names a vague countable item with no stated unit (e.g. \"a lemon\", \"an onion\"), use unit \"piece\" and qty \"1\" unless a count is given.\n"
      + "- If a line says \"a pinch\" or another vague small amount, use unit \"pinch\" and a sensible small qty.\n"
      + "- \"name\" is the ingredient name only, in clean natural English, with the quantity and unit text removed.\n"
      + "- Keep the same order as the input, one object per non-empty line.\n"
      + "- Reply with only the JSON array, nothing else.\n\n"
      + "Ingredient lines:\n" + rawText;
    return askJson(prompt).then(function(result){
      if (!Array.isArray(result)) return null;
      var out = result.map(cleanParsedIngredient).filter(function(it){ return it.name; });
      return out.length ? out : null;
    });
  }

  // No regex lookbehind here: older iPhone Safari can't parse it and the whole page would stop working.
  // A capital letter in any alphabet (Latin, Cyrillic, Greek...), or a digit.
  function startsSentence(ch){
    if (!ch) return false;
    if (/[0-9]/.test(ch)) return true;
    return ch !== ch.toLowerCase() && ch === ch.toUpperCase();
  }
  function fallbackSplitSteps(text){
    var lines = text.split(/\n+/).map(function(l){ return parseMethodLine(l.trim()); }).filter(Boolean);
    if (lines.length > 1) return lines;
    var flat = text.replace(/\s+/g, " ").trim();
    var sentences = [], buf = "";
    for (var i = 0; i < flat.length; i++){
      var ch = flat.charAt(i);
      buf += ch;
      if ((ch === "." || ch === "!" || ch === "?" || ch === "…") && flat.charAt(i+1) === " " && startsSentence(flat.charAt(i+2))
          && !/^(?:step\s*)?[0-9]+\.$/i.test(buf.trim())){ // don't cut "1." / "Step 2." off as a step of its own
        sentences.push(buf.trim()); buf = ""; i++;
      }
    }
    if (buf.trim()) sentences.push(buf.trim());
    sentences = sentences.map(function(x){ return x.replace(/^(?:step\s*[0-9]+\s*[:.)-]?|[0-9]+[.)])\s+/i, "").trim(); }).filter(Boolean);
    return sentences.length ? sentences : (flat ? [flat] : []);
  }

  function parseStepsWithAI(rawText){
    var prompt = "Split this recipe method into clear numbered steps, as a JSON array of strings, one step per "
      + "array item, kept in the order they should be done. Keep each step a complete instruction in the cook's "
      + "own words where possible. Do not add instructions or ingredients that are not mentioned, and do not "
      + "merge two actions that belong in a different order into one step. Reply with only the JSON array of "
      + "strings, nothing else.\n\nMethod:\n" + rawText;
    return askJson(prompt).then(function(result){
      if (!Array.isArray(result)) return null;
      var out = result.map(function(x){ return String(x || "").trim(); }).filter(Boolean);
      return out.length ? out : null;
    });
  }

  function resolveSteps(rawText){
    rawText = (rawText || "").trim();
    if (!rawText) return Promise.resolve([]);
    return parseStepsWithAI(rawText).then(function(aiSteps){
      return (aiSteps && aiSteps.length) ? aiSteps : fallbackSplitSteps(rawText);
    });
  }

  var currentCoverFile = null, currentVideoFile = null, currentCoverUrl = null, currentVideoUrl = null;
  var currentExtraFiles = [];
  // Each cover pick gets a number; a crop that finishes after the form moved on (another pick, Remove,
  // Clear, Save, Edit) is thrown away instead of landing in the wrong recipe.
  var coverJob = 0, coverPending = false;

  var el = {};
  ["f-title","f-name","f-handle","f-email","f-description","f-prep","f-cook","f-servings","f-cover","f-video",
   "f-bulkIngredients","parseIngredientsBtn","f-methodText",
   "ingredientsWrap","addIngredientBtn","clearBtn","saveBtn","formMsg",
   "formHeading","savedCard","savedList","savedEmpty",
   "fallbackWrap","fallbackText","copyFallbackBtn","addAnotherBtn","finishBtn","saveZipBtn",
   "coverPreviewWrap","coverPreviewImg","coverFileName","coverRatioNote","removeCoverBtn",
   "videoPreviewWrap","videoPreviewEl","videoFileName","removeVideoBtn","formCard","exportMsg",
   "f-extra","extraMediaList","partList","partRows",
   "importInput","backupBtn","backupSaveBtn","backupMsg","storageWarn","storageInfo","inAppWarn",
   "integrityWarn","integrityHead","integrityList","integrityText","restoreMirrorBtn","hideMirrorBtn",
   "textBackupBtn","copyBackupBtn","textBackupInfo","textBackupNudge","textBackupMsg","mirrorWarn",
   "pasteToggleBtn","pasteWrap","pasteText","pasteLoadBtn","restoreDraftBtn","afterSaveBackup","afterSaveBackupBtn",
   "savedMsg","savedMsgText","undoRemoveBtn","historyCard","trashList","trashEmpty","emptyTrashBtn","versionList","versionsEmpty"
  ].forEach(function(id){ el[id.replace(/^f-/,"f_")] = document.getElementById(id); });

  function fillSelect(sel, options){
    options.forEach(function(t){
      var o = document.createElement("option"); o.value = t; o.textContent = t; sel.appendChild(o);
    });
  }
  fillSelect(el.f_prep, TIMES); fillSelect(el.f_cook, TIMES);

  function humanSize(bytes){
    if (!bytes) return "0 B";
    var units = ["B","KB","MB","GB"]; var i = 0; var n = bytes;
    while (n >= 1024 && i < units.length-1){ n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(1)) + " " + units[i];
  }

  function smoothScroll(node){
    try { node.scrollIntoView({behavior:"smooth", block:"start"}); } catch(e){ node.scrollIntoView(); }
  }

  // ---------- media ----------

  function clearCoverPreview(){
    coverJob++; coverPending = false;
    if (currentCoverUrl){ URL.revokeObjectURL(currentCoverUrl); currentCoverUrl = null; }
    currentCoverFile = null;
    el.coverPreviewWrap.hidden = true;
    el.f_cover.value = "";
    markMedia();
  }
  function clearVideoPreview(){
    if (currentVideoUrl){ URL.revokeObjectURL(currentVideoUrl); currentVideoUrl = null; }
    currentVideoFile = null;
    el.videoPreviewEl.removeAttribute("src");
    el.videoPreviewWrap.hidden = true;
    el.f_video.value = "";
    markMedia();
  }

  function showCoverPreview(file, note, noteClass){
    coverJob++; coverPending = false;
    currentCoverFile = file;
    if (currentCoverUrl) URL.revokeObjectURL(currentCoverUrl);
    currentCoverUrl = URL.createObjectURL(file);
    el.coverPreviewImg.src = currentCoverUrl;
    el.coverFileName.textContent = file.name + " · " + humanSize(file.size);
    el.coverRatioNote.textContent = note || "Cropped to 9:16 and saved as JPEG.";
    el.coverRatioNote.className = noteClass || "hintText";
    el.coverPreviewWrap.hidden = false;
    markMedia();
  }

  function makeFile(blob, name, type){
    try { return new File([blob], name, { type: type }); }
    catch(e){ blob.name = name; return blob; }
  }

  function cropImageTo9x16(file){
    return new Promise(function(resolve, reject){
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function(){
        URL.revokeObjectURL(url);
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h){ reject(new Error("no dimensions")); return; }
        var targetRatio = 9/16, cropW, cropH, sx, sy;
        if (w / h > targetRatio){ cropH = h; cropW = Math.round(h * targetRatio); sx = Math.round((w - cropW) / 2); sy = 0; }
        else { cropW = w; cropH = Math.round(w / targetRatio); sx = 0; sy = Math.round((h - cropH) / 2); }
        // iPhone canvases have a pixel limit; scale big photos down so the crop doesn't fail.
        var scale = Math.min(1, 2160 / cropH);
        var outW = Math.round(cropW * scale), outH = Math.round(cropH * scale);
        var canvas = document.createElement("canvas");
        canvas.width = outW; canvas.height = outH;
        var ctx = canvas.getContext("2d");
        ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, outW, outH);
        canvas.toBlob(function(blob){
          if (!blob){ reject(new Error("toBlob failed")); return; }
          resolve(makeFile(blob, "cover.jpg", "image/jpeg"));
        }, "image/jpeg", 0.9);
      };
      img.onerror = function(){ URL.revokeObjectURL(url); reject(new Error("image load failed")); };
      img.src = url;
    });
  }

  function showVideoPreview(file){
    currentVideoFile = file;
    if (currentVideoUrl) URL.revokeObjectURL(currentVideoUrl);
    currentVideoUrl = URL.createObjectURL(file);
    el.videoPreviewEl.src = currentVideoUrl;
    el.videoFileName.textContent = file.name + " · " + humanSize(file.size);
    el.videoPreviewWrap.hidden = false;
    markMedia();
  }

  function renderExtraMediaList(){
    el.extraMediaList.innerHTML = "";
    currentExtraFiles.forEach(function(file, i){
      var row = document.createElement("div");
      row.className = "extraMediaItem";
      var label = document.createElement("span");
      label.textContent = file.name + " · " + humanSize(file.size);
      var rm = document.createElement("button");
      rm.type = "button"; rm.textContent = "Remove";
      rm.addEventListener("click", function(){ currentExtraFiles.splice(i, 1); renderExtraMediaList(); });
      row.appendChild(label); row.appendChild(rm);
      el.extraMediaList.appendChild(row);
    });
    markMedia();
  }
  function clearExtraMedia(){ currentExtraFiles = []; el.f_extra.value = ""; renderExtraMediaList(); }

  el.f_extra.addEventListener("change", function(){
    currentExtraFiles = currentExtraFiles.concat(Array.prototype.slice.call(el.f_extra.files || []));
    el.f_extra.value = "";
    renderExtraMediaList();
  });
  el.f_cover.addEventListener("change", function(){
    if (!(el.f_cover.files && el.f_cover.files[0])) return;
    var original = el.f_cover.files[0];
    var job = ++coverJob;
    coverPending = true;
    el.coverPreviewWrap.hidden = false;
    el.coverFileName.textContent = "Processing…";
    el.coverRatioNote.textContent = "";
    cropImageTo9x16(original).then(function(cropped){
      if (job === coverJob) showCoverPreview(cropped);
    }).catch(function(){
      if (job === coverJob) showCoverPreview(original, "Couldn't auto-crop this image, so the original was used as uploaded.", "warnText");
    });
  });
  el.f_video.addEventListener("change", function(){
    if (el.f_video.files && el.f_video.files[0]) showVideoPreview(el.f_video.files[0]);
  });
  el.removeCoverBtn.addEventListener("click", clearCoverPreview);
  el.removeVideoBtn.addEventListener("click", clearVideoPreview);

  // ---------- ingredients ----------

  function syncItemsFromDom(){
    var rows = el.ingredientsWrap.querySelectorAll(".ingRow");
    for (var ii = 0; ii < rows.length; ii++){
      var iEl = rows[ii];
      items[ii] = {
        qty: iEl.querySelector(".qty-input").value,
        unit: iEl.querySelector(".unit-select").value,
        name: iEl.querySelector(".name-input").value
      };
    }
  }

  // A row is complete when it has a unit and a real number (pinch rows always print "1-2").
  function rowIncomplete(it){
    if (!String(it.name || "").trim()) return false;
    if (!it.unit) return true;
    if (it.unit === "pinch") return false;
    var q = String(it.qty == null ? "" : it.qty);
    return !/^(?:[0-9]+\.?[0-9]*|\.[0-9]+)$/.test(q) || !(parseFloat(q) > 0);
  }

  function renderIngredients(){
    el.ingredientsWrap.innerHTML = "";
    items.forEach(function(it, ii){
      var row = document.createElement("div");
      row.className = "ingRow";
      if (showRowErrors && rowIncomplete(it)) row.className += " rowError";

      var nameCell = document.createElement("div"); nameCell.className = "nameCell";
      var name = document.createElement("input");
      name.type = "text"; name.className = "name-input"; name.placeholder = "Ingredient"; name.value = it.name;
      nameCell.appendChild(name); row.appendChild(nameCell);

      var subRow = document.createElement("div"); subRow.className = "ingSubRow";
      var qty = document.createElement("input");
      qty.type = "text"; qty.inputMode = "decimal"; qty.maxLength = 4;
      qty.className = "qty-input"; qty.placeholder = "Qty"; qty.value = it.qty;
      qty.addEventListener("input", function(){
        // iPhone's decimal keypad shows "," in Ukrainian and most European regions.
        var cleaned = qty.value.replace(/,/g, ".").replace(/[^0-9.]/g, "");
        var firstDot = cleaned.indexOf(".");
        if (firstDot !== -1) cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
        if (cleaned.length > 4) cleaned = cleaned.slice(0, 4);
        qty.value = cleaned;
      });
      subRow.appendChild(qty);

      var unit = document.createElement("select");
      unit.className = "unit-select";
      var optBlank = document.createElement("option"); optBlank.value = ""; optBlank.textContent = "Unit…";
      unit.appendChild(optBlank);
      UNITS.forEach(function(u){
        var o = document.createElement("option"); o.value = u; o.textContent = u;
        if (u === it.unit) o.selected = true;
        unit.appendChild(o);
      });
      subRow.appendChild(unit);

      // "pinch" is always written as "1-2 pinch", so show exactly that instead of silently replacing the number.
      function applyPinch(){
        if (unit.value === "pinch"){ qty.value = "1-2"; qty.readOnly = true; }
        else if (qty.readOnly){ qty.readOnly = false; if (qty.value === "1-2") qty.value = ""; }
      }
      function refreshRowError(){
        if (!showRowErrors) return;
        var bad = rowIncomplete({ qty: qty.value, unit: unit.value, name: name.value });
        row.className = "ingRow" + (bad ? " rowError" : "");
      }
      applyPinch();
      unit.addEventListener("change", function(){ applyPinch(); refreshRowError(); });
      qty.addEventListener("input", refreshRowError);
      name.addEventListener("input", refreshRowError);

      var rmBtn = document.createElement("button");
      rmBtn.type = "button"; rmBtn.className = "iconBtn"; rmBtn.title = "Remove ingredient"; rmBtn.textContent = "✕";
      rmBtn.addEventListener("click", function(){
        syncItemsFromDom();
        items.splice(ii,1);
        if (items.length === 0) items.push(emptyItem());
        renderIngredients();
      });
      subRow.appendChild(rmBtn);

      row.appendChild(subRow);
      el.ingredientsWrap.appendChild(row);
    });
  }
  renderIngredients();

  el.addIngredientBtn.addEventListener("click", function(){ syncItemsFromDom(); items.push(emptyItem()); renderIngredients(); });

  el.parseIngredientsBtn.addEventListener("click", function(){
    var rawText = el.f_bulkIngredients.value;
    var lines = rawText.split(/\n+/).map(function(l){ return l.trim(); }).filter(Boolean);
    if (!lines.length) return;
    syncItemsFromDom();
    function applyParsedList(list){
      list.forEach(function(parsed){
        var last = items[items.length - 1];
        if (last && !last.name && !last.qty && !last.unit) items[items.length - 1] = parsed;
        else items.push(parsed);
      });
      el.f_bulkIngredients.value = "";
      showRowErrors = true;
      renderIngredients();
    }
    var originalLabel = el.parseIngredientsBtn.textContent;
    el.parseIngredientsBtn.disabled = true;
    el.parseIngredientsBtn.textContent = "Reading…";
    parseIngredientsWithAI(rawText).then(function(list){
      el.parseIngredientsBtn.disabled = false;
      el.parseIngredientsBtn.textContent = originalLabel;
      applyParsedList(list && list.length ? list : lines.map(parseIngredientLine).filter(Boolean));
    });
  });

  // ---------- form lifecycle ----------

  function showFormMsg(text, kind){ el.formMsg.hidden = false; el.formMsg.textContent = text; el.formMsg.className = "formMsg " + kind; }
  function hideFormMsg(){ el.formMsg.hidden = true; }

  function validate(){
    syncItemsFromDom();
    var errs = [];
    if (coverPending) errs.push("The cover image is still being prepared. Wait a moment, then tap Save again.");
    if (!el.f_title.value.trim()) errs.push("Give the recipe a title.");
    if (!el.f_name.value.trim()) errs.push("Enter your name.");
    if (!el.f_prep.value) errs.push("Pick a prep time.");
    if (!el.f_cook.value) errs.push("Pick a cook time.");
    var named = items.filter(function(it){ return it.name.trim(); });
    var incomplete = named.filter(rowIncomplete);
    if (named.length === 0) errs.push("Add at least one ingredient.");
    else if (incomplete.length) errs.push("Every ingredient needs a quantity (a number, e.g. 0.5) and a unit. " + incomplete.length + (incomplete.length === 1 ? " ingredient is" : " ingredients are") + " missing one (marked in red).");
    if (!el.f_methodText.value.trim()) errs.push("Add the method.");
    if (el.f_bulkIngredients.value.trim()) errs.push("There are pasted ingredients that haven't been added yet: tap \"+ Add these to the ingredient list\" (or empty that box).");
    return errs;
  }

  function clearForm(){
    el.f_title.value = ""; el.f_description.value = ""; el.f_prep.value = ""; el.f_cook.value = ""; el.f_servings.value = "";
    el.f_bulkIngredients.value = "";
    items = [emptyItem()]; currentSteps = []; currentTags = "";
    el.f_methodText.value = "";
    renderIngredients();
    clearCoverPreview(); clearVideoPreview(); clearExtraMedia();
    editingKey = null; showRowErrors = false; formGen++;
    el.formHeading.textContent = "New recipe";
    hideFormMsg();
    el.afterSaveBackup.hidden = true;
    draftBaseline = null;
    markMedia();
    markClean();
  }

  // Unsaved-work guard: the form remembers how it looked after the last load/clear/save, and buttons
  // that would replace its contents ask for a second tap if anything changed since then.
  var cleanState = "", saving = false;
  function fileSig(f){ return f ? (f.name + ":" + f.size) : ""; }
  function formState(){
    var d = draftText(); delete d.editingIndex; delete d.editingKey;
    return JSON.stringify(d) + "|" + fileSig(currentCoverFile) + "|" + fileSig(currentVideoFile) + "|" + currentExtraFiles.map(fileSig).join(",") + (coverPending ? "|pending" : "");
  }
  function markClean(){ cleanState = formState(); }
  function formDirty(){ return formState() !== cleanState; }
  function disarm(btn){ if (btn._armed){ clearTimeout(btn._timer); btn._armed = false; btn.textContent = btn._label; } }
  function confirmDiscard(btn, action){
    if (saving) return;
    if (btn._armed || !formDirty()){ disarm(btn); action(); return; }
    btn._armed = true; btn._label = btn.textContent;
    btn.textContent = editingKey ? "Discard your changes? Tap again" : "Discard the unsaved recipe? Tap again";
    btn._timer = setTimeout(function(){ disarm(btn); }, 3000);
  }

  // v1.5: what the form held is kept in the draft history first, so "Restore previous draft" can undo a Clear.
  el.clearBtn.addEventListener("click", function(){ confirmDiscard(el.clearBtn, function(){ rememberDraft(); clearForm(); }); });
  el.addAnotherBtn.addEventListener("click", function(){ confirmDiscard(el.addAnotherBtn, function(){ rememberDraft(); clearForm(); smoothScroll(el.formCard); }); });

  // "Your details" apply to every recipe (as the card says), so a fixed typo or a handle added later
  // reaches recipes saved earlier too. A recipe's stored details are only used if the fields are empty.
  function contributor(r){
    var n = el.f_name.value.trim();
    if (n) return { name: n, handle: el.f_handle.value.trim(), email: el.f_email.value.trim() };
    return { name: r.name || "", handle: r.handle || "", email: r.email || "" };
  }

  function buildRecipeFromForm(){
    return {
      title: el.f_title.value.trim(),
      name: el.f_name.value.trim(),
      handle: el.f_handle.value.trim(),
      email: el.f_email.value.trim(),
      description: el.f_description.value.trim(),
      tags: currentTags,
      prepTime: el.f_prep.value,
      cookTime: el.f_cook.value,
      servings: el.f_servings.value.trim(),
      coverImageFile: currentCoverFile,
      videoFile: currentVideoFile,
      extraFiles: currentExtraFiles.slice(),
      ingredients: items.filter(function(it){ return it.name.trim(); }).map(function(it){
        var qty = (String(it.unit).toLowerCase() === "pinch") ? "1-2" : it.qty;
        return { qty: qty, unit: it.unit, name: it.name.trim() };
      }),
      steps: currentSteps.slice()
    };
  }

  // Imported recipes skip the form's checks, so say what each one is missing.
  function recipeProblems(r){
    var p = [];
    if (!r.title) p.push("title");
    if (!r.prepTime) p.push("prep time");
    if (!r.cookTime) p.push("cook time");
    if (!r.ingredients || !r.ingredients.length) p.push("ingredients");
    else if (r.ingredients.some(rowIncomplete)) p.push("an amount or unit on some ingredients");
    if (!r.steps || !r.steps.length) p.push("method");
    return p;
  }
  function plural(n, word){ return n + " " + word + (n === 1 ? "" : "s"); }

  function renderSaved(){
    resetExport();
    renderSavedList();
  }
  // Redraws the list only; zips that are already built stay (each is checked against the recipes before saving).
  function renderSavedList(){
    el.savedList.innerHTML = "";
    el.savedEmpty.hidden = savedRecipes.length > 0;
    savedRecipes.forEach(function(r, i){
      var item = document.createElement("div");
      item.className = "savedItem";
      var mediaBits = [r.coverImageFile ? "cover ✓" : "no cover", r.videoFile ? "video ✓" : "no video"];
      if (pendingRecs[r._key]) mediaBits.push("NOT stored on this phone yet");
      if (r.extraFiles && r.extraFiles.length) mediaBits.push(r.extraFiles.length + " extra file" + (r.extraFiles.length === 1 ? "" : "s"));
      var info = document.createElement("div");
      var h4 = document.createElement("h4"); h4.textContent = r.title;
      var meta = document.createElement("div"); meta.className = "meta";
      meta.textContent = contributor(r).name + " · " + plural((r.ingredients || []).length, "ingredient") + " · " + plural((r.steps || []).length, "step") + " · " + mediaBits.join(", ");
      info.appendChild(h4); info.appendChild(meta);
      var problems = recipeProblems(r);
      if (problems.length){
        var warn = document.createElement("div"); warn.className = "warnText";
        warn.textContent = "Missing " + problems.join(", ") + ". Tap Edit to fix it.";
        info.appendChild(warn);
      }
      if (r.mediaMissing && r.mediaMissing.length){
        var mw = document.createElement("div"); mw.className = "warnText";
        mw.textContent = "Please re-add from your Photos: " + mediaMissingText(r.mediaMissing) + ". Tap Edit, choose them again, then Save recipe.";
        info.appendChild(mw);
      }
      item.appendChild(info);
      var actions = document.createElement("div"); actions.className = "actions";
      var editBtn = document.createElement("button");
      editBtn.type = "button"; editBtn.className = "btn-ghost"; editBtn.textContent = "Edit";
      editBtn.addEventListener("click", function(){ confirmDiscard(editBtn, function(){ var at = savedRecipes.indexOf(r); if (at !== -1) loadIntoForm(at); }); });
      var rmBtn = document.createElement("button");
      rmBtn.type = "button"; rmBtn.className = "btn-ghost"; rmBtn.textContent = "Remove";
      var confirming = false;
      rmBtn.addEventListener("click", function(){
        if (saving) return;
        if (!confirming){
          confirming = true; rmBtn.textContent = "Tap again to remove";
          setTimeout(function(){ confirming = false; rmBtn.textContent = "Remove"; }, 2800);
          return;
        }
        var at = savedRecipes.indexOf(r);
        if (at === -1) return; // already gone (list changed since it was drawn)
        var gone = savedRecipes.splice(at,1)[0];
        // v1.5: nothing is deleted. The recipe (record, photo and video) moves to History & trash.
        var tEntry = trashRecipe(gone);
        if (gone && gone._key === editingKey){
          // The form now holds an unsaved copy; saving it adds it back as a new recipe instead of overwriting another one.
          editingKey = null; el.formHeading.textContent = "New recipe (copy of a removed recipe)";
          showFormMsg("You removed the recipe that was open for editing. What's in the form will be saved as a new recipe; tap Clear form to discard it. (The removed recipe is kept in History & trash.)", "err");
          cleanState = ""; // the form now holds the only copy: Clear / Edit ask before discarding it
          mediaDirty = true; persistDraft();
        }
        renderSaved();
        showRemoved(tEntry);
        mirrorNow();
        commitRecipes([], gone && gone._key);
      });
      actions.appendChild(editBtn); actions.appendChild(rmBtn);
      item.appendChild(actions);
      el.savedList.appendChild(item);
    });
    renderHistory();
    renderBackupInfo();
  }

  function loadIntoForm(i){
    var r = savedRecipes[i];
    rememberDraft(); // unsaved changes that are being replaced stay restorable
    el.f_title.value = r.title;
    el.f_description.value = r.description; el.f_prep.value = r.prepTime; el.f_cook.value = r.cookTime;
    el.f_servings.value = r.servings;
    currentTags = r.tags || "";
    items = r.ingredients.length ? r.ingredients.map(function(it){ return {qty:it.qty, unit:it.unit, name:it.name}; }).concat([emptyItem()]) : [emptyItem()];
    currentSteps = (r.steps || []).slice();
    el.f_methodText.value = currentSteps.join("\n\n");
    renderIngredients();
    if (r.coverImageFile) showCoverPreview(r.coverImageFile); else clearCoverPreview();
    if (r.videoFile) showVideoPreview(r.videoFile); else clearVideoPreview();
    currentExtraFiles = (r.extraFiles || []).slice();
    el.f_extra.value = "";
    renderExtraMediaList();
    editingKey = r._key; formGen++;
    el.formHeading.textContent = "Editing: " + r.title;
    hideFormMsg();
    el.afterSaveBackup.hidden = true;
    draftBaseline = null;
    if (r.mediaMissing && r.mediaMissing.length) showFormMsg("This recipe's text was restored from the backup copy. Please choose these again from your Photos: " + mediaMissingText(r.mediaMissing) + ". Then tap Save recipe.", "err");
    markClean();
    smoothScroll(el.formCard);
  }

  function templateDescription(draft){
    var names = draft.ingredients.slice(0,3).map(function(it){ return it.name; }).filter(Boolean);
    var listText = names.length > 1 ? names.slice(0,-1).join(", ") + " and " + names[names.length-1] : (names[0] || "simple, everyday ingredients");
    // Keep the title as typed: lower-casing broke names ("Kyiv cake" -> "kyiv cake").
    return "A homemade " + draft.title + ", made with " + listText + ".";
  }

  function cleanGeneratedText(text){
    text = (text || "").trim();
    text = text.replace(/^["“']+|["”']+$/g, "").replace(/^description:\s*/i, "");
    return text.trim();
  }

  function generateDescription(draft){
    var ingredientLines = draft.ingredients.map(function(it){ return (it.qty + " " + it.unit + " " + it.name).trim(); }).join("; ");
    var prompt = "Write a short, appetising 1-2 sentence description of this dish for a recipe card, in British English. "
      + "Mention a key flavour or technique. No title, no headers, no quotation marks. Just the description text itself.\n\n"
      + "Recipe title: " + draft.title + "\nIngredients: " + ingredientLines + "\nMethod: " + draft.steps.join(" ");
    return askText(prompt).then(function(t){ return t ? cleanGeneratedText(t) : null; });
  }

  function currentDraft(){
    return {
      title: el.f_title.value.trim(),
      ingredients: items.filter(function(it){ return it.name.trim(); }).map(function(it){ return { qty: it.qty, unit: it.unit, name: it.name.trim() }; }),
      steps: currentSteps.slice()
    };
  }

  var DIFFICULTY_OPTS = ["Easy","Medium","Advanced"];
  var COOKING_METHOD_OPTS = ["Air Fryer","Roasting","Steaming","Frying","Grilling","Baking","Slow-cooker","Boiling","Poaching","Stovetop","No-cook","BBQ"];
  var CUISINE_OPTS = ["Other","Mexican","Jamaican","British","African","Korean","Japanese","French","Middle Eastern","Mediterranean","Thai","Chinese","Indian","Italian","Asian","American","Greek","Spanish","Turkish","Latin American","Carribean"];
  var MEAL_TYPE_OPTS = ["Alcoholic cocktails","Drinks / Smoothies","Dessert","Snack","Dinner","Lunch","Brunch","Breakfast","Starter","Appetizer","Sauce","Dips","Accompaniment","Side Dish","Soup","Salad","Main","Meal Prep","Quick & Easy","One-Pan","One-Pot","Comfort Food"];
  var DIETARY_OPTS = ["High Protein","Low-Calorie","Low-Carb","Keto","Dairy-Free","Gluten-Free","Pescatarian","Vegan","Vegetarian","Plant-based","Egg-Free","Nut-Free"];
  var ALLERGY_OPTS = ["Legumes (beans, lentils, chickpeas)","Soy","Shellfish","Fish","Nuts","Gluten","Eggs","Dairy","Alcohol"];
  var ALL_TAG_OPTS = DIFFICULTY_OPTS.concat(COOKING_METHOD_OPTS, DIETARY_OPTS, CUISINE_OPTS, MEAL_TYPE_OPTS, ALLERGY_OPTS);

  function canonicalizeTag(t){
    var lower = String(t || "").trim().toLowerCase();
    if (!lower) return null;
    for (var i = 0; i < ALL_TAG_OPTS.length; i++) if (ALL_TAG_OPTS[i].toLowerCase() === lower) return ALL_TAG_OPTS[i];
    return null;
  }

  function orderTags(list){
    var ordered = [], seen = {};
    function addFrom(opts, multi){
      var found = [];
      opts.forEach(function(o){ if (list.indexOf(o) > -1 && !seen[o]){ found.push(o); seen[o] = true; } });
      if (!multi) found = found.slice(0, 1);
      ordered = ordered.concat(found);
    }
    addFrom(DIFFICULTY_OPTS, false); addFrom(COOKING_METHOD_OPTS, false); addFrom(DIETARY_OPTS, true);
    addFrom(CUISINE_OPTS, false); addFrom(MEAL_TYPE_OPTS, false); addFrom(ALLERGY_OPTS, true);
    return ordered.join(", ");
  }

  function generateTags(draft){
    var ingredientLines = draft.ingredients.map(function(it){ return (it.qty + " " + it.unit + " " + it.name).trim(); }).join("; ");
    var prompt = "Choose tags for this recipe card, picking only from the categories below. Copy the spelling and "
      + "capitalisation exactly as given, do not invent or reword any tag.\n"
      + "Difficulty Level: " + DIFFICULTY_OPTS.join(", ") + ".\n"
      + "Cooking method: " + COOKING_METHOD_OPTS.join(", ") + ".\n"
      + "Dietary preference: " + DIETARY_OPTS.join(", ") + ".\n"
      + "Cuisine: " + CUISINE_OPTS.join(", ") + ".\n"
      + "Meal type: " + MEAL_TYPE_OPTS.join(", ") + ".\n"
      + "Allergy, only add one of these when an ingredient clearly contains it: " + ALLERGY_OPTS.join(", ") + ".\n"
      + "Always include exactly one tag from Difficulty Level, one from Cooking method, one from Cuisine and one "
      + "from Meal type. Only add a Dietary preference tag when it genuinely applies to every ingredient, and "
      + "only add an Allergy tag when the ingredients clearly contain it. If unsure of the cuisine, use \"Other\".\n"
      + "Reply with only a JSON array of the chosen tag strings, nothing else.\n\n"
      + "Recipe title: " + draft.title + "\nIngredients: " + ingredientLines + "\nMethod: " + draft.steps.join(" ");
    return askJson(prompt).then(function(result){
      if (!Array.isArray(result)) return "";
      return orderTags(result.map(canonicalizeTag).filter(Boolean));
    });
  }

  // recipe: a snapshot taken when Save was tapped; key: the recipe that was being edited then; gen: the form generation then.
  // state: formState() when Save was tapped (form #3 guard + storage snapshot: the form is cleared only if it
  // still shows exactly what was saved).
  function finishSaveRecipe(recipe, key, gen, state){
    saving = false;
    var at = findIndex(key);
    recipe.savedAt = Date.now();
    if (at !== -1){
      var old = savedRecipes[at];
      recipe._key = key.indexOf("R:") === 0 ? key : "R:" + newId();
      if (recipe._key !== key) recipe.from = key;
      carryMediaMissing(old, recipe);
      addHistory(recipe._key, old, recipe, key);   // v1.5: the previous text is kept
      savedRecipes[at] = recipe;
    } else {
      recipe._key = "R:" + newId();
      savedRecipes.push(recipe);
    }
    renderSaved();
    mirrorNow();   // v1.5: text copy written at once, before the (slower) IndexedDB write
    // Only clear the form if it still shows what was saved (not another recipe opened or typed meanwhile).
    var changedMeanwhile = false;
    if (formGen === gen){
      if (formState() === state){ clearForm(); clearDraftWith[recipe._key] = true; mirrorDraft(); }
      else {
        // Typed into the form while it was saving: keep those changes, now as edits of the recipe just saved.
        editingKey = recipe._key; changedMeanwhile = true;
        el.formHeading.textContent = "Editing: " + recipe.title;
        cleanState = state;
        scheduleDraft();
      }
    }
    showFormMsg("Saving to this phone… keep the page open for a moment.", "ok");
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(function(){ showStorageInfo(); }, function(){}); } catch(e){}
    commitRecipes([recipe]).then(function(ok){
      // Another recipe that still can't be stored (e.g. one huge video) makes ok false; judge this recipe by itself.
      if (!ok && restoreOk && storedKeys[recipe._key] && !pendingRecs[recipe._key]) ok = true;
      if (ok && changedMeanwhile) showFormMsg("Saved. You changed the form while it was saving; those changes are not saved yet, so tap Save recipe again.", "ok");
      else if (ok) showFormMsg("Saved. Add another recipe, or scroll down to build the zip.", "ok");
      else showFormMsg("This recipe is on screen but could NOT be stored on the phone. Tap Send text backup now, and build the zip or a backup before closing the page.", "err");
      el.afterSaveBackup.hidden = false;   // v1.5: offer an off-phone copy after every save
    });
  }

  el.saveBtn.addEventListener("click", function(){
    var errs = validate();
    if (errs.length){ showRowErrors = true; renderIngredients(); showFormMsg(errs.join(" "), "err"); return; }
    showRowErrors = false;
    saving = true;
    el.afterSaveBackup.hidden = true;
    el.saveBtn.disabled = true;
    var originalLabel = el.saveBtn.textContent;
    el.saveBtn.textContent = "Splitting method into steps…";
    // Snapshot now: the form can change (Clear, Edit, typing) while the steps, description and tags are worked out.
    var snap = buildRecipeFromForm(), snapKey = editingKey, snapGen = formGen, snapState = formState();
    var methodText = el.f_methodText.value;
    snap.steps = fallbackSplitSteps(methodText.trim());
    resolveSteps(methodText).then(function(stepsArr){
      if (stepsArr && stepsArr.length) snap.steps = stepsArr;
      var draft = { title: snap.title, ingredients: snap.ingredients, steps: snap.steps };
      var needsDescription = !snap.description;
      el.saveBtn.textContent = needsDescription ? "Writing a description and tags…" : "Adding tags…";
      return Promise.all([needsDescription ? generateDescription(draft) : Promise.resolve(null), generateTags(draft)]).then(function(results){
        if (needsDescription) snap.description = results[0] || templateDescription(draft);
        snap.tags = results[1] || snap.tags; // form #8: keep existing/imported tags when no new ones were made (always the case outside Claude)
      });
    }).catch(function(){}).then(function(){
      el.saveBtn.disabled = false;
      el.saveBtn.textContent = originalLabel;
      if (!snap.description) snap.description = templateDescription({ title: snap.title, ingredients: snap.ingredients });
      finishSaveRecipe(snap, snapKey, snapGen, snapState);
    });
  });

  // ---------- text / docx / zip ----------

  function buildTextForRecipe(r){
    var who = contributor(r);
    var lines = [r.title, "", "Author: " + who.name + (who.handle ? " (" + who.handle + ")" : "") + (who.email ? " <" + who.email + ">" : ""), "", "Description:", r.description || "", "",
      "Prep Time: " + r.prepTime + "    Cook Time: " + r.cookTime + "    Servings: " + (r.servings || ""),
      "Tags: " + (r.tags || "(add before publishing)"), "", "Ingredients:"];
    r.ingredients.forEach(function(it){ lines.push((it.qty + " " + it.unit + " " + it.name).trim()); });
    lines.push("", "Method:");
    r.steps.forEach(function(s, i){ lines.push("Step " + (i+1) + ":"); lines.push(s); });
    lines.push("", "Cover image: " + (r.coverImageFile ? r.coverImageFile.name : "(none attached)"));
    lines.push("Video: " + (r.videoFile ? r.videoFile.name : "(none attached)"));
    if (r.extraFiles && r.extraFiles.length) lines.push("Additional files: " + r.extraFiles.map(function(f){ return f.name; }).join(", "));
    return lines.join("\n");
  }
  function buildTextForAll(){ return savedRecipes.map(buildTextForRecipe).join("\n\n========================================\n\n"); }

  function sanitizeSegment(s){ return (s || "").replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g," ").trim().slice(0,80); }

  function extFromFile(file){
    var name = file.name || "";
    var dot = name.lastIndexOf(".");
    if (dot > -1 && dot < name.length - 1) return name.slice(dot).toLowerCase();
    var type = file.type || "";
    if (type.indexOf("image/") === 0) return "." + (type.split("/")[1] || "jpg").replace("jpeg","jpg");
    if (type === "video/quicktime") return ".mov";
    if (type.indexOf("video/") === 0) return "." + (type.split("/")[1] || "mp4");
    return "";
  }

  function buildDocxForRecipe(r){
    var D = window.docx;
    var FONT = "Playfair Display";
    function run(text, opts){ return new D.TextRun(Object.assign({ text: xmlSafe(text), font: FONT, size: 21, color: "0C1014" }, opts || {})); }
    function lineBreak(){ return new D.TextRun({ break: 1 }); }
    function para(runs){ return new D.Paragraph({ children: runs }); }
    function bulletPara(text){ return new D.Paragraph({ children: [run("●  " + text)], indent: { left: 720, hanging: 360 } }); }
    var out = [];
    out.push(para([run(r.title, {bold:true})]));
    out.push(para([])); out.push(para([]));
    var who = contributor(r);
    out.push(para([run("Author: ", {bold:true}), run(who.name + (who.handle ? " (" + who.handle + ")" : ""))]));
    out.push(para([run("Author Email: ", {bold:true}), run(who.email)]));
    out.push(para([]));
    out.push(para([run("Description", {bold:true})]));
    out.push(para([run(r.description || "")]));
    out.push(para([]));
    out.push(para([
      run("Prep Time: ", {bold:true}), run(r.prepTime || ""), lineBreak(),
      run("Cook Time: ", {bold:true}), run(r.cookTime || ""), lineBreak(),
      run("Servings: ", {bold:true}), run(r.servings || "")
    ]));
    out.push(r.tags ? para([run("Tags:", {bold:true}), lineBreak(), run(r.tags)])
                    : para([run("Tags:", {bold:true}), lineBreak(), run("(add before publishing)", {italics:true})]));
    out.push(para([]));
    out.push(para([run("Ingredients:", {bold:true})]));
    out.push(para([]));
    r.ingredients.forEach(function(it){ out.push(para([run((it.qty + " " + it.unit + " " + it.name).trim())])); });
    out.push(para([]));
    out.push(para([run("Method:", {bold:true})]));
    r.steps.forEach(function(s, i){
      out.push(para([run("Step " + (i+1) + ":", {bold:true})]));
      out.push(bulletPara(s));
      if (i !== r.steps.length - 1) out.push(para([]));
    });
    return out;
