import Link from "next/link"

const links = [
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "/contact", label: "Contact" },
]

export function CampaignFooter() {
  return (
    <footer className="d25-campaign-footer" data-d25-avoid>
      <div className="d25-container d25-campaign-footer-inner">
        <Link href="/" aria-label="EatinOut home">
          <img src="/images/eatinoutlogo.webp" alt="EatinOut" width={148} height={38} className="d25-campaign-footer-logo" />
        </Link>
        <nav aria-label="Legal">
          <ul className="d25-campaign-footer-links">
            {links.map((link) => (
              <li key={link.href}>
                <Link href={link.href}>{link.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <p className="d25-campaign-footer-copy">{`© ${new Date().getFullYear()} EatinOut. DISH25 applies to EatinOut Premium membership only.`}</p>
      </div>
    </footer>
  )
}
