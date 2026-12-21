interface Bucket {
  count: number
  resetAt: number
}

interface RateLimiterOptions {
  limit: number
  windowMs: number
  maxKeys?: number
}

/**
 * Fixed-window limiter held in process memory. On Vercel each function
 * instance has its own memory, so this is best-effort throttling; pair it with
 * a Vercel Firewall rate-limit rule for a limit enforced across instances.
 */
export function createFixedWindowRateLimiter({ limit, windowMs, maxKeys = 10_000 }: RateLimiterOptions) {
  const buckets = new Map<string, Bucket>()

  const evict = (now: number) => {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
    if (buckets.size >= maxKeys) {
      const oldestKey = buckets.keys().next().value
      if (oldestKey !== undefined) buckets.delete(oldestKey)
    }
  }

  return function consume(key: string, now = Date.now()): boolean {
    const bucket = buckets.get(key)

    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && buckets.size >= maxKeys) evict(now)
      buckets.set(key, { count: 1, resetAt: now + windowMs })
      return true
    }

    if (bucket.count >= limit) return false
    bucket.count += 1
    return true
  }
}
