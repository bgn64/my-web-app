"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { errorMessage, getMonthlyTransactionPage, request, type BudgetDetail, type BudgetItemDetail, type MonthlyTransaction } from "../../../_lib/api";
import { cents, usd } from "../../../_lib/money";
import { Icon } from "../../../_components/icon";
import { initialCategoryIndex, matchCategory, matchingCategoryGroups, resolveCategory } from "./category-match";

type Status = "categorized" | "uncategorized";
type CategoryGroup = { readonly id: string; readonly name: string; readonly items: readonly BudgetItemDetail[] };

export function BudgetTransactions({ budget, revision, saved }: { budget: BudgetDetail; revision: number; saved: () => void }) {
  const [status, setStatus] = useState<Status>("uncategorized");
  const [search, setSearch] = useState("");
  const groups: readonly CategoryGroup[] = [
    { id: "income", name: "Income", items: budget.incomeGroup.items },
    ...budget.spendingGroups,
  ];
  return <section className="panel budget-transactions" aria-label="Monthly transactions">
    <div className="panel-heading"><h2>Transactions</h2></div>
    <div className="transaction-tabs" aria-label="Transaction category">
      <button aria-pressed={status === "uncategorized"} onClick={() => setStatus("uncategorized")}>Uncategorized</button>
      <button aria-pressed={status === "categorized"} onClick={() => setStatus("categorized")}>Categorized</button>
    </div>
    <label className="transaction-search">
      <Icon name="search" />
      <input type="search" aria-label="Search transaction descriptions" placeholder="Search" value={search} maxLength={500} onChange={(event) => setSearch(event.target.value)} />
    </label>
    <MonthlyList key={JSON.stringify([budget.monthlyBudget.id, status, search, revision])} budgetId={budget.monthlyBudget.id} status={status} search={search} groups={groups} saved={saved} />
  </section>;
}

