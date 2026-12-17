// Gmail falso para las pruebas de SPEC-007 parte 2: responde como Google OAuth y la API de Gmail
// (token, perfil, etiquetas, historial, mensajes, adjuntos, envío y anular permiso). No sale nada a
// internet. Cada cuenta se reconoce por su token: el de actualización es "rt.<correo>".
import { randomBytes } from "node:crypto";
import type { GmailMessage, GmailPart } from "../../src/domain/email";
import { decodeBase64Url } from "../../src/domain/email";

type Stored = GmailMessage & { attachments: Map<string, string> };
type HistoryEntry = { id: number; kind: "messagesAdded" | "labelsAdded"; msgId: string };

const gid = () => randomBytes(8).toString("hex");
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");

export class FakeMailbox {
  messages = new Map<string, Stored>();
  history: HistoryEntry[] = [];
  historyId = 1000;
  revoked = false;
  historyExpired = false;
  sent: { raw: string; threadId: string | null; text: string }[] = [];
  labels = [{ id: "Label_7", name: "CRM" }];
  constructor(public readonly email: string) {}

  get refreshToken() {
    return `rt.${this.email}`;
  }

  private push(kind: HistoryEntry["kind"], msgId: string) {
    this.historyId += 1;
    this.history.push({ id: this.historyId, kind, msgId });
  }

  /** Llega un correo a esta cuenta (o lo envía la cuenta desde Gmail si `from` es ella misma). */
  deliver(input: {
    from: string;
    subject?: string;
    text?: string;
    html?: string;
    labels?: string[];
    threadId?: string;
    at?: number;
    headers?: Record<string, string>;
    attachments?: { name: string; mime: string; size: number; data?: Buffer }[];
  }): string {
    const id = gid();
    const attachments = new Map<string, string>();
    const parts: GmailPart[] = [];
    if (input.text !== undefined) parts.push({ mimeType: "text/plain", body: { data: b64(input.text) } });
    if (input.html !== undefined) parts.push({ mimeType: "text/html", body: { data: b64(input.html) } });
    for (const a of input.attachments ?? []) {
      const aid = `A${gid()}`;
      attachments.set(aid, b64(a.data ?? Buffer.alloc(Math.min(a.size, 64), 1)));
      parts.push({ mimeType: a.mime, filename: a.name, body: { attachmentId: aid, size: a.size } });
    }
    const headers = Object.entries({ From: input.from, To: this.email, Subject: input.subject ?? "Consulta", "Message-ID": `<${id}@mail.example.com>`, ...input.headers }).map(([name, value]) => ({ name, value }));
    this.messages.set(id, {
      id,
      threadId: input.threadId ?? gid(),
      labelIds: input.labels ?? ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
      internalDate: String(input.at ?? Date.now()),
      payload: { mimeType: "multipart/mixed", headers, parts },
      attachments,
    });
    this.push("messagesAdded", id);
    return id;
  }

  addLabel(msgId: string, label: string) {
    const m = this.messages.get(msgId)!;
    m.labelIds = [...(m.labelIds ?? []), label];
    this.push("labelsAdded", msgId);
  }

  threadOf(msgId: string) {
    return this.messages.get(msgId)!.threadId;
  }

  headerOf(msgId: string) {
    return this.messages.get(msgId)!.payload!.headers!.find((h) => h.name === "Message-ID")!.value;
  }

