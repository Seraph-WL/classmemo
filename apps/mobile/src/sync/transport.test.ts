import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { RemoteStorage } from "./transport";
import { createHash } from "node:crypto";
test("sync HTTP timeout covers a stalled response body after headers arrive", async () => {
  let response: ServerResponse | undefined;
  let closed = false;
  const server = createServer((_req, res) => {
    response = res;
    res.on("close", () => {
      closed = true;
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write("{");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const connection = new AbortController();
  try {
    const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    // Start the body timeout with a real, open HTTP response, even on a busy build machine.
    const headersReceived = await fetch(endpoint + "/classmemo/manifest.json", { signal: connection.signal });
    const remote = new RemoteStorage(
      {
        enabled: true,
        backend: "webdav",
        endpoint,
        prefix: "classmemo",
      },
      async (_url, init) => {
        init?.signal?.addEventListener("abort", () => connection.abort(), { once: true });
        return headersReceived;
      },
      40,
    );
    const result = await Promise.race([
      remote.get("manifest.json").then(
        () => "completed",
        () => "aborted",
      ),
      new Promise<string>((r) => {
        timeout = setTimeout(() => r("hung"), 3000);
      }),
    ]);
    assert.equal(result, "aborted");
    for (let i = 0; i < 20 && !closed; i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.equal(closed, true);
  } finally {
    connection.abort();
    if (timeout) clearTimeout(timeout);
    response?.end("}");
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test("mobile S3 uses signed HTTP, follows continuation pages and preserves immutable writes", async () => {
  const objects = new Map<string, Buffer>();
  const listings: string[] = [];
  const failures: string[] = [];
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts);
    if (
      !String(req.headers.authorization).includes(
        "Credential=mobile-access/",
      ) ||
      req.headers["x-amz-content-sha256"] !==
        createHash("sha256").update(body).digest("hex")
    ) {
      failures.push("missing SigV4 headers or wrong payload digest");
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url!, "http://localhost");
    if (url.searchParams.has("list-type")) {
      assert.equal(url.searchParams.get("prefix"), "classmemo/changes/");
      assert.equal(url.searchParams.get("max-keys"), "1000");
      const token = url.searchParams.get("continuation-token") ?? "";
      listings.push(token);
      const keys = token
        ? ["classmemo/changes/c1000.json"]
        : Array.from(
            { length: 1000 },
            (_, i) => `classmemo/changes/c${String(i).padStart(4, "0")}.json`,
          );
      res.end(
        `<ListBucketResult><IsTruncated>${!token}</IsTruncated>${keys.map((key) => `<Contents><Key>${key}</Key></Contents>`).join("")}${token ? "" : "<NextContinuationToken>next+/=</NextContinuationToken>"}</ListBucketResult>`,
      );
      return;
    }
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] !== "*")
        failures.push("missing immutable condition");
      if (objects.has(url.pathname)) {
        res.writeHead(412).end();
        return;
      }
      objects.set(url.pathname, body);
      res.writeHead(201).end();
      return;
    }
    const found = objects.get(url.pathname);
    if (!found) {
      res.writeHead(404).end();
      return;
    }
    res.end(found);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const remote = new RemoteStorage(
      {
        enabled: true,
        backend: "s3",
        endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
        bucket: "bucket",
        prefix: "classmemo",
        accessKeyId: "mobile-access",
        secretAccessKey: "mobile-secret",
        region: "us-east-1",
      },
      fetch,
    );
    const keys = await remote.list("changes/");
    assert.equal(keys.length, 1001);
    assert.deepEqual(listings, ["", "next+/="]);
    const original = new TextEncoder().encode("immutable object");
    assert.equal(await remote.put("changes/object.json", original), true);
    assert.equal(
      await remote.put(
        "changes/object.json",
        new TextEncoder().encode("replacement"),
      ),
      false,
    );
    assert.deepEqual(await remote.get("changes/object.json"), original);
    assert.deepEqual(failures, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
