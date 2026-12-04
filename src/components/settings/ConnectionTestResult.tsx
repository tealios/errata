import type { ConnectionTestResult } from '@/lib/api'

function seconds(ms?: number): string {
  if (ms == null) return ''
  return ms < 1000 ? ` in ${ms} ms` : ` in ${(ms / 1000).toFixed(1)} s`
}

/** What a provider test actually showed: who answered, how fast, and what they said. */
export function ConnectionTestNote({ result, model }: { result: ConnectionTestResult; model: string }) {
  if (!result.ok) {
    return (
      <div role="status" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem]">
        <p className="font-medium text-destructive">Couldn't reach the model</p>
        <p className="mt-1 break-words font-mono text-[0.6875rem] text-destructive/80">{result.error}</p>
      </div>
    )
  }
  return (
    <div role="status" className="rounded-md border border-primary/25 bg-primary/[0.05] px-3 py-2.5 text-[0.8125rem]">
      <p className="text-foreground">
        <span className="font-mono text-[0.75rem]">{model}</span> answered{seconds(result.elapsedMs)}.
      </p>
      {result.reply ? (
        <p className="mt-1.5 line-clamp-3 font-prose italic text-muted-foreground">“{result.reply}”</p>
      ) : (
        <p className="mt-1 text-[0.75rem] text-muted-foreground">
          {result.thinkingOnly
            ? 'It only returned reasoning, no reply text. The connection works.'
            : 'The reply was empty, but the connection works.'}
        </p>
      )}
    </div>
  )
}
