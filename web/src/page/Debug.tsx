import type { RiverStats } from '../river/River.tsx'

/** `?debug`: what the river is doing on this machine, and where the numbers came from. */
export default function Debug({ stats, block, endpoint }: { stats: RiverStats | null; block: bigint; endpoint: string }) {
  if (!stats) return null
  const state = stats.locked ? 'locked' : stats.settled ? 'settled' : 'settling'
  return (
    <dl className="debug" data-testid="debug">
      <dt>GPU</dt><dd>{stats.gpu}</dd>
      <dt>Pixel ratio</dt><dd>{stats.webgl ? `${stats.ratio} (${state})` : 'no WebGL'}</dd>
      <dt>Median frame</dt>
      <dd>{stats.medianMs ? `${stats.medianMs.toFixed(1)} ms (${(1000 / stats.medianMs).toFixed(0)} fps)` : 'measuring'}</dd>
      <dt>Drawn</dt>
      <dd>{stats.medianMs ? `${stats.drawnPerSecond.toFixed(1)} frames a second (capped at 60)` : 'measuring'}</dd>
      <dt>Block</dt><dd>{block.toString()}</dd>
      <dt>Endpoint</dt><dd>{endpoint}</dd>
    </dl>
  )
}
