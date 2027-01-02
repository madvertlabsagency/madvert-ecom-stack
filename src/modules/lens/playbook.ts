/**
 * Writes the first full draft of an ORIGINAL ad from the creative framework (STOP, HOLD, PERSUADE, CONVERT). Pure and
 * deterministic: the team picks angle, awareness, format, language and length, and gets hooks, a timed script, shots and
 * a checklist to edit. Nothing here comes from a competitor's words, and no line makes a health promise, quotes a
 * customer or invents proof. Square brackets mark facts that only the brand can fill in.
 */
import { nice, type Awareness } from './rules';

export type Lang = 'roman_ur' | 'en';
type L = Record<Lang, string>;
interface Kit { insight: string; customer: string; moment: L; tension: L; shift: L; objection: L; answer: L; visual: string; proof: string }
const k = (insight: string, customer: string, visual: string, proof: string, m: [string, string], t: [string, string], s: [string, string], o: [string, string], a: [string, string]): Kit =>
  ({ insight, customer, visual, proof, moment: { roman_ur: m[0], en: m[1] }, tension: { roman_ur: t[0], en: t[1] }, shift: { roman_ur: s[0], en: s[1] }, objection: { roman_ur: o[0], en: o[1] }, answer: { roman_ur: a[0], en: a[1] } });

