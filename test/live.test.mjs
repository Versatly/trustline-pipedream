import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createServer } from "node:http";
import {
  after, before, describe, it,
} from "node:test";
import send from "../components/trustline/actions/send-document-for-signature/send-document-for-signature.mjs";
import getStatus from "../components/trustline/actions/get-document-status/get-document-status.mjs";
import completed from "../components/trustline/sources/new-document-completed/new-document-completed.mjs";
import {
  makeApp, makeSource, runAction,
} from "./harness.mjs";

const KEY = process.env.TRUSTLINE_API_KEY;
const BASE = (process.env.TRUSTLINE_BASE_URL || "https://trustline.app").replace(/\/$/, "");
const deliveries = [];
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    deliveries.push({
      headers: req.headers,
      body,
    });
    res.writeHead(200).end("{}");
  });
});
async function waitFor(pred, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = deliveries.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("no matching webhook delivery");
}

describe(`live against ${BASE}`, {
  skip: !KEY,
}, () => {
  const trustline = makeApp({
    apiKey: KEY,
    baseUrl: BASE,
  });
  let hookUrl = process.env.TRUSTLINE_TEST_HOOK_URL ?? "";
  let src;
  let docId;
  const signer = process.env.TRUSTLINE_TEST_SIGNER_EMAIL ?? `pipedream-live-${Date.now()}@integrations.example`;

  before(async () => {
    if (!hookUrl) {
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      hookUrl = `http://localhost:${server.address().port}/pipedream`;
    }
    src = makeSource(completed, trustline, hookUrl);
  });
  after(() => server.close());

  it("the API key authenticates (account) and a wrong key is refused", async () => {
    const acct = await trustline.getAccount();
    assert.equal(typeof acct.canSend, "boolean");
    await assert.rejects(makeApp({
      apiKey: "tlk_wrong",
      baseUrl: BASE,
    }).getAccount());
  });

  it("activate registers the webhook; a signed test delivery verifies", async () => {
    await src.activate();
    const hook = src.store.get("hook");
    assert.match(hook.id, /^whk_/);
    const hooks = await trustline.listHooks();
    assert.ok(hooks.some((h) => h.id === hook.id && h.url === hookUrl));
    const ping = await fetch(`${BASE}/api/v1/webhooks/${hook.id}/test`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${KEY}`,
      },
    });
    assert.equal(ping.status, 200);
    if (hookUrl.includes("localhost")) {
      const d = await waitFor((x) => x.body.includes("\"ping\""));
      await src.run({
        headers: d.headers,
        bodyRaw: d.body,
        body: JSON.parse(d.body),
      });
      assert.deepEqual(src.responses.at(-1), {
        status: 200,
      });
      assert.equal(src.emitted.length, 0);
    }
  });

  it("sends a document and reads its status", async () => {
    const { result } = await runAction(send, trustline, {
      title: "Pipedream live test",
      text: "This document tests the Trustline Pipedream components.",
      signers: [
        `Live Signer <${signer}>`,
      ],
    });
    assert.match(result.id, /^env_/);
    assert.equal(result.status, "sent");
    docId = result.id;
    const s = await runAction(getStatus, trustline, {
      documentId: docId,
    });
    assert.equal(s.result.status, "sent");
  });

  it("emits New Document Completed from the real webhook after the signer signs", {
    skip: !process.env.TRUSTLINE_E2E_SIGN_CMD,
    timeout: 240_000,
  }, async () => {
    execSync(process.env.TRUSTLINE_E2E_SIGN_CMD, {
      env: {
        ...process.env,
        SIGN_EMAIL: signer,
        SIGN_NAME: "Live Signer",
      },
      stdio: "ignore",
    });
    const d = await waitFor((x) => x.body.includes("envelope.completed") && x.body.includes(docId), 120_000);
    await src.run({
      headers: d.headers,
      bodyRaw: d.body,
      body: JSON.parse(d.body),
    });
    const e = src.emitted.at(-1);
    assert.equal(e.meta.id, docId);
    assert.equal(e.event.document.status, "completed");
    assert.match(e.event.downloads.pdf, /\/signed/);
  });

  it("deactivate deletes the webhook", async () => {
    const id = src.store.get("hook").id;
    await src.deactivate();
    const hooks = await trustline.listHooks();
    assert.ok(!hooks.some((h) => h.id === id));
  });
});
