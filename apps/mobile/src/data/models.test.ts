import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../../tests/workspace-fixture";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { createMobileWorkspace } from "./index";
import { aiSettingsId, nameProtection, nameProtectionWrite } from "../models/privacy";
import { workstationId } from "@classmemo/shared";
import type {
  Task,
  Entity,
  ProviderProfile,
  SyncStatus,
  OrganizeResult,
} from "@classmemo/shared";
async function settled(
  workspace: Awaited<ReturnType<typeof createMobileWorkspace>>,
  id: string,
): Promise<Task> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const task = (await workspace.request<Task[]>("tasks.list")).find(
      (t) => t.id === id,
    )!;
    if (["completed", "failed", "cancelled"].includes(task.status)) return task;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("Task did not settle");
}
test("mobile missing ASR configuration retains the imported original audio and pending record", async () => {
  const env = await setup();
  try {
    const source = join(env.dir, "capture.wav");
    await writeFile(source, "original audio evidence");
    const attachment = await env.workspace.importAttachment(
      source,
      "capture.wav",
      "audio/wav",
    );
    const task = await env.workspace.request<Task>("audio.import", {
      attachmentId: attachment.id,
    });
    const done = await settled(env.workspace, task.id);
    assert.equal(done.status, "failed");
    const records = await env.workspace.request<{ items: Entity[] }>(
      "entity.list",
      { kind: "record" },
    );
    assert.equal(records.items.length, 1);
    assert.equal(records.items[0].data.attachmentId, attachment.id);
    assert.equal(
      await readFile(await env.workspace.attachmentUri(attachment.id), "utf8"),
      "original audio evidence",
    );
  } finally {
    await env.close();
  }
});
test("retrying a recording after a task write failure commits exactly one record and one task", async () => {
  const env = await setup();
  try {
    const file = join(env.dir, "lesson.wav");
    await writeFile(file, "original lesson audio");
    const attachment = await env.workspace.importAttachment(file, "lesson.wav", "audio/wav");
    const params = { attachmentId: attachment.id, source: "recording" };
    const listRecords = () => env.workspace.request<{ items: Entity[] }>("entity.list", { kind: "record" });
    env.raw.exec("CREATE TRIGGER fail_task BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT, 'task write interrupted'); END");
    await assert.rejects(env.workspace.request("audio.import", params), /task write interrupted/);
    assert.equal((await listRecords()).items.length, 0);
    assert.deepEqual(await env.workspace.request("tasks.list"), []);
    assert.equal(await readFile(await env.workspace.attachmentUri(attachment.id), "utf8"), "original lesson audio");

    env.raw.exec("DROP TRIGGER fail_task");
    const task = await env.workspace.request<Task>("audio.import", params);
    await settled(env.workspace, task.id);
    const { items } = await listRecords();
    assert.equal(items.length, 1);
    assert.equal(items[0].data.source, "recording");
    assert.equal(items[0].data.attachmentId, attachment.id);
    assert.deepEqual(task.result, { recordId: items[0].id });
    assert.equal((await env.workspace.request<Task[]>("tasks.list")).length, 1);
  } finally {
    await env.close();
  }
});
test("mobile only uses explicitly referenced credentials and leaves incomplete sync settings offline", async () => {
  const env = await setup();
  try {
    const activity: string[] = [];
    env.native.secrets.get = async (key) => {
      activity.push("get " + key);
      return "unrelated-secret";
    };
    env.native.secrets.delete = async (key) => { activity.push("delete " + key); };
    env.native.fetch = async () => {
      activity.push("fetch");
      throw new Error("unexpected sync request");
    };
    const profile = {
      id: "no-key", name: "本机服务", enabled: true, location: "local",
      protocol: "openai-compatible", capabilities: ["text"],
      baseUrl: "http://localhost:1", model: "text",
    };
    env.raw.prepare("INSERT INTO providers(id,payload) VALUES(?,?)")
      .run(profile.id, JSON.stringify(profile));
    const [saved] = await env.workspace.request<ProviderProfile[]>("providers.list");
    assert.equal(saved.hasCredential, false);
    await env.workspace.request("providers.delete", { id: profile.id });
    const incomplete = JSON.stringify({
      enabled: true, backend: "webdav", endpoint: "https://example.invalid",
      password: "inline", passphrase: "inline",
    });
    env.raw.prepare("INSERT INTO meta(key,value) VALUES('sync_config',?)").run(incomplete);
    const status = await env.workspace.request<SyncStatus>("sync.run");
    assert.equal(status.enabled, false);
    assert.equal(status.config?.hasCredential, false);
    assert.equal(status.config?.hasPassphrase, false);
    assert.equal(env.raw.prepare("SELECT value FROM meta WHERE key='sync_config'").get()?.value, incomplete);
    assert.deepEqual(activity, []);
  } finally {
    await env.close();
  }
});
test("mobile HTTP organization returns reviewed drafts and isolates provider credentials", async () => {
  const env = await setup();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.headers.authorization !== "Bearer private-model-secret") {
      res.writeHead(401).end();
      return;
    }
    const request = body ? JSON.parse(body) : null;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [{ id: "teacher-model" }] }));
      return;
    }
    assert.equal(request.model, "teacher-model");
    assert.equal(JSON.parse(request.messages[1].content).teacherTemplate.body, "提取计算过程中的步骤");
    assert(!request.messages[0].content.includes("提取计算过程中的步骤"));
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                observations: [
                  {
                    candidateName: "待确认学生",
                    summary: "主动回答问题",
                    todos: ["跟进"],
                  },
                ],
                summary: "课堂参与",
              }),
            },
          },
        ],
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const provider = await env.workspace.request<ProviderProfile>(
      "providers.save",
      {
        profile: {
          id: "teacher",
          name: "本地兼容服务",
          location: "local",
          protocol: "openai-compatible",
          capabilities: ["text"],
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: "teacher-model",
          enabled: true,
          defaults: ["text"],
        },
        apiKey: "private-model-secret",
      },
    );
    assert.equal(provider.hasCredential, true);
    assert.ok(
      !JSON.stringify(await env.workspace.request("providers.list")).includes(
        "private-model-secret",
      ),
    );
    const record = await env.workspace.request<Entity>("entity.put", {
      kind: "record",
      data: {
        text: "待确认学生主动回答问题",
        source: "text",
        status: "pending",
      },
    });
    await env.workspace.request("entity.put", {id:"records-organize-templates-v1",kind:"workstation",data:{
      namespace:"teacher-workbench-v3",collection:"__organizeTemplates",key:"templates",value:{
        activeId:"math",templates:[{id:"math",name:"计算",body:"提取计算过程中的步骤"}],
      },
    }});
    const result = await env.workspace.request<OrganizeResult>(
      "records.organize",
      { recordId: record.id },
    );
    assert.equal(result.observations[0].summary, "主动回答问题");
    assert.equal(
      (
        await env.workspace.request<{ total: number }>("entity.list", {
          kind: "event",
        })
      ).total,
      0,
    );
    assert.equal(
      (await env.workspace.request<Entity>("entity.get", { id: record.id }))
        .data.text,
      "待确认学生主动回答问题",
    );
    assert.ok(
      !JSON.stringify(
        env.raw.prepare("SELECT payload FROM changes").all(),
      ).includes("private-model-secret"),
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    await env.close();
  }
});
test("mobile HTTP ASR uploads the original binary and preserves teacher edits on retry", async () => {
  const env = await setup();
  let payload = Buffer.alloc(0),
    contentType = "";
  const original = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0, 255, 128, 10, 13, 0, 1,
  ]);
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    payload = Buffer.concat(chunks);
    contentType = String(req.headers["content-type"]);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ text: "本次模型转写正文" }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await env.workspace.request("providers.save", {
      profile: {
        id: "asr",
        name: "语音服务",
        location: "local",
        protocol: "openai-compatible",
        capabilities: ["asr"],
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
        model: "asr-model",
        language: "zh",
        enabled: true,
        defaults: ["asr"],
      },
    });
    const path = join(env.dir, "source.wav");
    await writeFile(path, original);
    const attachment = await env.workspace.importAttachment(
      path,
      "张冉的录音.wav",
      "audio/wav",
    );
    const cls = await env.workspace.request<Entity>("entity.put", {kind:"class",data:{name:"当前班级"}});
    await env.workspace.request("entity.put", {kind:"student",data:{name:"张冉",classIds:[cls.id]}});
    const groupData = {namespace:"teacher-workbench-v3",collection:"__asrHotwords",key:"groups",value:[
      {id:"g",name:"物理",enabled:true,words:["动量","张冉"]},
      {id:"old",name:"历史",enabled:false,words:["古史辨"]},
    ]};
    const settings = await env.workspace.request<Entity>("entity.put", {kind:"workstation",id:"asr-hotword-groups-v1",data:groupData});
    const task = await env.workspace.request<Task>("audio.import", {
      attachmentId: attachment.id, classId:cls.id,
    });
    const done = await settled(env.workspace, task.id);
    assert.equal(done.status, "completed");
    assert.match(contentType, /multipart\/form-data; boundary=classmemo-/);
    assert.ok(payload.includes(original));
    assert.ok(payload.includes(Buffer.from("asr-model")));
    assert.ok(!payload.includes(Buffer.from("张冉")));
    assert.ok(payload.includes(Buffer.from("动量")));
    assert.ok(!payload.includes(Buffer.from("古史辨")));
    await env.workspace.request("entity.put", {kind:"workstation",id:settings.id,expectedRevision:settings.revision,data:{
      ...groupData,value:groupData.value.map(group => ({...group,enabled:false})),
    }});
    const recordId = (done.result as { recordId: string }).recordId;
    const write = nameProtectionWrite(null, false);
    await env.workspace.request(write.method, write.params);
    let record = await env.workspace.request<Entity>("entity.get", {
      id: recordId,
    });
    assert.equal(record.data.text, "本次模型转写正文");
    record = await env.workspace.request<Entity>("entity.put", {
      id: record.id,
      kind: "record",
      expectedRevision: record.revision,
      data: { ...record.data, text: "教师已人工改正的正文" },
    });
    const retry = await env.workspace.request<Task>("audio.import", {
      attachmentId: attachment.id,
      recordId,
    });
    assert.equal((await settled(env.workspace, retry.id)).status, "completed");
    assert.ok(payload.includes(Buffer.from("张冉")));
    assert.ok(!payload.includes(Buffer.from("动量")));
    record = await env.workspace.request<Entity>("entity.get", {
      id: recordId,
    });
    assert.equal(record.data.text, "教师已人工改正的正文");
    assert.equal(record.data.transcript, "本次模型转写正文");
    await env.workspace.request("records.confirm", {
      recordId,
      observations: [
        { candidateName: "待确认学生", summary: "教师已确认的观察" },
      ],
    });
    const confirmedRetry = await env.workspace.request<Task>("audio.import", {
      attachmentId: attachment.id,
      recordId,
    });
    assert.equal(
      (await settled(env.workspace, confirmedRetry.id)).status,
      "completed",
    );
    record = await env.workspace.request<Entity>("entity.get", {
      id: recordId,
    });
    assert.equal(record.data.status, "confirmed");
    assert.equal(record.data.text, "教师已人工改正的正文");
    assert.equal(
      (
        await env.workspace.request<{ total: number }>("entity.list", {
          kind: "event",
        })
      ).total,
      1,
    );
    assert.equal(
      (
        await env.workspace.request<{ total: number }>("entity.list", {
          kind: "record",
        })
      ).total,
      1,
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    await env.close();
  }
});
test("cancelling ASR aborts a partially streamed HTTP body and never archives a late transcript", async () => {
  const env = await setup();
  let response: import("node:http").ServerResponse | undefined;
  let received!: () => void;
  const ready = new Promise<void>((r) => {
    received = r;
  });
  let closed = false;
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
    }
    response = res;
    res.on("close", () => {
      closed = true;
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"text":"');
    received();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await env.workspace.request("providers.save", {
      profile: {
        id: "asr",
        name: "缓慢语音服务",
        location: "local",
        protocol: "openai-compatible",
        capabilities: ["asr"],
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
        model: "asr-model",
        enabled: true,
      },
    });
    const path = join(env.dir, "source.wav");
    await writeFile(path, "original preserved");
    const attachment = await env.workspace.importAttachment(
      path,
      "source.wav",
      "audio/wav",
    );
    const task = await env.workspace.request<Task>("audio.import", {
      attachmentId: attachment.id,
    });
    await ready;
    await new Promise((r) => setTimeout(r, 30));
    await env.workspace.request("tasks.cancel", { id: task.id });
    for (let i = 0; i < 40 && !closed; i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      closed,
      true,
      "cancellation must abort the response body after headers arrive",
    );
    response?.end('迟到内容"}');
    const record = await env.workspace.request<Entity>("entity.get", {
      id: (task.result as { recordId: string }).recordId,
    });
    assert.equal(record.data.text, "");
    assert.equal(record.data.status, "pending");
    assert.equal((await settled(env.workspace, task.id)).status, "cancelled");
    assert.equal(
      await readFile(await env.workspace.attachmentUri(attachment.id), "utf8"),
      "original preserved",
    );
  } finally {
    response?.end('迟到内容"}');
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await env.close();
  }
});
async function modelFixture() {
  const env = await setup();
  let reply: unknown = {};
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(reply) } }],
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await env.workspace.request("providers.save", {
    profile: {
      id: "model",
      name: "测试服务",
      location: "local",
      protocol: "openai-compatible",
      capabilities: ["text", "vision"],
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
      model: "model",
      enabled: true,
    },
  });
  return {
    ...env,
    reply: (value: unknown) => {
      reply = value;
    },
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      await env.close();
    },
  };
}
test("organization ignores model-proposed IDs and only derives a unique exact original name or alias", async () => {
  const env = await modelFixture();
  try {
    const write = nameProtectionWrite(null, false);
    await env.workspace.request(write.method, write.params);
    const students: Entity[] = [];
    for (const data of [
      { name: "张伟", classIds: [] },
      { name: "张伟", classIds: [] },
      { name: "李明", classIds: [], aliases: ["小明"] },
      { name: "王红", classIds: [] },
    ])
      students.push(
        await env.workspace.request<Entity>("entity.put", {
          kind: "student",
          data,
        }),
      );
    const record = await env.workspace.request<Entity>("entity.put", {
      kind: "record",
      data: {
        text: "张伟回答问题，小明主动举手。",
        source: "text",
        status: "pending",
      },
    });
    env.reply({
      observations: [
        { studentId: students[2].id, summary: "只有模型猜出的ID" },
        {
          candidateName: "张伟",
          studentId: students[0].id,
          summary: "同名必须待确认",
        },
        {
          candidateName: "小明",
          studentId: students[0].id,
          summary: "唯一别名",
        },
        {
          candidateName: "王红",
          studentId: students[3].id,
          summary: "原文未出现的人名",
        },
      ],
    });
    const result = await env.workspace.request<OrganizeResult>(
      "records.organize",
      { recordId: record.id },
    );
    assert.equal(result.observations[0].studentId, undefined);
    assert.equal(result.observations[1].studentId, undefined);
    assert.equal(result.observations[2].studentId, students[2].id);
    assert.equal(result.observations[3].studentId, undefined);
    assert.equal(
      (
        await env.workspace.request<{ total: number }>("entity.list", {
          kind: "event",
        })
      ).total,
      0,
    );
  } finally {
    await env.close();
  }
});
test("student summaries reject missing, empty, malformed and unknown evidence citations", async () => {
  const env = await modelFixture();
  try {
    const student = await env.workspace.request<Entity>("entity.put", {
      kind: "student",
      data: { name: "学生", classIds: [] },
    });
    const record = await env.workspace.request<Entity>("entity.put", {
      kind: "record",
      data: {
        text: "真实课堂证据",
        source: "text",
        status: "pending",
        studentIds: [student.id],
      },
    });
    for (const sources of [
      undefined,
      [],
      ["invented-source"],
      [record.id, 123],
      "not-an-array",
    ]) {
      env.reply({
        summary: "小结",
        ...(sources === undefined ? {} : { sources }),
      });
      await assert.rejects(
        env.workspace.request("students.summarize", { studentId: student.id }),
      );
    }
    env.reply({ summary: "依据实际记录的小结", sources: [record.id] });
    const result = await env.workspace.request<{ sources: string[] }>(
      "students.summarize",
      { studentId: student.id },
    );
    assert.deepEqual(result.sources, [record.id]);
    assert.equal(
      (await env.workspace.request<Entity>("entity.get", { id: student.id }))
        .revision,
      1,
    );
  } finally {
    await env.close();
  }
});
test("assessment review rejects wrong-question references outside the selected paper", async () => {
  const env = await modelFixture();
  try {
    const question = await env.workspace.request<Entity>("entity.put", {
      kind: "question",
      data: { stem: "1+1", type: "short", answer: "2" },
    });
    const paper = await env.workspace.request<Entity>("entity.put", {
      kind: "paper",
      data: { title: "练习", items: [{ questionId: question.id, points: 10 }] },
    });
    const path = join(env.dir, "answer.png");
    await writeFile(path, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const attachment = await env.workspace.importAttachment(
      path,
      "answer.png",
      "image/png",
    );
    env.reply({
      score: 5,
      comment: "待核对",
      wrongQuestionIds: ["not-in-paper"],
    });
    await assert.rejects(
      env.workspace.request("assessments.review", {
        paperId: paper.id,
        attachmentId: attachment.id,
      }),
    );
    env.reply({ score: 5, comment: "待核对", wrongQuestionIds: [question.id] });
    const result = await env.workspace.request<{ wrongQuestionIds: string[] }>(
      "assessments.review",
      { paperId: paper.id, attachmentId: attachment.id },
    );
    assert.deepEqual(result.wrongQuestionIds, [question.id]);
    assert.equal(
      (
        await env.workspace.request<{ total: number }>("entity.list", {
          kind: "score",
        })
      ).total,
      0,
    );
  } finally {
    await env.close();
  }
});
test("tts.stop cancels queued and running generation and prevents later network audio from playing", async () => {
  const env = await setup();
  const responses: import("node:http").ServerResponse[] = [];
  let played = 0,
    stopped = 0;
  env.native.audio.play = async () => {
    played++;
  };
  env.native.audio.stop = async () => {
    stopped++;
  };
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
    }
    responses.push(res);
    res.writeHead(200, { "Content-Type": "audio/mpeg" });
    res.write(Buffer.from([73, 68, 51]));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await env.workspace.request("providers.save", {
      profile: {
        id: "tts",
        name: "语音生成",
        location: "local",
        protocol: "openai-compatible",
        capabilities: ["tts"],
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
        model: "voice",
        enabled: true,
      },
    });
    for (let i = 0; i < 3; i++)
      await env.workspace.request("tts.speak", { text: `第${i}段` });
    for (let i = 0; i < 100 && responses.length < 2; i++)
      await new Promise((r) => setTimeout(r, 5));
    assert.equal(responses.length, 2);
    await env.workspace.request("tts.stop");
    const tasks = await env.workspace.request<Task[]>("tasks.list");
    assert.equal(tasks.length, 3);
    assert.ok(tasks.every((task) => task.status === "cancelled"));
    for (const response of responses) response.end(Buffer.from([0, 1, 2, 3]));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(played, 0);
    assert.equal(stopped, 1);
    assert.equal(responses.length, 2);
  } finally {
    for (const task of await env.workspace.request<Task[]>("tasks.list"))
      await env.workspace.request("tasks.cancel", { id: task.id });
    for (const response of responses) response.end();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await new Promise((r) => setTimeout(r, 10));
    await env.close();
  }
});