const KITS: Record<string, Kit> = {
  energy_and_stamina: k('They do not want a product, they want the evening back after work.', 'Working people, 25 to 45, who finish the day with nothing left for home', 'Laptop shut at 6 pm, person sitting in the parked car, not starting it', 'Show the real routine: jar, spoon, time on the clock',
    ['Shaam ke 6 baje hain aur aap gaari mein baithe hain, start karne ka dil nahi.', 'It is 6 pm. You are in the car and you do not feel like starting it.'], ['Din office le gaya, aur ghar walon ko bacha hua aap mila.', 'Work took the day, and home gets what is left of you.'], ['Maine ek cheez badli: subah ki routine.', 'I changed one thing: my morning routine.'],
    ['Aap sochenge, ek aur supplement?', 'You may think: another supplement?'], ['Theek sawal hai. Is liye pehle label parhein, phir faisla karein.', 'Fair question. So read the label first, then decide.']),
  focus_and_brain: k('The pain is reading the same line three times, not a lack of discipline.', 'Students and desk workers in long study or work blocks', 'Same paragraph highlighted three times, phone face down next to it', 'Show the actual desk routine, no claim about the brain',
    ['Ek hi line teesri dafa parh rahe hain, aur phir bhi yaad nahi kya parha.', 'You are reading the same line for the third time and still cannot say what it was.'], ['Masla mehnat ka nahi. Din ka setup hi aisa hai.', 'It is not effort. It is how the day is set up.'], ['To maine apni desk routine chhoti aur seedhi kar di.', 'So I made my desk routine short and simple.'],
    ['Kya yeh jaadu hai? Nahi.', 'Is it magic? No.'], ['Yeh routine ka hissa hai. Neend aur khana apni jagah zaroori hain.', 'It is one part of a routine. Sleep and food still matter.']),
  sleep_and_calm: k('The worst moment is being tired all day and awake at 1 am.', 'People whose mind keeps working after the lights go off', 'Phone clock 1:12 am lighting a face in a dark room', 'Show the evening routine with real times, no promise about sleep',
    ['Raat ka 1 baj raha hai. Jism thaka hua, dimagh abhi bhi meeting mein.', 'It is 1 am. The body is tired and the mind is still in a meeting.'], ['Poora din neend aati rahi, aur ab nahi aa rahi.', 'You were sleepy all day, and now you are not.'], ['Main ne raat ko dobara tarteeb di: phone door, roshni kam, aur yeh.', 'I put the night back in order: phone away, lights low, and this.'],
    ['Kya isay lete hi sab theek ho jata hai?', 'Does one dose fix everything?'], ['Nahi, aur jo aisa kahe us se bachein. Yeh shaam ki routine ka ek hissa hai.', 'No, and avoid anyone who says so. It is one part of an evening routine.']),
  gym_and_recovery: k('They already train. They are annoyed by clutter, taste and doubt about quality.', 'People who train three or more days a week', 'Gym bag emptied on the floor: five tubs, one person looking at them', 'Show label, serving size and the batch report if the brand has one',
    ['Gym bag kholo to paanch dabbe, aur roz ek bhool jate ho.', 'Open the gym bag: five tubs, and every day you forget one.'], ['Mehnat poori, routine adhoori.', 'Full effort, half a routine.'], ['Maine shelf khali ki aur sirf woh rakha jo roz le sakta hoon.', 'I cleared the shelf and kept only what I can take every day.'],
    ['Andar hai kya?', 'What is actually in it?'], ['Yeh raha label. Har cheez likhi hui, serving samet.', 'Here is the label. Everything is written, with the serving size.']),
  confidence_and_men: k('Men notice the change in how they show up, and rarely say it aloud.', 'Men, 28 to 50, who feel the daily load but do not talk about it', 'Man standing outside a door, straightening his collar, one breath before he enters', 'Founder or real user speaking plainly to camera, with consent',
    ['Mard yeh baat kisi se kehta nahi: main pehle jaisa feel nahi karta.', 'Men rarely say it aloud: I do not feel like I used to.'], ['Log kehte hain umar hai. Aap bhi maan lete hain.', 'People say it is age, and you accept it.'], ['Maine bahane nahi, apni routine badli.', 'I did not look for excuses. I changed my routine.'],
    ['Har doosra brand yahi kehta hai, na?', 'Every other brand says the same, right?'], ['Is liye hum daawa nahi, cheez dikhate hain: source, label, aur tareeqa.', 'So we show the thing instead of a claim: source, label and how to use it.']),
  women: k('She manages everybody’s routine and has none of her own.', 'Women, 24 to 45, running a home, a job or both', 'Breakfast for four ready on the table, her own cup gone cold', 'Real woman, real kitchen, product in her own hands',
    ['Sab ka nashta tayyar, aur aap ki chai phir thandi.', 'Everyone’s breakfast is ready and your tea is cold again.'], ['Sab ki routine aap chalati hain. Aap ki routine kaun?', 'You run everyone’s routine. Who runs yours?'], ['Roz ke do minute, sirf apne liye.', 'Two minutes a day, only for you.'],
    ['Time kahan hai?', 'Who has the time?'], ['Chai ban-ne tak ho jata hai. Dekhein.', 'It takes as long as the kettle. Watch.']),
  skin_hair_ageing: k('She has a shelf of half-used bottles and trusts none of them.', 'Women and men who have tried several products and stopped', 'Bathroom shelf, nine half-used bottles, one hand pushing them aside', 'Close texture shot and the ingredient list; no before and after',
    ['Shelf par nau bottles, sab aadhi.', 'Nine bottles on the shelf, all half used.'], ['Har baar nayi cheez, har baar wohi shelf.', 'Something new every time, and the same shelf.'], ['Is baar maine pehle ingredients parhe.', 'This time I read the ingredients first.'],
    ['Yeh bhi shelf par reh jayegi?', 'Will this one stay on the shelf too?'], ['Is liye choti si routine hai: roz ek qadam.', 'That is why the routine is small: one step a day.']),
  weight_and_metabolism: k('The evening snack decides the day, not the gym.', 'People who eat well until 5 pm', 'Kitchen cupboard opening by itself at 5:10 pm', 'Show the swap in the routine; no weight figure and no body comparison',
    ['Paanch baje tak sab theek. Phir cupboard khud khul jata hai.', 'Everything is fine until five. Then the cupboard opens itself.'], ['Masla plan nahi, woh ek ghanta hai.', 'The plan is fine. It is that one hour.'], ['Maine us ghante ka plan bana liya.', 'I made a plan for that hour.'],
    ['Kya yeh akela kaam karta hai?', 'Does it work alone?'], ['Nahi. Khana aur chalna apni jagah. Yeh routine ko asaan karta hai.', 'No. Food and walking do their part. This makes the routine easier.']),
  gut_health: k('They plan outfits and dinners around how the stomach behaves.', 'People who order carefully at every dinner', 'Menu on the table, finger sliding past every dish', 'Show the label and the daily step; no claim about a condition',
    ['Menu haath mein hai aur aap soch rahe hain: kya kha sakta hoon?', 'The menu is in your hand and you are thinking: what can I eat?'], ['Dawat sab enjoy karte hain, aap hisaab lagate hain.', 'Everyone enjoys dinner while you do the maths.'], ['To maine apni roz ki routine simple ki.', 'So I made my daily routine simple.'],
    ['Kya yeh dawa hai?', 'Is this a medicine?'], ['Nahi, yeh dawa nahi. Takleef ho to doctor se milein.', 'No, it is not a medicine. If you have a complaint, see a doctor.']),
  liver_and_detox: k('They want a reset after weeks of heavy food.', 'People coming out of wedding season or Eid', 'Row of empty shadi invitation cards on the fridge', 'Explain what is inside in plain words; never say it cleans the body',
    ['Teen shadiyan, do dawatein, aik hafta.', 'Three weddings, two dinners, one week.'], ['Ab sada khana chahiye, lecture nahi.', 'Now you want simple food, not a lecture.'], ['Main wapas apni seedhi routine par aa gaya.', 'I went back to my plain routine.'],
    ['Aik hafte mein sab saaf?', 'Everything fixed in a week?'], ['Aisa koi cheez nahi karti. Roz ki choti aadat farq lati hai.', 'Nothing does that. Small daily habits count.']),
  purity_and_proof: k('The market taught them to doubt. Proof sells more than praise.', 'Buyers who were sold a fake at least once', 'Two jars side by side, labels turned to the camera', 'The brand’s own lab report and batch number, only if it exists',
    ['Asli aur naqli, dono ki bottle same lagti hai.', 'Real and fake come in the same looking bottle.'], ['Dukaandar kehta hai asli hai. Kaghaz kaun dikhata hai?', 'The seller says it is real. Who shows the paper?'], ['To pehle kaghaz, phir baat.', 'So: paper first, talk later.'],
    ['Report kisi aur batch ki to nahi?', 'Is the report from another batch?'], ['Batch number [BATCH] yahan, aur wohi report par. Khud milayein.', 'Batch number [BATCH] is here, and the same number is on the report. Check it yourself.']),
  easy_to_take: k('They stop because of the mess and the taste, not because they lost interest.', 'People who bought the category before and quit in a week', 'Sticky spoon stuck to a jar lid, close up', 'Show the full use in one cut, with the clock in the frame',
    ['Chamach chipak gaya, haath ganday, aur office late.', 'The spoon is stuck, hands are messy and you are late.'], ['Cheez achi thi. Lena mushkil tha.', 'The product was fine. Taking it was the hard part.'], ['Phir yeh format mila. Bas itna sa kaam.', 'Then I found this format. This is all it takes.'],
    ['Taste kaisa hai?', 'How does it taste?'], ['Seedhi baat: [TASTE]. Dekhein, ek hi take mein.', 'Honest answer: [TASTE]. Watch it in one take.']),
  origin: k('Where it comes from is a story people like to repeat.', 'Buyers who care about source and craft', 'Hands, rock, altitude reading on a watch', 'Own footage from the source and the supplier’s name, if it may be shown',
    ['Yeh safar aap ke kitchen se shuru nahi hota.', 'This does not start in your kitchen.'], ['Label par pahaar sab banate hain. Jaata kaun hai?', 'Everybody prints a mountain. Who goes there?'], ['Hum ne source dikhane ka faisla kiya.', 'We decided to show the source.'],
    ['Kaise pata yeh wahin ka hai?', 'How do I know it is from there?'], ['[SOURCE] ki apni footage aur supplier ka naam, dono yahan.', 'Our own footage from [SOURCE] and the supplier’s name, both here.']),
  price_and_offer: k('They already want it. They need a reason to stop comparing.', 'People who visited the store and left', 'Cart open on the phone, thumb above the button', 'The live price on the store, same number in the ad',
    ['Cart mein teen din se para hai.', 'It has been in the cart for three days.'], ['Price bhi dekh li, reviews bhi. Ab kya?', 'You checked the price and the reviews. Now what?'], ['Yeh raha poora hisaab, bina chupaye.', 'Here is the full maths, nothing hidden.'],
    ['Delivery ke alag paise?', 'Is delivery extra?'], ['[DELIVERY TERMS]. Jo yahan likha hai wohi darwaze par.', '[DELIVERY TERMS]. What is written here is what you pay at the door.']),
  other: k('People buy a small better moment in a normal day.', 'The buyer the brand knows best', 'One ordinary object from the customer’s day, out of place', 'The product in use in a single take',
    ['Roz yahi hota hai, aur aap ne isay normal maan liya hai.', 'It happens every day, and you have accepted it as normal.'], ['Choti si cheez hai, magar roz ki hai.', 'It is a small thing, but it is daily.'], ['Phir maine yeh aik cheez badli.', 'Then I changed this one thing.'],
    ['Kya waqai zaroorat hai?', 'Do I really need it?'], ['Khud dekhein kaise istemal hota hai, phir faisla karein.', 'See how it is used, then decide.']),
};
export const kitFor = (angle: string) => KITS[angle] ?? KITS.other!;
export const ANGLE_OPTIONS = Object.keys(KITS);

