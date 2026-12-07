export function matchCategory<T extends { readonly name: string }>(items: readonly T[], value: string) {
  const query = value.trim().toLowerCase();
  return {
    suggestions: items.filter((item) => item.name.toLowerCase().includes(query)),
    exact: items.filter((item) => item.name.toLowerCase() === query),
  };
}

export function matchingCategoryGroups<T extends { readonly name: string }, G extends { readonly items: readonly T[] }>(
  groups: readonly G[], value: string,
) {
  return groups.map((group) => ({ ...group, items: matchCategory(group.items, value).suggestions }))
    .filter((group) => group.items.length > 0);
}

export function initialCategoryIndex<T extends { readonly name: string }>(items: readonly T[], value: string) {
  return matchCategory(items, value).suggestions.length ? 0 : -1;
}

export function resolveCategory(
  value: string, exact: readonly { readonly id: string }[], currentId: string | null,
  currentName: string | null, selectedId: string | undefined,
) {
  const trimmed = value.trim();
  if (selectedId === undefined) {
    if ((!trimmed && currentId === null) || (currentId !== null && trimmed === currentName)) {
      return { kind: "unchanged" } as const;
    }
    if (!trimmed || exact.length !== 1) return { kind: "invalid" } as const;
  }
  const budgetItemId = selectedId === undefined ? exact[0].id : selectedId;
  return budgetItemId === currentId ? { kind: "unchanged" } as const : { kind: "assignment", budgetItemId } as const;
}
