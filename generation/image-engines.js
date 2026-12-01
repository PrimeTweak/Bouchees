/* Image engines: drawthings (an AUTOMATIC1111-compatible endpoint), openai
 * (OPENAI_API_KEY, paid per image) and simulated, which writes a tiny valid
 * PNG offline so the whole cycle can be tested with no network. */
"use strict";
const http = require("http");
const zlib = require("zlib");
const crypto = require("crypto");

/* Reads the real dimensions out of the image header. No dependency: PNG,
 * JPEG and WebP all state their size in the first bytes. */
function imageSize(buf) {
  if (!buf || buf.length < 32) return null;

  /* PNG: IHDR at byte 16, width and height as big-endian 32-bit */
  if (buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  /* WebP: "RIFF" .... "WEBP" */
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const type = buf.toString("ascii", 12, 16);
    if (type === "VP8X") return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
    if (type === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (type === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    return null;
  }

  /* JPEG: walk the segments to the first SOF marker */
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

const drawthings = {
  name: "drawthings",
  available: function () { return !!(process.env.DRAWTHINGS_URL || process.env.DRAWTHINGS_ACTIVE); },
  generate: async function (spec) {
    const base = process.env.DRAWTHINGS_URL || "http://127.0.0.1:7860";
    /* Send the prompt and the size: for FLUX.1 schnell that is 4 steps, Euler
     * A Trailing, guidance 4.5. */
    const body = Object.assign({
      prompt: spec.prompt,
      width: spec.width || Number(process.env.DRAWTHINGS_WIDTH || 1408),
      height: spec.height || Number(process.env.DRAWTHINGS_HEIGHT || 1408)
    },
      /* NO negative_prompt on FLUX: with the negative prompt the response is
       * an embossed relief; without it the photo is clean. */
      process.env.DRAWTHINGS_NEGATIVE && spec.negative ? { negative_prompt: spec.negative } : {},
      process.env.DRAWTHINGS_STEPS ? { steps: Number(process.env.DRAWTHINGS_STEPS) } : {},
      process.env.DRAWTHINGS_CFG ? { cfg_scale: Number(process.env.DRAWTHINGS_CFG) } : {},
      process.env.DRAWTHINGS_SAMPLER ? { sampler_name: process.env.DRAWTHINGS_SAMPLER } : {},
      spec.seed !== undefined ? { seed: spec.seed } : {}
    );

    /* Only keys Draw Things is known to accept: this list is what has
     * actually worked. */
    const ACCEPTED_KEYS = ["prompt", "negative_prompt", "width", "height",
                     "steps", "cfg_scale", "sampler_name", "seed"];
    const unknownKeys = Object.keys(body).filter(function (k) {
      return ACCEPTED_KEYS.indexOf(k) === -1;
    });
    if (unknownKeys.length) {
      throw new Error("refusing to send keys Draw Things does not accept: " +
                      unknownKeys.join(", ") + ". Add them to ACCEPTED_KEYS only after " +
                      "one request has been proven to work.");
    }

    if (process.env.DRAWTHINGS_TRACE) {
      console.log("\n--- request sent to " + base + "/sdapi/v1/txt2img ---");
      console.log(JSON.stringify(body, null, 2));
      console.log("--- end of request ---\n");
    }

    /* Noted before the request so only a file written afterwards counts. */
    const startedAt = Date.now();

    /* node:http, not fetch: undici, the client behind fetch, gives a server
     * five minutes to send its FIRST header (UND_ERR_HEADERS_TIMEOUT, measured),
     * and a large image takes longer than that. */
    const response = await new Promise(function (resolve, reject) {
      const bodyText = JSON.stringify(body);
      const target = new URL(base + "/sdapi/v1/txt2img");
      const request = http.request({
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(bodyText)
        }
      }, function (res) {
        const chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          resolve({ status: res.statusCode,
                    text: Buffer.concat(chunks).toString("utf8") });
        });
      });

      /* Our own ceiling, on the whole exchange rather than on the headers.
       * Generous: a large image on a busy machine is slow, not broken. */
      request.setTimeout(Number(process.env.DRAWTHINGS_TIMEOUT_MS || 20 * 60 * 1000),
        function () {
          request.destroy(new Error("Draw Things did not answer within 20 minutes"));
        });

      request.on("error", function (e) {
        const cause = e.code || e.message;
        const explanation = {
          ECONNREFUSED: "Draw Things is no longer listening — its API Server closed",
          ECONNRESET: "Draw Things dropped the connection mid-transfer",
          EHOSTUNREACH: "the address does not answer"
        }[cause] || cause;
        reject(new Error("connection to Draw Things: " + explanation));
      });

      request.write(bodyText);
      request.end();
    });

    /* The body is JSON, or it is not — a desktop app can answer with a plain
     * error string, and JSON.parse on that throws something unreadable. */
    let d;
    try {
      d = JSON.parse(response.text);
    } catch (e) {
      throw new Error("Draw Things answered " + response.status +
        " with an unreadable body: " + response.text.slice(0, 120));
    }

    if (response.status !== 200 || !d.images || !d.images.length) {
      const detail = d.errors || d.detail || d.error || response.status;
      throw new Error("Draw Things refused the request: " +
        (typeof detail === "string" ? detail : JSON.stringify(detail)) +
        "  (asked for " + (spec.width || 1664) + "x" + (spec.height || 1104) +
        ", " + Number(process.env.DRAWTHINGS_STEPS || 8) + " steps" +
        (process.env.DRAWTHINGS_CFG ? ", cfg " + process.env.DRAWTHINGS_CFG : "") +
        (process.env.DRAWTHINGS_SAMPLER ? ", sampler " + process.env.DRAWTHINGS_SAMPLER : "") + ")");
    }
    /* The image comes from the folder, not from the response: measured,
     * watching the app while the cycle runs, Draw Things renders a clean
     * photo on screen and returns an embossed relief over the API. */
    let bytes = Buffer.from(d.images[0], "base64");

    const appFolder = process.env.DRAWTHINGS_FOLDER;
    if (appFolder) {
      const appFs = require("fs");
      const appPath = require("path");

      /* Matching on the name is brittle — the app names files after the
       * prompt — but a timestamp is not. */
      function newest() {
        let found = null;
        appFs.readdirSync(appFolder)
          .filter(function (f) { return /\.(png|jpe?g|webp)$/i.test(f); })
          .forEach(function (f) {
            const st = appFs.statSync(appPath.join(appFolder, f));
            if (st.mtimeMs <= startedAt) return;
            if (!found || st.mtimeMs > found.t) found = { f: f, t: st.mtimeMs, size: st.size };
          });
        return found;
      }

      let recent = null;
      const deadline = Date.now() + 8 * 60 * 1000;   /* a large image can take minutes */
      while (Date.now() < deadline) {
        try { recent = newest(); }
        catch (e) {
          throw new Error("DRAWTHINGS_FOLDER points at " + appFolder +
            " which cannot be read: " + e.message);
        }
        /* Wait for the size to settle: a file caught mid-write is truncated. */
        if (recent) {
          await new Promise(function (r) { setTimeout(r, 1500); });
          const st = appFs.statSync(appPath.join(appFolder, recent.f));
          if (st.size === recent.size && st.size > 0) break;
          recent = null;
        }
        await new Promise(function (r) { setTimeout(r, 1000); });
      }

      if (!recent) {
        throw new Error("no new image appeared in " + appFolder + " — check that " +
          "Save Generated Media is enabled in Draw Things and points there");
      }
      bytes = appFs.readFileSync(appPath.join(appFolder, recent.f));
      if (process.env.DRAWTHINGS_TRACE) console.log("      taken from " + recent.f);
    }

    /* Read the size FROM THE PNG, never from what was asked for: Draw Things
     * silently clamps to whatever the selected model and the machine allow. */
    const actual = imageSize(bytes);
    const requested = { width: spec.width || Number(process.env.DRAWTHINGS_WIDTH || 1408),
                       height: spec.height || Number(process.env.DRAWTHINGS_HEIGHT || 1408) };
    if (actual && actual.width < requested.width) {
      console.log("      Draw Things returned " + actual.width + "x" + actual.height +
                  " for a request of " + requested.width + "x" + requested.height +
                  " — the model or the app is clamping the size");
    }
    return { bytes: bytes,
             width: actual ? actual.width : requested.width,
             height: actual ? actual.height : requested.height,
             engine: "drawthings" };
  }
};