export const FORMATS: Record<string, { label: string; style: string; model: string; footage: string[] }> = {
  ugc_video: { label: 'Creator style video (UGC)', model: 'Yes, one person who fits the customer', style: 'Phone camera, natural light, jump cuts every 1.5 to 3 seconds, captions on every line, no logo in the first 3 seconds.', footage: ['Person to camera, vertical, two takes of every hook', 'Product in hand', 'Full use in one take', 'Label close-up'] },
  demo_video: { label: 'Product demo', model: 'Hands only', style: 'Locked camera from above, real sound, one cut per step, big step numbers on screen.', footage: ['Top shot of the full use', 'Texture close-up', 'Label close-up', 'Final pack shot'] },
  founder_video: { label: 'Founder talks', model: 'The founder', style: 'Calm single frame, eye level, real workplace behind, captions, at most three inserts.', footage: ['Founder to camera in one take', 'Workplace inserts', 'Documents the founder mentions'] },
  motion: { label: 'Voice with b-roll', model: 'Optional', style: 'Voice leads, picture changes on every idea, one text style, light music under the voice.', footage: ['8 to 12 short b-roll clips', 'Voice recording', 'Pack shot'] },
  static: { label: 'Single image', model: 'Optional', style: 'One idea, one product, one line of text readable at phone size, strong contrast behind the headline.', footage: ['Clean product photo', 'One scene photo that shows the moment'] },
  carousel: { label: 'Carousel', model: 'Optional', style: 'Card 1 stops, cards 2 to 4 explain one thing each, last card sells. Same grid on every card.', footage: ['5 square photos in the same light'] },
};
const GOAL: Record<Awareness, string> = { unaware: 'Make them recognise the moment. The product comes late.', problem_aware: 'Name the problem better than they can, then show a way out.', solution_aware: 'Show why this way is easier or clearer than the others.', product_aware: 'Answer the doubt that stops the order.', most_aware: 'Give the price, the terms and one clear step.' };

