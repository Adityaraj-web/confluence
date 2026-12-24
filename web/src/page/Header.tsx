export default function Header() {
  return (
    <header>
      <a className="mark" href="#top" aria-label="Confluence, top of page">
        <svg viewBox="0 0 100 100" width="52" height="52" aria-hidden="true">
          <defs><clipPath id="disc"><circle cx="50" cy="50" r="48" /></clipPath></defs>
          <g clipPath="url(#disc)">
            <path d="M0 0H100V100H0Z" fill="#0B645B" />
            <path d="M100 0H50V44C50 58 60 62 56 74C53 84 46 88 48 100H100Z" fill="#C18E53" />
            <path d="M28-2C32 22 47 30 50 50C53 30 66 20 74-2Z" fill="#F8F6EA" />
          </g>
        </svg>
      </a>
      <nav aria-label="Page">
        <a className="keep" href="/swap">Swap</a>
        <a className="keep" href="/activity">Activity</a>
        <a href="#record">The record</a>
        <a href="#inside">Inside a swap</a>
        <a href="#guard">The guard</a>
        <a className="keep" href="https://github.com/Adityaraj-web/confluence">GitHub</a>
      </nav>
    </header>
  )
}
