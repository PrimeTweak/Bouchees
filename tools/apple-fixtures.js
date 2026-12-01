/* Builds tests/fixtures/apple-receipts.json: signed transactions shaped like
 * Apple's, under a throwaway test root. The private keys never leave a
 * temporary folder. Needs OpenSSL 3. node tools/apple-fixtures.js */
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const Apple = require("../server/apple.js");

const out = path.join(__dirname, "..", "tests", "fixtures", "apple-receipts.json");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apple-fixtures-"));
const at = (name) => path.join(dir, name);
const openssl = (args) => execFileSync("openssl", args, { stdio: ["ignore", "ignore", "pipe"] });

function key(name, curve) {
  openssl(["ecparam", "-name", curve, "-genkey", "-noout", "-out", at(name + ".key")]);
}
/* A certificate for `name`, signed by `issuer`, with the given extensions. */
function certificate(name, issuer, digest, extensions) {
  fs.writeFileSync(at(name + ".ext"), extensions.join("\n") + "\n");
  openssl(["req", "-new", "-key", at(name + ".key"), "-subj", "/O=Test only/CN=Bouchees test " + name,
           "-out", at(name + ".csr")]);
  openssl(["x509", "-req", "-in", at(name + ".csr"), "-CA", at(issuer + ".pem"), "-CAkey", at(issuer + ".key"),
           "-CAcreateserial", digest, "-days", "3650", "-extfile", at(name + ".ext"), "-out", at(name + ".pem")]);
}
function der(name) {
  return new crypto.X509Certificate(fs.readFileSync(at(name + ".pem"))).raw;
}

key("root", "secp384r1");
openssl(["req", "-x509", "-new", "-key", at("root.key"), "-sha384", "-days", "3650",
         "-subj", "/O=Test only/CN=Bouchees test root",
         "-addext", "basicConstraints=critical,CA:TRUE", "-out", at("root.pem")]);
key("intermediate", "secp384r1");
certificate("intermediate", "root", "-sha384",
  ["basicConstraints=critical,CA:TRUE", "1.2.840.113635.100.6.2.1=DER:0500"]);
key("leaf", "prime256v1");
certificate("leaf", "intermediate", "-sha256",
  ["basicConstraints=CA:FALSE", "1.2.840.113635.100.6.11.1=DER:0500"]);
key("unmarked", "prime256v1");
certificate("unmarked", "intermediate", "-sha256", ["basicConstraints=CA:FALSE"]);

function sign(payload, leaf) {
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const x5c = [leaf, "intermediate", "root"].map((n) => der(n).toString("base64"));
  const head = b64({ alg: "ES256", x5c: x5c }) + "." + b64(payload);
  const signature = crypto.sign("sha256", Buffer.from(head),
    { key: fs.readFileSync(at(leaf + ".key")), dsaEncoding: "ieee-p1363" });
  return head + "." + signature.toString("base64url");
}

const signedDate = Date.now();
const FAR = Date.UTC(2100, 0, 1), PAST = Date.UTC(2026, 0, 1);
function transaction(changes) {
  return Object.assign({
    bundleId: Apple.BUNDLE_ID, productId: Apple.PRODUCT_IDS[0],
    type: "Auto-Renewable Subscription", environment: "Sandbox",
    transactionId: "2000000000000002", originalTransactionId: "2000000000000001",
    expiresDate: FAR, signedDate: signedDate
  }, changes || {});
}
function notification(type, signedTransactionInfo) {
  const data = { bundleId: Apple.BUNDLE_ID, environment: "Sandbox" };
  if (signedTransactionInfo) data.signedTransactionInfo = signedTransactionInfo;
  return sign({ notificationType: type, data: data, signedDate: signedDate }, "leaf");
}

const active = sign(transaction(), "leaf");
const noExpiry = transaction();
delete noExpiry.expiresDate;

const fixtures = {
  rootSha256: crypto.createHash("sha256").update(der("root")).digest("hex"),
  receipts: {
    active: active,
    expired: sign(transaction({ expiresDate: PAST }), "leaf"),
    revoked: sign(transaction({ revocationDate: signedDate }), "leaf"),
    otherBundle: sign(transaction({ bundleId: "com.example.other" }), "leaf"),
    otherProduct: sign(transaction({ productId: "ca.bouchees.other" }), "leaf"),
    noExpiry: sign(noExpiry, "leaf"),
    unmarkedLeaf: sign(transaction(), "unmarked"),
    signedBeforeIssue: sign(transaction({ signedDate: Date.UTC(2020, 0, 1) }), "leaf")
  },
  notifications: {
    renewed: notification("DID_RENEW", active),
    refunded: notification("REFUND", active),
    test: notification("TEST", null)
  }
};

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(fixtures, null, 2) + "\n");
fs.rmSync(dir, { recursive: true, force: true });
console.log("Wrote " + path.relative(path.join(__dirname, ".."), out) + " — " +
  Object.keys(fixtures.receipts).length + " receipts, " +
  Object.keys(fixtures.notifications).length + " notifications.");
