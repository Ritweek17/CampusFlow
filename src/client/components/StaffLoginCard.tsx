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
      <div className="cf-card rounded-3xl p-7 sm:p-8">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F2F2EE] text-[#141413]">
          <Lock className="h-4 w-4" />
        </div>
        <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-[#141413]">
          {title}
        </h1>
        <p className="mt-1.5 text-sm text-[#6E6E68]">{subtitle}</p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-[#141413]">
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
              className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3.5 py-2 text-sm text-[#141413] focus:border-[#141413] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-[#141413]">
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
              className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3.5 py-2 text-sm text-[#141413] focus:border-[#141413] focus:bg-white focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-[#FDF2F2] px-3.5 py-2.5 text-xs font-medium text-[#9E2B2B]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[46px] w-full items-center justify-center rounded-full bg-[#141413] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#2C5F4F] disabled:opacity-60 transition-colors"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>

      <div className="cf-card mt-4 rounded-2xl p-5 text-xs text-[#6E6E68]">
        <p className="font-medium text-[#141413]">Demo Accounts · Click to autofill</p>
        <div className="mt-3 space-y-1.5">
          <button
            type="button"
            onClick={() => quickFill('admin@campus.edu', 'Admin@123')}
            className="flex w-full items-center justify-between rounded-xl bg-[#F8F8F6] px-3.5 py-2.5 text-left hover:bg-[#EDF3F0] transition-colors"
          >
            <span className="font-medium text-[#141413]">Admin · Dr. Meera Deshmukh</span>
            <span className="font-mono text-[11px] text-[#2C5F4F]">admin@campus.edu</span>
          </button>
          <button
            type="button"
            onClick={() => quickFill('staff1@campus.edu', 'Staff@123')}
            className="flex w-full items-center justify-between rounded-xl bg-[#F8F8F6] px-3.5 py-2.5 text-left hover:bg-[#EDF3F0] transition-colors"
          >
            <span className="font-medium text-[#141413]">Staff 1 · Rohan Kulkarni</span>
            <span className="font-mono text-[11px] text-[#6E6E68]">staff1@campus.edu</span>
          </button>
          <button
            type="button"
            onClick={() => quickFill('staff2@campus.edu', 'Staff@123')}
            className="flex w-full items-center justify-between rounded-xl bg-[#F8F8F6] px-3.5 py-2.5 text-left hover:bg-[#EDF3F0] transition-colors"
          >
            <span className="font-medium text-[#141413]">Staff 2 · Ananya Nair</span>
            <span className="font-mono text-[11px] text-[#6E6E68]">staff2@campus.edu</span>
          </button>
        </div>
      </div>
    </div>
  );
}