export interface DraftInput { product: string; angle: string; awareness: Awareness; format: string; lang: Lang; seconds: number; offer: string; cta: string }
export interface Scene { from: number; to: number; part: string; visual: string; voice: string; text: string }
export interface Draft { title: string; customer: string; insight: string; concept: string; hypothesis: string; hooks: { visual: string; text: string; voice: string }[]; scenes: Scene[]; script: string; proof: string; style: string; model: string; footage: string[]; why: string; testing: string; metrics: string; primary: string[]; headlines: string[] }

export function draftAd(i: DraftInput): Draft {
  const K = kitFor(i.angle), F = FORMATS[i.format] ?? FORMATS.ugc_video!, ur = i.lang === 'roman_ur', p = i.product || '[PRODUCT]', offer = i.offer.trim(), cta = i.cta.trim() || (ur ? 'Link par tap karke order karein' : 'Tap the link to order'), v = (x: L) => x[i.lang];
  const hooks = [
    { visual: K.visual, voice: v(K.moment), text: ur ? 'Yeh scene pehchana?' : 'Know this moment?' },
    { visual: `Cold open on the doubt: ${p} held up, person looks unconvinced`, voice: v(K.objection), text: ur ? 'Seedha sawal' : 'Straight question' },
    { visual: `${p} already in use, no introduction`, voice: v(K.shift), text: ur ? 'Ek cheez badli' : 'One change' },
    { visual: 'Text on a plain background for one second, then hard cut to the scene', voice: v(K.tension), text: v(K.tension) },
    { visual: 'Two options side by side, one is pushed out of the frame', voice: ur ? `${p} order karne se pehle yeh aik baat dekh lein.` : `Before you order ${p}, check this one thing.`, text: ur ? 'Pehle yeh dekhein' : 'Check this first' },
  ];
  const order = i.awareness === 'most_aware' ? [4, 1, 2, 0, 3] : i.awareness === 'product_aware' ? [1, 4, 2, 0, 3] : i.awareness === 'solution_aware' ? [2, 1, 0, 4, 3] : [0, 3, 2, 1, 4];
  const sorted = order.map((n) => hooks[n]!), first = sorted[0]!;
  const offerLine = offer ? (ur ? `Abhi: ${offer}.` : `Right now: ${offer}.`) : '', use = ur ? `Yeh hai ${p}. Istemal label ke mutabiq, aise.` : `This is ${p}. Use it as the label says, like this.`;
  type P = [part: string, weight: number, visual: string, voice: string, text: string];
  const body: P[] = i.awareness === 'most_aware'
    ? [['Stop', 3, first.visual, first.voice, first.text], ['Product', 5, `${p} front and centre, label readable`, use, p], ['Offer', 5, 'The store page with the same price as the ad', offerLine || (ur ? 'Price store par likhi hai: [PRICE].' : 'The price is on the store: [PRICE].'), offer || '[PRICE]'], ['Objection', 5, 'Person answers straight to camera', `${v(KITS.price_and_offer!.objection)} ${v(KITS.price_and_offer!.answer)}`, ur ? 'Delivery saaf saaf' : 'Delivery, plainly'], ['Action', 3, 'Thumb taps the button, pack shot stays', cta, cta]]
    : [['Stop', 3, first.visual, first.voice, first.text], ['Hold', 5, 'Stay in the same scene, move closer', first.voice === v(K.tension) ? v(K.moment) : v(K.tension), ur ? 'Roz ka scene' : 'Every day'], ['Turn', 4, 'Light changes, new place or new action', first.voice === v(K.shift) ? (ur ? 'Aur yeh itna mushkil nahi tha.' : 'And it was not that hard.') : v(K.shift), ur ? 'Phir yeh badla' : 'Then this changed'], ['Product', 6, `${p} used once from start to finish, no cuts`, use, p], ['Proof', 6, K.proof, v(K.answer), ur ? 'Khud dekhein' : 'See for yourself'], ['Action', 4, 'Pack shot with the button text', [offerLine, cta].filter(Boolean).join(' '), offer || cta]];
  const total = body.reduce((s, x) => s + x[1], 0); let at = 0;
  const scenes = body.map(([part, w, visual, voice, text], n) => { const from = at; at = n === body.length - 1 ? i.seconds : n === 0 ? 3 : Math.min(i.seconds - (body.length - 1 - n), Math.round(3 + ((i.seconds - 3) * body.slice(1, n + 1).reduce((s, x) => s + x[1], 0)) / (total - body[0]![1]))); return { from, to: at, part, visual, voice, text }; });
  const still = i.format === 'static' || i.format === 'carousel', lead = `${v(K.moment)} ${v(K.tension)}`;
  return {
    title: `${i.angle === 'liver_and_detox' ? 'After heavy food' : nice(i.angle)}: ${F.label}`, customer: K.customer, insight: K.insight, concept: `${first.visual}. ${GOAL[i.awareness]}`,
    hypothesis: `If we open on this exact moment instead of the product, more of the right people stop, because ${K.insight.charAt(0).toLowerCase()}${K.insight.slice(1)}`,
    hooks: sorted, scenes: still ? [] : scenes,
    script: still ? `${ur ? 'Headline' : 'Headline'}: ${v(K.moment)}\nSupporting line: ${v(K.shift)}\nProof line: ${v(K.answer)}\n${offer ? `Offer: ${offer}\n` : ''}Button: ${cta}` : scenes.map((s) => `${s.from}-${s.to}s  ${s.voice}`).join('\n'),
    proof: K.proof, style: F.style, model: F.model, footage: F.footage, why: `${K.insight} ${GOAL[i.awareness]}`, testing: 'The opening. Keep body, offer and page the same and change only the hook between versions.',
    metrics: still ? 'Link CTR first, then cost per purchase against the target. Do not stop it on CTR alone.' : 'Hook rate (3-second views / impressions), hold rate (ThruPlay / 3-second views), then cost per purchase against the target.',
    primary: [`${lead}\n\n${v(K.shift)}\n\n${use}${offerLine ? `\n\n${offerLine}` : ''}\n\n${cta}`, `${v(K.objection)}\n${v(K.answer)}\n\n${p}${offerLine ? `. ${offerLine}` : ''}\n${cta}`],
    headlines: [v(K.shift), ur ? `${p}: pehle dekhein, phir order` : `${p}: look first, then order`, offer || (ur ? 'Sada routine, saaf label' : 'Simple routine, clear label')].map((x) => x.replace(/[.]$/, '').slice(0, 60)),
  };
}

/** Share of a reference's word triples that a script repeats. Above 0.12 the draft is too close to the other ad. */
export function overlap(script: string, reference: string): number {
  const grams = (s: string) => { const w = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' '); return new Set(w.slice(0, -2).map((_, n) => w.slice(n, n + 3).join(' '))); };
  const a = grams(script), b = grams(reference);
  if (a.size < 5 || b.size < 5) return 0;
  return [...a].filter((g) => b.has(g)).length / a.size;
}
