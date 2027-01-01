/** The address to attach to a piece of feedback: path and view state, minus any invite code --
 * those let whoever reads them join a game, ladder or tournament. */
export function feedbackPage(location: { pathname: string; search: string }): string {
  return (location.pathname.replace(/\/join\/[^/]+/, '/join/…') + location.search).slice(0, 500)
}
