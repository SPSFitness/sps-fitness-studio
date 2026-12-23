// Push scheduled posts straight into GoHighLevel's Social Planner via the API,
// bypassing the CSV bulk import (and its 3-image carousel cap). Reuses the same
// GHL key as ghl-insights. Two actions:
//   { action: "accounts" }  -> lists connected FB/IG account ids
//   { action: "post", accountIds, summary, media, scheduleDate }  -> schedules one post
// The client calls "accounts" once, then "post" per platform per queue item, so
// no single invocation runs long enough to hit Netlify's ~10s sync limit.
exports.handler = async function (event) {
  var headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json"
  };
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers, body: "" };

  function json(code, obj) { return { statusCode: code, headers, body: JSON.stringify(obj) }; }

  var GHL_KEY = process.env.GHL_API_KEY;
  var GHL_LOC = "gdOQzGdEopzxAxvr2znF";   // same sub-account as ghl-insights
  if (!GHL_KEY) return json(500, { ok: false, error: "Missing GHL_API_KEY" });

  var BASE = "https://services.leadconnectorhq.com";
  var ghlHeaders = {
    "Authorization": "Bearer " + GHL_KEY,
    "Version": "2021-07-28",
    "Content-Type": "application/json",
    "Accept": "application/json"
  };

  var body;
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { ok: false, error: "Bad JSON body" }); }
  var action = body.action;

  // ── List connected social accounts ────────────────────────────────────────
  if (action === "accounts") {
    try {
      var r = await fetch(BASE + "/social-media-posting/" + GHL_LOC + "/accounts", { headers: ghlHeaders });
      var status = r.status;
      var text = await r.text();
      if (!r.ok) {
        return json(200, {
          ok: false, status,
          error: "Accounts fetch failed (" + status + ")" + (status === 401 || status === 403 ? " — the GHL key likely has no Social Planner access" : ""),
          detail: text.slice(0, 300)
        });
      }
      var d; try { d = JSON.parse(text); } catch (e) { d = {}; }
      // GHL may return the accounts as a bare array, under .accounts, or nested
      // (e.g. { results: { accounts: [...] } }). Find the array wherever it is.
      function findAccountsArray(o, depth) {
        if (!o || depth > 4) return [];
        if (Array.isArray(o)) return o;
        if (typeof o === "object") {
          if (Array.isArray(o.accounts)) return o.accounts;
          var nested;
          if (o.results) { nested = findAccountsArray(o.results, depth + 1); if (nested.length) return nested; }
          if (o.data) { nested = findAccountsArray(o.data, depth + 1); if (nested.length) return nested; }
          for (var k in o) { if (Array.isArray(o[k]) && o[k].length && typeof o[k][0] === "object") return o[k]; }
        }
        return [];
      }
      var accts = findAccountsArray(d, 0);
      var fb = [], ig = [], all = [];
      accts.forEach(function (a) {
        var plat = String(a.platform || a.type || a.channel || a.accountType || "").toLowerCase();
        var id = a.id || a._id || a.accountId || a.oauthId;
        if (!id) return;
        all.push({ id: id, platform: plat, name: a.name || a.accountName || a.pageName || "" });
        if (plat.indexOf("facebook") > -1 || plat === "fb") fb.push(id);
        if (plat.indexOf("instagram") > -1 || plat === "ig") ig.push(id);
      });
      // Creating a post also requires a userId (the GHL user it is attributed to).
      // Try the accounts' own metadata first, then fall back to the users list.
      var userId = "";
      for (var ai = 0; ai < accts.length && !userId; ai++) {
        var av = accts[ai];
        userId = av.userId || av.createdBy || av.oauthUserId || (av.meta && av.meta.userId) || "";
      }
      if (!userId) {
        try {
          var ur = await fetch(BASE + "/users/?locationId=" + GHL_LOC, { headers: ghlHeaders });
          if (ur.ok) {
            var ud = await ur.json();
            var users = (ud && (ud.users || ud.data)) || (Array.isArray(ud) ? ud : []);
            if (users.length) userId = users[0].id || users[0]._id || "";
          }
        } catch (e) {}
      }
      // If nothing matched, surface the raw response shape so we can see what GHL sent.
      var dbg = (!all.length || !userId) ? { rawKeys: Object.keys(d || {}), sample: text.slice(0, 500), userIdFound: !!userId } : undefined;
      return json(200, { ok: true, facebook: fb, instagram: ig, accounts: all, userId: userId, debug: dbg });
    } catch (e) {
      return json(200, { ok: false, error: "Accounts request error: " + (e && e.message ? e.message : "unknown") });
    }
  }

  // ── Import a video into GHL Media Storage from its URL ────────────────────
  // Facebook's reel pipeline can't fetch a Google Drive link directly, but GHL
  // CAN (that's why the CSV import works). So we have GHL pull the Drive video
  // into its own storage (upload-from-URL, nothing transfers through here) and
  // return a GHL-hosted URL that Facebook can then fetch for the reel.
  if (action === "video") {
    var fileUrl = body.fileUrl;
    if (!fileUrl) return json(200, { ok: false, error: "No fileUrl supplied" });
    try {
      var form = new FormData();
      form.append("hosted", "true");
      form.append("fileUrl", fileUrl);
      form.append("name", body.name || ("reel-" + Date.now() + ".mp4"));
      var mr = await fetch(BASE + "/medias/upload-file", {
        method: "POST",
        headers: { "Authorization": "Bearer " + GHL_KEY, "Version": "2021-07-28", "Accept": "application/json" },
        body: form
      });
      var mstatus = mr.status;
      var mtext = await mr.text();
      var md; try { md = JSON.parse(mtext); } catch (e) { md = null; }
      if (!mr.ok) {
        return json(200, {
          ok: false, status: mstatus,
          error: "Media upload failed (" + mstatus + ")" + (mstatus === 401 || mstatus === 403 ? " — the key likely needs the medias.write scope" : ""),
          detail: (md && (md.message || md.error)) || mtext.slice(0, 300)
        });
      }
      return json(200, { ok: true, url: (md && md.url) || "", fileId: (md && md.fileId) || "" });
    } catch (e) {
      return json(200, { ok: false, error: "Video upload error: " + (e && e.message ? e.message : "unknown") });
    }
  }

  // ── Create (schedule) one post ────────────────────────────────────────────
  if (action === "post") {
    try {
      var accountIds = body.accountIds || [];
      if (!accountIds.length) return json(200, { ok: false, error: "No accountIds supplied" });
      var payload = {
        accountIds: accountIds,
        summary: body.summary || "",
        media: Array.isArray(body.media) ? body.media : [],
        status: "scheduled",
        scheduleDate: body.scheduleDate,
        type: body.type || "post"
      };
      if (body.userId) payload.userId = body.userId;
      if (body.followUpComment) payload.followUpComment = { message: body.followUpComment };
      var r = await fetch(BASE + "/social-media-posting/" + GHL_LOC + "/posts", {
        method: "POST", headers: ghlHeaders, body: JSON.stringify(payload)
      });
      var status = r.status;
      var text = await r.text();
      var data; try { data = JSON.parse(text); } catch (e) { data = null; }
      if (!r.ok) {
        return json(200, {
          ok: false, status,
          error: "Create post failed (" + status + ")",
          detail: (data && (data.message || data.error || (data.errors && JSON.stringify(data.errors)))) || text.slice(0, 400)
        });
      }
      var id = (data && (data.id || data._id || (data.post && (data.post._id || data.post.id)))) || null;
      return json(200, { ok: true, status, id: id });
    } catch (e) {
      return json(200, { ok: false, error: "Post request error: " + (e && e.message ? e.message : "unknown") });
    }
  }

  return json(400, { ok: false, error: "Unknown action" });
};
