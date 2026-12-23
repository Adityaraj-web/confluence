export const STATES = [
  'No wallet', 'Rehearsing', 'Rehearsed', 'Choose a wallet', 'No wallet found', 'Wrong network', 'No ETH', 'No tokens', 'Claimed today', 'Faucet empty', 'Reading the wallet',
  'Approve', 'Ready', 'Permitted', 'Checking', 'In the wallet', 'Wallet not answering', 'Sent', 'Still waiting', 'Swapped', 'Replaced', 'Turned down', 'Price moved', 'Failed on chain', 'Signature used', 'Maker skipped', 'Holds less', 'Maker out', 'Too much',
  'Exact output', 'Past the end',
] as const
export type StateName = (typeof STATES)[number]
