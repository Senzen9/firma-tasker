import { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, formatDate, LABELS, type Customer, type Item, type Kind } from "../lib/supabase";
import ItemRow from "./ItemRow";
import NewItem from "./NewItem";
import Chat from "./Chat";
import { exportCsv } from "../lib/download";

type View = "active" | "open" | "archive";

async function changePassword() {
  const pw = window.prompt("Nova lozinka (najmanje 10 znakova):");
  if (!pw) return;
  if (pw.length < 10) return alert("Lozinka mora imati najmanje 10 znakova.");
  const { error } = await supabase.auth.updateUser({ password: pw });
  alert(error ? `Greška: ${error.message}` : "Lozinka je promijenjena.");
}

export default function Board({ session }: { session: Session }) {
  const [allCustomers, setCustomers] = useState<Customer[]>([]);
  const [allItems, setItems] = useState<Item[]>([]);
  const [section, setSectionState] = useState<Kind>(() => (localStorage.getItem("ft-section") as Kind) || "job");
  const L = LABELS[section];
  const customers = useMemo(() => allCustomers.filter((c) => (c.kind ?? "job") === section), [allCustomers, section]);
  const items = useMemo(() => allItems.filter((i) => (i.kind ?? "job") === section), [allItems, section]);
  const [view, setView] = useState<View>("active");
  const [customerFilter, setCustomerFilter] = useState("");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [chatOpen, setChatOpen] = useState(() => window.innerWidth > 1100);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [c, i] = await Promise.all([
      supabase.from("customers").select("*").order("name"),
      supabase
        .from("items")
        .select("*, attachments(*)")
        .order("entry_date", { ascending: false })
        .order("created_at", { ascending: false }),
    ]);
    if (c.error || i.error) {
      setError((c.error || i.error)!.message);
      return;
    }
    setError("");
    setCustomers(c.data as Customer[]);
    setItems(
      (i.data as Item[]).map((it) => ({
        ...it,
        attachments: [...(it.attachments || [])].sort((a, b) => a.created_at.localeCompare(b.created_at)),
      })),
    );
  }, []);

  useEffect(() => {
    load();
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    const ch = supabase
      .channel("db")
      .on("postgres_changes", { event: "*", schema: "public" }, () => load())
      .subscribe();
    return () => {
      window.removeEventListener("focus", onFocus);
      supabase.removeChannel(ch);
    };
  }, [load]);

  const customerName = useMemo(() => Object.fromEntries(allCustomers.map((c) => [c.id, c.name])), [allCustomers]);

  function setSection(k: Kind) {
    localStorage.setItem("ft-section", k);
    setSectionState(k);
    setCustomerFilter("");
    setExpanded(null);
    setShowNew(false);
  }

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (view === "archive" ? !it.archived : it.archived) return false;
      if (view === "open" && it.invoiced) return false;
      if (customerFilter && it.customer_id !== customerFilter) return false;
      if (q) {
        const hay = [it.title, it.description, it.to_invoice, it.todo, customerName[it.customer_id]].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, view, customerFilter, search, customerName]);

  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of visible) {
      if (!m.has(it.entry_date)) m.set(it.entry_date, []);
      m.get(it.entry_date)!.push(it);
    }
    return [...m.entries()];
  }, [visible]);

  const counts = useMemo(() => {
    const active = items.filter((i) => !i.archived);
    return {
      active: active.length,
      open: active.filter((i) => !i.invoiced).length,
      archive: items.length - active.length,
    };
  }, [items]);

  return (
    <div className={`layout ${chatOpen ? "with-chat" : ""}`}>
      <div className="main">
        <header className="topbar">
          <div className="brand">Firma Tasker</div>
          <div className="spacer" />
          <button onClick={() => setChatOpen((o) => !o)}>{chatOpen ? "Sakrij ChatGPT" : "ChatGPT"}</button>
          <button
            onClick={() => exportCsv(visible, customerName, section)}
            title="Preuzmi trenutni prikaz kao CSV (Excel)"
          >
            Izvoz CSV
          </button>
          <span className="muted small user">{session.user.email}</span>
          <button className="ghost" onClick={changePassword}>
            Lozinka
          </button>
          <button className="ghost" onClick={() => supabase.auth.signOut()}>
            Odjava
          </button>
        </header>

        <div className="tabs sections">
          {(["job", "order"] as Kind[]).map((k) => (
            <button key={k} className={section === k ? "on" : ""} onClick={() => setSection(k)}>
              {LABELS[k].section}
            </button>
          ))}
        </div>

        <div className="toolbar">
          <div className="tabs">
            <button className={view === "active" ? "on" : ""} onClick={() => setView("active")}>
              Aktivno <span className="count">{counts.active}</span>
            </button>
            <button className={view === "open" ? "on" : ""} onClick={() => setView("open")}>
              {L.notDone} <span className="count">{counts.open}</span>
            </button>
            <button className={view === "archive" ? "on" : ""} onClick={() => setView("archive")}>
              Arhiva <span className="count">{counts.archive}</span>
            </button>
          </div>
          <select value={customerFilter} onChange={(e) => setCustomerFilter(e.target.value)}>
            <option value="">{L.partyAll}</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            className="search"
            placeholder="Pretraga..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="primary" onClick={() => setShowNew((s) => !s)}>
            {L.newBtn}
          </button>
        </div>

        {error && <div className="error banner">{error}</div>}

        {showNew && (
          <NewItem
            key={section}
            kind={section}
            customers={customers}
            userEmail={session.user.email ?? ""}
            onClose={() => setShowNew(false)}
            onCreated={async (id) => {
              setShowNew(false);
              await load();
              setExpanded(id);
            }}
          />
        )}

        <div className="board">
          {groups.length === 0 && <div className="empty muted">Nema stavki u ovom prikazu.</div>}
          {groups.map(([date, list]) => (
            <section key={date} className="day">
              <h2 className="day-title">{formatDate(date)}</h2>
              <div className="day-list">
                {list.map((it) => (
                  <ItemRow
                    key={it.id}
                    item={it}
                    customers={customers}
                    customerName={customerName[it.customer_id] ?? "?"}
                    expanded={expanded === it.id}
                    onToggle={() => setExpanded((e) => (e === it.id ? null : it.id))}
                    onChanged={load}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
        <footer className="footer muted small">
          <a href="https://app.devin.ai/sessions/5881f9f74c3e4064931ed708595bd228" target="_blank" rel="noreferrer">
            Zatraži izmjene
          </a>
        </footer>
      </div>
      {chatOpen && (
        <Chat
          customers={allCustomers}
          items={allItems}
          userEmail={session.user.email ?? ""}
          onClose={() => setChatOpen(false)}
          onApplied={load}
        />
      )}
    </div>
  );
}
