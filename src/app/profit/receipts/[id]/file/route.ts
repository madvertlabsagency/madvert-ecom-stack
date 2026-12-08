import { NextResponse } from 'next/server';
import { staffAction } from '@/core/db';
import { supabaseServer } from '@/core/supabase';
import { requireFinance } from '@/modules/profit/context';

/** Opens the original through a 60-second signed URL after a finance permission check. Documents are never public. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const staff = await requireFinance();
  const [doc] = await staffAction(staff.userId, staff.brand.id, 'finance', (tx) => tx`select storage_path, duplicate_of from profit.documents where id = ${id} and brand_id = ${staff.brand.id}`);
  let path = doc?.storage_path as string | null;
  if (doc && !path && doc.duplicate_of) {
    const [o] = await staffAction(staff.userId, staff.brand.id, 'finance', (tx) => tx`select storage_path from profit.documents where id = ${doc.duplicate_of} and brand_id = ${staff.brand.id}`);
    path = o?.storage_path ?? null;
  }
  if (!path) return new NextResponse('The original file is not stored.', { status: 404 });
  const sb = await supabaseServer();
  const { data, error } = await sb.storage.from('finance-documents').createSignedUrl(path, 60);
  if (error || !data) return new NextResponse('Could not open the file.', { status: 502 });
  return NextResponse.redirect(data.signedUrl, { headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
