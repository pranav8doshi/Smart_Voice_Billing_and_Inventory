/** Use an ordered cursor so a project-level row cap cannot silently truncate stock or exports. */
export async function allItems<T extends { id: number }>(
  page: (after: number, size: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let after = 0;
  for (;;) {
    const { data, error } = await page(after, 1000);
    if (error) throw new Error(error.message);
    if (!data) throw new Error("No response loading stock");
    if (!data.length) return rows;
    const last = Number(data[data.length - 1].id);
    if (!Number.isSafeInteger(last) || last <= after) throw new Error("Invalid stock page");
    rows.push(...data);
    after = last;
  }
}
