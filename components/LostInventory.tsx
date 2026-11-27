"use client";
import { useState, type FormEvent } from "react";
import { currency, number, shortDate, type Workspace } from "../lib/model";
import { Modal, request } from "./Common";
import { CatalogTable } from "./OperationsViews";

type Loss = NonNullable<Workspace["losses"]>[number];
type LossGroup = {
  id: string;
  name: string;
  upc: string;
  qty: number;
  value: number;
  losses: Loss[];
};

function groupLosses(data: Workspace, query: string) {
  const groups = new Map<string, LossGroup>();
  const byUpc = new Map(data.products.map((p) => [p.upc, p.id]));
  for (const loss of data.losses ?? []) {
    // Older losses whose lot was already deleted retain only their recorded UPC.
    const id = loss.product ?? byUpc.get(loss.upc) ?? loss.upc;
    const group = groups.get(id) ?? {
      id,
      name: loss.name,
      upc: loss.upc,
      qty: 0,
      value: loss.unitCost,
      losses: [],
    };
    group.qty += loss.quantity;
    group.value = Math.min(group.value, loss.unitCost);
    group.losses.push(loss);
    groups.set(id, group);
  }
  return [...groups.values()].filter((group) =>
    group.losses.some((loss) =>
      [loss.name, loss.upc, loss.reference, loss.note].some((s) =>
        s.toLowerCase().includes(query),
      ),
    ),
  );
}

export default function LostInventory({
  data,
  query,
  refresh,
}: {
  data: Workspace;
  query: string;
  refresh: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [picker, setPicker] = useState<{
    id: string;
    requestId: string;
    quantity: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const groups = groupLosses(data, query);
  const details = groups.find((group) => group.id === expanded);
  const selected = data.losses?.find((loss) => loss.id === picker?.id);
  const total = groups.reduce(
    (sum, group) =>
      group.losses.reduce(
        (amount, loss) => amount + loss.unitCost * loss.quantity,
        sum,
      ),
    0,
  );

  async function restore(event: FormEvent) {
    event.preventDefault();
    if (!picker || !selected || busy) return;
    const quantity = Number(picker.quantity);
    setBusy(true);
    setError("");
    try {
      await request("/api/workspace", {
        action: "undo-loss",
        id: selected.id,
        quantity,
        requestId: picker.requestId,
      });
      await refresh();
      setPicker(null);
      setNotice(
        `Restored ${number(quantity)} ${quantity === 1 ? "unit" : "units"} to ${selected.reference}.`,
      );
    } catch (err) {
      setError((err as Error).message);
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const close = () => {
    if (!busy) {
      setPicker(null);
      setError("");
    }
  };
  return (
    <>
      <div className="panel-heading">
        <h2>Lost inventory</h2>
        <strong>{currency(total)}</strong>
      </div>
      <CatalogTable
        rows={groups}
        unitsLabel="Lost units"
        priceLabel="Unit cost"
        empty="No matching inventory losses."
        onOpen={(id) => setExpanded(expanded === id ? null : id)}
        details={{
          id: expanded,
          content: details?.losses.map((loss) => (
            <div className="detail-row" key={loss.id}>
              <div>
                <b>{loss.reference}</b>
                <small>{shortDate(loss.day)}</small>
                {loss.note && <small>{loss.note}</small>}
              </div>
              <div className="right">
                <strong>{currency(loss.unitCost * loss.quantity)}</strong>
                <small>
                  {number(loss.quantity)} × {currency(loss.unitCost)}
                </small>
                {loss.canUndo ? (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setPicker({
                        id: loss.id,
                        requestId: crypto.randomUUID(),
                        quantity: "1",
                      });
                      setNotice("");
                      setError("");
                    }}
                  >
                    Undo loss
                  </button>
                ) : (
                  <small>Original supplier lot deleted.</small>
                )}
              </div>
            </div>
          )),
        }}
      />
      {notice && <p role="status">{notice}</p>}
      {error && !selected && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {picker && selected && (
        <Modal title="Restore lost units" onClose={close}>
          <form className="editor" onSubmit={restore}>
            <p>
              <strong>{selected.name}</strong> · {selected.reference}
              <br />
              {number(selected.quantity)}{" "}
              {selected.quantity === 1 ? "unit" : "units"} still lost at{" "}
              {currency(selected.unitCost)} each.
            </p>
            <label>
              Units to restore
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={selected.quantity}
                step={1}
                required
                autoFocus
                disabled={busy}
                value={picker.quantity}
                onChange={(event) => {
                  setPicker({
                    ...picker,
                    quantity: event.target.value,
                    requestId: crypto.randomUUID(),
                  });
                  setError("");
                }}
              />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={close}
              >
                Cancel
              </button>
              <button
                className="primary"
                type="submit"
                disabled={busy || !selected.canUndo}
              >
                {busy ? "Restoring…" : "Restore units"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
