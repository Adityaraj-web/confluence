export const STATES = [
  'No wallet', 'Rehearsing', 'Rehearsed', 'Choose a wallet', 'No wallet found', 'Wrong network', 'No ETH', 'No tokens', 'Claimed today', 'Approve', 'Ready',
  'In the wallet', 'Sent', 'Swapped', 'Replaced', 'Turned down', 'Price moved', 'Failed on chain', 'Maker out', 'Too much',
  'Exact output', 'Past the end',
] as const
export type StateName = (typeof STATES)[number]
