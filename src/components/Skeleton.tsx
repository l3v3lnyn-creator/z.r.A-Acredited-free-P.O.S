interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className = "" }: SkeletonProps) {
  return (
    <div
      className={`animate-pulse rounded-lg bg-ink-200/60 ${className}`}
      aria-hidden="true"
    />
  );
}

/** A skeleton block shaped like a stat card (icon + number). */
export function StatCardSkeleton() {
  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-2.5 w-16" />
        </div>
        <Skeleton className="h-10 w-10 rounded-2xl" />
      </div>
    </div>
  );
}

/** A skeleton row for a table or list. */
export function RowSkeleton({ cols = 4 }: { cols?: number }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {Array.from({ length: cols }).map((_, i) => (
        <Skeleton
          key={i}
          className={`h-4 ${i === 0 ? "w-8" : i === cols - 1 ? "w-20" : "flex-1"}`}
        />
      ))}
    </div>
  );
}

/** Full-page skeleton for dashboard-style pages. */
export function PageSkeleton() {
  return (
    <div className="p-4 sm:p-6">
      {/* Header */}
      <div className="mb-5 flex items-end justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="h-7 w-24 rounded-full" />
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <StatCardSkeleton key={i} />
        ))}
      </div>

      {/* Chart + side panel */}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card-flat p-5 lg:col-span-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-2 h-6 w-28" />
          <Skeleton className="mt-4 h-16 w-full" />
          <div className="mt-3 flex justify-between">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={i} className="h-6 w-8" />
            ))}
          </div>
        </div>
        <div className="card-flat p-5">
          <Skeleton className="h-4 w-28" />
          <div className="mt-4 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-7 w-7 rounded-lg" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-2.5 w-12" />
                </div>
                <Skeleton className="h-3 w-16" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Full-page skeleton for list/table pages. */
export function ListPageSkeleton({ rows = 8, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-7 w-36" />
        </div>
        <Skeleton className="h-9 w-28 rounded-xl" />
      </div>
      <div className="card-flat overflow-hidden">
        {Array.from({ length: rows }).map((_, i) => (
          <RowSkeleton key={i} cols={cols} />
        ))}
      </div>
    </div>
  );
}
