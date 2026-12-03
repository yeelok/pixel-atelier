import { redirect } from 'next/navigation';

/** The office used to live here; it is the home page now. */
export default function OfficePage() {
  redirect('/');
}