function MonthlyList({ budgetId, status, search, groups, saved }: {
  budgetId: string; status: Status; search: string; groups: readonly CategoryGroup[]; saved: () => void;
}) {
  const [transactions, setTransactions] = useState<readonly MonthlyTransaction[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    async function load() {
      try {
        const page = await getMonthlyTransactionPage(budgetId, status, search, undefined, abort.signal);
        if (!abort.signal.aborted) { setTransactions(page.transactions); setCursor(page.nextCursor); setError(null); }
      } catch (error) {
        if (!abort.signal.aborted) setError(errorMessage(error));
      }
    }
    void load();
    return () => { abort.abort(); controller.current = null; };
  }, [budgetId, status, search, retry]);

  async function more() {
    if (pending || !cursor || !controller.current) return;
    const signal = controller.current.signal;
    setPending(true); setError(null);
    try {
      const page = await getMonthlyTransactionPage(budgetId, status, search, cursor, signal);
      if (signal.aborted) return;
      setTransactions((current) => {
        const unique = new Map((current ?? []).map((transaction) => [transaction.id, transaction]));
        for (const transaction of page.transactions) unique.set(transaction.id, transaction);
        return [...unique.values()];
      });
      setCursor(page.nextCursor);
    } catch (error) {
      if (!signal.aborted) setError(errorMessage(error));
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  return <div className="monthly-transaction-scroll">
    {transactions === null ? error ? <><p role="alert" className="error">{error}</p><button onClick={() => setRetry((value) => value + 1)}>Retry</button></> : <p role="status">Loading transactions...</p>
      : transactions.length === 0 ? <p className="muted">No matching transactions.</p> : <ul className="monthly-transaction-list">
        {transactions.map((transaction) => <li className="monthly-transaction" key={transaction.id}>
          <time dateTime={transaction.date} aria-label={transaction.date}>{transaction.date.slice(5, 7)}/{transaction.date.slice(8, 10)}</time>
          <div className="monthly-transaction-description">
            <div className="transaction-description-text" title={transaction.description || undefined}>{transaction.description || <span className="muted">No description</span>}</div>
            <CategoryEditor transaction={transaction} groups={groups} saved={saved} />
          </div>
          <span className={`amount transaction-amount ${transaction.type}`}>{transaction.type === "credit" ? "+" : "-"}{usd(cents(transaction.amount))}</span>
        </li>)}
      </ul>}
    {transactions !== null && error && <p role="alert" className="error mt-4">{error}</p>}
    {transactions !== null && cursor && <button className="load-more" disabled={pending} onClick={() => void more()}>{pending ? "Loading..." : error ? "Retry load more" : "Load more"}</button>}
  </div>;
}

function CategoryEditor({ transaction, groups, saved }: { transaction: MonthlyTransaction; groups: readonly CategoryGroup[]; saved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [active, setActive] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionsRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const items = groups.flatMap((group) => group.items);
  const { suggestions: matches, exact } = matchCategory(items, value);
  const matchingGroups = matchingCategoryGroups(groups, value);
  const optionIndexes = new Map(matches.map((item, index) => [item.id, index]));
  const activeOption = active >= 0 && active < matches.length ? active : -1;

  useLayoutEffect(() => {
    if (!editing) return;
    const input = inputRef.current;
    const popup = optionsRef.current;
    if (!input || !popup) return;
    function position() {
      if (!input || !popup) return;
      const rect = input.getBoundingClientRect();
      const container = input.closest(".monthly-transaction-scroll")?.getBoundingClientRect();
      const visible = rect.bottom > 0 && rect.top < window.innerHeight &&
        (!container || (rect.bottom > container.top && rect.top < container.bottom));
      popup.style.visibility = visible ? "visible" : "hidden";
      const below = Math.max(0, window.innerHeight - rect.bottom);
      const above = Math.max(0, rect.top);
      const upwards = below < 160 && above > below;
      const maxHeight = Math.min(160, upwards ? above : below);
      popup.style.maxHeight = `${maxHeight}px`;
      const width = Math.min(Math.max(rect.width, 280), window.innerWidth);
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(0, Math.min(rect.left, window.innerWidth - width))}px`;
      popup.style.top = upwards ? "auto" : `${rect.bottom}px`;
      popup.style.bottom = upwards ? `${window.innerHeight - rect.top}px` : "auto";
    }
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    const observer = new ResizeObserver(position);
    observer.observe(input);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      observer.disconnect();
    };
  }, [editing]);

  useLayoutEffect(() => {
    const popup = optionsRef.current;
    const option = activeOption >= 0 ? document.getElementById(`${listId}-option-${activeOption}`) : null;
    if (!(option instanceof HTMLElement) || !popup) return;
    if (option.offsetTop < popup.scrollTop) popup.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > popup.scrollTop + popup.clientHeight) {
      popup.scrollTop = option.offsetTop + option.offsetHeight - popup.clientHeight;
    }
  }, [activeOption, value, editing, listId]);

  async function save(budgetItemId: string | null) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(null);
    try {
      await request(`/transactions/${transaction.id}`, { method: "PATCH", body: JSON.stringify({ budgetItemId }) });
      setEditing(false);
      saved();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      busy.current = false; setPending(false);
    }
  }

  async function commit(selectedId?: string) {
    if (busy.current) return;
    const result = resolveCategory(value, exact, transaction.budgetItemId, transaction.budgetItemName, selectedId);
    if (result.kind === "unchanged") { setEditing(false); return; }
    if (result.kind === "invalid") { setError("Select an existing budget item."); return; }
    await save(result.budgetItemId);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeOption < 0) { void commit(); return; }
    void commit(matches[activeOption].id);
  }
  function onBlur(event: FocusEvent<HTMLFormElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) void commit();
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") { event.preventDefault(); if (!busy.current) setEditing(false); }
    else if (event.key === "ArrowDown" && matches.length) { event.preventDefault(); setActive((index) => (index + 1) % matches.length); }
    else if (event.key === "ArrowUp" && matches.length) { event.preventDefault(); setActive((index) => index <= 0 ? matches.length - 1 : index - 1); }
  }
  if (!editing) return <div className="category-controls">
    <button className="category-button" disabled={pending} aria-label={`Edit budget item for ${transaction.description || "transaction"}: ${transaction.budgetItemName ?? "Uncategorized"}`} onClick={() => {
      const initial = transaction.budgetItemName ?? "";
      setValue(initial); setActive(initialCategoryIndex(items, initial)); setError(null); setEditing(true);
    }}>{transaction.budgetItemName ?? "Uncategorized"}</button>
    {transaction.budgetItemId !== null && <button className="delete-button" disabled={pending}
      aria-label={`Uncategorize ${transaction.description || "transaction"}`} title="Uncategorize transaction"
      onClick={() => void save(null)}><Icon name="trash" /></button>}
    {error && <p role="alert" className="error control-error">{error}</p>}
  </div>;
  return <form className="category-editor" onSubmit={onSubmit} onBlur={onBlur} aria-busy={pending}>
    <input ref={inputRef} autoFocus role="combobox" aria-label={`Budget item for ${transaction.description || "transaction"}`} aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
      aria-activedescendant={activeOption >= 0 ? `${listId}-option-${activeOption}` : undefined}
      title="Select a budget item. Escape cancels." value={value}
      onChange={(event) => { const next = event.target.value; setValue(next); setActive(initialCategoryIndex(items, next)); setError(null); }} onKeyDown={onKeyDown} disabled={pending} />
    {createPortal(<ul ref={optionsRef} className="category-options" role="listbox" id={listId} aria-label="Budget items">
      {!matches.length && <li role="presentation" className="muted">No matching budget items.</li>}
      {matchingGroups.map((group) => <li role="group" aria-label={group.name} key={group.id}>
        <div className="category-group-heading" aria-hidden="true"><span>{group.name}</span><span>Remaining</span></div>
        {group.items.map((item) => {
          const index = optionIndexes.get(item.id);
          const remaining = cents(item.amount) - cents(item.actualAmount);
          return <div role="option" aria-selected={index === activeOption} id={`${listId}-option-${index}`} key={item.id}
            aria-label={`${item.name}, ${usd(remaining)} remaining`}
            onPointerDown={(event) => event.preventDefault()} onClick={() => void commit(item.id)}>
            <span>{item.name}</span><span className={`amount ${remaining < BigInt(0) ? "negative" : ""}`}>{usd(remaining)}</span>
          </div>;
        })}
      </li>)}
    </ul>, document.body)}
    {error && <p role="alert" className="error">{error}</p>}
  </form>;
}
