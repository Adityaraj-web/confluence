// An address cut to its two ends. In a file of its own: /maker took it from the slip's, and the whole slip with it.
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`
