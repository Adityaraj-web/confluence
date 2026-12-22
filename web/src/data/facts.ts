// The counts in "What has been checked", each with the repo file it comes from and the words that say it there.
export interface Fact { count: number; source: string; evidence: string }

export const FACTS: Record<'contractTests' | 'attackScenarios', Fact> = {
  contractTests: { count: 393, source: 'docs/PROGRESS.md', evidence: '393 passed' },
  attackScenarios: { count: 15, source: 'CLAUDE.md', evidence: 'A01-A15' },
}
