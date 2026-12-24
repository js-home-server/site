import { redirect } from '@sveltejs/kit';

/* The case study split in two; the old address goes to the archive half. */
export const load = () => redirect(308, '/projects/archive/');
