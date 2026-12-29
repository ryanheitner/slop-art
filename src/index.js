export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.hostname === "www.slop-art.com") {
      url.hostname = "slop-art.com";
      return Response.redirect(url.toString(), 301);
    }

    return env.ASSETS.fetch(request);
  },
};
