const apiOrigin = "https://cinenations.drepram.com";

export async function onRequest({ request }) {
  return proxyApiRequest(request);
}

async function proxyApiRequest(request) {
  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, apiOrigin);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("connection");
  // Within one zone, Cloudflare builds the API's CF-Connecting-IP from x-real-ip. Set it to the
  // visitor so a caller cannot choose their own rate-limit address.
  const visitor = request.headers.get("cf-connecting-ip");
  if (visitor) headers.set("x-real-ip", visitor);
  else headers.delete("x-real-ip");

  const init = {
    method: request.method,
    headers,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;

  const upstream = await fetch(new Request(upstreamUrl, init));
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete("connection");
  responseHeaders.delete("transfer-encoding");
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
