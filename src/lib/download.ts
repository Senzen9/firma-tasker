import JSZip from "jszip";
import { BUCKET, KIND_LABEL, safeName, supabase, type Item } from "./supabase";

function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function downloadFile(path: string, name: string) {
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error) throw error;
  saveBlob(data, name);
}

export function itemText(item: Item, customer: string) {
  return [
    `Kupac: ${customer}`,
    `Stavka: ${item.title}`,
    `Datum unosa: ${item.entry_date}`,
    `Fakturisano: ${item.invoiced ? "DA" : "NE"}`,
    item.amount ? `Iznos: ${item.amount}` : "",
    "",
    "OPIS",
    item.description || "-",
    "",
    "ŠTA FAKTURISATI",
    item.to_invoice || "-",
    "",
    "ZADACI",
    item.todo || "-",
    "",
    "PRILOZI",
    ...(item.attachments.length
      ? item.attachments.map((a) => `- [${KIND_LABEL[a.kind]}] ${a.file_name}`)
      : ["-"]),
  ]
    .filter((l) => l !== null)
    .join("\n");
}

export async function downloadItemZip(item: Item, customer: string) {
  const zip = new JSZip();
  const folder = zip.folder(safeName(`${item.entry_date}_${customer}_${item.title}`))!;
  folder.file("info.txt", itemText(item, customer));
  const used = new Set<string>();
  for (const a of item.attachments) {
    const { data, error } = await supabase.storage.from(BUCKET).download(a.path);
    if (error) continue;
    let name = `${KIND_LABEL[a.kind]}/${a.file_name}`;
    let n = 1;
    while (used.has(name)) name = `${KIND_LABEL[a.kind]}/${n++}_${a.file_name}`;
    used.add(name);
    folder.file(name, data);
  }
  const blob = await zip.generateAsync({ type: "blob" });
  saveBlob(blob, safeName(`${customer}_${item.title}.zip`));
}

export function exportCsv(items: Item[], customerName: Record<string, string>) {
  const esc = (v: string) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["Datum", "Kupac", "Stavka", "Fakturisano", "Iznos", "Opis", "Šta fakturisati", "Zadaci", "Prilozi", "Arhivirano"];
  const rows = items.map((i) =>
    [
      i.entry_date,
      customerName[i.customer_id] ?? "",
      i.title,
      i.invoiced ? "DA" : "NE",
      i.amount,
      i.description,
      i.to_invoice,
      i.todo,
      i.attachments.map((a) => a.file_name).join(", "),
      i.archived ? "DA" : "NE",
    ]
      .map(esc)
      .join(";"),
  );
  const csv = "\uFEFF" + [head.map(esc).join(";"), ...rows].join("\r\n");
  saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `stavke_${new Date().toISOString().slice(0, 10)}.csv`);
}
