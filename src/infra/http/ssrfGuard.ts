import { recordOf } from "../../shared/unknownValues.js";
import dns from "dns";
import net from "net";
import { textFrom } from "../../shared/plainValues.js";

type DnsLookup = net.LookupFunction;

function parseIPv4(hostname: string): [number, number, number, number] | null {
  const [a, b, c, d, ...extra] = hostname.split(".").map(part => Number(part));
  if (a === undefined || b === undefined || c === undefined || d === undefined || extra.length > 0) return null;
  if ([a, b, c, d].some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return [a, b, c, d];
}

function isPrivateIPv4(hostname: string): boolean {
  const parts = parseIPv4(hostname);
  if (!parts) return false;
  const [a, b, c] = parts;
  return a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 192 && b === 88 && c === 99)
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || (a >= 224);
}

function parseIPv6Hextets(hostname: string): number[] | null {
  let working = hostname.toLowerCase();
  const zoneIndex = working.indexOf("%");
  if (zoneIndex !== -1) working = working.slice(0, zoneIndex);
  if (working.includes(".")) {
    const lastColon = working.lastIndexOf(":");
    if (lastColon === -1) return null;
    const ipv4Parts = parseIPv4(working.slice(lastColon + 1));
    if (!ipv4Parts) return null;
    const high = ((ipv4Parts[0] << 8) | ipv4Parts[1]).toString(16);
    const low = ((ipv4Parts[2] << 8) | ipv4Parts[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const [head = "", tail, ...extra] = working.split("::");
  if (extra.length > 0) return null;
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const values: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      values.push(parseInt(token, 16));
    }
    return values;
  };
  const left = parsePart(head);
  if (!left) return null;
  if (tail === undefined) {
    return left.length === 8 ? left : null;
  }
  const right = parsePart(tail);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing <= 0) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function embeddedIPv4FromHextets(high: number, low: number): string {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

function isPrivateIPv6(hostname: string): boolean {
  const hextets = parseIPv6Hextets(hostname);
  if (!hextets) return true;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
  if (h0 === undefined || h1 === undefined || h2 === undefined || h6 === undefined || h7 === undefined) return true;
  const isZeroPrefix5 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0;
  if (isZeroPrefix5 && h5 === 0) return true;
  if (isZeroPrefix5 && h5 === 0xffff) {
    return isPrivateIPv4(embeddedIPv4FromHextets(h6, h7));
  }
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    return isPrivateIPv4(embeddedIPv4FromHextets(h6, h7));
  }
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return isPrivateIPv4(embeddedIPv4FromHextets(h6, h7));
  }
  if (h0 === 0x2002) return isPrivateIPv4(embeddedIPv4FromHextets(h1, h2));
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  if ((h0 & 0xfe00) === 0xfc00) return true;
  if ((h0 & 0xffc0) === 0xfe80) return true;
  if ((h0 & 0xffc0) === 0xfec0) return true;
  if ((h0 & 0xff00) === 0xff00) return true;
  return false;
}

function normalizeHostname(hostname: string): string {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  if (normalized.startsWith("[") && normalized.endsWith("]")) {
    return normalized.slice(1, -1);
  }
  return normalized;
}

function isBlockedExternalHostname(hostname: string): boolean {
  const normalized = normalizeHostname(hostname);
  if (!normalized) return true;
  if (normalized === "localhost" || normalized.endsWith(".localhost")) return true;
  if (/^[0-9]+$/.test(normalized) || /^0x[0-9a-f]+$/i.test(normalized)) return true;
  const ipVersion = net.isIP(normalized);
  if (ipVersion === 4) return isPrivateIPv4(normalized);
  if (ipVersion === 6) return isPrivateIPv6(normalized);
  return false;
}

function isBlockedIpAddress(address: string): boolean {
  const normalized = normalizeHostname(address);
  const ipVersion = net.isIP(normalized);
  if (ipVersion === 4) return isPrivateIPv4(normalized);
  if (ipVersion === 6) return isPrivateIPv6(normalized);
  return true;
}

function assertSafeExternalUrl(rawUrl: unknown, label = "URL extern"): string {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error(`${label} lipseste sau nu este string.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} nu este URL valid.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} trebuie sa foloseasca http sau https.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} nu poate contine credentiale.`);
  }
  if (isBlockedExternalHostname(parsed.hostname)) {
    throw new Error(`${label} pointeaza catre o adresa locala sau privata.`);
  }
  return parsed.href;
}

function createSafeDnsLookup(baseLookup: DnsLookup = dns.lookup): DnsLookup {
  return (hostname, lookupOptions, cb) => {
    const handleLookupResult = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number): void => {
      if (err) {
        cb(err, address, family);
        return;
      }

      const addresses = Array.isArray(address)
        ? address.map(item => item.address)
        : [String(address || "")];
      const blocked = addresses.find(candidate => isBlockedIpAddress(candidate));
      if (blocked) {
        cb(new Error(`DNS pentru ${hostname} pointeaza catre o adresa locala sau privata (${blocked}).`), "", family);
        return;
      }

      cb(null, address, family);
    };

    baseLookup(hostname, lookupOptions, handleLookupResult);
  };
}

async function assertSafeExternalDnsTarget(
  rawUrl: unknown,
  label = "URL extern",
  lookup: DnsLookup = dns.lookup
): Promise<string> {
  const safeUrl = assertSafeExternalUrl(rawUrl, label);
  const parsed = new URL(safeUrl);
  const hostname = normalizeHostname(parsed.hostname);
  if (net.isIP(hostname)) return safeUrl;

  const addresses = await new Promise<string[]>((resolve, reject) => {
    lookup(hostname, { all: true, verbatim: true }, (err, result) => {
      if (err) {
        reject(err);
        return;
      }
      const resolved = Array.isArray(result)
        ? result.map(item => textFrom(recordOf(item).address)).filter(Boolean)
        : [String(result || "")].filter(Boolean);
      resolve(resolved);
    });
  });

  if (!addresses.length) {
    throw new Error(`${label} nu a returnat niciun rezultat DNS.`);
  }
  const blocked = addresses.find(candidate => isBlockedIpAddress(candidate));
  if (blocked) {
    throw new Error(`${label} rezolva DNS catre o adresa locala sau privata (${blocked}).`);
  }
  return safeUrl;
}

export {
  isPrivateIPv4,
  isPrivateIPv6,
  isBlockedIpAddress,
  assertSafeExternalUrl,
  createSafeDnsLookup,
  assertSafeExternalDnsTarget
};
export type { DnsLookup };
