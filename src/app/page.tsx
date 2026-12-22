import { redirect } from 'next/navigation';

/** The front door is the apps screen; Madvert Track's overview lives at /track. */
export default function Home() { redirect('/apps'); }
