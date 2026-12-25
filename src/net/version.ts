// Which build of the match this is. The two ends of a connection have to be the same one: they make the same guesses, by
// the same rules, about the same store (table.ts). tools/net-version.mjs works it out from what is in src/sim and src/net,
// so a change to the picture or the menus alone does not turn anybody away.
declare const NET_VERSION: string;
export const VERSION = typeof NET_VERSION === 'undefined' ? 'dev' : NET_VERSION;
