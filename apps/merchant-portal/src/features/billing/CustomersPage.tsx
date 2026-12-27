import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { portalApi } from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { usePortalSession } from "../../session-context";

export default function CustomersPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const customersQuery = useQuery({
    queryKey: ["customers"],
    queryFn: portalApi.getCustomers,
  });

  const createMutation = useMutation({
    mutationFn: portalApi.createCustomer,
    onSuccess: (created) => {
      setFeedback({ kind: "success", text: `Added customer ${created.name}.` });
      setName("");
      setEmail("");
      setPhone("");
      setCountry("");
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not add customer." }),
  });

  const canWrite = session.scopes.includes("payments:write");
  const filtered = (customersQuery.data ?? []).filter((c) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || c.country.toLowerCase().includes(q);
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!name.trim() || !email.trim() || country.trim().length !== 2) {
      setFeedback({ kind: "error", text: "Name, valid email, and 2-letter country code are required." });
      return;
    }
    createMutation.mutate({
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim() || undefined,
      country: country.trim().toUpperCase(),
    });
  }

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="CUSTOMERS"
        title="Customers"
        description="Merchant-scoped customer records linked directly to invoices and hosted checkout payments."
      />

      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
            feedback.kind === "error"
              ? "border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300"
              : "border-[#c7e2d3] bg-emerald-50 dark:bg-emerald-950/40 text-[#14533c]"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {canWrite && (
        <form onSubmit={handleSubmit} className="mb-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">Add customer</h2>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Full name / company *
              <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Accra Logistics Ltd" required />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Email *
              <input className="text-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="billing@accralogistics.example" required />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Phone (optional)
              <input className="text-input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+233240000000" />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Country (ISO) *
              <input className="text-input uppercase" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value.toUpperCase())} placeholder="GH" required />
            </label>
          </div>
          <div className="mt-4 flex justify-end border-t border-slate-100 dark:border-slate-800 pt-3">
            <button type="submit" disabled={createMutation.isPending} className="button button-primary">
              <Plus size={15} /> {createMutation.isPending ? "Saving…" : "Add customer"}
            </button>
          </div>
        </form>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5">
            <Search size={14} className="text-[#788981]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, or country"
              className="w-56 border-0 bg-transparent text-xs outline-none"
            />
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{filtered.length} customers</span>
        </div>

        {customersQuery.isPending && <div className="table-state">Loading customers…</div>}
        {customersQuery.isError && <div className="table-state table-error">{customersQuery.error.message}</div>}
        {customersQuery.data && filtered.length === 0 && (
          <div className="table-state">
            <Users size={20} className="mx-auto mb-2 text-[#788981]" />
            {search ? "No customers match that search." : "No customers yet. Add your first customer above to start invoicing."}
          </div>
        )}
        {filtered.length > 0 && (
          <div className="responsive-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Phone</th>
                  <th>Country</th>
                  <th>Added</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.name}</strong>
                      <small>{c.email}</small>
                    </td>
                    <td className="tabular-nums">{c.phone ?? "—"}</td>
                    <td>{c.country}</td>
                    <td className="tabular-nums">{new Date(c.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
