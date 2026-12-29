const CONTENT_TYPES = {
  ".html": "text/html;charset=utf-8",
  ".css": "text/css;charset=utf-8",
  ".js": "application/javascript;charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".mp3": "audio/mpeg",
  ".txt": "text/plain;charset=utf-8",
  ".xml": "application/xml;charset=utf-8",
};

function contentTypeFor(pathname) {
  const dot = pathname.lastIndexOf(".");
  if (dot === -1) return "text/html;charset=utf-8";
  return CONTENT_TYPES[pathname.slice(dot).toLowerCase()] ?? null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.hostname === "www.slop-art.com") {
      url.hostname = "slop-art.com";
      return Response.redirect(url.toString(), 301);
    }

    const response = await env.ASSETS.fetch(request);
    const type = contentTypeFor(url.pathname);
    if (!type || response.headers.get("content-type") === type) {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.set("content-type", type);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
