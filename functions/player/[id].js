// The site is a static export, so there is one player page. It reads the id from the address.
export function onRequest({ request, env }) {
  return env.ASSETS.fetch(new Request(new URL("/player", request.url), request));
}