test("a failed provider save preserves the active default and working credential after reopening",async()=>{
  const env=await setup();
  const received:string[]=[];
  env.native.fetch=async(_url,options)=>{
    received.push(new Headers(options?.headers).get("authorization") || "");
    return Response.json({data:[]});
  };
  try {
    const profile={id:"active",name:"模型 A",location:"local",protocol:"openai-compatible",capabilities:["text"],enabled:true,defaults:["text"],baseUrl:"http://localhost:1",model:"text"};
    await env.workspace.request("providers.save",{profile,apiKey:"first-private-key"});
    await env.workspace.request("providers.save",{profile:{...profile,id:"other",name:"模型 B",defaults:[]},apiKey:"other-private-key"});
    env.raw.exec("CREATE TEMP TRIGGER fail_config BEFORE INSERT ON providers WHEN NEW.id='other' BEGIN SELECT RAISE(ABORT,'cannot publish'); END;");
    await assert.rejects(env.workspace.request("providers.save",{profile:{...profile,id:"other",name:"更名"},apiKey:"new-private-key"}),/cannot publish/);
    env.raw.exec("DROP TRIGGER fail_config");
    const reopened=await createMobileWorkspace(env.native);
    const publicRows=await reopened.request<ProviderProfile[]>("providers.list");
    assert.ok(!JSON.stringify(publicRows).includes("credentialRef") && !JSON.stringify(publicRows).includes("private-key"));
    assert.deepEqual(publicRows.find(p=>p.id==="active")?.defaults,["text"]);
    await reopened.request("providers.models",{id:"other"});
    assert.deepEqual(received,["Bearer other-private-key"]);
  } finally {await env.close();}
});