  handle(path: string, url: URL, init?: RequestInit): Response {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (this.revoked) return json({ error: { status: "UNAUTHENTICATED" } }, 401);
    if (path === "/profile") return json({ emailAddress: this.email, historyId: String(this.historyId) });
    if (path === "/labels") return json({ labels: this.labels });
    if (path === "/history") {
      if (this.historyExpired) return json({ error: { code: 404 } }, 404);
      // Como Gmail: de a 100 registros, con nextPageToken.
      const start = Number(url.searchParams.get("startHistoryId"));
      const offset = Number(url.searchParams.get("pageToken") ?? 0);
      const all = this.history.filter((h) => h.id > start);
      const items = all.slice(offset, offset + 100).map((h) => {
        const m = this.messages.get(h.msgId)!;
        return { id: String(h.id), [h.kind]: [{ message: { id: m.id, threadId: m.threadId, labelIds: m.labelIds } }] };
      });
      return json({ history: items, historyId: String(this.historyId), ...(offset + 100 < all.length ? { nextPageToken: String(offset + 100) } : {}) });
    }
    if (path === "/messages" && (init?.method ?? "GET") === "GET") {
      const after = Number((url.searchParams.get("q") ?? "").replace("after:", "")) * 1000;
      const offset = Number(url.searchParams.get("pageToken") ?? 0);
      // Como Gmail: lo más nuevo primero, de a 100.
      const all = [...this.messages.values()].filter((m) => Number(m.internalDate) >= after).reverse();
      return json({ messages: all.slice(offset, offset + 100).map((m) => ({ id: m.id, threadId: m.threadId })), ...(offset + 100 < all.length ? { nextPageToken: String(offset + 100) } : {}) });
    }
    if (path === "/messages/send") {
      const body = JSON.parse(String(init?.body)) as { raw: string; threadId?: string };
      const text = decodeBase64Url(body.raw).toString("utf8");
      this.sent.push({ raw: body.raw, threadId: body.threadId ?? null, text });
      const id = gid();
      const threadId = body.threadId ?? gid();
      const head = text.split("\r\n\r\n")[0].split("\r\n").map((l) => ({ name: l.slice(0, l.indexOf(":")), value: l.slice(l.indexOf(":") + 1).trim() }));
      this.messages.set(id, { id, threadId, labelIds: ["SENT"], internalDate: String(Date.now()), payload: { mimeType: "text/plain", headers: head, body: { data: b64("(enviado)") } }, attachments: new Map() });
      this.push("messagesAdded", id);
      return json({ id, threadId });
    }
    const att = /^\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(path);
    if (att) {
      const data = this.messages.get(att[1])?.attachments.get(att[2]);
      return data ? json({ data, size: data.length }) : json({}, 404);
    }
    const msg = /^\/messages\/([^/]+)$/.exec(path);
    if (msg) {
      const m = this.messages.get(decodeURIComponent(msg[1]));
      if (!m) return json({}, 404);
      const { attachments: _a, ...rest } = m;
      void _a;
      return json(rest);
    }
    return json({ error: "ruta desconocida" }, 400);
  }
}

/** Todas las cuentas falsas, con un `fetch` que reemplaza al de verdad (emailDeps.fetch). */
export class FakeGoogle {
  boxes = new Map<string, FakeMailbox>();
  revokedTokens: string[] = [];
  calls = 0;

  box(email: string) {
    let b = this.boxes.get(email);
    if (!b) {
      b = new FakeMailbox(email);
      this.boxes.set(email, b);
    }
    return b;
  }

  fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    this.calls++;
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
      const p = new URLSearchParams(String(init?.body));
      const email = (p.get("refresh_token") ?? "").replace(/^rt\./, "");
      const b = this.boxes.get(email);
      if (!b || b.revoked) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: `at.${email}`, expires_in: 3600 });
    }
    if (url.host === "oauth2.googleapis.com" && url.pathname === "/revoke") {
      const tok = url.searchParams.get("token") ?? "";
      this.revokedTokens.push(tok);
      const b = this.boxes.get(tok.replace(/^rt\./, ""));
      if (b) b.revoked = true;
      return json({});
    }
    if (url.host === "gmail.googleapis.com") {
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      const b = this.boxes.get(auth.replace(/^Bearer at\./, ""));
      if (!b) return json({ error: { status: "UNAUTHENTICATED" } }, 401);
      return b.handle(url.pathname.replace("/gmail/v1/users/me", ""), url, init);
    }
    return json({ error: "host desconocido" }, 400);
  }) as typeof fetch;
}
