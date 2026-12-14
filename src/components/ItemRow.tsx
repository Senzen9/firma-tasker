import { useEffect, useRef, useState } from "react";
import {
  BUCKET,
  KIND_LABEL,
  LABELS,
  supabase,
  uploadFile,
  type Attachment,
  type Customer,
  type Item,
  type Labels,
} from "../lib/supabase";
import { downloadFile, downloadItemZip, itemText } from "../lib/download";
import Lightbox from "./Lightbox";

type Props = {
  item: Item;
  customers: Customer[];
  customerName: string;
  expanded: boolean;
  onToggle: () => void;
  onChanged: () => void;
};

export function guessKind(file: File): Attachment["kind"] {
  return file.type === "application/pdf" ? "invoice" : "input";
}

export default function ItemRow({ item, customers, customerName, expanded, onToggle, onChanged }: Props) {
  const L = LABELS[item.kind ?? "job"];
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState("");
  const [uploadKind, setUploadKind] = useState<"auto" | Attachment["kind"]>("auto");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!expanded || item.attachments.length === 0) return;
    const paths = item.attachments.map((a) => a.path);
    supabase.storage
      .from(BUCKET)
      .createSignedUrls(paths, 3600)
      .then(({ data }) => {
        const m: Record<string, string> = {};
        data?.forEach((d) => d.path && d.signedUrl && (m[d.path] = d.signedUrl));
        setUrls(m);
      });
  }, [expanded, item.attachments]);

  async function update(patch: Partial<Item>) {
    const { error } = await supabase.from("items").update(patch).eq("id", item.id);
    if (error) alert(error.message);
    onChanged();
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy("Upload...");
    try {
      for (const f of Array.from(files)) {
        const path = await uploadFile(f, f.name, item.id);
        const kind = uploadKind === "auto" ? guessKind(f) : uploadKind;
        const { error } = await supabase
          .from("attachments")
          .insert({ item_id: item.id, path, file_name: f.name, mime: f.type || "application/octet-stream", kind });
        if (error) throw error;
      }
    } catch (e) {
      alert((e as Error).message);
    }
    setBusy("");
    if (fileRef.current) fileRef.current.value = "";
    onChanged();
  }

  async function removeAttachment(a: Attachment) {
    if (!confirm(`Obrisati prilog "${a.file_name}"?`)) return;
    await supabase.storage.from(BUCKET).remove([a.path]);
    await supabase.from("attachments").delete().eq("id", a.id);
    onChanged();
  }

  async function setKind(a: Attachment, kind: Attachment["kind"]) {
    await supabase.from("attachments").update({ kind }).eq("id", a.id);
    onChanged();
  }

  async function removeItem() {
    if (!confirm(`Trajno obrisati stavku "${item.title}" i sve priloge?`)) return;
    const paths = item.attachments.map((a) => a.path);
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
    await supabase.from("items").delete().eq("id", item.id);
    onChanged();
  }

  async function zip() {
    setBusy("Pakujem ZIP...");
    try {
      await downloadItemZip(item, customerName);
    } finally {
      setBusy("");
    }
  }

  const sorted = [...item.attachments].sort(
    (a, b) => ["input", "output", "invoice"].indexOf(a.kind) - ["input", "output", "invoice"].indexOf(b.kind),
  );

  return (
    <div className={`item ${expanded ? "open" : ""} ${item.invoiced ? "invoiced" : ""}`}>
      <div className="item-head" onClick={onToggle}>
        <button
          className={`dot ${item.invoiced ? "on" : ""}`}
          title={item.invoiced ? `${L.done} (klik za poništi)` : `${L.notDone} (klik za označi)`}
          onClick={(e) => {
            e.stopPropagation();
            update({ invoiced: !item.invoiced });
          }}
        />
        <div className="item-main">
          <span className="customer">{customerName}</span>
          <span className="title">{item.title}</span>
        </div>
        <div className="item-meta">
          {item.amount && <span className="amount">{item.amount}</span>}
          {item.attachments.length > 0 && <span className="badge">{item.attachments.length} prilog(a)</span>}
          <span className={`status ${item.invoiced ? "ok" : "no"}`}>{item.invoiced ? L.done : L.notDone}</span>
          <span className="chev">{expanded ? "▴" : "▾"}</span>
        </div>
      </div>

      {expanded && (
        <div className="item-body">
          {editing ? (
            <EditForm
              item={item}
              customers={customers}
              labels={L}
              onCancel={() => setEditing(false)}
              onSave={async (patch) => {
                await update(patch);
                setEditing(false);
              }}
            />
          ) : (
            <div className="fields">
              <Field label={L.desc} value={item.description} />
              <Field label={L.toInvoice} value={item.to_invoice} />
              <Field label={L.todo} value={item.todo} />
              <div className="field-row muted small">
                Datum unosa: {item.entry_date}
                {item.created_by ? ` · unio/la: ${item.created_by}` : ""}
              </div>
            </div>
          )}

          <div className="attachments">
            <div className="att-head">
              <strong>Prilozi</strong>
              <div className="att-upload">
                <select value={uploadKind} onChange={(e) => setUploadKind(e.target.value as typeof uploadKind)}>
                  <option value="auto">Tip: automatski</option>
                  <option value="input">Input</option>
                  <option value="output">Output</option>
                  <option value="invoice">Faktura</option>
                </select>
                <button onClick={() => fileRef.current?.click()}>+ Dodaj PNG / PDF</button>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  hidden
                  onChange={(e) => upload(e.target.files)}
                />
              </div>
            </div>
            {sorted.length === 0 ? (
              <div className="muted small">Nema priloga.</div>
            ) : (
              <div className="thumbs">
                {sorted.map((a, idx) => (
                  <div key={a.id} className="thumb">
                    <button className="thumb-img" onClick={() => setLightbox(idx)} title="Otvori">
                      {a.mime.startsWith("image/") && urls[a.path] ? (
                        <img src={urls[a.path]} alt={a.file_name} />
                      ) : (
                        <span className="pdf">{a.mime === "application/pdf" ? "PDF" : "FILE"}</span>
                      )}
                    </button>
                    <div className="thumb-name" title={a.file_name}>
                      {a.file_name}
                    </div>
                    <div className="thumb-actions">
                      <select value={a.kind} onChange={(e) => setKind(a, e.target.value as Attachment["kind"])}>
                        {Object.entries(KIND_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <button className="icon" title="Preuzmi" onClick={() => downloadFile(a.path, a.file_name)}>
                        ↓
                      </button>
                      <button className="icon danger" title="Obriši" onClick={() => removeAttachment(a)}>
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="actions">
            <button className={item.invoiced ? "" : "primary"} onClick={() => update({ invoiced: !item.invoiced })}>
              {item.invoiced ? L.markUndone : L.markDone}
            </button>
            {!editing && <button onClick={() => setEditing(true)}>Uredi</button>}
            <button onClick={zip}>Preuzmi sve (ZIP)</button>
            <button
              onClick={() => {
                navigator.clipboard.writeText(itemText(item, customerName));
              }}
            >
              Kopiraj tekst
            </button>
            <button onClick={() => update({ archived: !item.archived })}>
              {item.archived ? "Vrati iz arhive" : "Arhiviraj"}
            </button>
            <div className="spacer" />
            <button className="danger" onClick={removeItem}>
              Obriši
            </button>
            {busy && <span className="muted small">{busy}</span>}
          </div>
        </div>
      )}

      {lightbox !== null && (
        <Lightbox
          files={sorted.map((a) => ({ name: a.file_name, mime: a.mime, url: urls[a.path], path: a.path, label: KIND_LABEL[a.kind] }))}
          start={lightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="field">
      <div className="field-label">{label}</div>
      <div className="field-value">{value || <span className="muted">—</span>}</div>
    </div>
  );
}

function EditForm({
  item,
  customers,
  labels: L,
  onSave,
  onCancel,
}: {
  item: Item;
  customers: Customer[];
  labels: Labels;
  onSave: (patch: Partial<Item>) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState({
    customer_id: item.customer_id,
    title: item.title,
    description: item.description,
    to_invoice: item.to_invoice,
    todo: item.todo,
    amount: item.amount,
    entry_date: item.entry_date,
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });
  return (
    <div className="form">
      <div className="grid2">
        <label>
          {L.party}
          <select value={f.customer_id} onChange={set("customer_id")}>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Datum unosa
          <input type="date" value={f.entry_date} onChange={set("entry_date")} />
        </label>
      </div>
      <div className="grid2">
        <label>
          Naslov
          <input value={f.title} onChange={set("title")} />
        </label>
        <label>
          Iznos
          <input value={f.amount} onChange={set("amount")} placeholder="npr. 250 KM" />
        </label>
      </div>
      <label>
        {L.desc}
        <textarea rows={4} value={f.description} onChange={set("description")} />
      </label>
      <label>
        {L.toInvoice}
        <textarea rows={3} value={f.to_invoice} onChange={set("to_invoice")} />
      </label>
      <label>
        {L.todo}
        <textarea rows={3} value={f.todo} onChange={set("todo")} />
      </label>
      <div className="actions">
        <button className="primary" onClick={() => onSave(f)}>
          Sačuvaj
        </button>
        <button onClick={onCancel}>Otkaži</button>
      </div>
    </div>
  );
}
