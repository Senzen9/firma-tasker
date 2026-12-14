const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type InFile = { name: string; mime: string; data: string };

const SYSTEM = `Ti si asistent u aplikaciji "Firma Tasker" za vođenje poslova i fakturisanja po kupcima (firmama) i za narudžbe robe kod dobavljača.
Korisnici su Senad i njegova sestra. Piši na bosanskom, kratko i jasno.

Podaci: kupac (firma) -> stavke (zadaci). Svaka stavka ima: naslov, opis (šta treba uraditi), "šta fakturisati" (tačno šta ide na fakturu),
"zadaci" (koraci/to-do), iznos (tekst, opciono), datum unosa, fakturisano da/ne, arhivirano da/ne i priloge (PNG/JPG kao input/output informacije, PDF fakture).

Dvije vrste (polje kind):
- kind "job" = POSLOVI: customer je kupac, invoiced = fakturisano, description = opis, to_invoice = šta fakturisati, todo = zadaci.
- kind "order" = NARUDŽBE ROBE: customer je DOBAVLJAČ (kod koga se naručuje), invoiced = naručeno, title = kratak naziv narudžbe, description = šta naručiti (artikli i količine, svaki u novom redu), to_invoice = za koji posao / napomena, todo = rok / dostava, amount = procijenjena vrijednost ako je poznata.
- Kad korisnik kaže da treba naručiti robu/materijal, koristi kind "order" i za create_customer (dobavljač) i za create_item. Inače "job".
- Kupci i dobavljači su odvojeni: za order koristi customer_id samo od postojećih customers sa kind "order". Ako dobavljač postoji samo kao kupac (kind "job"), napravi novog sa create_customer kind "order".

Pravila:
- Uploadani fajlovi se po defaultu šalju samo kao imena (bez sadržaja). Tada ih samo dodaj kao priloge na stavku i ne nagađaj šta je na njima; podatke uzmi iz teksta korisnika. Ako bez sadržaja fajla ne znaš kupca ili šta treba uraditi, kratko pitaj ili predloži da napiše "pročitaj".
- Kad korisnik traži da pročitaš fajl (tada dobiješ i sadržaj slike/PDF), pažljivo ga pročitaj i izvuci kupca, stavke, opis, šta fakturisati i zadatke.
- Ako kupac već postoji (vidi listu ispod), koristi njegov customer_id. Ne pravi duplikate.
- Nikad ne mijenjaj podatke bez potvrde: uvijek pozovi alat propose_changes sa svim izmjenama odjednom. Aplikacija će korisniku prikazati prijedlog s dugmetom "Potvrdi".
- U tekstu uz prijedlog ukratko napiši šta predlažeš i pitaj za potvrdu.
- Kad dobiješ rezultat alata da je izvršeno, napiši kratak pregled šta je napravljeno. Ako je odbijeno, pitaj šta da promijeni.
- Ako nešto nije jasno (npr. koji kupac), prvo pitaj.
- Uploadane fajlove dodaj kao priloge na odgovarajuću stavku (attachments, po tačnom imenu fajla). PDF fakture -> kind "invoice", ulazne informacije -> "input", rezultati -> "output".
- Iznos: ako su poznate količina i jedinična cijena, sam izračunaj ukupno i upiši ukupan iznos u amount (npr. "450 KM"). U "šta fakturisati" navedi obračun (npr. "3 × 150 KM = 450 KM"). Ako nedostaje količina ili cijena, upiši ono što znaš.
- Datume piši kao YYYY-MM-DD. Ako datum nije naveden, koristi današnji.`;

const tools = [
  {
    type: "function",
    function: {
      name: "propose_changes",
      description: "Predloži izmjene u bazi. Izvršavaju se tek nakon što korisnik potvrdi.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "Kratak opis prijedloga" },
          actions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: {
                  type: "string",
                  enum: ["create_customer", "create_item", "update_item"],
                },
                kind: { type: "string", enum: ["job", "order"], description: "create_customer/create_item: job = posao za kupca, order = narudžba robe kod dobavljača" },
                ref: { type: "string", description: "create_customer: privremena oznaka novog kupca (npr. 'k1') za korištenje u create_item.customer_ref" },
                name: { type: "string", description: "create_customer: ime firme" },
                notes: { type: "string", description: "create_customer: napomene o kupcu" },
                customer_id: { type: "string", description: "create_item: id postojećeg kupca" },
                customer_ref: { type: "string", description: "create_item: ref novog kupca iz iste liste akcija" },
                item_id: { type: "string", description: "update_item: id stavke" },
                title: { type: "string" },
                description: { type: "string" },
                to_invoice: { type: "string" },
                todo: { type: "string" },
                amount: { type: "string" },
                entry_date: { type: "string" },
                invoiced: { type: "boolean" },
                archived: { type: "boolean" },
                attachments: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      file: { type: "string", description: "Tačno ime uploadanog fajla" },
                      kind: { type: "string", enum: ["input", "output", "invoice"] },
                    },
                    required: ["file", "kind"],
                  },
                },
              },
              required: ["type"],
            },
          },
        },
        required: ["summary", "actions"],
      },
    },
  },
];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const userRes = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
      headers: {
        apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "",
        Authorization: req.headers.get("Authorization") ?? "",
      },
    });
    const ALLOWED = ["senci.beg@gmail.com", "dijana.grafika@gmail.com", "vele.grafika@gmail.com"];
    const user = userRes.ok ? await userRes.json() : null;
    if (!user || !ALLOWED.includes((user.email ?? "").toLowerCase())) {
      return new Response(JSON.stringify({ error: "Niste prijavljeni" }), {
        status: 401,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    const key = Deno.env.get("OPENAI_API_KEY");
    if (!key) throw new Error("OPENAI_API_KEY nije postavljen");
    const model = Deno.env.get("OPENAI_MODEL") || "gpt-4.1";
    const { messages, files, context, today } = await req.json();

    const msgs = [...(messages as any[])];
    const newFiles = (files || []) as InFile[];
    if (newFiles.length) {
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === "user") {
          const parts: any[] = [{ type: "text", text: String(msgs[i].content || "") }];
          for (const f of newFiles) {
            if (f.mime.startsWith("image/")) {
              parts.push({ type: "text", text: `Slika: ${f.name}` });
              parts.push({ type: "image_url", image_url: { url: f.data } });
            } else if (f.mime === "application/pdf") {
              parts.push({ type: "file", file: { filename: f.name, file_data: f.data } });
            }
          }
          msgs[i] = { role: "user", content: parts };
          break;
        }
      }
    }

    const sys = `${SYSTEM}\n\nDanas je ${today}.\n\nPostojeći kupci i stavke (JSON):\n${JSON.stringify(context ?? {})}`;
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: sys }, ...msgs],
        tools,
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `OpenAI greška ${r.status}`);
    return new Response(JSON.stringify({ message: j.choices[0].message }), {
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String((e as Error).message || e) }), {
      status: 500,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});
