import type { MisconceptionFeedback as Feedback } from '../../types'

export default function MisconceptionFeedback({ items }: { items?: Feedback[] | null }) {
  if (!items?.length) return null
  return (
    <section className="card p-4" aria-label="Reasoning feedback">
      {items.map(item => (
        <div className="mb-3 last:mb-0" key={item.label}>
          <p className="text-xs text-[var(--text-secondary)]">
            {item.preview ? 'Preview · ' : ''}
            {item.recurring ? 'Recurring pattern' : 'Possible reasoning pattern'}
            {' · '}{item.evidence_count} matching {item.evidence_count === 1 ? 'question' : 'questions'}
          </p>
          <p className="font-medium text-[var(--text-primary)]">{item.label}</p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{item.explanation}</p>
        </div>
      ))}
    </section>
  )
}
