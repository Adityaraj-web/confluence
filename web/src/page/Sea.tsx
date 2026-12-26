export default function Sea({ paused, onPause }: { paused: boolean; onPause: () => void }) {
  return (
    <footer data-river="sea">
      <p className="end">Two waters, one swap, nothing left over</p>
      <div className="row">
        <a href="/docs">Docs</a>
        <a href="https://github.com/Adityaraj-web/confluence">Source on GitHub</a>
        <a href="https://github.com/Adityaraj-web/confluence/blob/main/docs/THREATS.md">Known risks</a>
        <button type="button" onClick={onPause}>{paused ? 'Let the water run' : 'Pause the water'}</button>
      </div>
    </footer>
  )
}
