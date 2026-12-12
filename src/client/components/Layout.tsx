import React from 'react';
import { Link, useLocation } from 'react-router-dom';

interface LayoutProps {
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function Layout({ children, maxWidthClass = 'max-w-6xl' }: LayoutProps) {
  const location = useLocation();

  const isActive = (path: string) => {
    if (path === '/') return location.pathname === '/';
    return location.pathname.startsWith(path);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Crisp 3-Zone Modern Navigation Bar */}
      <header className="no-print sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
        <div
          className={`mx-auto flex h-16 w-full ${maxWidthClass} items-center justify-between gap-8 px-4 sm:px-6`}
        >
          {/* Zone 1: Brand Wordmark */}
          <Link
            to="/"
            className="text-xl font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 hover:text-[#2563EB] transition-colors"
          >
            Campus<span className="text-[#2563EB]">Flow</span>
          </Link>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]"
          >
            <Link
              to="/"
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                isActive('/')
                  ? 'border-[#2563EB] text-[#0F172A] font-semibold'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Campus Portal
            </Link>
            <Link
              to="/display"
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                isActive('/display')
                  ? 'border-[#2563EB] text-[#0F172A] font-semibold'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Display Board
            </Link>
            <Link
              to="/staff"
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                isActive('/staff')
                  ? 'border-[#2563EB] text-[#0F172A] font-semibold'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Staff Portal
            </Link>
            <Link
              to="/admin"
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                isActive('/admin')
                  ? 'border-[#2563EB] text-[#0F172A] font-semibold'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Admin
            </Link>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <Link
              to="/scan"
              className="inline-flex items-center justify-center rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-xs whitespace-nowrap shrink-0 hover:bg-[#1D4ED8] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              Get Token
            </Link>
          </div>
        </div>

        {/* Mobile compact nav strip */}
        <nav
          aria-label="Mobile navigation"
          className="flex md:hidden items-center justify-around border-t border-[#E2E8F0] bg-white px-2 py-2 text-xs font-medium text-[#475569]"
        >
          <Link
            to="/"
            className={`px-2 py-1 whitespace-nowrap ${
              isActive('/') ? 'text-[#2563EB] font-semibold' : ''
            }`}
          >
            Portal
          </Link>
          <Link
            to="/display"
            className={`px-2 py-1 whitespace-nowrap ${
              isActive('/display') ? 'text-[#2563EB] font-semibold' : ''
            }`}
          >
            Display
          </Link>
          <Link
            to="/staff"
            className={`px-2 py-1 whitespace-nowrap ${
              isActive('/staff') ? 'text-[#2563EB] font-semibold' : ''
            }`}
          >
            Staff Desk
          </Link>
          <Link
            to="/admin"
            className={`px-2 py-1 whitespace-nowrap ${
              isActive('/admin') ? 'text-[#2563EB] font-semibold' : ''
            }`}
          >
            Admin
          </Link>
        </nav>
      </header>

      <main className={`mx-auto w-full flex-1 ${maxWidthClass} px-4 py-8 sm:px-6 sm:py-10`}>
        {children}
      </main>

      <footer className="no-print border-t border-[#E2E8F0] bg-white">
        <div
          className={`mx-auto flex w-full ${maxWidthClass} flex-col gap-2 px-4 py-5 text-xs text-[#475569] sm:flex-row sm:items-center sm:justify-between sm:px-6`}
        >
          <span>CampusFlow · Digital Campus Queue System</span>
          <div className="flex items-center gap-4">
            <Link to="/display" className="hover:text-[#2563EB] transition-colors">
              Lobby TV Board
            </Link>
            <span aria-hidden="true">·</span>
            <Link to="/staff" className="hover:text-[#2563EB] transition-colors">
              Counter Desk
            </Link>
            <span aria-hidden="true">·</span>
            <Link to="/admin" className="hover:text-[#2563EB] transition-colors">
              Admin Analytics
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
