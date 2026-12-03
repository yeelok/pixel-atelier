'use client';

import { Bell, Building2, LayoutList } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/cn';
import { formatCost } from '@/lib/stages';

import { useFactory } from './factory-context';

const NAV = [
  { href: '/', label: 'Office', icon: Building2 },
  { href: '/dashboard', label: 'List', icon: LayoutList },
];

export function Header() {
  const { usage, notifications, stream, error } = useFactory();
  const path = usePathname();
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-panel/90 backdrop-blur">
      <div
        className={cn(
          'mx-auto flex h-14 items-center gap-2 px-4 sm:gap-4',
          path !== '/' && 'max-w-7xl',
        )}
      >
        <Link href="/" className="font-mono text-sm font-bold tracking-tight whitespace-nowrap">
          ▚ PixelAtelier
        </Link>
        <nav className="flex gap-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm hover:bg-muted',
                (href === '/' ? path === '/' : path.startsWith(href)) && 'bg-muted font-medium',
              )}
            >
              <Icon size={15} aria-hidden />
              <span className="sr-only sm:not-sr-only">{label}</span>
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-xs text-fg-muted sm:gap-4">
          {/* The office's bottom bar shows these on the home page. */}
          {usage && path !== '/' && (
            <span title="Runtime and spend so far" className="hidden sm:inline">
              {usage.runtime} · {usage.activeRuns}/{usage.concurrency} active · {usage.queueLength}{' '}
              queued · {formatCost(usage.totalCostUsd)}
            </span>
          )}
          {usage?.limitHit && (
            <span className="rounded-full bg-warn/15 px-2 py-0.5 font-medium text-warn">
              On break until{' '}
              {usage.resetsAt ? new Date(usage.resetsAt).toLocaleTimeString() : 'reset'}
            </span>
          )}
          <span
            className="inline-flex items-center gap-1.5"
            title={error ?? `Live updates: ${stream}`}
          >
            <span
              className={cn(
                'size-2 rounded-full',
                error ? 'bg-bad' : stream === 'open' ? 'bg-good' : 'bg-warn',
              )}
            />
            <span className="hidden sm:inline">
              {error ? 'offline' : stream === 'open' ? 'live' : stream}
            </span>
          </span>
          <Link
            href="/?panel=inbox"
            className="relative inline-flex size-8 items-center justify-center rounded-md hover:bg-muted"
            aria-label={`Inbox, ${String(unread)} unread`}
          >
            <Bell size={16} aria-hidden />
            {unread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-bad px-1 text-center text-[10px] leading-4 font-bold text-white">
                {unread}
              </span>
            )}
          </Link>
        </div>
      </div>
    </header>
  );
}
