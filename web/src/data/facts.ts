// The counts in "What has been checked", each with the repo file it comes from and the words that say it there.
export interface Fact { count: number; source: string; evidence: string }

export const FACTS: Record<'contractTests' | 'attackScenarios', Fact> = {
  contractTests: { count: 0, source: '', evidence: '' },
  attackScenarios: { count: 0, source: '', evidence: '' },
}
