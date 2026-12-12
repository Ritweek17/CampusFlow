import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import type { AuthUser } from '../../worker/lib/types';
import { api } from '../lib/api';

interface StaffLoginCardProps {
  title: string;
  subtitle: string;
  requiredRole?: 'ADMIN' | 'STAFF';
  onSuccess: (user: AuthUser) => void;
}

export function StaffLoginCard({
  title,
  subtitle,
  requiredRole,
  onSuccess,
}: StaffLoginCardProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { user } = await api.login(email.trim(), password);
      if (requiredRole === 'ADMIN' && user.role !== 'ADMIN') {
        setError('This console requires an Admin account. Sign in with an Admin credential.');
        return;
      }
      onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const quickFill = (demoEmail: string, demoPassword: string) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setError(null);
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB]">
          <Lock className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#0F172A]">{title}</h1>
        <p className="mt-1.5 text-sm text-[#475569]">{subtitle}</p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-semibold text-[#0F172A]">
              Campus Email
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="username"
              placeholder="staff1@campus.edu"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-semibold text-[#0F172A]">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3.5 py-2.5 text-xs font-medium text-[#BE123C]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[46px] w-full items-center justify-center rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>

      {/* Quick Demo Credentials Card */}
      <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-white p-4 text-xs text-[#475569]">
        <p className="font-semibold text-[#0F172A]">Demo Accounts (Click to autofill)</p>
        <div className="mt-2.5 space-y-2">
          <button
            type="button"
            onClick={() => quickFill('admin@campus.edu', 'Admin@123')}
            className="flex w-full items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors"
          >
            <span className="font-semibold text-[#0F172A]">Admin · Dr. Meera Deshmukh</span>
            <span className="font-mono text-[11px] text-[#2563EB]">admin@campus.edu / Admin@123</span>
          </button>
          <button
            type="button"
            onClick={() => quickFill('staff1@campus.edu', 'Staff@123')}
            className="flex w-full items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors"
          >
            <span className="font-semibold text-[#0F172A]">Staff 1 · Rohan Kulkarni</span>
            <span className="font-mono text-[11px] text-[#475569]">staff1@campus.edu / Staff@123</span>
          </button>
          <button
            type="button"
            onClick={() => quickFill('staff2@campus.edu', 'Staff@123')}
            className="flex w-full items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors"
          >
            <span className="font-semibold text-[#0F172A]">Staff 2 · Ananya Nair</span>
            <span className="font-mono text-[11px] text-[#475569]">staff2@campus.edu / Staff@123</span>
          </button>
        </div>
      </div>
    </div>
  );
}
