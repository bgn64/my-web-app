"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ApiError, errorMessage, request, type BudgetDetail, type BudgetItemDetail, type MonthlyBudget } from "../../../_lib/api";
import { cents, leftToBudget, monthLabel, shiftMonth, usd } from "../../../_lib/money";
import { Icon } from "../../../_components/icon";
import { NameDraft } from "./name-draft";
import { PlannedAmount } from "./planned-amount";
import { EditableName, DeleteBudgetResource } from "./budget-controls";
import { BudgetTransactions } from "./budget-transactions";

export function BudgetPage() {
  const search = useSearchParams();
  const router = useRouter();
  const [now] = useState(() => new Date());
  const [actualMode, setActualMode] = useState(false);
  const rawYear = search.get("year");
  const rawMonth = search.get("month");
  const year = rawYear === null ? now.getFullYear() : Number(rawYear);
  const month = rawMonth === null ? now.getMonth() + 1 : Number(rawMonth);
  const valid = Number.isInteger(year) && year >= 1 && year <= 9999 && Number.isInteger(month) && month >= 1 && month <= 12;
  function navigate(delta: number) {
    const next = shiftMonth(year, month, delta);
    if (next) router.push(`/budget?year=${next.year}&month=${next.month}`);
  }
  if (!valid) return <div className="notice"><p role="alert">Invalid budget month. Select a year from 1-9999 and a month from 1-12.</p><button onClick={() => router.replace("/budget")}>Go to current month</button></div>;
  return <>
    <header className="page-header"><div><h1>{monthLabel(year, month)}</h1><p className="muted">Your monthly plan</p></div><div className="month-controls">
      <button className="icon-button" aria-label="Previous month" disabled={!shiftMonth(year, month, -1)} onClick={() => navigate(-1)}><Icon name="left" /></button>
      <button className="icon-button" aria-label="Next month" disabled={!shiftMonth(year, month, 1)} onClick={() => navigate(1)}><Icon name="right" /></button>
    </div></header>
    <BudgetMonth key={`${year}-${month}`} year={year} month={month} actualMode={actualMode} toggle={() => setActualMode(!actualMode)} />
  </>;
}

