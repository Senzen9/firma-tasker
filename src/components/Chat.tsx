import { useEffect, useRef, useState } from "react";
import { BUCKET, safeName, supabase, today, uploadFile, type Customer, type Item } from "../lib/supabase";

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type Msg =
  | { role: "user"; content: string; files?: string[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

type Action = {
  type: "create_customer" | "create_item" | "update_item";
  kind?: "job" | "order";
  ref?: string;
  name?: string;
  notes?: string;
  customer_id?: string;
  customer_ref?: string;
  item_id?: string;
  title?: string;
  description?: string;
  to_invoice?: string;
  todo?: string;
  amount?: string;
  entry_date?: string;
  invoiced?: boolean;
  archived?: boolean;
  attachments?: { file: string; kind: "input" | "output" | "invoice" }[];
};
type Proposal = { summary: string; actions: Action[] };
type ChatFile = { path: string; mime: string };

const STORE = "ft-chat-v1";

type Props = {
  customers: Customer[];
  items: Item[];
  userEmail: string;
  onClose: () => void;
  onApplied: () => void;
};

function readFile(f: File) {
  return new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = rej;
    r.readAsDataURL(f);
  });
}

const MAX_SIDE = 1600;
const READ_RE = /(pro[cč]itaj|o[cč]itaj|pogledaj|analiziraj|izvuci|sadr[zž]aj|[sš]ta pi[sš]e|[sš]ta je na)/i;

async function prepareForModel(f: File): Promise<{ mime: string; data: string }> {
  if (!f.type.startsWith("image/")) return { mime: f.type, data: await readFile(f) };
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return { mime: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.85) };
  } catch {
    return { mime: f.type, data: await readFile(f) };
  }
}

function parseArgs(tc: ToolCall): Proposal | null {
  try {
    return JSON.parse(tc.function.arguments);
  } catch {
    return null;
  }
}

