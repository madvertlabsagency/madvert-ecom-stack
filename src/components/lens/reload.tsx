'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
/** Refreshes the page's data every 8 seconds while a collection runs. */
export function Reload() {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) router.refresh(); }, 8000); return () => clearInterval(t); }, [router]);
  return null;
}
