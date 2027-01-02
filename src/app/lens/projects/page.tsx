import { redirect } from 'next/navigation';

/** Moved: the agency view shows all companies. Kept so that a saved link still opens. */
export default function Projects() { redirect('/lens/agency'); }