const openai = {
  name: "openai",
  available: function () { return !!process.env.OPENAI_API_KEY; },
  generate: async function (spec) {
    /* Image models have no negative field: exclusions are folded into the
     * prompt, phrased positively where possible. */
    const response = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.OPENAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.IMAGE_MODEL || "gpt-image-1",
        prompt: spec.prompt + ". Strict constraints: " + spec.negative,
        size: "1024x1024"
      })
    });
    const d = await response.json();
    if (!response.ok || !d.data || !d.data.length) throw new Error(d.error && d.error.message || "response " + response.status);
    return { bytes: Buffer.from(d.data[0].b64_json, "base64"), width: 1024, height: 1024, engine: "openai" };
  }
};

/* A valid PNG built with no dependency: colour bands derived from the prompt.
 * This is not a recipe photo — it is a real file so the rest of the cycle
 * (writing, fingerprint, manifest, publishing) is genuinely tested. */
function plainPng(width, height, colours) {
  const lines = [];
  for (let y = 0; y < height; y++) {
    const c = colours[Math.floor(y / height * colours.length)] || [200, 200, 200];
    const line = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      line[1 + x * 3] = c[0]; line[2 + x * 3] = c[1]; line[3 + x * 3] = c[2];
    }
    lines.push(line);
  }
  const raw = zlib.deflateSync(Buffer.concat(lines));
  const chunk = function (type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", raw), chunk("IEND", Buffer.alloc(0))
  ]);
}
let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const simulated = {
  name: "simulated",
  available: function () { return true; },
  generate: async function (spec) {
    const h = crypto.createHash("sha1").update(spec.prompt).digest();
    const colours = [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], h[8]]];
    return { bytes: plainPng(spec.width || 1024, spec.height || 768, colours),
             width: spec.width || 1024, height: spec.height || 768, engine: "simulated" };
  }
};

const ENGINES = { drawthings: drawthings, openai: openai, simulated: simulated };

function choose(name) {
  const target = name || process.env.IMAGE_ENGINE || "";
  if (target && ENGINES[target]) return ENGINES[target];
  if (drawthings.available()) return drawthings;
  if (openai.available()) return openai;
  return simulated;
}

module.exports = { choose: choose, ENGINES: ENGINES, plainPng: plainPng };
