/** "21 December 2026", in UTC. */
export const day = (timestamp: number) =>
  new Date(timestamp * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
