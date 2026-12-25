import { isIP } from "node:net";

/**
 * The caller's address for per-IP limits. Cloudflare sends the visitor in CF-Connecting-IP.
 * Otherwise use the entry our own Nginx appended to X-Forwarded-For: with trustProxy,
 * request.ip is the leftmost entry, which the caller can write freely.
 * IPv6 callers are grouped by /64, because one connection usually owns the whole block.
 */
export function clientAddress(request) {
  const cloudflare = request.headers["cf-connecting-ip"];
  const address = typeof cloudflare === "string" && isIP(cloudflare) ? cloudflare : request.ips?.[1] ?? request.ip;
  return isIP(address) === 6 ? ipv6Block(address) : address;
}

function ipv6Block(address) {
  const bare = address.split("%", 1)[0];
  // An IPv4 address written as IPv6 is still one host, not a block.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped) return mapped[1];
  const [head, tail] = bare.split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(":") : [];
    // A dotted IPv4 ending stands for two groups.
    const restLength = rest.length + (tail.includes(".") ? 1 : 0);
    groups.push(...Array(Math.max(0, 8 - groups.length - restLength)).fill("0"), ...rest);
  }
  return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}
