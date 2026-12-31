// The show's host: turns match events into lines. Runs on the client so the simulation stays untouched.
// One voice throughout: a smooth, slightly weary gameshow host who knows the audience at home is now thirty-five
// and has a mortgage. He never talks over the store PA (the simulation's own `pa` lines always win), never says
// the same thing twice in a row, and leaves room to breathe.
// Every line has an id (host.<list>.<index>, host.cast.<name>, host.sponsor.<id>.<index>) and its slot values, so the
// voice director (vo/director.ts) can speak it with the recorded host; its caption then comes from the recording.
// Without the recordings (or with the announcer setting off) the line goes to onLine() as text, as before.
import type { Blow } from './replay';
import type { World } from '../sim/world';
import type { SimEvent, Shopper } from '../sim/state';
import { T } from '../sim/defs';
import { roomShort } from '../sim/floor';
import { SPONSORS } from './sponsors';
import { castLine } from './cast';
import { INTRO_TIME } from '../sim/modes';
import { voice } from './vo/director';
import type { Slots } from './vo/bank';

// {a} and {b} are contestant names. Lines with the local player in them live in their own lists ("You …"),
// so grammar never has to be patched at run time.
const L: Record<string, string[]> = {
  // ---------- opening ----------
  open: [
    'Tonight on Aisle Riot: sixteen kids, one toy store, zero adult supervision.',
    'Welcome back to Aisle Riot, the only show taped inside an insurance claim.',
    'From the Big Box, live to tape, it is Aisle Riot. Please hold your applause. Or do not.',
    'This is Aisle Riot. If you are watching this on a tape, be kind and rewind.',
    'Good evening. I am your host, and these are somebody else\'s children.',
    'It is Aisle Riot. Parents, you signed the form. We have the form.',
  ],
  // ---------- kids at home ----------
  disclaimer: [
    'Kids at home: do not try this in a real store. The real store has lawyers.',
    'Remember, ask a parent\'s permission before ramming anyone with a cart.',
    'Kids at home, these are trained professionals. They trained in the car on the way here.',
    'All contestants are wearing kneepads. Emotionally, they are on their own.',
    'Do not attempt at home. Your home does not have a gunk budget.',
    'No toys were harmed tonight. Several were opened without paying.',
    'A reminder that the foam is foam. The feelings are real.',
    'Viewers at home: your knees used to do this. They do not do this any more.',
    'Parents, the gunk washes out. That is what the gunk people told us.',
    'Aisle Riot is taped before a live studio audience who were promised pizza.',
    'Contestants were selected by postcard. Yes, an actual postcard. Ask your parents.',
    'If you have to be home when the street lights come on, you have about nine minutes.',
  ],
  // ---------- nostalgia asides for the quiet stretches ----------
  aside: [
    'When I started this show I had hair. And the kids had bedtimes.',
    'Somewhere a VCR is recording this over a wedding.',
    'You at home, on the good cushion. Yes, you. Your back is about to hurt for no reason.',
    'We will be right back after these messages. That is a joke. There is no escape.',
    'This portion of the show is closed-captioned for the kid whose brother has the remote.',
    'Fun fact: every one of these toys needs batteries. None of them come with batteries.',
    'I am told the theme song is stuck in your head. It was in mine for thirty years.',
    'If you can hear a modem, somebody in your house just ended your phone call.',
    'A quiet moment on the floor. Savour it. Nobody under twelve ever does.',
    'Remember being this fast? Me neither. I have seen the tapes, though.',
    'Our studio audience has been sitting on bleachers for four hours. Pray for them.',
    'Still here? Good. The mortgage will keep.',
    'These kids will never know the pain of a toy catalogue and a red marker.',
    'Somebody at home just said "I had that one". You did not. Your cousin had that one.',
    'The floor is polished daily by a man named Gary. Gary hates this show.',
  ],
  // ---------- brawling: others ----------
  haymaker: [
    '{a} lands the big one on {b}. That is going in the opening credits.',
    'Haymaker! {b} just saw the whole toy aisle at once.',
    '{a} with the three-piece combo. {b} ordered none of it.',
    'One, two, and a third one for the folks at home. {b} is seeing price tags.',
    'That is a foam-fisted classic from {a}. {b} will feel that in gym class.',
    '{a} finishes the combo. {b} finishes on the floor.',
    'And {b} takes the long one from {a}. Somebody check the kid\'s lunch money.',
    '{a} just settled something from the bus ride over.',
  ],
  // the foam bat and the mega noodle wear out
  breakBat: [
    "{a}'s foam bat has retired, effective immediately.",
    'That bat is done. Foam: not a load-bearing material.',
    "{a}'s bat snaps. The warranty covered thirty days or one contestant.",
    'The bat gives out before {a} does. Remarkable, really.',
    'Bat down. Please keep your receipt. Oh. Right.',
  ],
  breakNoodle: [
    "{a}'s noodle has gone limp. We have all been there.",
    'The mega noodle is now a regular noodle. {a} mourns.',
    'That noodle has thwapped its last. A moment of silence. Done.',
    "{a}'s noodle gives up. Twenty-two thwaps: the factory rating exactly.",
  ],
  me_break: [
    'Your {p} just fell apart. The box did say "ages 4 and up, briefly".',
    'That {p} is finished. Foam: not a load-bearing material.',
    'Your {p} has expired. The warranty went about a minute ago.',
    'And your {p} is gone. Back to fists, like our ancestors.',
  ],
  // a hard knockdown shakes the last box out of the victim's tote
  shake: [
    '{b} goes down and the tote coughs up a box. Finders keepers.',
    "There goes a box out of {b}'s tote. The floor giveth.",
    '{b} hits the deck and a box makes a break for it.',
    "A box has left {b}'s tote. It wanted a better life.",
    'Loose box! {b} was not finished with that.',
    '{b} drops a box. In this store that counts as a donation.',
  ],
  me_shake: [
    'You knocked a box loose from {b}. Nobody is looking. Everybody is looking.',
    '{b} dropped a box on the way down. Help yourself.',
    "That shook a box out of {b}'s tote. Consider it a tip.",
  ],
  you_shake: [
    'That shook a box out of your tote. It is on the floor. So are you.',
    'A box just left your tote. Get up before somebody adopts it.',
    'You dropped one. The vultures have noticed.',
  ],
  knockdown: [
    '{b} is down! Up in a second. They always are at that age.',
    '{b} hits the linoleum. It is cleaner down there than you would think.',
    'Down goes {b}. In my day we called that a Tuesday.',
    '{b} takes a seat. Not by choice.',
    'Floor inspection by {b}. Very thorough.',
    '{b} is horizontal. The audience loves a horizontal.',
    'And {b} is counting ceiling tiles.',
    '{a} puts {b} on the floor. No refunds on dignity.',
  ],
  guardBreak: [
    '{a} goes straight through {b}\'s guard. So much for the plan.',
    'Guard broken! {b} was braced for something smaller.',
    '{b} blocked. {a} did not care.',
    'That is the wind-up shove. You cannot brace your way out of that one, {b}.',
    '{a} knocks on the door and then removes the door.',
    '{b}\'s brace just filed for early retirement.',
  ],
  tackleHit: [
    'Flying tackle! {a} takes {b} off at the sneakers.',
    '{a} leaves the ground and {b} leaves the conversation.',
    'Textbook belly-flop from {a}. {b} is the pool.',
    '{a} with the dive. {b} with the regret.',
    'That is a full-body hello from {a}.',
    '{a} tackles {b}. At recess that is a note home.',
    'Airborne! {a} lands on {b}. Scores from the judges are in: ow.',
  ],
  tackleMiss: [
    '{a} dives. At nothing. Beautiful form.',
    'And {a} tackles the floor. The floor wins.',
    '{a} leaves the ground with total confidence and zero target.',
    'A swan dive into regret from {a}.',
    '{a} is face down. Take your time, champ.',
    'Missed tackle. {a} is checking the floor for witnesses. There are four hundred.',
    '{a} goes flying. Nobody was there. Nobody is ever there.',
    'That tackle from {a} will be on the blooper reel. We sell the blooper reel.',
  ],
  ramBig: [
    '{a} hits {b} with the whole cart. And the momentum. And the audacity.',
    'Full speed! {b} just became a hood ornament.',
    '{a} was doing school-zone speeds. A different school. A fast school.',
    'Somebody take {a}\'s licence away. {b} is airborne.',
    'That cart had a full head of steam and {b} had other plans.',
    '{b} did not look both ways. {a} did not slow down.',
    'Clean-up on aisle {b}.',
    '{a} delivers {b} to the next department. No charge.',
  ],
  ram: [
    '{a} rams {b}. Carts have the right of way. I just decided that.',
    '{b} takes a cart to the shins from {a}.',
    'Bumper carts! {a} gets a piece of {b}.',
    '{a} clips {b} with the trolley. Exchange insurance details, kids.',
    '{b} just got checked out early by {a}.',
    'A little love tap from {a}\'s cart. {b} disagrees about "little".',
    'Cart meets kid. Kid loses. That is {b} on the losing end.',
  ],
  slipGunk: [
    '{a} finds the gunk. The gunk finds {a} right back.',
    'Slipped in the gunk! {a} is doing the splits. First time for everything.',
    '{a} hits the green stuff and the legs go to different counties.',
    'That is a gunk slide from {a}. Eight point five from the audience.',
    '{a} is ice skating. There is no ice. That is the problem.',
    'Whoops. {a} versus gunk. Gunk is undefeated.',
    'And {a} goes down in the gunk. Mum is going to love that shirt.',
  ],
  slipMarbles: [
    '{a} steps on the marbles. Every cartoon warned us about this.',
    'Marbles! {a} is running in place like it is 1947.',
    '{a} has lost their marbles. Technically, found someone else\'s.',
    'Feet up, kid down. {a} meets the marbles.',
    '{a} takes the scenic route to the floor. Marbles.',
    'Marbles have been banned from this show twice. And yet: {a}, on the floor.',
    'The oldest trick in the toy box, and {a} bought it.',
  ],
  gunked: [
    '{b} has been gunked! That is a direct hit from {a}.',
    'Green and dripping: {b} wears the gunk tonight.',
    '{a} gunks {b}. It is tradition. It is also laundry.',
    '{b} takes a gunk balloon to the everything.',
    'Splat. {b} now qualifies as a wet floor.',
    '{b} is gunked, slowed and reconsidering the postcard.',
    'A faceful of gunk for {b}. It tastes like lime and consequences.',
  ],
  taunt: [
    '{a} stops to showboat. The audience eats it up.',
    '{a} is taunting. Bold move from someone that age with that haircut.',
    'A little dance from {a}. Kid has been practising in the mirror.',
    '{a} plays to the cameras. Camera three, stay on that.',
    'Showtime from {a}. The parents are mortified.',
    '{a} waves to the crowd. Hi, Grandma.',
  ],
  tauntPunished: [
    '{b} was mid-taunt. {a} was not impressed.',
    'Never showboat with your back turned, {b}. Lesson one.',
    '{b} stops dancing. {a} saw to that.',
    'And that is why we do not taunt, {b}.',
    '{a} interrupts {b}\'s big moment. Rude. Effective.',
  ],
  noodle: [
    '{a} goes to work on {b} with the noodle. Thwap, thwap, thwap.',
    'Death by a thousand noodles for {b}.',
    '{b} is getting noodled. There is no defence in the rulebook.',
  ],
  // ---------- knockouts: others ----------
  ko: [
    '{b} is out! {a} sends them to the gunk tank.',
    'Lights out for {b}. {a} takes the credit.',
    '{a} knocks out {b}. Cue the gunk.',
    '{b} loses their composure. All of it. Courtesy of {a}.',
    'That is a knockout! {b} gets the green shower from {a}.',
    '{b} is done. {a} did the paperwork.',
    '{a} retires {b}. Temporarily. We are not monsters.',
    'Gunk incoming for {b}. Thank {a} at the reunion show.',
  ],
  koCart: [
    '{b} is knocked out by a shopping cart. Put that on a T-shirt.',
    '{a} runs {b} right out of composure. Wheels win.',
    'Cart one, {b} nil. Gunk the kid.',
    '{b} gets run down by {a} and gunked for the trouble.',
  ],
  koSelf: [
    '{b} is out. No assist. Did it all alone.',
    '{b} has been knocked out by circumstances.',
    'Gunk for {b}, who has nobody to blame. We checked.',
  ],
  // ---------- stealing: others ----------
  cartSteal: [
    '{a} retags {b}\'s cart. That is {n} boxes changing hands.',
    'Grand theft trolley! {a} takes {b}\'s cart, {n} boxes and all.',
    '{b} looked away for two seconds. {a} needed two seconds.',
    '{a} now owns {b}\'s cart. Possession is nine-tenths of the show.',
    'New tag on that cart. {b} is having a formative experience.',
    '{a} helps themselves to {b}\'s entire cart. Sharing is caring. This is not sharing.',
    '{b}\'s cart has been repossessed by {a}.',
  ],
  snatch: [
    '{a} lifts a box straight out of {b}\'s cart. Five-finger discount.',
    'Yoink. {a} shops from {b}\'s basket.',
    '{a} is browsing {b}\'s cart like it is a clearance bin.',
    '{b} just lost a box to {a}. Check your pockets, everyone.',
  ],
  raid: [
    '{a} is raiding {b}\'s display bin. Finders keepers.',
    '{b} built a bin. {a} is treating it like a buffet.',
    '{a} makes a withdrawal from {b}\'s bin.',
  ],
  spill: [
    'Boxes everywhere! That cart just gave up its secrets.',
    'A spill on the floor. Gary is going to have words.',
    'There goes the load. Somebody hit a cart where it hurts.',
    'Everything must go. And it went. All over the aisle.',
    'That cart is empty and that floor is rich.',
  ],
  strike: [
    '{a} gets {n} with one cart. Somebody reset the pins.',
    '{n} down from a single run. {a} should be charging admission.',
    'Strike! {a} has turned this aisle into a bowling alley.',
    'That is {n} contestants on the floor and one cart with no regrets.',
  ],
  catch: [
    '{a} caught it! {b} has just armed the enemy.',
    'Out of the air by {a}. In gym class, {b} is out.',
    '{b} threw it. {a} is keeping it. That is how sharing works.',
  ],
  stand: [
    'The sign says try me. {a} is going to try it on somebody.',
    '{a} takes the display model. No box, no receipt, no hesitation.',
    'Those are for demonstration only. {a} is about to demonstrate.',
  ],
  broadside: [
    'T-boned! Two carts enter, one cart keeps its boxes.',
    'Cart on cart. Somebody is getting a call from the rental company.',
    'A broadside in the aisle. Nobody signals any more.',
    'That is a fender bender with no fenders.',
  ],
  haul: [
    '{a} is cleaning out the shelves. Somebody had Sugar Orbits this morning.',
    '{a} banks a big one. The scoreboard is paying attention.',
    'A big deposit from {a}. Christmas came early and unsupervised.',
    '{a} is shopping like the card is not theirs.',
  ],
  build: [
    '{a} puts up a wall. In this economy.',
    '{a} is building. No permit, no problem.',
    'Construction from {a}. Instructions unread, as is tradition.',
    '{a} assembles it in three seconds. It took your dad a weekend.',
  ],
  smash: [
    'And down it comes. That build lasted about as long as a New Year\'s resolution.',
    'Demolition! Somebody\'s architecture did not survive contact.',
    'That piece is in pieces. Some assembly required. Again.',
  ],
  ride: [
    '{a} takes the ride-on buggy. Twelve volts of pure menace.',
    '{a} is driving. {a} is ten. This is fine.',
    'Buggy on the floor! Give {a} room. Give {a} a lot of room.',
  ],
  slam: [
    '{a} came in to land, and {b} was the runway.',
    'From the ceiling, {a}! {b} never thought to look up.',
    '{b} has been landed on. By {a}. With a shopping cart. Indoors.',
    'That is not where {a} meant to park, but {b} is under it now.',
  ],
  trick: [
    '{a}, all the way round, and still holding the shopping.',
    'A full turn from {a}! Somebody\'s mother is putting down the phone.',
    '{a} just did that in a shopping cart. I cannot do that in a chair.',
  ],
  wipeout: [
    '{a} ran out of air before running out of trick.',
    'The trick was going so well for {a}. The floor had notes.',
    'And {a} arrives slightly before the cart does.',
  ],
  record: [
    '{m} metres! {a} has the longest jump of the show.',
    '{a} goes {m} metres. That is a new house record, and a broken house rule.',
    'Mark it down: {m} metres for {a}. The tape measure was from aisle nine.',
  ],
  flyer: [
    '{a} has filled a Frequent Flyer card. It is not valid on any airline.',
    'Four ramps for {a}. The card is full, and so is the first aid tent.',
  ],
  bigJump: [
    '{m} metres for {a}! That is the one to beat.',
    '{a} goes {m} metres and into the lead. The floor is fine. We checked on the floor first.',
    'The tape measure says {m}. The doctor says nothing, the doctor is looking away. {a} leads!',
    '{a}, {m} metres. We had to move a table.',
  ],
  bigStyle: [
    '{m} metres with the trimmings! The judges reward poor decisions, and {a} leads.',
    'Style points for {a}, who had none to begin with. {m} metres!',
  ],
  bigShort: [
    'Not far enough for {a}, but beautifully meant.',
    '{a} comes up short. The shopping cart has asked not to go again.',
  ],
  bop: [
    'A bop bag takes one for the show. Look at that smile. Nothing going on in there.',
    'You cannot hurt a bop bag\'s feelings. We have tried.',
  ],
  me_bigJump: [
    '{m} metres, and you lead the Big Jump! Try to look like you meant it.',
    '{m} metres! You are in front, and possibly in shock.',
    'That is {m} metres and the lead. Somebody tell your ankles.',
  ],
  me_bigShort: [
    '{m} metres. Respectable. Nobody ever won anything with respectable.',
    '{m} metres. Kick off on the ramp, not before it, and we will talk.',
  ],
  you_bigLost: [
    '{a} has gone past you with {m} metres. Rude, but measurable.',
  ],
  me_slam: [
    'You landed on {b}. In a cart. From above. We are so proud.',
    '{b} looked left, {b} looked right. {b} did not look up.',
    'Special delivery for {b}, straight down.',
  ],
  you_slam: [
    '{a} just parked on you. There is a fine for that, but not for them.',
    'Always look up, in a toy store. {a} was coming in to land.',
  ],
  me_trick: [
    'All the way round, and you stuck it! The judges are under twelve, and screaming.',
    'You did a trick in a shopping cart and landed it. Peak achieved.',
  ],
  me_wipeout: [
    'You needed a little more ramp, or a little less showing off.',
    'The cart landed. You landed. Not together, but you both landed.',
  ],
  me_record: [
    '{m} metres! That is the longest jump of the show, and it is yours.',
    'You just flew {m} metres in a shopping cart. The record is yours.',
  ],
  me_flyer: [
    'Four ramps! Your Frequent Flyer card is full. Boxes on the house.',
  ],
  jump: [
    'The cart is airborne! We did not approve that ramp.',
    'Air time! That cart has seen things now.',
    'A jump! The suspension budget is zero, for the record.',
  ],
  // ---------- the scoreboard ----------
  lead: [
    '{a} takes the lead with {n}. Smile at camera two.',
    'New leader: {a}, on {n} boxes.',
    'Top of the board, it is {a} with {n}.',
    '{a} moves into first on {n}. Do not get comfortable.',
    'The lead changes hands. {a}, {n} boxes, and a target on the back.',
    '{a} goes top with {n}. The prize package is watching.',
  ],
  restockAfter: [
    'Fresh boxes on the court. Try to act like you have been here before.',
    'The restock is down and so are the manners.',
    'Twelve new boxes. Sixteen kids. I did the maths, it is not friendly.',
  ],
  closeAfter: [
    'Lights off in {d}. If you can still hear me in there, run.',
    '{d} is closed. Please take your screaming to an open department.',
    'That is {d} done for the night. The floor gets smaller from here.',
  ],
  tenSeconds: [
    'Ten seconds! Whatever you are holding, hold it.',
    'Ten seconds on the clock. Somebody do something regrettable.',
    'Final ten. If it is in your hands it does not count. Bank it!',
  ],
  eliminated: [
    '{b} is eliminated in {p}. Lovely parting gifts are backstage.',
    'That is the night for {b}. {p} place and a faceful of gunk.',
    '{b} goes out in {p}. The home version of the game is in the lobby.',
    'So long, {b}. {p} is nothing to be ashamed of. That is what we tell them.',
    '{b} is out, {p} place. Gunk the kid and validate the parking.',
    'We say goodbye to {b} in {p}. A year\'s supply of nothing.',
  ],
  // ---------- the local player: things you did ----------
  me_haymaker: [
    'There it is! You land the big one on {b}.',
    'One, two, three. {b} did not enjoy any of them. Nicely done.',
    'A full combo on {b}. Somebody has siblings.',
    'You put the exclamation mark on {b}.',
    'That is the haymaker. {b} is seeing cartoon birds.',
  ],
  me_knockdown: [
    'You put {b} on the floor. Do not gloat. Actually, gloat.',
    '{b} goes down. You did that. Tell your friends.',
    'Down goes {b}. That is your work, and it is tidy.',
    '{b} is counting ceiling tiles, courtesy of you.',
  ],
  me_guardBreak: [
    'Right through {b}\'s guard. Patience pays.',
    'You broke the brace. {b} is out of ideas.',
    'The wind-up shove. {b} blocked the wrong thing.',
  ],
  me_tackleHit: [
    'What a tackle! You and {b} are closer now.',
    'You leave the ground and take {b} with you.',
    'Flying tackle on {b}. Your gym teacher would weep.',
    'Got them. {b} never saw the airline.',
  ],
  me_tackleMiss: [
    'You tackled nobody. Stay down a second. Think about it.',
    'A beautiful dive. Into nothing. We have it on tape.',
    'The floor says hello. It has missed you.',
    'Bold. Wrong, but bold.',
    'That one is going on the blooper reel. You get nothing from the blooper reel.',
  ],
  me_strike: [
    'Strike! {n} of them, one cart, and you did not even slow down.',
    'You just bowled {n} contestants. Have a prize box. Please stop.',
    '{n} down in one run! Put that on your permanent record.',
  ],
  me_catch: [
    'You caught it! Now, {b}, about that ball.',
    'Right out of the air. {b} looks worried, and should.',
    'Caught clean. You own that dodgeball now. Those are the rules.',
  ],
  you_catch: [
    '{a} caught your throw. That is your ball, and it is coming back.',
    'You threw it, {a} kept it. Duck.',
  ],
  you_bowl: [
    'You were not even in that fight. {a} threw somebody at you.',
    'Hit by a contestant. A whole one. Courtesy of {a}.',
    'Wrong place, wrong time, right in the path of {a}\'s handiwork.',
  ],
  me_ramBig: [
    'Full speed into {b}! You are a menace and we love it.',
    'You just mailed {b} to another department.',
    'That is a cart and a half. {b} felt all of it.',
    '{b} is airborne. Your cart is unapologetic.',
  ],
  me_ram: [
    'You clip {b} with the cart. Carts have the right of way.',
    'A little bumper cart action on {b}.',
    'Cart to the shins. {b} will remember you.',
  ],
  me_gunkHit: [
    'Direct hit! {b} is wearing your gunk.',
    'You gunked {b}. It is the highest honour we have.',
    'Splat. {b} is green now. Good arm.',
  ],
  me_trap: [
    '{b} found your trap. Go on, enjoy it.',
    'Your handiwork puts {b} on the floor. Sneaky.',
    'You left that there on purpose. {b} knows it, too.',
  ],
  me_tauntPunish: [
    '{b} was mid-taunt. You fixed that.',
    'You interrupt {b}\'s big moment. Rude. Effective.',
    'That is what {b} gets for dancing.',
  ],
  me_taunt: [
    'A little something for the cameras. The audience approves.',
    'You are showboating. I respect it. Watch your back.',
    'Playing to the crowd. This is why we booked you.',
    'Lovely. Now look behind you.',
  ],
  me_ko: [
    'You knocked out {b}! Gunk for them, glory for you.',
    '{b} is out and that is all you. The crowd is on its feet.',
    'Knockout! {b} goes to the gunk tank with your compliments.',
    'You sent {b} to the showers. Green showers.',
    'That is a KO on {b}. Your parents are pretending not to be proud.',
  ],
  me_cartJack: [
    'Knocked {b} off and kept the cart. {n} boxes, one second, no remorse.',
    'You took the driver out and the cart with it. {n} boxes!',
    '{b} is on the floor and {b}\'s cart is leaving with you.',
    'That is not how you ask to borrow a cart. {n} boxes all the same!',
  ],
  me_cartBack: [
    'You got your cart back! {b} was only looking after it.',
    'Order is restored. The cart is yours again, {n} boxes and all.',
    'You want something done, you chase it across a toy store. Cart recovered!',
  ],
  cartJack: [
    '{b} is off, {a} is on, and {n} boxes just changed families.',
    '{a} did not even wait for {b} to land. That cart is gone.',
    'Finders keepers! {a} rolls off with {b}\'s cart.',
  ],
  cartBack: [
    '{a} has taken the cart back from {b}. There is some justice in this store.',
    '{a} chased {b} down and got the lot back.',
  ],
  me_cartSteal: [
    'You retagged {b}\'s cart. {n} boxes, new management.',
    'That cart is yours now. {b} will find out shortly.',
    'Grand theft trolley. {n} boxes richer and not a shred of guilt.',
    'New tag, who is this? You took {b}\'s whole cart.',
  ],
  me_snatch: [
    'A box out of {b}\'s cart and into your life. Smooth.',
    'Five-finger discount on {b}. Nobody saw. Everybody saw.',
    'You shop where you like. Today that is {b}\'s cart.',
  ],
  me_lead: [
    'You are in first with {n}. Everyone in this building knows it.',
    'Top of the board! {n} boxes. Now comes the hard part: keeping them.',
    'You lead with {n}. Smile, you are on camera two.',
    'First place is yours on {n}. So is the target.',
  ],
  me_haul: [
    'That is a big haul. The scoreboard noticed.',
    'Banked. Your cart is starting to look like a holiday.',
    'A serious deposit. Guard it like the last slice.',
  ],
  // ---------- the local player: things done to you ----------
  you_haymaker: [
    '{a} lands the big one on you. Walk it off.',
    'You took all three. Maybe block one next time.',
    'That was {a}\'s haymaker. It is foam. It did not look like foam.',
    'You just wore a combo from {a}.',
  ],
  you_knockdown: [
    'You are down! Up you get. The floor is not a prize.',
    'That is you on the linoleum. {a} sends regards.',
    'Flat on your back. Nice view of the rocket, though.',
    'Down you go. It builds character, allegedly.',
    'Take a second. Not a long one.',
  ],
  you_guardBreak: [
    '{a} went straight through your brace. Dodge the big wind-up.',
    'Guard broken. {a} telegraphed that one, for what it is worth.',
    'Your brace is gone and {a} is still standing there.',
  ],
  you_tackle: [
    '{a} just tackled you. There will be a note home.',
    'That was {a}, in the air, with intent.',
    'You have been tackled. {a} is very pleased.',
  ],
  you_ramBig: [
    '{a} hit you with everything on four wheels.',
    'That was a cart, at speed, with {a} attached. You okay? You are okay.',
    'You did not look both ways. {a} did not slow down.',
    'You have been run over by a ten-year-old. Welcome to the show.',
  ],
  you_ram: [
    '{a}\'s cart finds your shins.',
    'Bumped by {a}. Exchange insurance details.',
    'A cart to the hip from {a}. Rude.',
  ],
  you_slipGunk: [
    'You found the gunk. With your whole body.',
    'That is gunk. You are meant to go around the gunk.',
    'Slipped! The green stuff is not your friend.',
    'Down in the gunk. Your shoes will never be the same.',
  ],
  you_slipMarbles: [
    'Marbles. You stepped on marbles. Classic.',
    'Somebody left marbles there for you. Thoughtful.',
    'Feet out from under you. That will be the marbles.',
    'You have seen this in cartoons. Now you have lived it.',
  ],
  you_gunked: [
    'You have been gunked! It comes out of clothes. Probably.',
    'A faceful of gunk from {a}. Wipe and carry on.',
    'That is gunk in your eyes. {a} says you are welcome.',
    'Gunked and slowed. Keep moving, it wears off.',
  ],
  you_tauntPunished: [
    'You were dancing. {a} was not. Lesson learned.',
    'Caught showboating. {a} thanks you for standing still.',
    'And that is why we look around before we taunt.',
  ],
  you_ko: [
    'You are out! Stand by for gunk.',
    'Knocked out by {a}. Deep breath. Here comes the green.',
    'That is a KO, and the gunk is on its way. Close your mouth.',
    'Composure: zero. Dignity: also zero. Gunk: all of it.',
    'Out cold, courtesy of {a}. See you in a moment.',
  ],
  you_koSelf: [
    'You are out, and nobody even helped.',
    'Knocked out by the building itself. Stand by for gunk.',
  ],
  you_back: [
    'Welcome back. We told the audience you were in the bathroom.',
    'And you are back on the floor. The gunk suits you.',
    'Back in the game. Your tote did not make the trip.',
    'You are back. Pretend that did not happen. We will not.',
  ],
  you_cartStolen: [
    '{a} just retagged your cart. All {n} boxes. Go get it.',
    'Your cart has a new owner and their name is {a}.',
    'That was your cart. {a} thanks you for filling it.',
    'Cart stolen! {a} is rolling away with your {n} boxes.',
  ],
  you_snatched: [
    '{a} is shopping out of your cart. Do something.',
    'A box just left your cart with {a}.',
    'Check your basket. {a} just did.',
  ],
  you_raided: [
    '{a} has a hand in your display bin.',
    'Your bin is being raided by {a}. Bins do not lock.',
  ],
  // ---------- show segments ----------
  me_gold: [
    'You have the golden box. Everybody can see that you have the golden box.',
    'It is yours. For now. Please run.',
    'You are holding the most expensive target in the building.',
    'Both hands full and fifteen friends on the way. Lovely.',
  ],
  you_goldLost: [
    'And {a} has separated you from the merchandise.',
    'The golden box is loose, and so are your knees.',
    '{a} says thank you for minding it.',
  ],
  gold: [
    '{a} has the golden box and the look of somebody who has not thought past this point.',
    'The golden box belongs to {a}. This is a very temporary sentence.',
    '{a} picks it up. Somewhere an insurance adjuster puts down a sandwich.',
  ],
  goldLoose: [
    '{b} is down and the golden box is on the floor. Shop responsibly.',
    'Loose box! {a} did that. {a} may want to pick it up.',
    'It is anybody\'s again. {b} is mostly the floor\'s.',
  ],
  you_wanted: [
    'That is your name on the bounty. Smile. Then run.',
    'You are the front-runner, and there is a price on you. These facts are related.',
    'Everyone in the store has just been given a reason to dislike you.',
  ],
  me_bounty: [
    'You put {b} on the floor and got paid for it. What a country.',
    'Cash for bruises. You have invoiced {b} in full.',
    'That is one prize box to you, courtesy of {b}\'s spine.',
  ],
  you_bounty: [
    '{a} just collected on you. Get up, there is more where that came from.',
    'You have been cashed in by {a}.',
    'That one cost you a prize box and some dignity. {a} kept both.',
  ],
  bounty: [
    '{a} collects on {b}. The economy is working.',
    '{b} goes down, {a} goes up. That is how the market works, kids.',
    'And {a} cashes {b} like a birthday cheque.',
  ],
  me_glow: [
    'You are carrying {n} and glowing like a petrol station. They can see you.',
    '{n} glow boxes on you. Subtle. Very subtle.',
  ],
  you_glowLost: [
    'And there go the glow boxes. Every one of them. In every direction.',
    'You have redecorated the floor. It is very pretty.',
  ],
  glowSpill: [
    '{b} just dropped {n} glow boxes in the dark. That is a sentence I have never said before.',
    'Somebody has knocked {n} loose from {b}. I would tell you who if I could see.',
    'Glow boxes everywhere. {b} is somewhere underneath the pretty lights.',
  ],
  you_dumped: [
    'That was the entire tank. You are now mostly gunk.',
    'Four hundred litres of gunk, and all of it had your name on it.',
    'The leader gets the gunk. You were the leader. I do not make the rules. I do enjoy them.',
  ],
  dumped: [
    'Direct hit! {b} has been gunked in front of a national audience.',
    'The whole tank, straight down. {b} will find some of that in 2004.',
    '{b} was winning. {b} is now marinating.',
  ],
  // ---------- a season: how each episode opens (ep_), and what is odd about it (tw_) ----------
  ep_pilot: [
    'A new season. Sixteen kids, and no enemies yet. Give it a minute.',
    'Episode one. They have only just met. Look how polite they are.',
  ],
  ep_clearance: [
    'It is Clearance Night! A red tag counts as two. So does a bruise.',
    'Welcome to Clearance Night. Red tags double, manners half off.',
  ],
  ep_dark: [
    'The Lights Out Special. Somebody forgot the electric bill. Me.',
    'The Lights Out Special. If you cannot see it, neither can they.',
  ],
  ep_stunts: [
    'Stunt Night! Four big ramps, and one very quiet insurance man.',
    'It is Stunt Night. The ramps are up, and I am behind the glass.',
  ],
  ep_rush: [
    'The Holiday Rush! Four deliveries, one court, and no good will.',
    'The Holiday Rush. A wonderful time to hit somebody with a cart.',
  ],
  ep_grudge: [
    'The Grudge Match. There is a price on a head. It is a fair price.',
    'Grudge Match tonight. You know who you are. So do they.',
  ],
  ep_works: [
    'We are Under Construction. Everybody gets a kit. No hard hats.',
    'Pardon our dust. The children have been given building supplies.',
  ],
  ep_finale: [
    'This is the finale. Win tonight, and you win the whole season.',
    'Seven episodes, and a lot of gunk. Welcome to the finale.',
  ],
  ep_golden: [
    'It is the Golden Hour. Nobody has ever carried one in peace.',
    'The Golden Hour. It is heavy, it is shiny, it will hurt somebody.',
  ],
  ep_gunk: [
    'It is Gunk Night! The tank is full, and I have brought a coat.',
    'Gunk Night. Look up. Then look at your shoes, and say goodbye.',
  ],
  ep_samples: [
    'Free Sample Day! Everybody is armed. That was somebody\'s idea.',
    'Free Sample Day. One each, they were told. Count them later.',
  ],
  ep_shift: [
    'The Night Shift. We closed at nine. Nobody told the children.',
    'It is the Night Shift. The lights are half off. So is security.',
  ],
  tw_pilot: [
    'First-night nerves out there. Nobody has hit anybody they know yet.',
    'Remember that face, whoever it was. There are seven more nights of it.',
  ],
  tw_clearance: [
    'Look for the red tags. There are twenty, and fifteen other people just heard me say that.',
    'A red tag counts as two. The math has been explained to them. It did not take.',
  ],
  tw_dark: [
    'For anybody adjusting the picture at home: do not. It really is this dark.',
    'You can hear them, can you not? Little sneakers. Everywhere.',
  ],
  tw_stunts: [
    'Each ramp pays you once. After that, you\'re only doing it because you like it.',
    'Four ramps, four payouts, and one ambulance, with the engine running.',
  ],
  tw_rush: [
    'There is another delivery coming. There is always another. That is the holidays.',
    'Everything lands in the Demo Court tonight. So will most of them.',
  ],
  tw_grudge: [
    'There is a price on one head now, and on yours a little later. We do plan these things.',
    'If somebody is paid to hit you tonight, try to take it as a compliment.',
  ],
  tw_works: [
    'They have sixteen building kits. Soon this will be a maze with a toy store in it.',
    'That room is boarded up. I was not told why. I did ask.',
  ],
  tw_finale: [
    'All five segments tonight, with the golden box last. Pace yourselves. Nobody will.',
    'The top eight walked in with boxes already. That is the prize for not being fair.',
  ],
  tw_golden: [
    'That is another golden box. We only have the one. Do not tell them.',
    'It is golden boxes all night. We asked for variety. The budget said gold paint.',
  ],
  tw_gunk: [
    'There is plenty in the tank tonight. I looked. I should not have looked.',
    'One cord, one tank, and whoever is winning stands under it. That is democracy.',
  ],
  tw_samples: [
    'Everybody is armed, and we have only just opened. I give the peace nine seconds.',
    'The samples are free. What they are doing with them is not.',
  ],
  tw_shift: [
    'Half the lights, twice the trouble. The night manager is hiding in the office.',
    'If you hear a vacuum cleaner, that is Gary. He does not know that we are here.',
  ],
  // whoever has it in for the player, before the horn; and once the player has put them on the floor, what that is worth
  riv_jules: ['There is Jules, smiling. Jules was not smiling the last time.'],
  riv_ren: ['Ren is perfectly still, and looking at one person. You.'],
  riv_mika: ['Mika has a plan for tonight. You are on every page of it.'],
  riv_odette: ['Odette has a list. Tonight it is one name long. Yours.'],
  riv_bram: ['That is Bram, backing up for a run at you. Already.'],
  riv_sunny: ['Sunny got up at five this morning to be cross with you.'],
  riv_dex: ['Dex has watched the tape of last time. Twice. Good luck.'],
  riv_pilar: ['Pilar has been asking what you are worth. Not to buy.'],
  riv_koji: ['Koji has put up three initials. They are yours.'],
  riv_wren: ['You will not see Wren tonight. I thought you should know.'],
  riv_tavi: ['Tavi has rezoned the store. There is no room in it for you.'],
  riv_lux: ['Lux has a flashlight, and has been looking for you.'],
  riv_nell: ['Nell wrote you a letter. It says, see you tonight.'],
  riv_gus: ['Gus has four lawns to mow this week. And then there is you.'],
  riv_faye: ['Faye keeps everything mint. You\'re going to be an exception.'],
  flr_jules: ['Jules is down! Finish above Jules tonight, and that red headband is yours.'],
  flr_ren: ['You floored Ren! Finish ahead tonight, and the propeller beanie comes home with you.'],
  flr_mika: ['Mika did not plan for that. Stay ahead tonight, and the dinosaur hood is yours.'],
  flr_odette: ['Odette is down, and livid. Finish above Odette, and you take the cat ears.'],
  flr_bram: ['Down goes Bram! Stay in front to the end, and the party hat changes heads.'],
  flr_sunny: ['Sunny, meet floor. Finish higher than Sunny, and you win one swim cap.'],
  flr_dex: ['Dex is down! Finish above Dex, and the wizard hat is yours. Magic not included.'],
  flr_pilar: ['That is Pilar on the floor. Finish above Pilar, and you walk out in a frog hat.'],
  flr_koji: ['Koji goes down, no extra lives! Stay ahead, and the bobble hat is yours.'],
  flr_wren: ['You found Wren! And floored Wren. Finish above, and the space helmet is yours.'],
  flr_tavi: ['Tavi has been evicted! Stay ahead tonight, and you keep the pirate hat.'],
  flr_lux: ['Lux is out like a light! Finish above Lux, and you will be wearing the crown.'],
  flr_nell: ['Nell is down. Special delivery. Finish ahead tonight, and you win the chef\'s hat.'],
  flr_gus: ['Gus is on the lawn! Stay ahead to the end, and the robot head is yours.'],
  flr_faye: ['Faye is not so mint any more. Finish above Faye, and the unicorn horn is yours.'],
  // what each of them does that nobody else does (sim/temper.ts)
  mv_orders: [
    'Last orders! Jules is after whoever has the most in their cart. Check if that is you.',
    'One minute left, and Jules has finished browsing. That is somebody else\'s cart.',
  ],
  mv_freeze: [
    'Ren has stopped dead. Do not swing at that. Everybody always swings at that.',
    'Ren is a statue. A statue with a very good left.',
  ],
  mv_pen: [
    'Mika has built a wall around the cart, and is guarding the gate. The permit is laminated.',
    'That is Mika\'s pen, with the cart in it. Please knock. With another cart.',
  ],
  mv_list: [
    'Odette knows who did it, and is on the way over. There is no point in running.',
    'There goes Odette, across the whole store, for one person. Everybody else may relax.',
  ],
  mv_send: [
    'Bram is backing up. That is not parking. Somebody should move.',
    'Here comes Bram, with half a store of run-up, and no brakes.',
  ],
  mv_first: [
    'Sunny is first in line again, and taking a bow about it.',
    'First to every party, that is Sunny. One day the bow is going to cost Sunny.',
  ],
  mv_rewind: [
    'Somebody took something from Dex. And here comes Dex, to rewind it.',
    'Dex is going straight back for it. Be kind, and get out of the way.',
  ],
  mv_trade: [
    'Pilar has left one cart, and taken a fuller one. That is called commerce.',
    'Pilar just traded up. The other party has not been told.',
  ],
  mv_initials: [
    'Koji, at a distance, with a blaster. Three in a row is a high score.',
    'That is Koji, going for three in a row. Get close, or get behind something.',
  ],
  mv_behind: [
    'Has anybody seen Wren? No? That is how it starts.',
    'Wren is behind somebody. I would say who, but it would spoil it.',
  ],
  mv_toll: [
    'Tavi has closed a doorway, and is charging for it. The paperwork is in order.',
    'There is a wall in that doorway, and Tavi is beside it. Exact change only.',
  ],
  mv_torch: [
    'The lights are out, and Lux is wide awake. So that is what the naps were for.',
    'This is Lux\'s time of night. Mind your bins.',
  ],
  mv_return: [
    'Return to sender! Nell has something for whoever did that. It is coming by air.',
    'Somebody hit Nell. Nell is writing back.',
  ],
  mv_mow: [
    'Gus is mowing the lawn. Up the aisle, and down the aisle, until there is no aisle.',
    'There goes Gus, in straight lines. There will be nothing left on those shelves but dust.',
  ],
  mv_mint: [
    'Faye has ten boxes, and will not leave their side. Do not touch. Do not breathe.',
    'Faye is guarding the collection. You may look. From over there.',
  ],
  // how the player came into tonight
  me_tblTop: [
    'You came in tonight at the top of the table. Fifteen people have read that table.',
    'Season leader. That is you. Try to look as though you expected it.',
    'You lead the season. It is lovely up there, and people throw things.',
  ],
  me_tblMid: [
    'You are in the middle of the season table. Very comfortable. Very easy to forget.',
    'There is nothing wrong with the middle of the table. Nobody ever made a poster of it.',
    'A good night here, and you are among the leaders. A bad one, and you are furniture.',
  ],
  me_tblLow: [
    'About the season table. I would not look at it just now. You look busy.',
    'You are near the bottom of the table. The good news is, nobody is watching you.',
    'The table says that you\'re out of it. The finale says that the table can be wrong.',
  ],
  tblLead: [
    'The season leader tonight is {a}. You can tell by the walk.',
    'Somebody has to catch {a}. Look at the table. Somebody really has to.',
  ],
  me_head: [
    'You walked in with a head start. You earned that. I am told that you earned that.',
    'Those are bonus boxes. Seven episodes of hard work, or something like it.',
  ],
  me_noHead: ['No head start for you tonight. You will have to do this the old way. Stealing.'],
  // on the steps, at the end
  me_champion: [
    'You are the champion of Aisle Riot! A whole season, and nobody stopped you. They did try.',
    'That is the season, and it is yours! Somebody get that child a cape.',
    'Season champion! That goes on your permanent record, next to everything else.',
  ],
  champion: [
    'That is the season. And the champion of Aisle Riot is {a}!',
    'A whole season, and one name on the cup. It is {a}!',
  ],
  me_settled: [
    'And that is settled. The hat is yours. Wear it where they can see it.',
    'Somebody owed you, and now you have their hat. Paid in full.',
    'That was personal. And now, it is headwear.',
  ],
  you_paper: [
    'Last place gets a paper crown. It says, try again. The crown, I mean. And me.',
    'Somebody has to come last, and somebody gets a paper crown for it. Somebody is you.',
  ],
  // hats: a rival's on the player, the paper crown on the player, and on a rival
  me_hat: [
    'That is not your hat. Everybody knows whose hat that is. They know best of all.',
    'A bold choice, that hat, in front of whoever used to own it.',
  ],
  me_paper: [
    'You\'re wearing the paper crown. It is an honor just to be a warning.',
    'Nice crown. Very recyclable.',
  ],
  paper: [
    'The paper crown over there was not a choice. Somebody lost a hat.',
    'There is somebody here in a paper crown. Be nice. Or take that as well.',
  ],
  // ---------- grudges ----------
  me_grudge: [
    '{b} has had enough fun at your expense. I am just saying they are right over there.',
    'You and {b} have some history now. The audience loves history.',
    'I believe you owe {b} something. It is not a card.',
  ],
  you_grudge: [
    '{a} is not going to forget that. {a} is looking right at you.',
    'You may have made an enemy. {a} is not writing you a letter.',
    'That is a grudge. {a} has one, and it has your name on it.',
  ],
  grudge: [
    '{a} has a grudge against {b}, and nothing else on tonight.',
    'There is bad blood between {a} and {b}. Well. Bad juice.',
    '{a} is done shopping and has started looking for {b}.',
  ],
  me_payback: [
    'And that is payback. {b} had it coming since about aisle three.',
    'You and {b} are even. That is what the noise was.',
    'Account settled. {b} has been given a receipt.',
  ],
  you_payback: [
    '{a} remembered. {a} remembers everything.',
    'You are even with {a} now. It did not feel even, did it?',
  ],
  payback: [
    '{a} finally gets {b} back. Television therapy.',
    'That one was personal. {a} has been saving it for {b}.',
    '{b} forgot. {a} did not.',
  ],
  you_leadLost: [
    '{a} takes first off you with {n}. Go and take it back.',
    'You have been passed. {a} leads on {n}.',
    'There goes the lead. {a} has it now, on {n}.',
  ],
  you_eliminated: [
    'That is your night. {p} place. The gunk is complimentary.',
    'Eliminated in {p}. Lovely parting gifts are backstage.',
    'You go out in {p}. You can watch the rest from here.',
  ],
};

