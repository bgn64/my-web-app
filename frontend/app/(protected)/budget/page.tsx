import { Suspense } from "react";
import { BudgetPage } from "./_components/budget-page";

export default function Page() {
  return <Suspense fallback={<p role="status">Loading budget...</p>}><BudgetPage /></Suspense>;
}
