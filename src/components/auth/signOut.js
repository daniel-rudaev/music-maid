// What signing out does — a plain function, no screen code.
// `logout` ends the sign-in at the platform door; the account's records stay in
// the browser, kept for its next sign-in.

export async function signOut(logout) {
  await logout();
}
