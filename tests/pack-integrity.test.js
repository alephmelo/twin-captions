// The live tests use Mozilla's real downloads. Simulate a corrupted stream
// here because the CDN and its responses aren't controlled by the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { installPack, IntegrityError } from "../src/pack-store.js";
import models from "../src/models.json" with { type: "json" };

test("Offline · reject a same-size corrupt model and stop an oversized stream before any database write", async t => {
  const expected = models.da.model.bytes;
  for (const extra of [0, 100000]) {
    let received = 0;
    const data = gzipSync(Buffer.alloc(expected + extra));
    const request = t.mock.method(globalThis, "fetch", async () => new Response(data));
    await assert.rejects(installPack("da", new AbortController().signal, count => { received += count; }), IntegrityError);
    assert.equal(request.mock.callCount(), 1);
    assert(extra ? received <= expected : received === expected);
    request.mock.restore();
  }
});
