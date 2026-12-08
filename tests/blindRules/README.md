# Blind rules tests

Written on 2026-11-08 from the card text (`src/data/*-cards.json`) and the
Comprehensive Rules v26.03 only, without reading the card scripts
(`src/core/scripts/**`) or the cards' existing tests. Each test cites the rules
it checks. The point is a second, independent reading of the cards: where a
test and the engine disagreed, the code was read afterwards and the rulebook
decided which one was wrong.

Cards (38): System Gateway: Verbal Plasticity, Docklands Pass, Mayfly, Luminal
Transubstantiation, Seamless Launch, Ping, Send a Message, Palisade, Diviner,
Urtica Cipher, AMAZE Amusements, Tomorrow's Headline, Funhouse, Hansei Review,
Manegarm Skunkworks, Pharos, Karunā, Tranquilizer, Jailbreak, Weyland
Consortium: Built to Last. Elevation: Shred, Scatter Field, Byte!, Lamplighter,
Semak-samun, Magdalene Keino-Chemutai, Project Ingatan, Biawak, Greenmail.
Vantage Point: Méliès City Luxury Line, Magistrate Revontulet, Flagship,
Vertigo, Let Them Dream, Word on the Street, Myōshu, Reverb, Vicsek.
Liberation: Fujii Asset Retrieval, Hammer, Wage Workers, Daniela Jorge Inácio,
Salvo Testing, Sacrifice Zone Expansion, Capacitor, Phoneutria.

Parhelion (2026-12-02, `parhelion.test.ts`, 78 tests on branch set-parhelion
5350a72, all matched the engine on the first triage): Ontological Dependence,
Freedom of Information, Regulatory Capture, Djupstad Grid, Thule Subsea,
Nightmare Archive, Mr. Hendrik, Issuaq Adaptics, Hybrid Release, Kimberlite
Field, Hypoxia, Distributed Tracing, End of the Line, Shipment from
Vladisibirsk, Hostile Architecture, Yakov Erikovich Avdakov, Superdeep
Borehole, Dr. Vientiane Keeling, Reaper Function, Bloop, Pulse, Hafrún,
Klevetnik, Unsmiling Tsarevna, Anvil, Finality, Raindrops Cut Stone, Time Bomb,
Zenit Chip, WAKE Implant, Hippocampic Mechanocytes, Basilar Synthgland,
Tremolo, K2CP Turbine, Nanuq, Reprise, Poison Vial, Tsakhia, Hush; plus
interactions (Nightmare Archive "as an agenda" is not a steal for Thule, Nanuq
and Distributed Tracing; Shipment counters are not advancing for Issuaq; Anvil
trashing Hostile Architecture or a card under Yakov).

Midnight Sun (2026-12-07, `midnightSun.test.ts`, 84 tests on branch set-midnight-sun, 83 matched the engine):
Esâ Afontov, Running Hot, Chastushka, Steelskin Scarring, Ghosttongue, Marrow, Begemot, Avgustina Ivanovskaya,
Light the Fire!, Pinhole Threading, PAN-Weave, Virtuoso, Cat's Cradle, Cezve, Revolver, Backstitching, Deep Dive,
Rigging Up, Hyperbaric, Propeller, Environmental Testing, Nyusha "Sable" Sintashta, Carpe Diem, Into the Depths,
Endurance, The Twinning, Daeg, Midnight-3 Arcology, Blood in the Water, Regenesis, Azef Protocol, Backroom
Machinations, Big Deal, Mitosis, Mutually Assured Destruction, Trust Operation, Bladderwort, Chekist Scion, Drago
Ivanov, Vladisibirsk City Grid, Trieste Model Bioroids, Echo, Wave, Hákarl 1.0, Bathynomus, Ivik, Mestnichestvo,
Envelopment, Stavka, Élivágar Bifurcation, Artificial Cryptocrash, Pravdivost Consulting, Vasilisa, Svyatogor
Excavator.

Downfall (2026-12-07, `downfall.test.ts`, 25 tests on branch set-downfall, all matched the engine): the builder's 22
picks were all tested (44 tests); 19 that repeated `tests/downfallCorp|Runner.test.ts` were then dropped
(`RULE-SET-STEP-3`). Kept: Trebuchet, Rime, Saisentan, Cold Site Server, Reduced Service, Letheia Nisei, SDS Drone
Deployment, Divested Trust, Project Yagi-Uda, Complete Image, Game Over, Flip Switch, Lucky Charm, Always Have a
Backup Plan, Whistleblower (with SDS), Climactic Showdown. Matched and dropped as duplicates: Red Level Clearance,
Secure and Protect, MirrorMorph, Khusyuk, Utae, Pelangi.

Uprising (2026-12-07, `uprising.test.ts`, 27 tests on branch set-uprising, all matched the engine): 41 written,
14 that repeated `tests/uprisingCorp|Runner.test.ts` dropped. Kept: NEXT Activation Command, SYNC Rerouting, Argus
Crackdown, NAPD Cordon, Hyoubu Precog Manifold, Konjin, Ganked!, Project Vacheron, Bellona, Megaprix Qualifier,
Transport Monopoly, Winchester, Akhet, Scapenet, Cayambe Grid, Devil Charm, Cybertrooper Talut, DreamNet, Aniccam,
Mantle with Penrose, Afterimage. Matched and dropped as duplicates: F2P, Týr, Gold Farmer, False Lead, Earth Station,
Buffer Drive. Test mistake worth knowing: "cannot be declared successful" (Transport Monopoly) still breaches
(rules 6.9.5, 6.8.4a).

`drivers.ts` holds the turn, setup and action shortcuts shared by midnightSun and downfall.

`it.fails` marks a test that pins a known engine bug: it passes while the bug
is there. When the bug is fixed the test fails; change `it.fails` back to `it`.
Known bugs: Regenesis never sees Corp cards added to Archives this turn (TurnFlag.corpCardsArchived is
undefined at runtime through a circular import; found 2026-12-07). Fixed 2026-11-08 (main 61abd52): Urtica Cipher did its
damage when accessed in HQ or R&D (rules 9.3.2c), and "when you rez this ice
during a run against this server" skipped free rezzes (rules 8.1.2b).

`util.ts` has the drivers: `drive` plays a run out answering prompts,
`accessedSince` lists the accessed cards from the log.
