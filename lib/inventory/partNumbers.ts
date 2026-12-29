import { normPartNo } from "@/lib/matching/purchase";

export function partNumberIssues(items: {id:number; active:boolean; part_number:string | null}[]) {
  const missing = new Set<number>();
  const repeated = new Set<number>();
  const first = new Map<string, number>();
  for (const item of items) {
    if (!item.active) continue;
    const key = normPartNo(item.part_number);
    if (!key) { missing.add(item.id); continue; }
    const earlier = first.get(key);
    if (earlier !== undefined) { repeated.add(earlier); repeated.add(item.id); }
    else first.set(key, item.id);
  }
  return { missing, repeated };
}
