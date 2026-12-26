// The server for tools/party-match.cjs: the one for Node, and the game's own knockout, so that a Last Shopper Standing
// match can be brought to its end in a minute by the rule that would have ended it in ten.
export { serve } from '../src/server/node';
export { knockout } from '../src/sim/shopper';