interface Offer { text: string; pri: number; until: number; key?: string; id?: string; slots?: Slots }

const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth'];
const CART_CAUSES = new Set(['slam', 'cart', 'impact', 'ram', 'ride', 'ride-on', 'crash']);
const showTime = (text: string) => Math.min(6.5, Math.max(2.4, 1.6 + text.length * 0.055)); // mirrors the caption strip
// the cold open's title line waits this long into the intro for a recorded voice still downloading (a 6.4 s line still
// ends before the horn at 10.5 s)
const OPEN_WAIT = 3.0;

/** What the host knows about tonight when it is an episode of a season. */
export interface Tonight {
  episode: string; // season.ts
  rival: number; // whoever has it in for the player, if their hat is still to be won; or -1
  place: number; leader: number; // in the table: the player's, and whoever is first (0 and -1: there is no table yet)
  finale: boolean; start: number; // and the boxes that the player starts with
  hat: 'won' | 'paper' | ''; paper: boolean; // what the player has on that is not theirs, and whether a rival is in a paper crown
}
/** Something to be said on the steps: at once, or when the player is in the picture. */
interface Bow { key: string; a?: string; you: boolean }

export class Commentary {
  // main.ts routes this to the caption strip (kind: host | closure | alert | tutorial | color). Lines the voice
  // director speaks don't come through here: it captions them itself.
  onLine: (text: string, kind: string) => void = () => {};
  /** Total authored lines, for the curious. */
  static get lineCount() { let n = 0; for (const k in L) n += L[k].length; for (const s of SPONSORS) n += s.read.length; return n; }

