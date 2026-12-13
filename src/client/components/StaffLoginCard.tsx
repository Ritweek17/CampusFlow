import React, { useState } from 'react';
import { Lock, Play } from 'lucide-react';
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

  const handleDemoLogin = async (role: 'admin' | 'staff1' | 'staff2') => {
    setError(null);
    setLoading(true);
    try {
      const { user } = await api.loginDemo(role);
      if (requiredRole === 'ADMIN' && user.role !== 'ADMIN') {
        setError('This console requires an Admin demo account.');
        return;
      }
      onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="cf-card rounded-3xl p-7 sm:p-8">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F1EBE2] text-[#29251F]">
          <Lock className="h-4 w-4" />
        </div>
        <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-[#29251F]">
          {title}
        </h1>
        <p className="mt-1.5 text-sm text-[#756E63]">{subtitle}</p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-[#29251F]">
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
              className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-[#29251F]">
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
              className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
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
            className="flex min-h-[46px] w-full items-center justify-center rounded-full bg-[#29251F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#A5543D] disabled:opacity-60 transition-colors"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>

      <div className="cf-card mt-4 rounded-2xl p-5 text-xs text-[#756E63]">
        <div className="flex items-center justify-between gap-3">
          <p className="font-medium text-[#29251F]">Demo accounts</p>
          <span className="rounded-full bg-[#F5E7E0] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#85402F]">
            Isolated sandbox
          </span>
        </div>
        <p className="mt-1">One click opens a fully interactive sample workspace. Changes stay separate from live queues.</p>
        <div className="mt-3 space-y-1.5">
          {requiredRole !== 'ADMIN' && <>
            <button type="button" disabled={loading} onClick={() => handleDemoLogin('staff1')} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-[#F7F3ED] px-3.5 py-2.5 text-left transition-colors hover:bg-[#F5E7E0] disabled:opacity-60">
              <span className="font-medium text-[#29251F]">Staff · Rohan Kulkarni</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#A5543D]"><Play className="h-3 w-3 fill-current" /> Open demo</span>
            </button>
            <button type="button" disabled={loading} onClick={() => handleDemoLogin('staff2')} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-[#F7F3ED] px-3.5 py-2.5 text-left transition-colors hover:bg-[#F5E7E0] disabled:opacity-60">
              <span className="font-medium text-[#29251F]">Staff · Ananya Nair</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#A5543D]"><Play className="h-3 w-3 fill-current" /> Open demo</span>
            </button>
          </>}
          {(requiredRole === 'ADMIN' || !requiredRole) && <button type="button" disabled={loading} onClick={() => handleDemoLogin('admin')} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-[#F7F3ED] px-3.5 py-2.5 text-left transition-colors hover:bg-[#F5E7E0] disabled:opacity-60">
            <span className="font-medium text-[#29251F]">Admin · Dr. Meera Deshmukh</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-[#A5543D]"><Play className="h-3 w-3 fill-current" /> Open demo</span>
          </button>}
        </div>
      </div>
    </div>
  );
}
