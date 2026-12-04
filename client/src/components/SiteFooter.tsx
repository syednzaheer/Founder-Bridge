import { Link, useLocation } from "wouter";

export function SiteFooter() {
  const [location] = useLocation();

  const handleLogoClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (location === "/") {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const links: Array<{ href: string; label: string }> =
    location === "/"
      ? [
          { href: "/customer-care", label: "CUSTOMER CARE" },
          { href: "/faq", label: "FAQ" },
        ]
      : location === "/customer-care"
        ? [
            { href: "/faq", label: "FAQ" },
            { href: "/", label: "HOME" },
          ]
        : location === "/faq"
          ? [
              { href: "/customer-care", label: "CUSTOMER CARE" },
              { href: "/", label: "HOME" },
            ]
          : [
              { href: "/customer-care", label: "CUSTOMER CARE" },
              { href: "/faq", label: "FAQ" },
              { href: "/", label: "HOME" },
            ];

  return (
    <footer className="footer">
      <Link
        href="/"
        className="brand-lockup"
        aria-label="FounderBridge home"
        onClick={handleLogoClick}
      >
        <img src="/founderbridge-logo.jpeg" alt="FounderBridge" />
      </Link>
      <nav className="footer-links" aria-label="Footer navigation">
        {links.map((item, index) => (
          <span key={item.href} className="footer-link-item">
            {index > 0 && <span aria-hidden="true">·</span>}
            <Link
              href={item.href}
              onClick={() => {
                if (item.href === "/") {
                  window.scrollTo({ top: 0, behavior: "auto" });
                }
              }}
            >
              {item.label}
            </Link>
          </span>
        ))}
      </nav>
    </footer>
  );
}
