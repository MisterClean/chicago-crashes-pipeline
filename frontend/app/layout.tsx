import type { Metadata } from "next";
import Link from "next/link";
import "@fontsource-variable/overpass";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chicago Crash Report",
  description:
    "Who is being hurt in traffic crashes, where and when, for any ward, school area, police beat or block in Chicago.",
  openGraph: {
    title: "Chicago Crash Report",
    description: "Traffic deaths and injuries for any ward, school area or block in Chicago.",
    type: "website",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">
        <header className="no-print border-b border-rule">
          <nav className="mx-auto flex h-14 max-w-[1320px] items-center justify-between px-4 sm:px-6">
            <Link href="/dashboard/location-report" className="text-lg font-bold">Chicago Crash Report</Link>
            <a href="/dashboard/location-report#method" className="text-[15px] text-muted hover:text-ink">How we count</a>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="mt-16 border-t border-rule">
          <div className="mx-auto max-w-[1320px] space-y-1 px-4 py-8 text-[15px] text-muted sm:px-6">
            <p>
              Crash records from the{" "}
              <a className="link" href="https://data.cityofchicago.org/d/85ca-t3if" target="_blank" rel="noopener noreferrer">Chicago Data Portal</a>.
              Code on <a className="link" href="https://github.com/MisterClean/chicago-crashes-pipeline" target="_blank" rel="noopener noreferrer">GitHub</a>.
            </p>
            <p>
              Made by <a className="link" href="https://bsky.app/profile/mclean.bsky.social" target="_blank" rel="noopener noreferrer">Michael McLean</a>,
              with inspiration from <a className="link" href="https://bsky.app/profile/ronythebikeczar.bsky.social/post/3liz34uzh7k2b" target="_blank" rel="noopener noreferrer">Rony Islam</a>.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