  private now = 0; // seconds of live match time seen by frame()
  private jumpLed = -1; // the Big Jump: who was in front before this one
  private shook = -1; private shookAt = -9; // whose tote just lost a box to a knockdown
  private free = 0; // the caption strip is ours again at this time
  private last = -99; // when we last spoke
  private pend: Offer | null = null;
  private bags = new Map<string, number[]>();
  private lastKey = '';
  private me = -1;
  private leader = -1; private leadT = 0; private leadCheck = 0;
  private opened = false; private introN = 0; private introT = 0;
  private idleAt = 0; private fillBag: { text: string; id: string }[] = [];
  private quiet = false;
  private tonight: Tonight | null = null;
  private foe = -1; // who the camera finds before the horn
  /** what he means to say tonight, in match time: when nobody has just spoken, or (now) before anything else */
  private agenda: { from: number; to: number; key: string; i?: number; a?: string; now?: boolean }[] = [];
  private moved = new Set<string>(); private floored = false; private bows: Bow[] = [];

  reset(w: World, me: number) {
    this.now = 0; this.free = 0; this.last = -99; this.pend = null; this.me = me;
    this.leader = -1; this.leadT = 0; this.leadCheck = 0; this.opened = false; this.introN = 0; this.introT = 0;
    this.idleAt = 24 + Math.random() * 8; this.lastKey = '';
    this.quiet = w.mode === 'practice'; // the practice coach has the floor to themselves
    this.tonight = null; this.agenda = []; this.moved.clear(); this.floored = false; this.bows = [];
    this.foe = me >= 0 ? w.opts.grudges?.find(g => g.keep && g.b === me)?.a ?? -1 : -1;
    voice.matchStart(w, me);
  }
  /** It is an episode of a season: said right after reset, also when it goes on from the middle. */
  season(t: Tonight, w: World) {
    this.tonight = t; const tw = 'tw_' + t.episode, add = (from: number, to: number, key: string, a?: string, i?: number) => { if (from >= w.time) this.agenda.push({ from, to, key, i, a }); };
    const first = t.episode === 'golden' ? 1 : 0; // (what is said early on would not be true later, and the other way about: "another golden box")
    add(12, 90, tw, undefined, first);
    if (t.finale) add(45, 240, t.start > 0 ? 'me_head' : 'me_noHead');
    else if (t.place === 1) add(45, 240, 'me_tblTop'); else if (t.place > 11) add(45, 240, 'me_tblLow');
    else if (t.place > 4 && t.place < 11) add(45, 240, 'me_tblMid'); else if (t.place > 0 && t.leader >= 0) add(45, 240, 'tblLead', w.shoppers[t.leader].name);
    if (t.hat || t.paper) add(110, 400, t.hat === 'won' ? 'me_hat' : t.hat ? 'me_paper' : 'paper');
    add(170, 500, tw, undefined, 1 - first);
  }
  /** What there is to say once the winner has been called. champion: whoever has won the season just now, or -1 */
  signOff(champion: number, name: string, settled: boolean, paper: boolean) {
    this.bows = []; if (champion >= 0) this.bows.push(champion === this.me ? { key: 'me_champion', you: false } : { key: 'champion', a: name, you: false });
    if (settled) this.bows.push({ key: 'me_settled', you: true }); else if (paper) this.bows.push({ key: 'you_paper', you: true });
  }
  /** The next of that, once nobody else is speaking. you: the player is in the picture. Returns how long to wait for it, in
   *  seconds: as long as it takes, or a moment more while the PA has not finished with the winner. */
  bow(you: boolean): number {
    const i = this.bows.findIndex(b => you || !b.you); if (i < 0) return 0; if (voice.busy()) return 0.1;
    const b = this.bows.splice(i, 1)[0], k = this.pickI(b.key); if (k < 0) return 0;
    return this.emit(L[b.key][k].replace(/\{a\}/g, b.a ?? ''), `host.${b.key}.${k}`, { a: b.a }, 3);
  }

