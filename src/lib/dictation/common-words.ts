import { stemOf } from "@/lib/search/porter";

// Everyday English, so dictation never "corrects" a real word into a document's name (titles.ts). One form per stem:
// "expense" covers "expenses" and "expensed". Made by counting the words of the plain English text in this repo and its
// packages, keeping those in Webster's 1934 word list (public domain), and adding by hand words people say at work and
// real words a letter or two from a common title's ("revolution" beside "resolution").
const WORDS = `
a abide ability able abort about above abroad absence absent absolute abstention abstract abuse accelerator
accent accentuate accept access accident accidental according accordingly accordion account accuracy accurate
achieve acknowledge acorn acoustic acquire acquisition across act action active actual adapt add added addendum
addition additionally address adept adequate adheres adhesion adjacent adjust admin administers administrator
adopt adult advance advantage advertised advice advise advisory affect afraid africa african after afternoon
afterward again against age agenda agent aggregate aggressive ago agree agreement ahead aid aim airline airport
aka alarm alcohol alert algorithm alias aliases align alike alive all allegation alleging alliance allocate
allocation allow allusion almost alone along alongside alpha alphabet already also alt alter alternate although
altogether always am amazing ambiguous ambulance amended america american among amount an analysis analyst
analytics analyze anarchy ancestor ancestry anchor ancient and angry animal annotation announce annual anonymous
another answer antivirus any anybody anyone anything anyway anywhere apart apologise apology appeal appear
append apple appliance applicable application apply appointed approach appropriate approve approximately april
arbitrarily arbitrary arbitration architecture archive ardent are area argent argue argument arise arm around
arranges array arrest arrive arrow article artifact as ascending ashamed asia asian aside ask asker aspect
assembly assert assess asset assign assist associate assume assumption assurance ast asterisk asynchronous at
atomic attach attack attainment attempt attend attention attire attorney attribute audience audio audit auditor
august aunt australia australian authenticate author authoritative authorship auto automated automatic autonomy
autumn available avenue average avoid await award aware away awful axe baby back backer background backlog
backpack backtrack backup backward bad badge badly bag baggage bail balance banana band bandy bank banner banns
bans bar bare base bash basic basis basketball batch bathroom battery battle be beach beard bearer beat beaten
beautiful because become bed bedroom beef been beer before began begin begun behalf behave behavior behind
believe belong below beneath beneficial benefit bereavement berlin beside best beta better between beware beyond
bicycle big bigger biggest bike bill billion binary bind bird birth birthday bit bitwise black blame bland blank
blazing blob block blocker blood blue board body bold bone bonus bonuses book booth bootstrap border bored born
borrow boss bossiness bot both bottle bottom bought bound boundary bower bowl boy brace bracket braid brain
branch brand brandy brash breach bread break breakfast brevity brew bridge brief bright brightly bring britain
british broad broadcast broader broke broken broker brother brought brown browse browser bubble bucket budge
budget buffer bug buggy build builder built bulk bulkiness bullet bully bump bun bunch bundle bundler burden
burliness burn burnt burst bus busy busyness but butter button buy buyer by bye bypass cab cable cache cadence
cafe cake calculate calendar calibration call callable caller calm came camera can canada canadian canary cancel
candidate cannot canonical cap capable capacity capital capture car card cardboard cardholder care career
carefully carpet carry case cash cast casual cat catalogue catch categorized category caught cause caution
caveat ceiling celebrate cell cent center central certain certificate certified chai chain chair chalk challenge
chance change channel chant chapter char character chard charge charger charity charm chart chary chasing chat
cheap cheaper check checker checklist checkout cheese cheque chicken child childcare children china chinese chip
chirp choice choose chore chose chosen christmas chrome chunk chunker church churn circular circumstance
circumvent citation cite city claim clarify clash class classic classification classified clause clean cleaner
cleanly cleanup clear clearer clearly clever click client clinic clobbering clock clone close closer closure
cloud cloudy cluster coaching coalescing coat code coerce coercion coffee cohesion coin cold collaboration
collapsed colleague collect collector college collide collision colon color column combine come comfortable
comma command comment commercial commission commissioner commit committee common commonly commotion community
commuter compact company compare comparison compassion compatible compensation competing competition competitive
competitor compilation compile complacent complain complaint complement complete completion complex compliance
compliant complicated complication compliment comply component compose composite compound comprehensive compress
compromise compute concatenate concentration concept conception concern concert concise concluded conclusion
concrete concurrent condition conditionally conduct conductor conference confident confidential configure
confirm confirmation conflict conform conformance conformation confused conjunction connect connector
consecutive consent consequences consequential conservation conservative consider considerably consists
consolation console consolidate conspicuously constant constitutes constitution constrain constraint constrictor
construct constructor construed consul consult consultation consume consumption contact contactor contain
content context contiguous continue contract contractor contractual contradict contradictor contralto
contraption contrast contribute contributor contributory control convector convened convenient convention
conversation conversion convert convertor conviction cook cookies copy copyright core corner corporate corpus
correct correctly corrector correspond corrosion corrupt corruption cosine cosmetic cost costly couch cough
could council counsel counselor count counter counterclaim counterpart countersign country county couple courier
course court cousin cover coverage coveralls covert coworker cracked crash crawl crawler crazy create creation
creator credential credibly credit crew crime criminal crisis criteria critical cross crucial cryptographic cup
curl curly currency current cursor curve custodian custom customary cut cutoff cutover cycle cyclic dad daily
damage danger dark darker dash dashboard data date daughter day daycare deactivates dead deadline deal death
debatable debt december decide decimal decision declare declined decode decompression decorator decrease
dedicated deducted deduction deduplication deemed deep deeper deeply default defect defend defense defer
deferral define definition defunct degrade degree delay delegate delegation delete deliberate delimiter deliver
delivery delta demand demonstrate demos demotion denial denominator dense dentist denver deny departing
departure depend deploy deployment deposit deprecate depreciate deprivation depth derivation derive derogation
descendant describe description desert design desired desk despite dessert destination destitution destroyed
destruction detached detail detect detection detector detention determine deterministic detraction dev develop
developmental deviates deviation device devise diagnose diagnosis diagnostic diagram dictionary did died differ
differential difficult dig digest digit diligence dim dimension dinner diploma direct directly director
directory dirty disable disagree disagreement disallow disappear disaster disburse discard disciplinary
discipline disclaimer disclose disclosure disconnect discord discount discouraged discover discovery discreet
discrepancy discrete discretion discriminator discuss disease disguise disk dismissal dispatch disperse display
dispose dispute disrepute disrupt distance distinct distinction distinguish distraction distribute district div
dive divided division divorce do doc doctor document does dog dollar domain don donate done dont door dot double
doubt down downstream dozen draft dragging drain dramatically drastically draw drawn dress drift drill drink
drive driver drop drug drunk dry dublin due dummy dump duplex duplicate durable duration during dust duty
dynamic each ear earlier early earn earth earthquake ease easier easiest easily easter easy eat eaten economy
ecosystem edge edit editor editorial education effect efficient effort egg eight eighteen eighth eighty either
elaborations elapsed elective electric electron element elevator eleven elicit eligible eliminate else elsewhere
elusive email embarrassed embed embedded emerging emigrate eminent emit emitter emphasis employee employer empty
emulator enable encapsulated enclosed encode encounter encourage encrypt end endorse enforce engages engine
england english enhance enough ensure enter enterprise entertainment entire entitlement entity entry enumerable
envelope environment ephemeral epoch equal equipment equity equivalent erosion err erroneous error escalate
escape escorted especially essential establish estimate euro europe european evacuate evaluate even event
eventual ever every everybody everyone everything everywhere evicted evidence evolve exact exactly exam example
excavation exceed exceeded excellent except excess exchange excited exclude exclusion execute executor exempt
exercise exhalation exhaust exist exit expand expanse expect expedited expense experience experienced
experimental expire expiry explain explanation explicit explicitly explore exponential export expose exposure
express expressly extend extension extent external extinction extinguisher extra extract extraneous extremely
eye facade face facility fact factor factory factual fade fail failure fair fairly faith fake fall fallback
fallen false familiar family far fare farm fast faster fatal father fault favor favorite feasible feat feature
february federal fee feed feedback feel feet fell fenced fetch fever few fewer fictional fidelity field fifteen
fifth fifty fight figure file fill film filter final finance financial find fine finger fingerprint finish
finite fire firewall firm first fiscal fish fit five fix fixable fixture flag flat flatten flaunt flavors fleet
flexible flight flip float flood floor flout flow flower flush fly focus focused fog fold folder follow font foo
foot football footer footnote footprint for forbid forbidden force forcefully forecast foreground foreign forest
forever forget forgot forgotten fork form formal format former formula forth fortnight forty forward fought
found foundation four fourteen fourth fragment frame framework france fraud free freeze french frequency
frequent fresh freshly friction friday friend friendly from front frozen fruit fuel fulfilled full fully fun
function fundamental funds funeral funny furnished further fusion future fuzzy gain gallery game gap garage
garbage garden garner gas gate gateway gather gave general genuine geographic german germany germination get
getter giant gift girl git give given glass glib glide global go goal goes gold golf gone good goodwill gossip
got govern grace gracefully grade gradients gradual graduate grammar grandfather grandmother grandparent grant
granular graph graphics grass grateful gravel gray great greater greatly greedily green greenkeeper grew grey
grid gross grossly ground group grow grown growth guarantee guard guess guest guidance guide guideline guile
guilty guise guy gym hack had hair half hand handbook handle handler handshake handy hanging happen happy harass
hard harder hardly hardware harm harmless harness hash hat hate have he head headache headcount header headless
headline headquarters headset health healthy heap hear heard heart heating heavier heavily heavy height held
hello help helper hence her here hereby herein hero herself heuristic hex hey hi hidden hide hierarchy high
higher highest highlight highly highway hill himself hint hire historical history hit hoist hold holder hole
holiday home homework honest honor hood hook hoops hop hope horizontal horrible horse hospital host hot hotel
hour hourly house hover how however huge human hundred hurricane hurt husband hybrid hydration hyphen i icon
idea ideal idempotent identification identify identity idle if ignore ill illegal illicit illusion illustrate
image imbalanced immediate immigrate imminent immutable impact implement implication implications implicit
implicitly imply import importantly impose impossible improper improve in inability inaccurate inactivity
inbound inbox incentive incident incidental incipient include inclusive income incompatible incomplete
inconsistent inconvenience incorporates incorrect incorrectly increase increasingly increment incur indefinitely
indemnify indemnity indent independent indeterminate index india indian indices indirect individual industry
inert infection infer infinite inflection influenced inform infrastructure infringe infusion ingenious ingenuous
ingest inherent inherit initial inject injection injured injury inner innocent input insensitive insert inside
insight insists inspect inspection inspector inspired install instance instant instantaneous instantiate instead
institute institution instruct instrument insure insurgence insurrection intact intake integer integrity
intellectual intend intensity intent intentionally interact interaction intercept interception interceptor
interest interface interim interjection intermediate intern interpolation interpret interrupt interruption
intersection intersects interval interview intestate into intrinsic introduce introspection intuitive invalid
invent inventory inverse investigate invisible invite invocation invoice invoke involuntary involve ireland
irish irrevocable is island isolate isomorphic issue it italian italy item iterate itself jacket jail january
japan japanese jealous jest job join joint jointly journey judge july jump june jurisdiction jury just
justification justify karma keep kept key keyboard kick kickoff kid kill kilometre kind kitchen knee knew knife
know knowingly knowledge known lab label lack lag laid lake lamp land landlord language lantern laptop large
larger largest lash last late latency later latest latter launch law lawsuit lawyer lay layer layoff layout
lazily lazy lead leadership leak leaning learn learnt lease leash least leave leaven leavening leaver lectern
led ledger left leg legacy legal legitimate lemon lend length lenient less lesson let letter level leverage
liability liable liberty library license lie lied lieu life lifetime lift light lighter lightweight like limit
line linear link lint linter list listen literal litigation little live load loader loan loaner loave lobby
local locate lock lockout log logger logic login logistics logo london lone long longer longest look lookup loop
loose lose loss lost lot loud lounge love low lower lowest luggage lump lunch lying machine macro macron made
magazine magic mail main mainly maintain maintenance major make malformed malfunction malicious man manage
mandatory mangled manifest manipulate manner manual manufacturer many map march marcos margin mark markdown
marker market markup marriage married mask master match matcher material maternal math matrices matrix matter
mature maximize maximum may maybe me meager meal mean meaningful meant meanwhile measure meat mechanism media
median mediation medical medicine medium meet member membership memo memory men mention menu mercer merely merge
merger merit mess message met meta metered method metric metro mexican mexico microphone middle midnight midway
might migrate mile mileage milestone milk million millisecond mime mimics min mind mine minification minify
minimal minimum minor minus minute mirror misconduct misleading mismatch miss mistake mistakenly misuse mitigate
mix mobile mocha mock mode model modern modest modification modify modular module modulus mom moment monday
money monitor monkey month monthly moon moonlighting moral morale more morning mortgage most mostly motel mother
motivation motorcycle mount mountain mouse mouth move movie much multiple multitude mum museum music must muster
mutable mutate mutual my myself naively name narrow native nature navigate near nearest nearly necessarily
necessary neck need needless negate negative negligent negotiate neighbor neighbour neither nephew nervous nest
net network neurons neutral never new newer newest newly newspaper next nice nicer niche nickname niece night
nightly nine nineteen ninety ninth no nobody node noise noisy non none noon nor normal nose not notable notarise
notarize notary notation note notebook nothing notice notification notify notion november now nowhere nth null
nullable number nurse nursery object obligation observe obsolete obtain obvious obviously occasionally occur
occurrence ocean octets october odd of off offboarding offending offer office official offset often oh ok okay
old older oldest omit on onboard once ongoing only onto onward opacity opaque open operate opinion opportunity
opposed opposite opt optimal option or orange orchestration order orderly ordinal ordinary organizational
organized orientation origin orphaned other otherwise our ourselves out outage outbound outcome outdated outer
outgoing outlined output outright outside outstanding over overage overall overdue overflow overhead overlap
overlay overload overnight override oversized overtime overview overwrite owe own owner ownership pace pack
package packet pad page paginated paid pain pair palette panel panning paper paragraph parallel param parameter
parcel parens parent parentage parentheses parenthesis paris parity park parse parser parson part partial
participate particular particularly partition partly partner partnership party pass passage passcode passport
password past pasta patch patent paternal path pathological patient pattern pause pavement pay payable paycheck
payday payment payroll payslip peer penalty pending penetration penny pension people per perceived percent
percentage perfect perfectly perform perhaps period perks perky permanent permission permit perpetrate perpetual
perpetuate persecution persist person personal personnel perspective pertain pet petrol phase phone photo
phrasing physical pick picture piece pilot pin ping pink pipe pipeline piracy pitfalls pizza place placeholder
placement placental plain plan plane planing planking planting plate platform play playback playbook playoff
plaza please plenty plug plural plus pocket point pointer police policeman policy polite polity poll pollution
pool poor popular populate pork port portal portfolio porthole portion portrait position possible post postage
postal posture potential pound power practicable practical practice preamble precede preceded precise predefined
predicate predict prefer prefix preflight preform pregnancy pregnant premium prepare prepublish prerelease
prerequisites prescription presence present preserve preset president press pressure pretty prevent preview
previous previously price pricey primacy primarily primary primitive principal principle print printer prior
priority prism prison privacy private privilege pro probably probe problem problematic procedure proceed
proceeding process processor procure prod produce product production profess professional professor profile
program programmatic programme progress prohibits project prominent promise promote prompt proof prop propagate
proper properly property propose proposer proprietary prorated proscription prose prosecution prospect
prospective prostitution protect protocol prototype proud prove provection proven provide province provision
provost prowess proxy pub public publicly publish pull punctuation pupil purchase pure purge purple purpose
purse push put python quadratic qualify quality quantified quantity quarantine quarter quarterly query question
questionnaire queue queued quick quicker quickly quiet quilt quirk quit quota quote quoth race radar radio radix
rain rainy raise ran random range rank rapid rapidly rare rate rather ratification ratify ratio raw reach
reachable react read readable reader ready real realistic reality reallocation really reason reassigned rebase
rebuild rebuilt recalculated recall receipt receive recent reception recession recheck recipient reclassified
recognition recognize recollection recommend recompile reconcile reconciliation reconnect reconstruct record
recount recover recoverable recoverer recovery recreate recruit recurring recursive red redacted redefine
redesign redirect redistributing reduce reduction redundant ref refer referenced referenda referral refined
reflect reflection reforecast reform refresh refund refuse regarded regardless regenerate region register
registrar registration registry regression regular regularly regulator regulatory reimburse reissued reject
relate relation relationship relative relaxed release relegation relevant reliably reliance reload relocate rely
remain remainder remap remark remedy remember reminder remote remove rename render renew renovation rent reopen
reorder rep repair repaying repayment repeat repeatedly replace replay replicas replicate replication reply
repoint report reporter repository represent representable reproduce reproduction republishes request require
requisition rerank rerun research reseller resemble reserve reset residency residual resign resilient resister
resizing resolution resolve resort resource respect respond response rest restart restated restaurant
restitution restore restrict result resume retain retention retire retort retrieve retroactive retrospective
retry return reuse revalidation reveal revenue reverence reverse revert review revision reviver revocation
revoke revolting revolution rewards rework rewrite rhythm rice rich right ring rise risen risk risky river road
robbery robust robustly rock role roll rollback roof room root rose rota rotate roughly round route router
routine row rude rule run runbook runnable runner sabbatical sad safari safe safeguard safer safety said sake
salad salary sale salsa salvage same sample sand sandbox sandwich sanitize sanity sat satisfaction satisfy
saturday save saw say scalar scale scan scared scenario scenes schedule schema scheme school scope score
scoreboard scorecard scorer scotland scraping scratch screen script scroll sea seamless seamlessly search season
seat second secondary secret secretary secretly section secularity secure seduction see seed seek seem seen
segment seldom select selector self sell seller semantic semicolon send sender senior sense sensitive sent
sentence sentinel separate september sequence sequential serial series serious seriously serve server service
session set settle settlement setup seven seventeen seventh seventy sever shadow shaking shall shallow shams
shape share shareable shareholder sharp sharper shebang sheet shell shift shim ship shirt shoes shop short
shorten shorter shortest shorthand shortlist shot should shoulder show shown shrank shredded shrink shut
shutdown sibling sick side sidecar sighted sign signal signature signer significant significantly silence silent
silly silver similar similarly simple simpler simplify simply simulate simultaneously since sing single singular
sister sit site situation six sixteen sixth sixty size skeleton skew skill skin skip sky slash sleep slept slice
slide slight slightly slipped slot slow slower slowly small smaller smallest smart smell smoke smooth snack
snapshot sniff sniffing snippet snow so soccer social socket sofa soft softer software sold sole solid solution
solve some somebody somehow someone something sometimes somewhat somewhere son song soon sooner sorry sort sound
soup source space spain span spanish spare sparse spawned speak speaker spec special specialist specific specify
speed spelling spend spent spike spinner split spoke spoken sponsor spoon sport spot spouse spread spring sprint
square stability stable stack staff staffed stage stairs stale stall stamp stand standard star start starter
state stateless statement static station stationary stationery status statuses statutory stay steady steal step
sticky still stipend stock stolen stomach stone stood stop stoppage storage store storm story straight strange
strategic strategy stratus stray stream street strength strict stricter strictly string strip strong stronger
strongly structure stub stuck student stuff stupid style sub subclass subject sublicense submission submit
subscribe subscription subsect subsequent subset subsidy substantial substitute substitution subsystem subtle
subtype subway succeed succeeded success successfully such sue sued sufficient suffix sugar suggest suit
suitable suitcase sum summarily summarized summary summation summer summery sun sunday sunny sup super
superfluous supersede supper supplier supply support suppress sure surface surgery surname surprise surrogacy
surrogate surrounding surveillance survey survive suspects suspend suspension suspicious sustained sustenance
swap swear sweep swim switch sworn symbol symptoms sync synchronous syntax synthetic system systematic tab table
tablets tag tail tailored take taken talk tall tampering tap tape target task taste taught tax taxi tea teach
teacher team technical technician technique technology teenager teeth telemetry telephone tell temperature
template temporarily temporary ten tenant tend tennis tenth term terminal ternary terrible territorial territory
terror terser test text textbook textual than thank that the theatre theft their them theme themselves then
theory therapy there therefore thereof these they thick thicket thief thin thing think third thirteen thirty
this thorough those though thought thousand thread threat threatens three threshold threw throttled through
throughout throughput throw thrown thumb thursday thus tick ticker ticket tie tied tier tight tightened tighter
tilde tiles till time timer timesheet tiny tired title to today together toggle token told tomorrow ton tone
tonight too took tool tooth top topic torment toronto tort tortuous torturous total touch toward town trace
track tracker trade trademark trader traditional traffic trail train tram transaction transcription transfer
transform transient transit translate transparent transport trap travel traverse travis treat treatment tree
trends triage trial tried trigger trim trip triple trousers truck true truly truncate trust truth truthy try
tucker tuesday tuition tune tunnel turn turnaround tutorial tweak twelve twenty twice twitter two type
typescript typical typo typography ugly ultimate umbrella unable unacceptable unaccounted unaffected unambiguous
unanimously unanswerable unanswered unapproved unauthorized unavailable unblock unbounded uncaught uncertain
unchanged unchecked uncited uncle unclear uncompressed uncovered undeclared undefined under underline underlying
underneath understand understood undesirable undo undocumented unescaped unexpected unexpectedly unexpired
unfortunately ungoverned unhandled unified uniform unignored unilateral unintended union unique unit universal
unknown unless unlike unlimited unlisted unmaintained unmatched unmount unnamed unnecessary unneeded unordered
unpaid unpin unplanned unpublished unquoted unreachable unreadable unregistered unrelated unresolved unsafe
unset unsigned unspecified unstable unsuccessful unsupported unsure until untouched untrusted unused unusual
unvalidated unverified unwanted unwrap up upcoming update upgrade uplift upload upon upper upset upstream upward
urgent urn us usable usage useless user usual utility vacation vaccine vague valid value van vanilla variable
variance variant variations variety various vary vast vector vehicle vendor venerable verb verbal verbatim
verbose verdict verification verify version versus vertical very vest vetting via viable vice video view viewer
village violation virtual visa visible vision visit visitor visual vocabulary vocation void volume voluntary
volunteer vote vulnerable wage wait waived waiver wake wales walk walker wall wallet want warden warehouse warm
warn warrant warranty was wash watch watcher water watermark way we weak weaker wear weather web wedding
wednesday week weekday weekend weekly weight weird welcome well went were wet wether what whatever when whenever
where whereas wherever whether which whichever while white whiteboard who whoever whole whom whose why wide
wider width wife will win wind window windy wine winter wipe wire wise wish with withheld withholding within
without witness woke woman women won word wore work workbook worker workload workplace world worn worry worse
worst worth would wrangler wrap wrapper writable write writer written wrong wrongly wrote yarn yeah year yearly
yellow yen yes yesterday yet yield yoga york you young younger youngest your yourself yourselves zero zip zone
zoom
`;

const STEMS = new Set(WORDS.split(/\s+/).filter(Boolean).map(stemOf));

/** Whether `word` (any case, letters only) is an ordinary English word, in any of its forms. */
export const isCommonWord = (word: string): boolean => STEMS.has(stemOf(word.toLowerCase()));