test("an earlier remote TTS result cannot interrupt a newer system reading",async()=>{
  const env=await setup();
  let started!:()=>void, release!:()=>void;
  const requested=new Promise<void>(r=>{started=r}), paused=new Promise<void>(r=>{release=r});
  const calls:string[]=[];
  env.native.audio.speak=async text=>{calls.push(text)};
  env.native.audio.play=async ()=>{calls.push("stale playback")};
  env.native.fetch=async ()=>{started();await paused;return new Response(new Uint8Array([1,2,3]));};
  try {
    await env.workspace.request("providers.save",{profile:{id:"remote",name:"文件语音",location:"local",protocol:"openai-compatible",capabilities:["tts"],enabled:true,baseUrl:"http://localhost:1",model:"voice"}});
    await env.workspace.request("providers.save",{profile:{id:"system",name:"系统语音",location:"local",protocol:"system-tts",capabilities:["tts"],enabled:true}});
    const task=await env.workspace.request<{taskId:string}>("tts.speak",{text:"先前内容",providerId:"remote"});
    await requested;
    await env.workspace.request("tts.speak",{text:"最新内容",providerId:"system"});
    release();
    assert.equal((await settled(env.workspace,task.taskId)).status,"completed");
    assert.deepEqual(calls,["最新内容"]);
  } finally {release();await env.close();}
});

