import express from "express";
import sharp from "sharp";
import dns from "node:dns/promises";
import net from "node:net";

const app = express();
const PORT = Number(process.env.PORT || 3000);
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function isPrivateIPv4(ip) {
  const p = ip.split(".").map(Number);
  return p.length === 4 && (
    p[0] === 10 || p[0] === 127 || p[0] === 0 ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    p[0] >= 224
  );
}
function isPrivateIPv6(ip) {
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fc") ||
    x.startsWith("fd") || x.startsWith("fe80:") || x.startsWith("::ffff:127.");
}
async function validatePublicHost(hostname) {
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new Error("Local addresses are not allowed.");
  }
  if (net.isIP(hostname)) {
    if ((net.isIP(hostname) === 4 && isPrivateIPv4(hostname)) ||
        (net.isIP(hostname) === 6 && isPrivateIPv6(hostname))) {
      throw new Error("Private network addresses are not allowed.");
    }
    return;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records.length || records.some(r =>
    (net.isIP(r.address) === 4 && isPrivateIPv4(r.address)) ||
    (net.isIP(r.address) === 6 && isPrivateIPv6(r.address))
  )) throw new Error("Host resolves to a private or blocked address.");
}

async function fetchImage(input) {
  let url = new URL(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new Error("Only HTTP and HTTPS image URLs are supported.");
    }
    if (url.username || url.password) throw new Error("URL credentials are not allowed.");
    await validatePublicHost(url.hostname);

    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
      headers: { "User-Agent": "TAkusPrinter/0.1 image-converter" }
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) throw new Error("Too many redirects.");
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) throw new Error(`Image host returned HTTP ${response.status}.`);
    const type = (response.headers.get("content-type") || "").toLowerCase();
    if (!type.startsWith("image/")) throw new Error("URL did not return an image.");
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) throw new Error("Image is larger than 8 MB.");

    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw new Error("Image is larger than 8 MB.");
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  throw new Error("Unable to fetch image.");
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "T-Akus image processor", version: "0.1.0" }));

app.get("/pixels", async (req, res) => {
  try {
    const source = String(req.query.url || "");
    if (!source || source.length > 2048) return res.status(400).json({ error: "Provide an image URL (max 2048 characters)." });

    // Keep 32x32 as the default for compatibility; explicitly allow 64x64 too.
    const requestedSize = String(req.query.size || "32");
    if (requestedSize !== "32" && requestedSize !== "64") {
      return res.status(400).json({ error: "Unsupported size. Use size=32 or size=64." });
    }
    const size = Number(requestedSize);

    const input = await fetchImage(source);
    const image = sharp(input, { limitInputPixels: 20_000_000, animated: false })
      .rotate()
      .resize(size, size, { fit: "fill", kernel: "lanczos3" })
      .ensureAlpha();

    const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
    const pixels = [];
    for (let i = 0; i < data.length; i += 4) {
      pixels.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      width: info.width,
      height: info.height,
      format: "rgba8-row-major",
      pixels,
      note: "Pixels are row-major, top-to-bottom, left-to-right.",
      supportedSizes: [32, 64]
    });
  } catch (error) {
    res.status(422).json({ error: error?.message || "Image processing failed." });
  }
});

app.listen(PORT, () => console.log(`T-Akus image service listening on ${PORT}`));
