"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  currency,
  duplicatePayoutLinks,
  type DeleteKind,
  type DeletePreview,
  type Workspace,
  type Order,
} from "../lib/model";
import { request } from "./Common";
import Dropdown, { namedChoices } from "./Dropdown";

export function DeleteRecord({
  kind,
  id,
  refresh,
  done,
}: {
  kind: DeleteKind;
  id: string;
  refresh: () => Promise<void>;
  done: () => void;
}) {
  const [preview, setPreview] = useState<DeletePreview | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [accept, setAccept] = useState(false),
    [revision, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setPreview(null);
    setAccept(false);
    request("/api/workspace", { action: "delete-preview", kind, id })
      .then((r) => {
        if (active) setPreview(r.preview);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, kind, revision]);
  async function remove() {
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/workspace", {
        action: "delete",
        id,
        kind,
        token: preview.token,
        acceptShortages: accept,
      });
      await refresh();
      done();
    } catch (e) {
      setError((e as Error).message);
      reload((v) => v + 1);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="editor">
      {preview ? (
        <>
          <h3>Affected records</h3>
          <ul className="impact-list">
            {preview.changes.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
          {preview.shortages.length > 0 && (
            <>
              <h3>Insufficient replacement stock</h3>
              <ul>
                {preview.shortages.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={accept}
                  onChange={(e) => setAccept(e.target.checked)}
                />
                Approve these sale reductions
              </label>
            </>
          )}
        </>
      ) : (
        !error && <p role="status">Checking affected records…</p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button className="secondary" onClick={done}>
          Cancel
        </button>
        <button
          className="secondary danger"
          disabled={
            busy || !preview || Boolean(preview.shortages.length && !accept)
          }
          onClick={remove}
        >
          Confirm deletion
        </button>
      </div>
    </div>
  );
}
type Repair = (input: Record<string, unknown>) => Promise<void>;
function CardGroup({
  orders,
  data,
  repair,
  busy,
}: {
  orders: Order[];
  data: Workspace;
  repair: Repair;
  busy: boolean;
}) {
  const cards = data.finances.filter((f) => f.kind === "card");
  const [card, setCard] = useState(""),
    [selected, setSelected] = useState<string[]>([]);
  const selectedIds = orders
    .filter((o) => selected.includes(o.id))
    .map((o) => o.id);
  const target = cards.find((c) => c.id === card)?.id || cards[0]?.id || "";
  return (
    <section className="panel editor">
      <h2>Missing card · {orders[0].formerCardName}</h2>
      <label className="check-row">
        <input
          type="checkbox"
          checked={selectedIds.length === orders.length}
          onChange={(e) =>
            setSelected(e.target.checked ? orders.map((o) => o.id) : [])
          }
        />
        Select all orders
      </label>
      {orders.map((o) => (
        <label key={o.id} className="check-row">
          <input
            type="checkbox"
            checked={selected.includes(o.id)}
            onChange={(e) =>
              setSelected(
                e.target.checked
                  ? [...selected, o.id]
                  : selected.filter((id) => id !== o.id),
              )
            }
          />
          {o.reference} · {currency(o.total)}
        </label>
      ))}
      {cards.length ? (
        <>
          <label>
            Replacement credit card
            <Dropdown
              label="Replacement credit card"
              choices={namedChoices(cards)}
              value={target}
              onChange={setCard}
            />
          </label>
          <button
            className="primary"
            disabled={busy || !selectedIds.length}
            onClick={() =>
              repair({
                action: "repair-card",
                formerCard: orders[0].formerCard,
                orders: selectedIds,
                card: target,
              })
            }
          >
            Assign card
          </button>
        </>
      ) : (
        <Link href="/payouts">Add a credit card in Financials</Link>
      )}
    </section>
  );
}
export function Errors({
  data,
  refresh,
}: {
  data: Workspace;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function repair(input: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/workspace", input);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const groups = new Map<string, Order[]>();
  for (const o of data.orders.filter((o) => o.kind === "purchase" && !o.card)) {
    const key = o.formerCard!;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return (
    <div className="recovery-groups">
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {[...groups].map(([key, orders]) => (
        <CardGroup
          key={key}
          orders={orders}
          data={data}
          repair={repair}
          busy={busy}
        />
      ))}
      {data.adjustments?.map((issue) => {
        const f = data.finances.find((f) => f.id === issue.payout)!;
        return (
          <form
            className="panel editor"
            key={issue.id + "-" + f.balance}
            onSubmit={(e) => {
              e.preventDefault();
              const total = Math.round(
                Number(new FormData(e.currentTarget).get("amount")) * 100,
              );
              void repair({
                action: "repair-payout",
                id: issue.id,
                previous: f.balance,
                total,
              });
            }}
          >
            <h2>Review payout · {f.name}</h2>
            <p>
              {issue.reference} · Current payout {currency(f.balance)} ·
              Deduction {currency(issue.deduction)}
            </p>
            <label>
              Approved payout total ($)
              <input
                type="number"
                step=".01"
                name="amount"
                defaultValue={((f.balance - issue.deduction) / 100).toFixed(2)}
                required
              />
            </label>
            <button className="primary" disabled={busy}>
              Approve payout adjustment
            </button>
          </form>
        );
      })}
      {duplicatePayoutLinks(data).map(([sale, links]) => (
        <form
          className="panel editor"
          key={sale}
          onSubmit={(e) => {
            e.preventDefault();
            void repair({
              action: "repair-duplicate",
              id: sale,
              payout: new FormData(e.currentTarget).get("payout"),
            });
          }}
        >
          <h2>
            Duplicate payout link ·{" "}
            {data.orders.find((o) => o.id === sale)?.reference}
          </h2>
          <label>
            Keep order in payout
            <Dropdown
              label="Keep order in payout"
              name="payout"
              choices={namedChoices(links)}
            />
          </label>
          <button className="primary" disabled={busy}>
            Keep selected payout
          </button>
        </form>
      ))}
      {data.orders
        .filter((o) => o.legacyPayment)
        .map((o) => (
          <section className="panel editor" key={o.id}>
            <h2>Review payment · {o.reference}</h2>
            <p>
              Previously marked {o.legacyPayment}. Complete its payout to
              confirm payment, or keep the order pending.
            </p>
            <div className="detail-actions">
              <Link className="secondary" href="/payouts">
                Open payouts
              </Link>
              <button
                className="primary"
                disabled={busy}
                onClick={() => repair({ action: "repair-payment", id: o.id })}
              >
                Keep pending
              </button>
            </div>
          </section>
        ))}
    </div>
  );
}
