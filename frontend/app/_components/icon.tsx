export function Icon({ name }: { name: "logo" | "budget" | "transactions" | "left" | "right" | "user" | "plus" | "trash" | "search" }) {
  const paths = {
    logo: "M5 4h14v16H5z M9 8h6 M9 12h6 M9 16h2",
    budget: "M4 5h16v14H4z M4 10h16 M9 10v9 M15 10v9",
    transactions: "M4 7h15 M15 3l4 4-4 4 M20 17H5 M9 13l-4 4 4 4",
    left: "m14 5-7 7 7 7",
    right: "m10 5 7 7-7 7",
    user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21v-2a8 6 0 0 1 16 0v2",
    plus: "M12 5v14 M5 12h14",
    trash: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
    search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16 M17 17l4 4",
  };
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
