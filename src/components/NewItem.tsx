import { useState } from "react";
import { LABELS, supabase, today, uploadFile, type Customer, type Kind } from "../lib/supabase";
import { guessKind } from "./ItemRow";

type Props = {
  kind: Kind;
  customers: Customer[];
  userEmail: string;
  onClose: () => void;
  onCreated: (id: string) => void;
};

export default function NewItem({ kind, customers, userEmail, onClose, onCreated }: Props) {
  const L = LABELS[kind];
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "__new");
  const [newCustomer, setNewCustomer] = useState("");
  const [f, setF] = useState({ title: "", description: "", to_invoice: "", todo: "", amount: "", entry_date: today() });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      let cid = customerId;
      if (cid === "__new") {
        if (!newCustomer.trim()) throw new Error("Upiši ime firme");
        const { data, error } = await supabase.from("customers").insert({ name: newCustomer.trim(), kind }).select().single();
        if (error) throw error;
        cid = data.id;
      }
      const { data: item, error } = await supabase
        .from("items")
        .insert({ ...f, kind, customer_id: cid, created_by: userEmail })
        .select()
        .single();
      if (error) throw error;
      for (const file of files) {
        const path = await uploadFile(file, file.name, item.id);
        const { error: e2 } = await supabase.from("attachments").insert({
          item_id: item.id,
          path,
          file_name: file.name,
          mime: file.type || "application/octet-stream",
          kind: guessKind(file),
        });
        if (e2) throw e2;
      }
      onCreated(item.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="card new-item form" onSubmit={save}>
      <div className="grid2">
        <label>
          {L.partyFirm}
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="__new">{L.newParty}</option>
          </select>
        </label>
        {customerId === "__new" ? (
          <label>
            Ime firme
            <input value={newCustomer} onChange={(e) => setNewCustomer(e.target.value)} autoFocus />
          </label>
        ) : (
          <label>
            Datum unosa
            <input type="date" value={f.entry_date} onChange={set("entry_date")} />
          </label>
        )}
      </div>
      <div className="grid2">
        <label>
          {L.title}
          <input value={f.title} onChange={set("title")} required />
        </label>
        <label>
          Iznos (opciono)
          <input value={f.amount} onChange={set("amount")} placeholder="npr. 250 KM" />
        </label>
      </div>
      <label>
        {L.desc}
        <textarea rows={3} value={f.description} onChange={set("description")} />
      </label>
      <div className="grid2">
        <label>
          {L.toInvoice}
          <textarea rows={3} value={f.to_invoice} onChange={set("to_invoice")} />
        </label>
        <label>
          {L.todo}
          <textarea rows={3} value={f.todo} onChange={set("todo")} />
        </label>
      </div>
      <label>
        Prilozi (PNG / PDF)
        <input
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,application/pdf"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
      </label>
      {error && <div className="error">{error}</div>}
      <div className="actions">
        <button className="primary" disabled={busy}>
          {busy ? "Spremam..." : L.save}
        </button>
        <button type="button" onClick={onClose}>
          Otkaži
        </button>
      </div>
    </form>
  );
}