  // ---------- line picking ----------
  /** index of the next line of a list (a shuffled bag: every line once before any repeats), -1 if none */
  private pickI(key: string): number {
    const list = L[key];
    if (!list || !list.length) return -1;
    let bag = this.bags.get(key);
    if (!bag || !bag.length) {
      bag = list.map((_, i) => i);
      for (let i = bag.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const t = bag[i]; bag[i] = bag[j]; bag[j] = t; }
      this.bags.set(key, bag);
    }
    return bag.pop()!;
  }
  private say(key: string, pri: number, v: { a?: string; b?: string; n?: number | string; m?: string; p?: string; d?: string } = {}, ttl = 3.5) {
    if (this.quiet) return;
    if (this.pend && this.pend.until > this.now && this.pend.pri > pri) return;
    if (key === this.lastKey && pri < 3 && this.now - this.last < 14) return; // not the same gag twice running
    const i = this.pickI(key);
    if (i < 0) return;
    // spoken play-by-play is only worth saying while it is fresh: a reaction (not a set piece, not the after-PA
    // lines or the standings) that cannot start within about 1.5 s of its event is dropped
    if (pri < 3 && ttl <= 4 && voice.on()) ttl = Math.min(ttl, 1.5);
    const slots: Slots = { a: v.a ?? 'somebody', b: v.b ?? 'somebody', n: v.n, count: v.n, m: v.m, p: v.p, d: v.d };
    const text = L[key][i].replace(/\{a\}/g, String(slots.a)).replace(/\{b\}/g, String(slots.b)).replace(/\{n\}/g, String(v.n ?? '')).replace(/\{m\}/g, v.m ?? '').replace(/\{p\}/g, v.p ?? '').replace(/\{d\}/g, v.d ?? '');
    this.pend = { text, pri, until: this.now + ttl, key, id: `host.${key}.${i}`, slots };
  }
  private raw(text: string, pri: number, ttl = 4) {
    if (this.quiet || !text) return;
    if (this.pend && this.pend.until > this.now && this.pend.pri > pri) return;
    this.pend = { text, pri, until: this.now + ttl };
  }
  private chance(p: number) { return Math.random() < p; }

