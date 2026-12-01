const categories = ['var(--chart-blue)', 'var(--chart-green)', 'var(--chart-amber)', 'var(--chart-sky)', 'var(--chart-slate)', 'var(--chart-red)', 'var(--chart-deep-blue)'];

export function categoryColor(label: string) {
  let hash = 0;
  for (const character of label.toLowerCase()) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return categories[hash % categories.length];
}

export function colorCategories<T extends { label: string }>(items: T[], assigned: Record<string, string> = {}) {
  return items.map(item => ({ ...item, color: assigned[item.label] ?? categoryColor(item.label) }));
}
