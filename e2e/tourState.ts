/**
 * Runs inside the page. `open`: the welcome tour is on screen. `none`: this account finished it, so it will not come.
 * null: too early to tell; the tour of a new account opens a moment after the page does.
 */
export function tourState(): 'open' | 'none' | null {
  if (document.querySelector('.welcome-tour__backdrop')) return 'open';
  const read = (key: string) => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
    } catch {
      return null;
    }
  };
  const session = read('cadence-browser-session') as { userId?: string } | null;
  const completed = read('cadence.tour.completed.v1');
  return session?.userId && Array.isArray(completed) && completed.includes(session.userId) ? 'none' : null;
}