export default function Chat({ customers, items, userEmail, onClose, onApplied }: Props) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(STORE) || "{}");
    } catch {
      return {};
    }
  })();
  const [msgs, setMsgs] = useState<Msg[]>(saved.msgs ?? []);
  const [fileMap, setFileMap] = useState<Record<string, ChatFile>>(saved.files ?? {});
  const [done, setDone] = useState<Record<string, string>>(saved.done ?? {});
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<File[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify({ msgs, files: fileMap, done }));
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, fileMap, done, busy]);

  const customerName = Object.fromEntries(customers.map((c) => [c.id, c.name]));

  function context() {
    return {
      customers: customers.map((c) => ({ id: c.id, kind: c.kind ?? "job", name: c.name, notes: c.notes || undefined })),
      items: items.slice(0, 300).map((i) => ({
        id: i.id,
        kind: i.kind ?? "job",
        customer_id: i.customer_id,
        customer: customerName[i.customer_id],
        title: i.title,
        entry_date: i.entry_date,
        invoiced: i.invoiced,
        archived: i.archived || undefined,
        attachments: i.attachments.map((a) => a.file_name),
      })),
      uploaded_files: Object.keys(fileMap),
    };
  }

  async function callModel(history: Msg[], files: { name: string; mime: string; data: string }[] = []) {
    setBusy("ChatGPT razmišlja...");
    setError("");
    try {
      const apiMsgs = history.map((m) => {
        if (m.role === "user") {
          const note = m.files?.length ? `\n\n[Uploadani fajlovi (samo imena, sadržaj nije poslan): ${m.files.join(", ")}]` : "";
          return { role: "user", content: (m.content || "") + note };
        }
        return m;
      });
      const { data, error } = await supabase.functions.invoke("chat", {
        body: { messages: apiMsgs, files, context: context(), today: today() },
      });
      if (error) {
        let msg = error.message;
        try {
          const body = await (error as { context?: Response }).context?.json();
          if (body?.error) msg = body.error;
        } catch {
          /* ignore */
        }
        throw new Error(msg);
      }
      if (data?.error) throw new Error(data.error);
      const m = data.message as Msg;
      setMsgs((prev) => [...prev, { role: "assistant", content: (m as { content: string | null }).content, tool_calls: (m as { tool_calls?: ToolCall[] }).tool_calls }]);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy("");
  }

  function openToolCalls(list: Msg[]) {
    const answered = new Set(list.filter((m) => m.role === "tool").map((m) => (m as { tool_call_id: string }).tool_call_id));
    const out: ToolCall[] = [];
    for (const m of list) if (m.role === "assistant" && m.tool_calls) for (const t of m.tool_calls) if (!answered.has(t.id)) out.push(t);
    return out;
  }

  async function send() {
    const text = input.trim();
    if (!text && pending.length === 0) return;
    setBusy("Upload fajlova...");
    try {
      const newMap = { ...fileMap };
      const payload: { name: string; mime: string; data: string }[] = [];
      const names: string[] = [];
      const wantRead = READ_RE.test(text);
      const jobs = pending.map((f) => {
        let name = f.name;
        let k = 1;
        while (newMap[name] || names.includes(name)) name = `${k++}_${f.name}`;
        names.push(name);
        return Promise.all([uploadFile(f, name, "chat"), wantRead ? prepareForModel(f) : null]).then(
          ([path, prepared]) => {
            newMap[name] = { path, mime: f.type };
            if (prepared) payload.push({ name, ...prepared });
          },
        );
      });
      await Promise.all(jobs);
      if (wantRead && pending.length === 0) {
        const lower = text.toLowerCase();
        let targets = Object.keys(newMap).filter((n) => lower.includes(n.toLowerCase()));
        if (!targets.length) {
          const lastWithFiles = [...msgs].reverse().find((m) => m.role === "user" && m.files?.length);
          targets = lastWithFiles && lastWithFiles.role === "user" ? (lastWithFiles.files ?? []) : [];
        }
        setBusy("Učitavam fajlove za čitanje...");
        await Promise.all(
          targets.map(async (n) => {
            const cf = newMap[n];
            if (!cf) return;
            const { data, error } = await supabase.storage.from(BUCKET).download(cf.path);
            if (error) throw error;
            payload.push({ name: n, ...(await prepareForModel(new File([data], n, { type: cf.mime }))) });
          }),
        );
      }
      setFileMap(newMap);
      let history = [...msgs];
      for (const t of openToolCalls(history)) {
        history.push({ role: "tool", tool_call_id: t.id, content: "Korisnik nije potvrdio prijedlog i poslao je novu poruku." });
        setDone((d) => ({ ...d, [t.id]: "Preskočeno" }));
      }
      history = [...history, { role: "user", content: text, files: names.length ? names : undefined }];
      setMsgs(history);
      setInput("");
      setPending([]);
      if (fileRef.current) fileRef.current.value = "";
      await callModel(history, payload);
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  }

  async function apply(tc: ToolCall, p: Proposal) {
    setBusy("Upisujem...");
    const log: string[] = [];
    try {
      const refs: Record<string, string> = {};
      const key = (kind: string | undefined, name: string | undefined) => `${kind || "job"}:${(name || "").trim().toLowerCase()}`;
      const byName = Object.fromEntries(customers.map((c) => [key(c.kind, c.name), c.id]));
      for (const a of p.actions) {
        if (a.type === "create_customer") {
          const existing = byName[key(a.kind, a.name)];
          if (existing) {
            refs[a.ref || a.name || ""] = existing;
            log.push(`Kupac "${a.name}" već postoji (id ${existing})`);
            continue;
          }
          const { data, error } = await supabase
            .from("customers")
            .insert({ name: (a.name || "Bez imena").trim(), notes: a.notes || "", kind: a.kind || "job" })
            .select()
            .single();
          if (error) throw error;
          refs[a.ref || a.name || ""] = data.id;
          byName[key(data.kind, data.name)] = data.id;
          log.push(`Napravljen kupac "${data.name}" (id ${data.id})`);
        } else if (a.type === "create_item") {
          let cid = a.customer_id || refs[a.customer_ref || ""] || byName[key(a.kind, a.customer_ref)];
          if (!cid) throw new Error(`Nepoznat kupac za stavku "${a.title}"`);
          const other = customers.find((c) => c.id === cid);
          if (other && (other.kind ?? "job") !== (a.kind || "job")) {
            cid = byName[key(a.kind, other.name)];
            if (!cid) {
              const { data, error } = await supabase
                .from("customers")
                .insert({ name: other.name, notes: "", kind: a.kind || "job" })
                .select()
                .single();
              if (error) throw error;
              cid = data.id as string;
              byName[key(data.kind, data.name)] = cid;
              log.push(`Napravljen ${a.kind === "order" ? "dobavljač" : "kupac"} "${data.name}" (id ${cid})`);
            }
          }
          const { data: item, error } = await supabase
            .from("items")
            .insert({
              kind: a.kind || "job",
              customer_id: cid,
              title: a.title || "Bez naslova",
              description: a.description || "",
              to_invoice: a.to_invoice || "",
              todo: a.todo || "",
              amount: a.amount || "",
              entry_date: a.entry_date || today(),
              invoiced: a.invoiced ?? false,
              created_by: `ChatGPT (${userEmail})`,
            })
            .select()
            .single();
          if (error) throw error;
          log.push(`Napravljena stavka "${item.title}" (id ${item.id})`);
          for (const at of a.attachments || []) await attach(item.id, at, log);
        } else if (a.type === "update_item") {
          if (!a.item_id) throw new Error("update_item bez item_id");
          const patch: Record<string, unknown> = {};
          for (const k of ["title", "description", "to_invoice", "todo", "amount", "entry_date", "invoiced", "archived", "customer_id"] as const)
            if (a[k] !== undefined) patch[k] = a[k];
          if (Object.keys(patch).length) {
            const { error } = await supabase.from("items").update(patch).eq("id", a.item_id);
            if (error) throw error;
          }
          log.push(`Ažurirana stavka ${a.item_id}`);
          for (const at of a.attachments || []) await attach(a.item_id, at, log);
        }
      }
      setDone((d) => ({ ...d, [tc.id]: "Potvrđeno" }));
      onApplied();
      const history: Msg[] = [...msgs, { role: "tool", tool_call_id: tc.id, content: "Izvršeno:\n" + log.join("\n") }];
      setMsgs(history);
      await callModel(history);
    } catch (e) {
      const history: Msg[] = [
        ...msgs,
        { role: "tool", tool_call_id: tc.id, content: `Greška: ${(e as Error).message}. Djelimično izvršeno:\n${log.join("\n")}` },
      ];
      setDone((d) => ({ ...d, [tc.id]: "Greška" }));
      setMsgs(history);
      onApplied();
      await callModel(history);
    }
  }

  async function attach(itemId: string, at: { file: string; kind: "input" | "output" | "invoice" }, log: string[]) {
    const f = fileMap[at.file];
    if (!f) {
      log.push(`Fajl "${at.file}" nije pronađen`);
      return;
    }
    const dest = `${itemId}/${crypto.randomUUID()}-${safeName(at.file)}`;
    const { error: ce } = await supabase.storage.from(BUCKET).copy(f.path, dest);
    if (ce) throw ce;
    const { error } = await supabase
      .from("attachments")
      .insert({ item_id: itemId, path: dest, file_name: at.file, mime: f.mime || "application/octet-stream", kind: at.kind });
    if (error) throw error;
    log.push(`Prilog "${at.file}" dodan`);
  }

  async function reject(tc: ToolCall) {
    setDone((d) => ({ ...d, [tc.id]: "Odbijeno" }));
    const history: Msg[] = [...msgs, { role: "tool", tool_call_id: tc.id, content: "Korisnik je odbio prijedlog." }];
    setMsgs(history);
    await callModel(history);
  }

  function clear() {
    if (!confirm("Obrisati historiju chata?")) return;
    setMsgs([]);
    setFileMap({});
    setDone({});
  }

  const open = new Set(openToolCalls(msgs).map((t) => t.id));

  return (
    <aside className="chat">
      <div className="chat-head">
        <strong>ChatGPT asistent</strong>
        <div className="spacer" />
        <button className="ghost small" onClick={clear}>
          Novi chat
        </button>
        <button className="ghost small" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="chat-body">
        {msgs.length === 0 && (
          <div className="muted small hint">
            Napiši šta treba zavesti (kupac, posao, šta fakturisati) i/ili uploadaj PNG/PDF. ChatGPT će predložiti kupca, stavke i opis, a
            ti potvrdiš prije nego što se upiše.
            <br />
            <br />
            Može i: „označi da je faktura za Firmu X fakturisana“, „arhiviraj sve fakturisano od prošlog mjeseca“.
          </div>
        )}
        {msgs.map((m, idx) => {
          if (m.role === "tool") return null;
          if (m.role === "user")
            return (
              <div key={idx} className="msg user">
                {m.content && <div>{m.content}</div>}
                {m.files?.length ? <div className="msg-files">Prilozi: {m.files.join(", ")}</div> : null}
              </div>
            );
          return (
            <div key={idx} className="msg-group">
              {m.content && <div className="msg bot">{m.content}</div>}
              {m.tool_calls?.map((tc) => {
                const p = parseArgs(tc);
                if (!p) return null;
                return (
                  <ProposalCard
                    key={tc.id}
                    p={p}
                    customerName={customerName}
                    items={items}
                    status={done[tc.id]}
                    active={open.has(tc.id) && !busy}
                    onConfirm={() => apply(tc, p)}
                    onReject={() => reject(tc)}
                  />
                );
              })}
            </div>
          );
        })}
        {busy && <div className="muted small">{busy}</div>}
        {error && <div className="error">{error}</div>}
        <div ref={endRef} />
      </div>
      <div className="chat-input">
        {pending.length > 0 && (
          <div className="pending">
            {pending.map((f, k) => (
              <span key={k} className="chip">
                {f.name}
                <button onClick={() => setPending(pending.filter((_, j) => j !== k))}>✕</button>
              </span>
            ))}
          </div>
        )}
        <textarea
          rows={3}
          placeholder="Napiši poruku... Slike idu samo kao prilog; napiši &quot;pročitaj&quot; da ChatGPT pročita sadržaj."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (!busy) send();
            }
          }}
          onPaste={(e) => {
            const fs = Array.from(e.clipboardData.files);
            if (fs.length) setPending((p) => [...p, ...fs]);
          }}
        />
        <div className="chat-actions">
          <button onClick={() => fileRef.current?.click()}>+ PNG / PDF</button>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            accept="image/png,image/jpeg,image/webp,application/pdf"
            onChange={(e) => setPending((p) => [...p, ...Array.from(e.target.files ?? [])])}
          />
          <div className="spacer" />
          <button className="primary" disabled={!!busy} onClick={send}>
            Pošalji
          </button>
        </div>
      </div>
    </aside>
  );
}