function BudgetMonth({ year, month, actualMode, toggle }: { year: number; month: number; actualMode: boolean; toggle: () => void }) {
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<{ budgets: readonly MonthlyBudget[]; detail: BudgetDetail | null } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [addingGroup, setAddingGroup] = useState(false);
  const reload = () => setRefresh((value) => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoadError(null);
      try {
        const { monthlyBudgets } = await request<{ monthlyBudgets: MonthlyBudget[] }>("/monthly-budgets", { signal: controller.signal });
        const budget = monthlyBudgets.find((entry) => entry.year === year && entry.month === month);
        const detail = budget ? await request<BudgetDetail>(`/monthly-budgets/${budget.id}`, { signal: controller.signal }) : null;
        if (controller.signal.aborted) return;
        setData({ budgets: monthlyBudgets, detail });
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(errorMessage(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [year, month, refresh]);

  async function create(source?: string) {
    if (creating) return;
    setCreating(true);
    setCreateError(null);
    setConflict(false);
    try {
      await request("/monthly-budgets", { method: "POST", body: JSON.stringify({ year, month, ...(source ? { copyFromBudgetId: source } : {}) }) });
      reload();
    } catch (error) {
      setCreateError(errorMessage(error));
      setConflict(error instanceof ApiError && error.status === 409);
    } finally {
      setCreating(false);
    }
  }

  if (loadError) return <div className="notice"><p className="error" role="alert">{loadError}</p><button onClick={reload}>Retry</button></div>;
  if (!data) return <p role="status" className="muted">Loading budget...</p>;
  if (!data.detail) {
    const previous = shiftMonth(year, month, -1);
    const source = previous && data.budgets.find((entry) => entry.year === previous.year && entry.month === previous.month);
    return <section className="empty-state"><Icon name="budget" /><h2>A fresh month, a fresh plan.</h2><p className="muted">There is no budget for {monthLabel(year, month)} yet.</p>
      <button className="primary" disabled={creating} onClick={() => void create()}>{creating ? "Creating..." : "Create budget"}</button>
      {source && <button disabled={creating} onClick={() => void create(source.id)}>Copy from {monthLabel(source.year, source.month)}</button>}
      {createError && <p className="error" role="alert">{createError}</p>}
      {conflict && <button onClick={reload}>Load existing budget</button>}
    </section>;
  }
  const detail = data.detail;
  const left = leftToBudget(detail);
  return <div className="budget-layout"><div className="budget-plan">
    <section className={`budget-summary ${left < BigInt(0) ? "overplanned" : ""}`} aria-label="Left to budget"><p>Left to budget</p><p className="summary-amount">{usd(left)}</p><p>Planned income minus planned expenses</p></section>
    <Group key={`income-${detail.monthlyBudget.id}`} name="Income" items={detail.incomeGroup.items} income createPath={`/monthly-budgets/${detail.monthlyBudget.id}/income-group/items`} actualMode={actualMode} toggle={toggle} reload={reload} />
    {detail.spendingGroups.map((group) => <Group key={group.id} name={group.name} items={group.items} editPath={`/spending-groups/${group.id}`} createPath={`/spending-groups/${group.id}/items`} actualMode={actualMode} toggle={toggle} reload={reload} />)}
    {!detail.spendingGroups.length && <p className="muted mb-4">Add a spending group to plan your expenses.</p>}
    {addingGroup ? <NameDraft submit={async (name) => {
      await request(`/monthly-budgets/${detail.monthlyBudget.id}/spending-groups`, { method: "POST", body: JSON.stringify({ name }) });
      setAddingGroup(false); reload();
    }} cancel={() => setAddingGroup(false)} /> : <button className="add-button" onClick={() => setAddingGroup(true)}><Icon name="plus" />Add spending group</button>}
  </div><BudgetTransactions budget={detail} revision={refresh} saved={reload} /></div>;
}

function Group({ name, items, income = false, editPath, createPath, actualMode, toggle, reload }: {
  name: string; items: readonly BudgetItemDetail[]; income?: boolean; editPath?: string; createPath: string; actualMode: boolean; toggle: () => void; reload: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const actualLabel = income ? "Received" : "Spent";
  return <section className="budget-group" aria-label={`${income ? "Income" : "Spending"} group: ${name}`}>
    <header className="budget-grid group-header"><div className="name-controls">
      <div className="name-content">{editPath ? <EditableName name={name} path={editPath} kind="spending group" heading saved={reload} /> : <h2>{name}</h2>}</div>
      {editPath && <DeleteBudgetResource name={name} path={editPath} group deleted={reload} />}
    </div><span className="amount">Planned</span><button className="column-toggle" aria-label={`Toggle ${income ? "income" : "spending"} group ${name} between remaining and ${actualLabel.toLowerCase()}`} aria-pressed={actualMode} onClick={toggle}>{actualMode ? actualLabel : "Remaining"}</button></header>
    {items.map((item) => {
      const actual = cents(item.actualAmount);
      const value = actualMode ? actual : cents(item.amount) - actual;
      return <div className="budget-grid budget-row" key={item.id}>
        <div className="name-controls">
          <div className="name-content"><EditableName name={item.name} path={`/budget-items/${item.id}`} kind="budget item" saved={reload} /></div>
          <DeleteBudgetResource name={item.name} path={`/budget-items/${item.id}`} deleted={reload} />
        </div>
        <div className="amount"><PlannedAmount item={item} saved={reload} /></div>
        <div className={`amount ${value < BigInt(0) ? "negative" : ""}`} aria-label={actualMode ? actualLabel : "Remaining"}>{usd(value)}</div>
      </div>;
    })}
    {adding ? <NameDraft item submit={async (name) => {
      await request(createPath, { method: "POST", body: JSON.stringify({ name, amount: "0.00" }) });
      setAdding(false); reload();
    }} cancel={() => setAdding(false)} /> : <button className="add-button" onClick={() => setAdding(true)}><Icon name="plus" />Add item</button>}
  </section>;
}