  // ---------- events ----------
  event(ev: SimEvent, w: World, me: number) {
    this.me = me;
    if (ev.type === 'pa') {
      // the store PA owns the strip: stay silent until its line has had its full time, and drop small talk
      this.free = Math.max(this.free, this.now + showTime(ev.s ?? '') + 0.9);
      if (this.pend && this.pend.pri < 3) this.pend = null;
      return;
    }
    if (this.quiet || w.ms.phase !== 'play') return;
    const S = w.shoppers, a = ev.a ?? -1, b = ev.b ?? -1;
    const A: Shopper | undefined = a >= 0 ? S[a] : undefined, B: Shopper | undefined = b >= 0 ? S[b] : undefined;
    const mine = a === me && me >= 0, onMe = b === me && me >= 0;
    // the rival is on the floor, and it was the player: half of what it takes to win their hat
    const R = this.tonight?.rival ?? -1;
    if (R >= 0 && !this.floored && (ev.type === 'ko' ? mine && b === R : ev.type === 'knockdown' && onMe && a === R)) { this.floored = true; this.agenda.unshift({ from: 0, to: w.time + 14, key: 'flr_' + S[R].name.toLowerCase(), now: true }); return; }
    const na = A ? A.name : '', nb = B ? B.name : '';
    switch (ev.type) {
      case 'jabHit':
        if ((ev.n ?? 1) < 3 || !A || !B) break;
        if (mine) this.say('me_haymaker', 2, { b: nb }); else if (onMe) this.say('you_haymaker', 2, { a: na });
        else if (this.chance(0.35)) this.say('haymaker', 1, { a: na, b: nb });
        break;
      case 'dropItem': if (ev.x !== undefined) { this.shook = a; this.shookAt = this.now; } break; // only knockdown spills carry a position
      case 'gadgetBreak': {
        if (!A) break;
        const noodle = ev.k === 'noodle';
        if (mine) this.say('me_break', 2, { p: noodle ? 'noodle' : 'bat' }); else if (this.chance(0.6)) this.say(noodle ? 'breakNoodle' : 'breakBat', 2, { a: na });
        break;
      }
      case 'noodleHit':
        if (A && B && !mine && !onMe && this.chance(0.1)) this.say('noodle', 1, { a: na, b: nb });
        break;
      case 'knockdown': {
        // a = victim here, b = attacker (or -1)
        const vict = A, by = B;
        if (!vict) break;
        if (this.shook === a && this.now - this.shookAt < 0.2) {
          this.shook = -1;
          if (a === me) { this.say('you_shake', 2); break; }
          if (b === me && me >= 0) { this.say('me_shake', 2, { b: vict.name }); break; }
          if (this.chance(0.3)) { this.say('shake', 1, { b: vict.name }); break; }
        }
        const cause = ev.k ?? '';
        if (cause === 'gunk' || cause === 'marbles' || cause === 'ram' || cause === 'tackle' || cause === 'haymaker' || cause === 'bowl' || cause === 'slam' || cause === 'wipeout') break; // those have their own lines
        if (a === me) this.say('you_knockdown', 2, { a: by ? by.name : 'somebody' });
        else if (b === me && me >= 0) { if (this.chance(0.6)) this.say('me_knockdown', 2, { b: vict.name }); }
        else if (this.chance(0.25)) this.say('knockdown', 1, { a: by ? by.name : 'Somebody', b: vict.name });
        break;
      }
      case 'guardBreak':
        if (!A || !B) break;
        if (mine) this.say('me_guardBreak', 2, { b: nb }); else if (onMe) this.say('you_guardBreak', 2, { a: na });
        else if (this.chance(0.65)) this.say('guardBreak', 1, { a: na, b: nb });
        break;
      case 'tackleHit':
        if (!A || !B) break;
        if (mine) this.say('me_tackleHit', 2, { b: nb }); else if (onMe) this.say('you_tackle', 2, { a: na });
        else if (this.chance(0.6)) this.say('tackleHit', 1, { a: na, b: nb });
        break;
      case 'tackleMiss':
        if (!A) break;
        if (mine) this.say('me_tackleMiss', 2); else if (this.chance(0.85)) this.say('tackleMiss', 1, { a: na });
        break;
      case 'ram': {
        if (!A || !B) break;
        const big = (ev.n ?? 0) >= T.ramBig * 10;
        if (mine) this.say(big ? 'me_ramBig' : 'me_ram', 2, { b: nb }); else if (onMe) this.say(big ? 'you_ramBig' : 'you_ram', 2, { a: na });
        else if (this.chance(big ? 0.9 : 0.45)) this.say(big ? 'ramBig' : 'ram', 1, { a: na, b: nb });
        break;
      }
      case 'slip': {
        // a = victim, b = whoever laid the hazard
        if (!A) break;
        const marbles = ev.k === 'marbles';
        if (a === me) this.say(marbles ? 'you_slipMarbles' : 'you_slipGunk', 2);
        else if (b === me && me >= 0) this.say('me_trap', 2, { b: na });
        else if (this.chance(0.85)) this.say(marbles ? 'slipMarbles' : 'slipGunk', 1, { a: na });
        break;
      }
      case 'gunked': {
        // a = victim, b = thrower
        if (!A) break;
        if (a === me) this.say('you_gunked', 2, { a: B ? B.name : 'somebody' });
        else if (b === me && me >= 0) this.say('me_gunkHit', 2, { b: na });
        else if (this.chance(0.65)) this.say('gunked', 1, { a: B ? B.name : 'Somebody', b: na });
        break;
      }
      case 'taunt':
        if (!A) break;
        if (mine) { if (this.chance(0.7)) this.say('me_taunt', 1); } else if (this.chance(0.5)) this.say('taunt', 1, { a: na });
        break;
      case 'hurt':
        // caught mid-taunt
        if (B && B.tauntT > 0 && A && a !== b) {
          if (onMe) this.say('you_tauntPunished', 2, { a: na });
          else if (mine) this.say('me_tauntPunish', 2, { b: nb });
          else if (this.chance(0.6)) this.say('tauntPunished', 1, { a: na, b: nb });
        }
        break;
      case 'ko': {
        if (!B) break;
        const self = !A || a === b, cart = CART_CAUSES.has(ev.k ?? '');
        if (onMe) this.say(self ? 'you_koSelf' : 'you_ko', 3, { a: na }, 5);
        else if (mine) this.say('me_ko', 3, { b: nb }, 5);
        else if (w.mode !== 'lss' && this.chance(0.8)) this.say(self ? 'koSelf' : cart ? 'koCart' : 'ko', 2, { a: na, b: nb });
        break;
      }
      case 'respawn':
        if (mine) this.say('you_back', 2, {}, 4);
        break;
      case 'retagDone': {
        const prev = Number(ev.k ?? -1), n = ev.n ?? 0;
        if (!A || !(prev >= 0) || prev === a || !S[prev]) break;
        if (prev === me) this.say('you_cartStolen', 3, { a: na, n }, 5);
        else if (mine) this.say(ev.s === 'back' ? 'me_cartBack' : ev.s === 'loose' && n >= 2 ? 'me_cartJack' : 'me_cartSteal', 3, { b: S[prev].name, n }, 5);
        else if (n >= 3 && this.chance(0.35)) this.say(ev.s === 'back' ? 'cartBack' : ev.s === 'loose' ? 'cartJack' : 'cartSteal', 1, { a: na, b: S[prev].name, n });
        break;
      }
      case 'snatch': {
        const own = Number(ev.k ?? -1);
        if (!A || !(own >= 0) || own === a || !S[own]) break;
        if (own === me) this.say('you_snatched', 2, { a: na });
        else if (mine) { if (this.chance(0.5)) this.say('me_snatch', 1, { b: S[own].name }); }
        else if (this.chance(0.12)) this.say('snatch', 1, { a: na, b: S[own].name });
        break;
      }
      case 'binTake': {
        const own = Number(ev.k ?? -1);
        if (!A || !(own >= 0) || own === a || !S[own]) break;
        if (own === me) this.say('you_raided', 2, { a: na });
        else if (!mine && this.chance(0.15)) this.say('raid', 1, { a: na, b: S[own].name });
        break;
      }
      case 'spill': if ((ev.n ?? 0) >= 3 && this.chance(0.3)) this.say('spill', 1); break;
      case 'broadside': if (this.chance(0.4)) this.say('broadside', 1); break;
      case 'strike': if (!A) break; if (mine) this.say('me_strike', 3, { n: ev.n }, 3); else if (this.chance(0.7)) this.say('strike', 2, { a: na, n: ev.n }); break;
      case 'bowl': if (onMe && A) this.say('you_bowl', 2, { a: na }); break;
      case 'ballCatch': if (mine) this.say('me_catch', 2, { b: nb }); else if (onMe) this.say('you_catch', 2, { a: na }); else if (this.chance(0.7)) this.say('catch', 1, { a: na, b: nb }); break;
      case 'standGrab': if (A && !mine && this.chance(0.05)) this.say('stand', 1, { a: na }); break;
      case 'score': {
        const d = ev.b ?? 0;
        if (d >= 4 && A) { if (mine) { if (this.chance(0.6)) this.say('me_haul', 1); } else if (this.chance(0.2)) this.say('haul', 1, { a: na }); }
        break;
      }
      case 'buildDone': if (A && !mine && this.chance(0.12)) this.say('build', 1, { a: na }); break;
      case 'pieceBreak': if (ev.s !== 'dismantle' && ev.s !== 'closed' && this.chance(0.2)) this.say('smash', 1); break;
      case 'rideEnter': if (A && !mine && this.chance(0.2)) this.say('ride', 1, { a: na }); break;
      case 'cartJump': if (this.chance(0.2)) this.say('jump', 1); break;
      case 'launch': if (w.pieces[ev.b ?? -1]?.show) break; if (mine ? this.chance(0.45) : A && this.chance(0.12)) this.say('jump', 1); break;
      case 'slam': if (!A) break; if (mine) this.say('me_slam', 3, { b: nb }, 3); else if (onMe) this.say('you_slam', 2, { a: na }); else this.say('slam', 2, { a: na, b: nb }); break;
      case 'trick': if (mine) { if (this.chance(0.6)) this.say('me_trick', 2); } else if (this.chance(0.2)) this.say('trick', 1, { a: na }); break;
      case 'wipeout': if (mine) this.say('me_wipeout', 2); else if (this.chance(0.4)) this.say('wipeout', 1, { a: na }); break;
      case 'jumpScore': {
        if (!A) break;
        const m = ((ev.n ?? 0) / 10).toFixed(1), lead = ev.k === 'lead', was = this.jumpLed; if (lead) this.jumpLed = a;
        if (mine) this.say(lead ? 'me_bigJump' : 'me_bigShort', lead ? 3 : 1, { m }, 3);
        else if (lead) { if (was === me) this.say('you_bigLost', 2, { a: na, m }, 4); else if ((ev.b ?? 0) > 0) this.say('bigStyle', 2, { a: na, m }); else if (this.chance(0.7)) this.say('bigJump', 2, { a: na, m }); }
        else if (this.chance(0.15)) this.say('bigShort', 1, { a: na });
        break;
      }
      case 'bop': if ((ev.n ?? 0) > 50 && this.chance(0.06)) this.say('bop', 1); break;
      case 'bigAir': {
        const m = ((ev.n ?? 0) / 10).toFixed(1);
        if ((ev.z ?? 0) >= T.flyerStamps) { this.say(mine ? 'me_flyer' : 'flyer', 3, { a: na }, 4); break; }
        // (the first few jumps of a night are all records: only a real one is worth a call)
        if (ev.s === 'record' && w.time > 60 && !w.pieces[ev.b ?? -1]?.show && (mine || this.chance(0.5))) this.say(mine ? 'me_record' : 'record', 2, { a: na, m });
        break;
      }
      case 'restock': this.say('restockAfter', 1, {}, 9); break;
      case 'close': if (this.chance(0.7)) this.say('closeAfter', 1, { d: roomShort(w.map.plan, a) ?? 'that department' }, 9); break;
      case 'count': if (ev.k === 'end' && ev.n === 10) this.say('tenSeconds', 3, {}, 3); break;
      case 'goldGrab':
        if (mine) this.say('me_gold', 2, {}, 4); else if (this.chance(0.45)) this.say('gold', 1, { a: na });
        break;
      case 'goldDrop':
        if (!B) break;
        if (mine) this.say('you_goldLost', 2, { a: nb }); else if (this.chance(0.5)) this.say('goldLoose', 1, { a: onMe ? 'somebody' : nb, b: na });
        break;
      case 'segWarn': this.jumpLed = -1; break;
      case 'segStart': if (ev.k === 'bounty' && mine) this.say('you_wanted', 3, {}, 6); break;
      case 'bountyHit':
        if (mine) this.say('me_bounty', 2, { b: nb }); else if (onMe) this.say('you_bounty', 2, { a: na }); else if (this.chance(0.6)) this.say('bounty', 1, { a: na, b: nb });
        break;
      case 'glowGrab': if (mine && ev.n === 3) this.say('me_glow', 2, { n: 3 }, 3); break;
      case 'glowSpill':
        if (mine) this.say('you_glowLost', 2); else if ((ev.n ?? 0) >= 2 && this.chance(0.6)) this.say('glowSpill', 1, { b: na, n: ev.n });
        break;
      case 'dumpHit':
        if (!B) break;
        if (onMe) this.say('you_dumped', 3, {}, 6); else this.say('dumped', 2, { b: nb }, 5);
        break;
      case 'move': // (once each: it is what they always do, and not what the host always says)
        if (!A || !ev.k || this.moved.has(ev.k) || !(onMe ? this.chance(0.85) : this.chance(0.4))) break;
        this.moved.add(ev.k); this.say('mv_' + ev.k, onMe ? 2 : 1, {}, 5); break;
      case 'grudge':
        if (mine) this.say('me_grudge', 2, { b: nb }, 5); else if (onMe) this.say('you_grudge', 2, { a: na }, 5); else if (this.chance(0.12)) this.say('grudge', 1, { a: na, b: nb });
        break;
      case 'payback':
        if (mine) this.say('me_payback', 3, { b: nb }, 4); else if (onMe) this.say('you_payback', 2, { a: na }); else if (this.chance(0.45)) this.say('payback', 1, { a: na, b: nb });
        break;
      case 'eliminated': {
        if (!B) break;
        const p = ORD[ev.n ?? 0] ?? 'last';
        if (onMe) this.say('you_eliminated', 3, { p }, 6);
        else if (this.chance(0.5)) this.say('eliminated', 2, { b: nb, p }, 4);
        break;
      }
    }
  }

