/** Runs once when the server starts: say plainly what is missing, before anyone meets it as a broken page. */
export function register() {
  if (process.env.NODE_ENV !== "production") return;
  if (!process.env.SESSION_SECRET) console.error("[config] SESSION_SECRET is missing: access codes and the inspector sign-in cannot work, and no orders can be placed.");
  if (!process.env.INSPECTOR_PASSCODE) console.error("[config] INSPECTOR_PASSCODE is missing: nobody can sign in as an inspector.");
}
