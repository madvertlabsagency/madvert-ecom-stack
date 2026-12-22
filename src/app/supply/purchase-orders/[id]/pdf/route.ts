import { NextResponse } from 'next/server';
import { supplyAction } from '@/modules/supply/access';
import { requireSupply } from '@/modules/supply/context';
import { purchaseOrderPdf } from '@/modules/supply/documents';
import { audit } from '@/core/audit';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse('Not found', { status: 404 });
  const staff = await requireSupply();
  const pdf = await supplyAction(staff.userId, staff.brand.id, 'read', async (tx) => {
    const r = await purchaseOrderPdf(tx, staff.brand.id, id);
    if (r) await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'supply.po.pdf', entityType: 'purchase_order', entityId: id });
    return r;
  });
  if (!pdf) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(new Uint8Array(pdf.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${pdf.number}.pdf"`, 'Cache-Control': 'no-store' } });
}
