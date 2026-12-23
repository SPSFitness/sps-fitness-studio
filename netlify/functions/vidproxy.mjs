// Streams a Google Drive video as a clean, direct .mp4 from our own domain.
// GHL's Media Storage importer accepts a "direct video file link" but not a
// Google Drive download URL. This re-serves the Drive bytes with a video/mp4
// content-type and a .mp4 path, which GHL (and in turn Facebook) can ingest.
//
// Netlify Functions 2.0 format (default export returning a Response): returning
// the upstream fetch body as the Response body STREAMS it through, so large
// videos are not buffered into the 6MB function-response limit.
//
// URL shape: /.netlify/functions/vidproxy/reel.mp4?id=<driveFileId>
export default async (req) => {
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) return new Response("missing id", { status: 400 });

    const driveUrl = "https://drive.usercontent.google.com/download?id=" +
      encodeURIComponent(id) + "&export=download&confirm=t";

    // GHL rejects the import if it can't read the file size, and Drive's download
    // stream often omits Content-Length. Get the size up front: try a HEAD, then a
    // Range probe (which returns Content-Range: bytes 0-0/<total>).
    let contentLength = null;
    try {
      const head = await fetch(driveUrl, { method: "HEAD", redirect: "follow" });
      contentLength = head.headers.get("content-length");
    } catch (e) {}
    if (!contentLength) {
      try {
        const probe = await fetch(driveUrl, { headers: { "Range": "bytes=0-0" }, redirect: "follow" });
        const cr = probe.headers.get("content-range");   // e.g. "bytes 0-0/12345678"
        if (cr && cr.indexOf("/") > -1) {
          const total = cr.split("/").pop().trim();
          if (total && total !== "*" && !isNaN(Number(total))) contentLength = total;
        }
        if (!contentLength) contentLength = probe.headers.get("content-length");
      } catch (e) {}
    }

    const upstream = await fetch(driveUrl, { redirect: "follow" });
    if (!upstream.ok || !upstream.body) {
      return new Response("upstream fetch failed: " + upstream.status, { status: 502 });
    }

    const headers = {
      "Content-Type": "video/mp4",
      "Content-Disposition": 'inline; filename="reel.mp4"',
      "Cache-Control": "public, max-age=3600"
    };
    const cl = contentLength || upstream.headers.get("content-length");
    if (cl && !isNaN(Number(cl))) headers["Content-Length"] = String(cl);
    headers["Accept-Ranges"] = "bytes";

    return new Response(upstream.body, { status: 200, headers });
  } catch (e) {
    return new Response("vidproxy error: " + (e && e.message ? e.message : "unknown"), { status: 500 });
  }
};
