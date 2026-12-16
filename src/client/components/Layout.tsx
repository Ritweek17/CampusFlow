import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

interface LayoutProps {
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function Layout({ children, maxWidthClass = 'max-w-5xl' }: LayoutProps) {
  const location = useLocation();

  const isActive = (path: string) => {
    if (path === '/') return location.pathname === '/';
    return location.pathname.startsWith(path);
  };

  const navItems = [
    { to: '/', label: 'Portal', shortLabel: 'Portal' },
    { to: '/docs', label: 'Quick Docs', shortLabel: 'Docs' },
    { to: '/display', label: 'Display', shortLabel: 'Display' },
    { to: '/staff', label: 'Staff', shortLabel: 'Staff' },
    { to: '/admin', label: 'Admin', shortLabel: 'Admin' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F3ED] text-[#29251F]">
      {/* Quiet Architectural Top Navigation Bar */}
      <header className="no-print sticky top-0 z-30 border-b border-[#E8DFD3]/80 bg-[#F7F3ED]/90 backdrop-blur-md">
        <div
          className={`mx-auto flex h-16 w-full ${maxWidthClass} items-center justify-between gap-6 px-4 sm:px-6`}
        >
          {/* Brand Wordmark */}
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#A5543D]"
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-[#29251F]"
            >
              <span className="h-2.5 w-2.5 rounded-full border-2 border-white" />
            </span>
            <span className="font-display text-lg font-semibold tracking-tight text-[#29251F]">
              campus<span className="font-normal text-[#756E63]">flow</span>
            </span>
          </Link>

          {/* Minimal Centered Nav Track */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const active = isActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`rounded-full px-3.5 py-1.5 text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[#29251F] font-medium text-white'
                      : 'text-[#756E63] hover:bg-[#F0E9DE] hover:text-[#29251F]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {/* Single Quiet Primary Action */}
          <div className="flex items-center shrink-0">
            <Link
              to="/scan"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#A5543D] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#85402F] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A5543D]"
            >
              <span>Get Token</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Mobile Nav */}
        <nav
          aria-label="Mobile navigation"
          className="flex md:hidden items-center justify-around border-t border-[#E8DFD3] bg-[#F7F3ED] px-2 py-2 text-xs text-[#756E63]"
        >
          {navItems.map((item) => {
            const active = isActive(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`rounded-full px-3 py-1 whitespace-nowrap transition-colors ${
                  active ? 'bg-[#29251F] font-medium text-white' : 'hover:text-[#29251F]'
                }`}
              >
                {item.shortLabel}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className={`mx-auto w-full flex-1 ${maxWidthClass} px-4 py-8 sm:px-6 sm:py-10`}>
        {children}
      </main>

      <footer className="no-print border-t border-[#E8DFD3]">
        <div
          className={`mx-auto flex w-full ${maxWidthClass} flex-col gap-2 px-4 py-6 text-xs text-[#756E63] sm:flex-row sm:items-center sm:justify-between sm:px-6`}
        >
          <div className="flex items-center gap-2">
            <span className="font-display font-semibold text-[#29251F]">campusflow</span>
            <span aria-hidden="true" className="text-[#DED4C7]">
              ·
            </span>
            <span>Digital Campus Queue System</span>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/display" className="hover:text-[#29251F] transition-colors">
              Lobby Display
            </Link>
            <Link to="/staff" className="hover:text-[#29251F] transition-colors">
              Staff Desk
            </Link>
            <Link to="/admin" className="hover:text-[#29251F] transition-colors">
              Admin
            </Link>
            <Link to="/reel" className="hover:text-[#29251F] transition-colors">
              Launch Reel
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