  // ---------- per frame ----------
  frame(w: World, me: number, dt: number) {
    this.me = me; this.now += dt;
    if (this.quiet) return;
    const ms = w.ms;
    // cold open over the flyover: the title line, then a couple of contestant cards
    if (ms.phase === 'intro') {
      this.introT += dt;
      // the title line, at 0.5 s; on a slow link it waits up to OPEN_WAIT for the recorded voice still downloading
      if (!this.opened && this.introT > 0.5 && (this.introT > OPEN_WAIT || !voice.warming())) { this.opened = true; const key = this.tonight ? 'ep_' + this.tonight.episode : 'open', i = this.pickI(key); if (i >= 0) this.emit(L[key][i], `host.${key}.${i}`, {}, 3); }
      else if (this.opened && this.now >= this.free && !voice.busy() && this.introN < 1 && w.shoppers.length > 2) {
        this.introN++;
        // a contestant card that ends before the horn (the PA has the floor then): seconds left of intro + countdown
        const left = INTRO_TIME - ms.t + 3 - 0.4;
        // whoever the camera is about to find, when somebody has it in for the player
        if (this.foe >= 0) { const key = 'riv_' + w.shoppers[this.foe].name.toLowerCase(), d = voice.lineDur(`host.${key}.0`); if (d === null || d <= left) this.emit(L[key][0], `host.${key}.0`, {}, 3); return; }
        const ids: number[] = [];
        for (let i = 0; i < w.shoppers.length; i++) if (i !== me) ids.push(i);
        for (let i = ids.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const t = ids[i]; ids[i] = ids[j]; ids[j] = t; }
        for (const id of ids) {
          const name = w.shoppers[id].name, lid = `host.cast.${name.toLowerCase()}`;
          const d = voice.lineDur(lid);
          if (d !== null && d > left) continue;
          this.emit(castLine(name, id), lid, {}, 3);
          break;
        }
      }
      return;
    }
    if (ms.phase !== 'play') { this.pend = null; return; }

    // lead changes (Toy Run): polled once a second, with a little hysteresis so a see-saw is not a monologue
    this.leadCheck -= dt;
    if (this.leadCheck <= 0 && w.mode === 'toyrun') {
      this.leadCheck = 1;
      let top = -1, best = 0, second = 0;
      for (const s of w.shoppers) { if (s.score > best) { second = best; best = s.score; top = s.id; } else if (s.score > second) second = s.score; }
      if (top >= 0 && best >= 5 && best > second && top !== this.leader && w.time > 40 && ms.duration - w.time > 70) {
        const prev = this.leader; this.leader = top;
        if (this.now - this.leadT > 18) {
          this.leadT = this.now;
          if (top === me) this.say('me_lead', 2, { n: best }, 5);
          else if (prev === me && me >= 0) this.say('you_leadLost', 2, { a: w.shoppers[top].name, n: best }, 5);
          else this.say('lead', 1, { a: w.shoppers[top].name, n: best }, 5);
        }
      } else if (top >= 0 && best > second && this.leader < 0) this.leader = top;
    }

    // known PA moments are coming: hold small talk so the strip is clear when they land
    let hold = false;
    if (w.mode === 'toyrun') {
      for (const r of ms.restocks) { if (!r.warned && r.at - 15 - w.time < 6) hold = true; if (r.warned && !r.done && r.at - w.time < 6) hold = true; }
      const left = ms.duration - w.time; if (!ms.leaderCalled && left - 60 < 6) hold = true;
    } else if (w.mode === 'lss') {
      for (const c of ms.closures) { if (!c.warned && c.at - 30 - w.time < 6) hold = true; if (c.warned && !c.done && c.at - w.time < 6) hold = true; }
    }

    if (this.pend && this.pend.until <= this.now) this.pend = null;
    const talking = voice.busy(); // the recorded host or PA is still speaking (or a line waits)
    if (this.agenda.length && this.now >= this.free && !talking) {
      const n = this.agenda.findIndex(x => x.from <= w.time && x.to > w.time && (x.now ? this.now - this.last >= 1.2 : !hold && this.now - this.last >= 5 && (!this.pend || (this.pend.pri < 2 && w.time > (x.from + x.to) / 2)))); // (small talk gives way to it once half its time has gone)
      if (n >= 0) {
        const x = this.agenda.splice(n, 1)[0], i = x.i ?? this.pickI(x.key); this.lastKey = x.key; this.idleAt = this.now + 13 + Math.random() * 7;
        if (i >= 0) this.emit(L[x.key][i].replace(/\{a\}/g, x.a ?? ''), `host.${x.key}.${i}`, { a: x.a }, x.now ? 3 : 2);
        return;
      }
    }
    if (this.pend && this.now >= this.free && !talking && !(hold && this.pend.pri < 3)) {
      const gap = this.pend.pri >= 3 ? 1.2 : this.pend.pri === 2 ? 4.2 : 5.5;
      if (this.now - this.last >= gap) {
        this.lastKey = this.pend.key ?? '';
        this.emit(this.pend.text, this.pend.id, this.pend.slots, this.pend.pri); this.pend = null;
        this.idleAt = this.now + 13 + Math.random() * 7;
        return;
      }
    }
    // a quiet stretch: a word from the sponsors, a disclaimer, or the host talking to himself
    if (!this.pend && !hold && !talking && this.now >= this.idleAt && this.now >= this.free && w.time > 12 && (w.mode !== 'toyrun' || ms.duration - w.time > 20)) {
      this.idleAt = this.now + 16 + Math.random() * 9;
      const f = this.filler();
      this.emit(f.text, f.id, {}, 0);
    }
  }
  private filler(): { text: string; id: string } {
    if (!this.fillBag.length) {
      const all: { text: string; id: string }[] = [];
      L.disclaimer.forEach((text, i) => all.push({ text, id: `host.disclaimer.${i}` }));
      L.aside.forEach((text, i) => all.push({ text, id: `host.aside.${i}` }));
      for (const s of SPONSORS) s.read.forEach((text, i) => all.push({ text, id: `host.sponsor.${s.id}.${i}` }));
      for (let i = all.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const t = all[i]; all[i] = all[j]; all[j] = t; }
      this.fillBag = all;
    }
    return this.fillBag.pop()!;
  }
  /** Say a line: the voice director speaks it (and captions it) when it can, else it goes out as text. */
  /** The replay's call: a line about this blow, said now (the desk is otherwise quiet once the buzzer has gone). */
  replay(b: Blow, w: World, me: number) {
    if (this.quiet) return;
    const A = b.a >= 0 ? w.shoppers[b.a] : null, B = w.shoppers[b.b], mine = b.a === me, onMe = b.b === me;
    const pick = (m: string, y: string, o: string) => (mine ? m : onMe ? y : o);
    let key = '';
    switch (b.kind) {
      case 'ram': case 'ride': key = pick('me_ramBig', 'you_ramBig', 'ramBig'); break;
      case 'tackle': key = pick('me_tackleHit', 'you_tackle', 'tackleHit'); break;
      case 'haymaker': key = pick('me_haymaker', 'you_haymaker', 'haymaker'); break;
      case 'strike': key = b.victims.length > 1 ? pick('me_strike', 'you_bowl', 'strike') : pick('me_ramBig', 'you_ramBig', 'ramBig'); break;
      case 'slam': key = pick('me_slam', 'you_slam', 'slam'); break;
      case 'dump': key = onMe ? 'you_dumped' : 'dumped'; break;
      case 'marbles': key = mine ? 'me_trap' : onMe ? 'you_slipMarbles' : 'slipMarbles'; break;
      case 'gunk': key = mine ? 'me_trap' : onMe ? 'you_slipGunk' : 'slipGunk'; break;
      default: key = b.ko ? pick('me_ko', 'you_ko', 'ko') : pick('me_knockdown', 'you_knockdown', 'knockdown');
    }
    const i = this.pickI(key);
    if (i < 0) return;
    // (a trap's line is about the kid who found it)
    const trip = b.kind === 'marbles' || b.kind === 'gunk';
    const slots: Slots = { a: (trip ? B : A)?.name ?? 'somebody', b: B.name, n: b.victims.length, count: b.victims.length };
    const text = L[key][i].replace(/\{a\}/g, String(slots.a)).replace(/\{b\}/g, String(slots.b)).replace(/\{n\}/g, String(slots.n));
    this.pend = null;
    this.emit(text, `host.${key}.${i}`, slots, 3);
  }
  private emit(text: string, id?: string, slots: Slots = {}, pri = 1): number {
    if (!text) return 0;
    const dur = id ? voice.host({ id, slots, text, pri }) : null;
    this.last = this.now; this.free = this.now + (dur ?? showTime(text)) + 0.4;
    if (dur === null) this.onLine(text, 'color');
    return dur ?? showTime(text);
  }
}

// Exposed for the line-length check in tools/show-lines.ts.
export const __LINES = L;
