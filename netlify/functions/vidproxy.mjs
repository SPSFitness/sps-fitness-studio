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

    const upstream = await fetch(driveUrl, { redirect: "follow" });
    if (!upstream.ok || !upstream.body) {
      return new Response("upstream fetch failed: " + upstream.status, { status: 502 });
    }

    const headers = {
      "Content-Type": "video/mp4",
      "Content-Disposition": 'inline; filename="reel.mp4"',
      "Cache-Control": "public, max-age=3600"
    };
    // Pass the real length through when Drive provides it — some importers want it.
    const cl = upstream.headers.get("content-length");
    if (cl) headers["Content-Length"] = cl;
    const ar = upstream.headers.get("accept-ranges");
    if (ar) headers["Accept-Ranges"] = ar;

    return new Response(upstream.body, { status: 200, headers });
  } catch (e) {
    return new Response("vidproxy error: " + (e && e.message ? e.message : "unknown"), { status: 500 });
  }
};