test("mobile protects model text by default, restores valid codes locally and syncs the workbench switch", async () => {
  const env = await setup();
  try {
    assert.equal(aiSettingsId, await workstationId("extension", "settings", "ai"));
    assert.equal(nameProtection(null), true);
    await env.workspace.request("providers.save", {profile: {
      id: "test", name: "文本", protocol: "openai-compatible", location: "local",
      enabled: true, capabilities: ["text"], model: "model", baseUrl: "http://localhost:1",
    }});
    for (const [id, name, aliases] of [
      ["s1", "李明远", ["明明"]], ["s2", "李明", ["小李"]], ["s3", "陈晨", ["小李"]],
    ]) {
      await env.workspace.request("entity.put", {id, kind:"student", data:{name, aliases, classIds:[]}});
    }
    const original = "李明远和明明、小李一起朗读";
    const record = await env.workspace.request<Entity>("entity.put", {kind:"record", data:{
      text:original, source:"text", status:"pending", studentIds:["s1"], upstream:{name:"李明远"},
    }});
    let body = "";
    env.native.fetch = async (_url, options) => {
      body = String(options?.body);
      const content = JSON.parse(body).messages.at(-1).content;
      const input = JSON.parse(content.slice(content.lastIndexOf("\n") + 1));
      let reply;
      if (input.students) {
        const [name, alias, shared] = input.text.replace("一起朗读", "").split(/[和、]/);
        const other = input.students.find((s:any) => s.name !== name);
        reply = { summary:input.text, observations:[
          {candidateName:alias, summary:name, studentId:"s2", todos:[alias]},
          {candidateName:shared, summary:"歧义", studentId:"s2"},
          {candidateName:other.name, summary:"只在名单出现", studentId:"s2"},
          {candidateName:"李明", summary:"猜测", studentId:"s2"},
          {candidateName:"【CMbad-9】", summary:"伪造", studentId:"s2"},
        ]};
      } else {
        reply = {summary:input.student.name, sources:[input.evidence[0].id]};
      }
      return Response.json({choices:[{message:{content:JSON.stringify(reply)}}]});
    };
    const result = await env.workspace.request<OrganizeResult>("records.organize", {recordId:record.id});
    assert.doesNotMatch(body, /李明|明明|小李|陈晨/);
    assert.equal(result.summary, original);
    assert.equal(result.observations[0].studentId, "s1");
    assert.equal(result.observations[0].candidateName, "明明");
    assert.equal(result.observations[0].summary, "李明远");
    assert.deepEqual(result.observations[0].todos, ["明明"]);
    assert.ok(result.observations.slice(1).every(o => !o.studentId));
    const summary = await env.workspace.request("students.summarize", {studentId:"s1"});
    assert.deepEqual(summary, {summary:"李明远", sources:[record.id]});
    assert.doesNotMatch(body, /李明|明明|小李|陈晨|upstream|studentIds/);
    const write = nameProtectionWrite(null, false);
    await env.workspace.request(write.method, write.params);
    await env.workspace.request("students.summarize", {studentId:"s1"});
    assert.ok(body.includes(original));
    assert.equal((await env.workspace.request<Entity>("entity.get", {id:record.id})).revision, 1);
  } finally { await env.close(); }
});
