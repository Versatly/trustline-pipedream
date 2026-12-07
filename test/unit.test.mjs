import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  afterEach, describe, it,
} from "node:test";
import nock from "nock";
import fx from "./fixtures/trustline-api.json" with { type: "json" };
import send from "../components/trustline/actions/send-document-for-signature/send-document-for-signature.mjs";
import getStatus from "../components/trustline/actions/get-document-status/get-document-status.mjs";
import getLinks from "../components/trustline/actions/get-download-links/get-download-links.mjs";
import completed from "../components/trustline/sources/new-document-completed/new-document-completed.mjs";
import {
  parseSigners, verifySignature,
} from "../components/trustline/common/utils.mjs";
import {
  makeApp, makeSource, runAction,
} from "./harness.mjs";

const BASE = "https://trustline.app";
const DOC = fx.create.id;
const trustline = makeApp({
  apiKey: "tlk_unit",
});

afterEach(() => {
  assert.deepEqual(nock.pendingMocks(), []);
  nock.cleanAll();
});

describe("Send Document for Signature", () => {
  it("posts a text document with Bearer auth and send:true", async () => {
    nock(BASE, {
      reqheaders: {
        authorization: "Bearer tlk_unit",
      },
    }).post("/api/v1/envelopes", {
      title: "Integration test agreement",
      signers: [
        {
          name: "Ada Signer",
          email: "ada@integrations.example",
        },
      ],
      send: true,
      text: "Hello",
    })
      .reply(201, fx.create);
    const {
      result, summary,
    } = await runAction(send, trustline, {
      title: "Integration test agreement",
      text: "Hello",
      signers: [
        "Ada Signer <ada@integrations.example>",
      ],
    });
    assert.deepEqual(result, fx.create);
    assert.equal(summary, `Sent document ${DOC} to 1 signer`);
  });

  it("uploads a PDF from /tmp as base64 with signing order", async () => {
    const pdf = Buffer.from("%PDF-1.4 test");
    writeFileSync("/tmp/trustline-pd-unit.pdf", pdf);
    nock(BASE).post("/api/v1/envelopes", (b) => b.pdf === pdf.toString("base64") && b.send === false && b.signers[1].order === 2)
      .reply(201, {
        ...fx.create,
        status: "draft",
      });
    const { summary } = await runAction(send, trustline, {
      title: "T",
      pdf: "/tmp/trustline-pd-unit.pdf",
      sequential: true,
      draft: true,
      signers: [
        "A One <a@example.com>",
        "B Two <b@example.com>",
      ],
    });
    assert.match(summary, /^Saved draft/);
  });

  it("rejects text and PDF together, and malformed signers, before calling the API", async () => {
    await assert.rejects(runAction(send, trustline, {
      title: "T",
      text: "x",
      pdf: "/tmp/a.pdf",
      signers: [
        "A <a@b.co>",
      ],
    }), /not both/);
    await assert.rejects(runAction(send, trustline, {
      title: "T",
      text: "x",
      signers: [
        "just-an-email@b.co",
      ],
    }), /must look like/);
    assert.deepEqual(parseSigners([
      "Jane Doe <jane@example.com>",
    ], true), [
      {
        name: "Jane Doe",
        email: "jane@example.com",
        order: 1,
      },
    ]);
  });

  it("surfaces API errors", async () => {
    nock(BASE).post("/api/v1/envelopes")
      .reply(400, fx.bad_request);
    await assert.rejects(runAction(send, trustline, {
      title: "x",
      text: "y",
      signers: [
        "A <a@b.co>",
      ],
    }), /signers: Invalid input|400/);
  });
});

describe("Get Document Status / Get Download Links", () => {
  it("reads the document and its links", async () => {
    nock(BASE).get(`/api/v1/envelopes/${DOC}`)
      .reply(200, fx.status_completed);
    nock(BASE).get(`/api/v1/envelopes/${DOC}/download`)
      .reply(200, fx.download_completed);
    const s = await runAction(getStatus, trustline, {
      documentId: ` ${DOC} `,
    });
    assert.equal(s.summary, `Document ${DOC} is completed`);
    const l = await runAction(getLinks, trustline, {
      documentId: DOC,
    });
    assert.deepEqual(l.result, fx.download_completed);
  });
});

describe("New Document Completed (Instant)", () => {
  it("registers the webhook on activate and deletes it on deactivate", async () => {
    const src = makeSource(completed, trustline, "https://abc.m.pipedream.net");
    nock(BASE).post("/api/v1/webhooks", {
      url: "https://abc.m.pipedream.net",
      events: [
        "envelope.completed",
      ],
    })
      .reply(201, fx.hook_add);
    await src.activate();
    assert.deepEqual(src.store.get("hook"), fx.hook_add);
    nock(BASE).delete(`/api/v1/webhooks/${fx.hook_add.id}`)
      .reply(200, {
        ok: true,
      });
    await src.deactivate();
    assert.equal(src.store.get("hook"), null);
  });

  it("emits recent completed documents on deploy", async () => {
    const src = makeSource(completed, trustline, "https://abc.m.pipedream.net");
    nock(BASE).get("/api/v1/envelopes")
      .query({
        status: "completed",
        limit: "10",
      })
      .reply(200, fx.list_completed);
    nock(BASE).get(`/api/v1/envelopes/${DOC}`)
      .reply(200, fx.status_completed);
    await src.deploy();
    assert.equal(src.emitted.length, 1);
    assert.equal(src.emitted[0].meta.id, DOC);
    assert.equal(src.emitted[0].event.title, "Integration test agreement");
  });

  it("verifies and emits a real envelope.completed delivery", async (t) => {
    const src = makeSource(completed, trustline, "https://abc.m.pipedream.net");
    src.store.set("hook", fx.hook_add);
    const d = fx.delivery_completed;
    const ts = Number(/t=(\d+)/.exec(d.headers["trustline-signature"])[1]);
    t.mock.method(Date, "now", () => ts * 1000);
    nock(BASE).get(`/api/v1/envelopes/${DOC}`)
      .reply(200, fx.status_completed);
    nock(BASE).get(`/api/v1/envelopes/${DOC}/download`)
      .reply(200, fx.download_completed);
    await src.run({
      headers: d.headers,
      bodyRaw: d.body,
      body: JSON.parse(d.body),
    });
    assert.deepEqual(src.responses, [
      {
        status: 200,
      },
    ]);
    assert.equal(src.emitted[0].meta.id, DOC);
    assert.equal(src.emitted[0].event.document.status, "completed");
    assert.deepEqual(src.emitted[0].event.downloads, fx.download_completed);
  });

  it("answers 401 and emits nothing for a forged signature", async () => {
    const src = makeSource(completed, trustline, "https://abc.m.pipedream.net");
    src.store.set("hook", fx.hook_add);
    const d = fx.delivery_completed;
    await src.run({
      headers: {
        "trustline-signature": `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`,
      },
      bodyRaw: d.body,
      body: JSON.parse(d.body),
    });
    assert.deepEqual(src.responses, [
      {
        status: 401,
      },
    ]);
    assert.equal(src.emitted.length, 0);
  });

  it("verifySignature uses hex HMAC-SHA256(secret, t.body)", () => {
    const v1 = createHmac("sha256", "whsec_x").update("100.{}")
      .digest("hex");
    assert.equal(verifySignature("whsec_x", `t=100,v1=${v1}`, "{}", 100), true);
    assert.equal(verifySignature("whsec_x", `t=100,v1=${v1}`, "{\"a\":1}", 100), false);
  });
});
