// ============================================================================
// Storing payment slips
//   Production: Cloudinary as "authenticated" — not public; viewing needs a signed URL
//   Development: set SLIP_STORAGE_DIR=<folder> → saved to the machine's disk (does not go to Cloudinary)
// ============================================================================

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cloudinary = require("../config/cloudinary");

const ALLOWED = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 5 * 1024 * 1024;

const localDir = () => process.env.SLIP_STORAGE_DIR || "";

// check the file is really an image (from its first bytes, not just the name or extension)
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

async function saveSlip(file) {
  const type = sniff(file && file.buffer);
  if (!type || !ALLOWED[type]) throw new Error("BAD_TYPE");
  if (file.buffer.length > MAX_BYTES) throw new Error("TOO_BIG");
  const id = "rcl-slips/" + new Date().toISOString().slice(0, 7) + "/" + crypto.randomBytes(16).toString("hex");

  if (localDir()) {
    const p = path.join(localDir(), id.replace(/\//g, "_") + "." + ALLOWED[type]);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, file.buffer);
    return { publicId: id, format: ALLOWED[type] };
  }

  const res = await new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ public_id: id, type: "authenticated", resource_type: "image", overwrite: false }, (err, r) =>
        err ? reject(err) : resolve(r),
      )
      .end(file.buffer);
  });
  return { publicId: res.public_id, format: res.format };
}

// slip-viewing URL (signed — it can't be guessed from the public_id alone)
function slipUrl(publicId, format) {
  if (!publicId) return "";
  if (localDir()) return "/__dev-slip/" + encodeURIComponent(publicId.replace(/\//g, "_") + "." + (format || "jpg"));
  return cloudinary.url(publicId, { type: "authenticated", sign_url: true, secure: true, format: format || undefined });
}

// development only: serve slip files from the machine's disk
function devSlipRoute(app, guard) {
  if (!localDir()) return;
  app.get("/__dev-slip/:file", guard, (req, res) => {
    const f = path.basename(req.params.file);
    res.sendFile(path.join(localDir(), f));
  });
}

module.exports = { saveSlip, slipUrl, devSlipRoute, MAX_BYTES };
