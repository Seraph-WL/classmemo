import type { SyncConfig } from "@classmemo/shared";
import { XMLParser } from "fast-xml-parser";
import { encodeUri, signS3, toBase64, utf8, decodeText } from "./wire";
import { readResponse } from "../native/http";
type RemoteResponse = { status: number; ok: boolean; bytes: Uint8Array };
export class RemoteStorage {
  private readonly endpoint: URL;
  private readonly prefix: string;
  constructor(
    private readonly config: SyncConfig,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly timeoutMs = 45000,
  ) {
    this.endpoint = new URL(
      config.endpoint.endsWith("/") ? config.endpoint : `${config.endpoint}/`,
    );
    this.prefix = (config.prefix ?? "").replace(/^\/+|\/+$/g, "");
  }
  private full(key: string): string {
    return this.prefix ? `${this.prefix}/${key}` : key;
  }
  private url(key: string): URL {
    return new URL(
      `${this.config.backend === "s3" ? `${encodeUri(this.config.bucket!)}/` : ""}${this.full(key).split("/").map(encodeUri).join("/")}`,
      this.endpoint,
    );
  }
  private async request(
    method: string,
    url: URL,
    body: Uint8Array = new Uint8Array(),
    extra: Record<string, string> = {},
    maxBytes = 8 * 1024 * 1024,
  ): Promise<RemoteResponse> {
    const headers: Record<string, string> = { ...extra };
    if (this.config.backend === "s3")
      Object.assign(
        headers,
        signS3(
          method,
          url,
          body,
          new Date().toISOString().replace(/[-:]|\.\d{3}/g, ""),
          this.config.accessKeyId!,
          this.config.secretAccessKey!,
          this.config.region || "us-east-1",
        ),
      );
    else if (this.config.username || this.config.password)
      headers.Authorization = `Basic ${toBase64(utf8(`${this.config.username ?? ""}:${this.config.password ?? ""}`))}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetcher(url.toString(), {
        method,
        headers,
        body:
          method === "GET" || method === "HEAD"
            ? undefined
            : new Uint8Array(body).buffer,
        redirect: "manual",
        signal: controller.signal,
      });
      const bytes = await readResponse(response, maxBytes, controller);
      return { status: response.status, ok: response.ok, bytes };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("HTTP响应超过"))
        throw error;
      throw new Error("无法连接同步存储，请检查地址、网络和证书");
    } finally {
      clearTimeout(timeout);
    }
  }
  private check(response: RemoteResponse): void {
    if (!response.ok) throw new Error(`远端存储返回HTTP ${response.status}`);
  }
  async ensure(): Promise<void> {
    if (this.config.backend === "s3") return;
    let prefix = "";
    for (const part of this.prefix.split("/").filter(Boolean)) {
      prefix += `${part}/`;
      const response = await this.request(
        "MKCOL",
        new URL(prefix.split("/").map(encodeUri).join("/"), this.endpoint),
      );
      if (response.status !== 405) this.check(response);
    }
    for (const directory of ["changes/", "attachments/", "blobs/"]) {
      const response = await this.request("MKCOL", this.url(directory));
      if (response.status !== 405) this.check(response);
    }
  }
  async get(key: string, max = 8 * 1024 * 1024): Promise<Uint8Array | null> {
    const response = await this.request(
      "GET",
      this.url(key),
      undefined,
      {},
      max,
    );
    if (response.status === 404) return null;
    this.check(response);
    return response.bytes;
  }
  async put(key: string, bytes: Uint8Array): Promise<boolean> {
    const response = await this.request("PUT", this.url(key), bytes, {
      "If-None-Match": "*",
      "Content-Type": "application/json",
    });
    if (response.status === 409 || response.status === 412) return false;
    this.check(response);
    return true;
  }
  async list(prefix: string): Promise<string[]> {
    const out = new Set<string>();
    const parse = (bytes: Uint8Array) => {
      const xml = decodeText(bytes);
      if (/<!DOCTYPE|<!ENTITY/i.test(xml))
        throw new Error("不支持含实体声明的XML响应");
      return new XMLParser({
        ignoreAttributes: true,
        removeNSPrefix: true,
        parseTagValue: false,
      }).parse(xml);
    };
    if (this.config.backend === "s3") {
      let token: string | undefined;
      const tokens = new Set<string>();
      do {
        const url = new URL(
          `${encodeUri(this.config.bucket!)}/`,
          this.endpoint,
        );
        url.searchParams.set("list-type", "2");
        url.searchParams.set("prefix", this.full(prefix));
        url.searchParams.set("max-keys", "1000");
        if (token) url.searchParams.set("continuation-token", token);
        const response = await this.request(
          "GET",
          url,
          undefined,
          {},
          16 * 1024 * 1024,
        );
        this.check(response);
        const list = parse(response.bytes).ListBucketResult;
        if (!list) throw new Error("S3列表格式无效");
        const contents = list.Contents
          ? Array.isArray(list.Contents)
            ? list.Contents
            : [list.Contents]
          : [];
        for (const item of contents) {
          const key = String(item.Key);
          const base = this.prefix ? `${this.prefix}/` : "";
          if (key.startsWith(base)) {
            const relative = key.slice(base.length);
            if (relative.startsWith(prefix)) out.add(relative);
          }
        }
        if (list.IsTruncated === "true") {
          token = String(list.NextContinuationToken ?? "");
          if (!token || tokens.has(token)) throw new Error("S3分页令牌无效");
          tokens.add(token);
        } else token = undefined;
        if (out.size > 1000000) throw new Error("远端列表过大");
      } while (token);
    } else {
      const directory = this.url(prefix);
      const response = await this.request(
        "PROPFIND",
        directory,
        utf8(
          '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
        ),
        { Depth: "1", "Content-Type": "application/xml" },
        32 * 1024 * 1024,
      );
      if (response.status === 404) return [];
      this.check(response);
      const result = parse(response.bytes);
      const responses = result.multistatus?.response;
      for (const item of !responses
        ? []
        : Array.isArray(responses)
          ? responses
          : [responses]) {
        const url = new URL(String(item.href), directory);
        if (url.origin !== directory.origin)
          throw new Error("WebDAV返回了其他服务器的路径");
        if (!url.pathname.startsWith(directory.pathname)) continue;
        const suffix = url.pathname.slice(directory.pathname.length);
        if (/^[-a-zA-Z0-9_.]+$/.test(suffix)) out.add(`${prefix}${suffix}`);
      }
    }
    return [...out].sort();
  }
}