function ProposalCard({
  p,
  customerName,
  items,
  status,
  active,
  onConfirm,
  onReject,
}: {
  p: Proposal;
  customerName: Record<string, string>;
  items: Item[];
  status?: string;
  active: boolean;
  onConfirm: () => void;
  onReject: () => void;
}) {
  const refNames = Object.fromEntries(p.actions.filter((a) => a.type === "create_customer").map((a) => [a.ref || a.name, a.name]));
  const itemTitle = Object.fromEntries(items.map((i) => [i.id, `${customerName[i.customer_id] ?? "?"} — ${i.title}`]));
  return (
    <div className="proposal">
      <div className="proposal-title">Prijedlog: {p.summary}</div>
      <ul>
        {p.actions.map((a, k) => (
          <li key={k}>
            {a.type === "create_customer" && (
              <>
                <b>{a.kind === "order" ? "Novi dobavljač" : "Novi kupac"}:</b> {a.name}
                {a.notes ? ` — ${a.notes}` : ""}
              </>
            )}
            {a.type === "create_item" && (
              <>
                <b>{a.kind === "order" ? "Nova narudžba" : "Nova stavka"}</b> za {customerName[a.customer_id || ""] || refNames[a.customer_ref || ""] || a.customer_ref}:{" "}
                <i>{a.title}</i> ({a.entry_date || today()}){a.amount ? `, ${a.amount}` : ""}
                {a.description && <div className="small">Opis: {a.description}</div>}
                {a.to_invoice && <div className="small">Fakturisati: {a.to_invoice}</div>}
                {a.todo && <div className="small">Zadaci: {a.todo}</div>}
                {a.attachments?.length ? (
                  <div className="small">Prilozi: {a.attachments.map((x) => `${x.file} (${x.kind})`).join(", ")}</div>
                ) : null}
              </>
            )}
            {a.type === "update_item" && (
              <>
                <b>Izmjena:</b> {itemTitle[a.item_id || ""] || a.item_id} →{" "}
                {[
                  a.invoiced !== undefined && (a.invoiced ? "fakturisano" : "nije fakturisano"),
                  a.archived !== undefined && (a.archived ? "arhiviraj" : "vrati iz arhive"),
                  a.title && `naslov: ${a.title}`,
                  a.description && "opis",
                  a.to_invoice && "šta fakturisati",
                  a.todo && "zadaci",
                  a.amount && `iznos: ${a.amount}`,
                  a.entry_date && `datum: ${a.entry_date}`,
                  a.attachments?.length && `prilozi: ${a.attachments.map((x) => x.file).join(", ")}`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </>
            )}
          </li>
        ))}
      </ul>
      {status ? (
        <div className={`proposal-status ${status === "Potvrđeno" ? "ok" : ""}`}>{status}</div>
      ) : (
        <div className="actions">
          <button className="primary" disabled={!active} onClick={onConfirm}>
            Potvrdi
          </button>
          <button disabled={!active} onClick={onReject}>
            Odbij
          </button>
        </div>
      )}
    </div>
  );
}
