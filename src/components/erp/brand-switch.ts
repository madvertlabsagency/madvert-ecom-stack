'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/core/auth';

/** Global brand selector for every ERP module: one cookie (mt_brand), validated against the user's brands. */
export async function switchBrandAction(form: FormData) {
  const staff = await requireStaff();
  const id = String(form.get('brand') ?? '');
  if (staff.brands.some((b) => b.id === id)) {
    (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  }
  revalidatePath('/', 'layout');
}
