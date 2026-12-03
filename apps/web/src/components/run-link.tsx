'use client';

import Link from 'next/link';
import { createContext, useContext } from 'react';

/**
 * Inside the office, runs open in a drawer over the floor instead of a new page. Components
 * render `RunLink` and don't need to know which: without a provider it is a normal link.
 */
const OpenRunContext = createContext<((id: string) => void) | null>(null);

export const OpenRunProvider = OpenRunContext.Provider;

export function useOpenRun(): ((id: string) => void) | null {
  return useContext(OpenRunContext);
}

export function RunLink({
  id,
  className,
  children,
  onClick,
  ...rest
}: {
  id: string;
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
  'data-testid'?: string;
}) {
  const open = useOpenRun();
  if (open) {
    return (
      <button
        type="button"
        className={`${className ?? ''} cursor-pointer text-left`}
        onClick={() => {
          onClick?.();
          open(id);
        }}
        {...rest}
      >
        {children}
      </button>
    );
  }
  return (
    <Link
      href={`/runs/${id}`}
      {...(className ? { className } : {})}
      {...(onClick ? { onClick } : {})}
      {...rest}
    >
      {children}
    </Link>
  );
}
