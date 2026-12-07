import Link from "next/link";
import { SwitchButton } from "./Identity";
import { LogoMark } from "./Logo";

/** The same 44px row on every screen, so the title below it never moves between pages. */
export function AppBar({ back }: { back?: boolean | { href: string; label: string } }) {
  const to = typeof back === "object" ? back : { href: "/", label: "Your bookings" };
  return (
    <div className="app-bar">
      {back ? (
        <Link href={to.href} className="back">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 3L5 8l5 5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {to.label}
        </Link>
      ) : (
        <span className="app-brand" translate="no">
          <LogoMark size={26} dither />
          Full House
        </span>
      )}
      <SwitchButton />
    </div>
  );
}
