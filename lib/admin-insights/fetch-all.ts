export const PAGE_SIZE = 1000
export const MAX_ROWS = 100_000

export type PageResult<T> = {
  data: T[] | null
  error: { message: string; code?: string } | null
  count?: number | null
}

export class InsightsQueryError extends Error {
  constructor(
    readonly label: string,
    reason: string,
  ) {
    super(`${label}: ${reason}`)
    this.name = "InsightsQueryError"
  }
}

/**
 * Reads every matching row page by page. The first page must request `count: "exact"`; the
 * helper keeps paging (even when the server caps pages below PAGE_SIZE) until it has that many
 * rows, and throws instead of returning a partial result.
 */
export async function fetchAllRows<T>(
  label: string,
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  options: { pageSize?: number; maxRows?: number } = {},
): Promise<T[]> {
  const pageSize = options.pageSize ?? PAGE_SIZE
  const maxRows = options.maxRows ?? MAX_ROWS
  const rows: T[] = []
  let expected: number | null = null

  while (expected === null || rows.length < expected) {
    const { data, error, count } = await fetchPage(rows.length, rows.length + pageSize - 1)
    if (error) throw new InsightsQueryError(label, error.message)

    if (expected === null) {
      if (typeof count !== "number") throw new InsightsQueryError(label, "row count unavailable")
      if (count > maxRows) throw new InsightsQueryError(label, `too many rows to aggregate safely (${count})`)
      expected = count
      if (expected === 0) break
    }

    const page = data ?? []
    if (page.length === 0) throw new InsightsQueryError(label, "rows changed while reading; retry")
    rows.push(...page)
  }

  return rows
}
