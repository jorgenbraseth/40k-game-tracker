import type { ReactNode } from 'react'

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-veil-strong bg-veil p-4">
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-paper/60 uppercase">{title}</h2>
      {children}
    </section>
  )
}
