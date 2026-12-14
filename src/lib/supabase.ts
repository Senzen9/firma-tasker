import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(url, anon);
export const BUCKET = "files";

export type Customer = { id: string; name: string; notes: string; created_at: string };
export type Attachment = {
  id: string;
  item_id: string;
  path: string;
  file_name: string;
  mime: string;
  kind: "input" | "output" | "invoice";
  created_at: string;
};
export type Item = {
  id: string;
  customer_id: string;
  title: string;
  description: string;
  to_invoice: string;
  todo: string;
  amount: string;
  entry_date: string;
  invoiced: boolean;
  archived: boolean;
  created_by: string | null;
  created_at: string;
  attachments: Attachment[];
};

export const KIND_LABEL: Record<Attachment["kind"], string> = {
  input: "Input",
  output: "Output",
  invoice: "Faktura",
};

export function today() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function safeName(name: string) {
  return name.normalize("NFKD").replace(/[^\w.\-]+/g, "_");
}

export async function uploadFile(file: File | Blob, name: string, folder: string) {
  const path = `${folder}/${crypto.randomUUID()}-${safeName(name)}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    contentType: (file as File).type || undefined,
  });
  if (error) throw error;
  return path;
}

export async function signedUrl(path: string, download?: string) {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, 60 * 60, download ? { download } : undefined);
  if (error) throw error;
  return data.signedUrl;
}

const DAYS = ["nedjelja", "ponedjeljak", "utorak", "srijeda", "četvrtak", "petak", "subota"];
const MONTHS = ["januar", "februar", "mart", "april", "maj", "juni", "juli", "august", "septembar", "oktobar", "novembar", "decembar"];

export function formatDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  const date = new Date(y, m - 1, day);
  const label = `${DAYS[date.getDay()]}, ${day}. ${MONTHS[m - 1]} ${y}.`;
  return d === today() ? `Danas — ${label}` : label;
}
