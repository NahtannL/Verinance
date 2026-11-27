"use client";

import { useState } from "react";
import Link from "next/link";
import { currency, rewardFor, type Workspace } from "../lib/model";
import Dropdown, { namedChoices } from "./Dropdown";
import { request } from "./Common";

type Scope = "default" | "supplier" | "threshold";
const names: Record<Scope, string> = {
  default: "Card default",
  supplier: "Merchant override",
  threshold: "Order total",
};
type Props = {
  data: Workspace;
  supplierId?: string;
  cardId?: string;
  refresh: () => Promise<void>;
  done: () => void;
};

export default function RewardsEditor({
  data,
  supplierId,
  cardId,
  refresh,
  done,
}: Props) {
  const cards = data.finances.filter((f) => f.kind === "card");
  const [card, setCard] = useState(cardId ?? cards[0]?.id ?? "");
  const [supplier, setSupplier] = useState(
    supplierId ?? data.suppliers[0]?.id ?? "",
  );
  const [scope, setScope] = useState<Scope>(
    supplierId ? "supplier" : "default",
  );
  const [error, setError] = useState("");
  const [applied, setApplied] = useState("");
  const [busy, setBusy] = useState(false);
  const account = cards.find((f) => f.id === card);
  const merchant = data.suppliers.find((s) => s.id === supplier);
  if (!account)
    return (
      <p>
        Add a credit card in <Link href="/financials">Financials</Link> to set a
        cashback rate.
      </p>
    );
  const merchantRate = data.rewards.find(
    (r) => r.card === card && r.supplier === supplier,
  )?.rate;
  const current = rewardFor(data, supplier, card);
  const configured = {
    default: account.defaultRate,
    threshold: account.thresholdRate,
    supplier: merchantRate,
  }[scope];
  const removable = scope !== "default" && configured != null;
  const selectionKey = [
    scope,
    card,
    supplier,
    configured,
    scope === "threshold" ? account.thresholdCents : null,
  ].join("-");
  const scopes = (Object.keys(names) as Scope[]).filter(
    (s) => data.suppliers.length || s === "default" || s === "threshold",
  );

  async function save(fields: Record<string, unknown>, stay = false) {
    if (busy) return;
    setApplied("");
    setBusy(true);
    setError("");
    try {
      await request("/api/workspace", {
        action: "reward",
        card,
        supplier,
        scope,
        ...fields,
      });
      await refresh();
      if (stay) setApplied("Changes applied.");
      else done();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  type Rule = { label: string; rate: number; scope: Scope; supplier?: string };
  const rules: Rule[] = [
    { label: "Card default", rate: account.defaultRate, scope: "default" },
  ];
  for (const rule of data.rewards.filter((r) => r.card === card)) {
    const s = data.suppliers.find((s) => s.id === rule.supplier);
    if (s && (!supplierId || s.id === supplierId))
      rules.push({
        label: s.name,
        rate: rule.rate,
        scope: "supplier",
        supplier: s.id,
      });
  }
  if (account.thresholdCents != null && account.thresholdRate != null)
    rules.push({
      label: "Over " + currency(account.thresholdCents),
      rate: account.thresholdRate,
      scope: "threshold",
    });
  return (
    <form
      className="editor"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        void save(
          {
            rate: Math.round(Number(form.get("rate")) * 100),
            thresholdCents: Math.round(Number(form.get("threshold")) * 100),
          },
          ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)
            ?.value === "apply",
        );
      }}
    >
      {supplierId ? (
        <>
          <p>{merchant?.name}</p>
          <label>
            Credit card
            <Dropdown
              label="Credit card"
              value={card}
              onChange={setCard}
              choices={namedChoices(cards)}
            />
          </label>
        </>
      ) : (
        <h3>{account.name}</h3>
      )}
      <div className="reward-list" aria-label="Saved rewards">
        {rules.map((rule) => (
          <button
            type="button"
            key={rule.scope + rule.label}
            className="reward-row"
            onClick={() => {
              setScope(rule.scope);
              if (rule.supplier && !supplierId) setSupplier(rule.supplier);
            }}
          >
            <span>{rule.label}</span>
            <strong>{rule.rate / 100}%</strong>
          </button>
        ))}
      </div>
      <label>
        Apply rate to
        <Dropdown
          label="Apply rate to"
          value={scope}
          onChange={(v) => setScope(v as Scope)}
          choices={scopes.map((s) => ({ value: s, label: names[s] }))}
        />
      </label>
      {!supplierId && scope === "supplier" && (
        <label>
          Merchant
          <Dropdown
            label="Merchant"
            choices={namedChoices(data.suppliers)}
            value={supplier}
            onChange={setSupplier}
          />
        </label>
      )}
      {scope === "threshold" && (
        <label>
          Order total over ($)
          <input
            key={selectionKey}
            name="threshold"
            type="number"
            min="0"
            max="10000000000000"
            step=".01"
            required
            defaultValue={
              account.thresholdCents == null ? "" : account.thresholdCents / 100
            }
          />
        </label>
      )}
      <label>
        Cashback rate (%)
        <input
          key={selectionKey}
          name="rate"
          type="number"
          min="0"
          max="100"
          step=".01"
          required
          defaultValue={
            (configured ??
              (scope === "supplier" ? current.rate : account.defaultRate)) / 100
          }
        />
      </label>
      {scope === "threshold" && (
        <small>
          Above this amount, the higher of the order-total rate and the
          merchant’s applicable rate applies.
        </small>
      )}
      {scope === "supplier" && (
        <small>
          Current rate for {merchant?.name}: {current.rate / 100}% ·{" "}
          {current.source}
        </small>
      )}
      {applied && <small role="status">{applied}</small>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        {removable && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() =>
              void save({
                scope: scope === "supplier" ? "inherit" : "remove-threshold",
              })
            }
          >
            {scope === "supplier" ? "Remove override" : "Remove threshold"}
          </button>
        )}
        <button type="button" className="secondary" onClick={done}>
          Cancel
        </button>
        <button
          className="secondary"
          type="submit"
          value="apply"
          disabled={busy}
        >
          Apply changes
        </button>
        <button className="primary" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
