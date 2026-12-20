# Deleted branches

Branches deleted on purpose that still had commits not in `beta` or `main`.
Each tip is kept as a tag `archive/<branch>`, so nothing is lost. The 2026-11-18 list ran 2026-11-19 (run 44604277506): all 8 deleted and tagged.

**Restore one:** on GitHub open the repo's Tags, pick `archive/<branch>`, or create
the branch again from that tag (or from the SHA below).

## 2026-11-18: one-time delete list (Jeff asked; `.github/workflows/cleanup-branches.yml`, `ONE_TIME_DELETE`)

Checked 2026-11-18 against beta (`git cherry`, merge-base) and against CLAUDE.md,
PROJECT_STATUS.md, docs/, project memory and the AI hand-off/leads/Stage D files.

| Branch | Tip SHA | Last commit | Why it could go |
|---|---|---|---|
| ai-corp-core-c-stealbase | 97d167d757d6251b6adbf0e0c22f97ab7bb3fbf8 | 2026-11-15 | Its one commit is already in beta (cherry-picked, same content) |
| ai-corp-core-c-g1base | e32341d6ff356dab8ef7c2f273de0e24ff9180d6 | 2026-11-15 | Stage C7/C8 measurement base; Stage C merged; referenced nowhere |
| ai-ice-discard | 591a18b7d08b1fddf1ce75e7a50023bc577ca630 | 2026-11-13 | Arms closed 2026-11-13 (neutral result); pins kept in bars/ice-discard.md |
| ai-assets | ac9e53484d05faed9e5894b46312f2096e28d2df | 2026-11-12 | Asset arms closed 2026-11-12; tables already in project files |
| ai-runner-reading | 2304ec2b49c5cd91922dd2d547e627a87381d8c9 | 2026-11-12 | R0 done, R1 stopped 2026-11-12; report in project files |
| ai-placement | bf4c1125e29137566e7878f848b971095b832220 | 2026-11-12 | Step 4 placement arms failed the gate; superseded by Stage C |
| ai-click-cache | ed390e090dae1abfca9b163540b6ce6e35479d45 | 2026-11-12 | WIP "not for merge" cache experiment |
| ai-tag-cache | 11ccef974b3c0430774ecfe383a169b5c1a7fbfb | 2026-11-12 | WIP "not for merge" cache experiment |

Kept on purpose (named as parked or still needed): `ai-terminal-e`, `ai-tag-rig-cache`,
`ai-rig-loss` (Stage D hand-off: parked, Jeff's call; the Stage D item 4 brief reads
`ai-terminal-e`), `ai-decision-time` (scripts parked for Stage D, not on beta),
`ai-tag-loss-time` (kept for measurements; scripts newer than beta's), `ai-search-first`
(Step S switches; re-runs were planned), `ai-human-holes` (Part B chainEnd lives only
there), `ai-draw-worth` (arm B drawResearch parked), plus `ai-hold-trash`,
`ai-prompt-place`, `ai-value-b5` and the active Stage D branches.

## 2026-11-20: second one-time delete list (Jeff asked, after beta went to main 555b956a)

Abandoned or parked AI branches whose work is closed, ruled or moved to the Runner
rework. Each tip is tagged `archive/<branch>` by the workflow before the delete.
Kept on purpose: `main`, `beta`, `ai-batch-results` (batch results) and `ai-value-b5`
(parked B5, now on the workflow's protected list).
Ran 2026-11-20 (run 44766071668, from main 60f32777): all 12 deleted and tagged; the same run deleted the 15 merged branches. List removed from the workflow afterwards.

| Branch | Tip SHA | Last commit |
|---|---|---|
| ai-search-first | 7d0e2c708f33666f6466a8b8f0b6f2e315504c79 | 2026-11-16 |
| ai-hold-trash | c742520be32e7efa651c3e60a51f52a7d311b8ae | 2026-11-18 |
| ai-grip-money | 15686903ce4731525d150657fd452e2d1eded976 | 2026-11-18 |
| ai-human-holes | 0b819f75638d141aa99042d0664814dcbf4fea05 | 2026-11-13 |
| ai-prompt-place | e188cc6b4bc107c3ed8bf6687e2bbac43fb0c8b4 | 2026-11-18 |
| ai-madani-count | c340705ab9930e60a63a6b7575fab08a6b412280 | 2026-11-19 |
| ai-draw-worth | 62830939d7fa091f31b84c5fdf26c1c3fac80884 | 2026-11-12 |
| ai-decision-time | 150d2b27efce007ba6e2278c6e4ebaf4fbc2ac41 | 2026-11-16 |
| ai-rig-loss | 564ea14692d648c3056ab8802240c2668d5fa6b4 | 2026-11-13 |
| ai-tag-loss-time | 2799b1878651149d0054de781f799b9f24c85a2b | 2026-11-16 |
| ai-tag-rig-cache | 165eb2b8d0ea8ed0b579bd8cb1f7f149e4559951 | 2026-11-13 |
| ai-terminal-e | bdf30b8a067866c4fb8ce1d9154b4dc5c45fd98c | 2026-11-14 |

## 2026-11-28: third one-time delete list (Jeff asked, after beta went to main bb2dabc)

Branches whose work is already merged in another form (rebased or re-branched copies)
or finished notes. Each tip is tagged `archive/<branch>` by the workflow before the delete.
`ai-value-b5` came off the workflow's protected list (B5 arm F merged through
`ai-value-b5-retime`, beta 2bac843). The same day a manual cleanup run (46150781019)
deleted 7 merged branches. Kept on purpose: `main`, `beta`, `ai-batch-results`, the active
`ai-board-freeze` and `ai-speed-pass`, and the parked `ai-hr-install-steps`, `gemini-prep`,
`gemini-run-turn-flags-spec`.
Ran 2026-11-28 (run 46154097864, from main 4775951, after dry run 46152166422): all 10 deleted and tagged. List removed from the workflow afterwards.

| Branch | Tip SHA | Last commit | Why it could go |
|---|---|---|---|
| ai-runner-hidden-zones | 04347c4dee27871504e4c535af218eaf2bb3d1d2 | 2026-11-27 | B4b merged through ai-b4b-on-fix (beta 7724180) |
| ai-runner-hidden-zones-b4b | 04347c4dee27871504e4c535af218eaf2bb3d1d2 | 2026-11-27 | Same tip as ai-runner-hidden-zones |
| rules-search-set-aside | 72faee9ad35175a216e9cbe15f686257081ad12e | 2026-11-27 | Set-aside fix on main as rebased copies (855eb5c..f6ee801, beta 609c4c3) |
| ai-cache-keys-count | fed97b702669b1b02ace7200bff836cdf5005566 | 2026-11-26 | F3 merged (beta 9154f02c); only prep scripts left |
| gemini-b0-count | 856e067f76e44d036f65a699d9e7a8461ef88f95 | 2026-11-23 | Gemini B0 notes, read (gemini-prep-review.md); B0 scripts on beta |
| gemini-cache-keys | 4a8afad9fa7f8c9420bc64545c4e538c303a75b6 | 2026-11-23 | Gemini note, passed to the Corp AI Coordinator |
| gemini-corp-debt-pins | 1fe6368ac946e7977a982804d55f345b12092b34 | 2026-11-23 | Gemini note, passed to the Corp AI Coordinator |
| gemini-issues-58-59 | 6ee0d176cb74fccbdf96eaa2399f6657b32845c5 | 2026-11-23 | Gemini diagnosis, taken up by the A-log thread |
| gemini-runner-seen-check | 885d44e84603ce5f9691d227e032a48bf1e443e7 | 2026-11-23 | Gemini note, taken into the seen-card brief rev 1a |
| ai-value-b5 | 3031423e51a6a8dfb52ac255033dd939e2f48a52 | 2026-11-16 | Parked B5; arm F merged via ai-value-b5-retime |

## 2026-12-04: fourth one-time delete list (Jeff asked)

Unmerged leftovers: measurement arms, count scripts and logs from finished or parked work.
The step now runs only on a manual run (Actions > Cleanup merged branches > Run workflow),
not on the nightly schedule. Each tip is tagged `archive/<branch>` first. Kept on purpose:
`main`, `beta`, `ai-batch-results`, the active `ai-runner-rd-235` and the parked
`set-parhelion`. Merged branches (ai-cleanup-*, ai-runner-f199-fold/-grain, ai-runner-rd-*
merged ones, cleanup-*) go with the nightly merged-only rule.

| Branch | Tip SHA | Last commit | Why it could go |
|---|---|---|---|
| ai-runner-f199 | 98562f3126d2729721d8dd444673caf4b4bfff87 | 2026-12-04 | F199 option 2, dropped; option 3c merged (beta 0749fa70, folded bfe77588) |
| ai-set-parhelion | 95ed681be142551cf6435538987594e6773f06c7 | 2026-12-02 | Same tip as set-parhelion (kept) |
| ai-hr-install-steps | e79b58e71677e4ed3fe580bb76c09d2a41e6d077 | 2026-11-23 | Parked HR install-steps count scripts (since 11-23) |
| ai-speed-pass | 0b8f12d032372df160bc52873bec0c13aa059ee7 | 2026-11-28 | L-42 speed-pass count script; speed work moved on |
| gemini-prep | 6aa3f3189f7d7861a87635644b8f63a4f6cf801d | 2026-11-23 | Gemini prep notes (11-23), read and taken up |
| gemini-run-turn-flags-spec | ca16fd5f1af34ba357cb06746338a2aec27cec3a | 2026-11-23 | Draft spec; run/turn flags built on beta (2799e5ba) |
| ai-runner-cp2-counts | bd78ad9c19b3b9242e85d99d2fa7978dc1a5a373 | 2026-11-30 | R-C1 CP2 count scripts; CP2 live |
| ai-runner-cp2-r166-count | 075e846d17f96c705c5643d125aa73b047007e05 | 2026-11-30 | R-C1 CP2 count script; CP2 live |
| ai-runner-cp2-speed | 142b27dca680b8a71dc36defe0913ed51fd2671e | 2026-11-30 | R-C1 CP2 speed counts; CP2 live |
| ai-runner-rc2-part1-1e | 1a66d5e44b275ae49bec0ae5a3b6978b0c946056 | 2026-12-01 | R-C2 Part 1 1e measurement arm |
| ai-runner-rd-2c | 8f264a41be27d5638e9b66e95bb60cf7f89ae698 | 2026-12-02 | R-D 2c pins/counts left over; 2c merged |
| ai-runner-rd-part5 | 4b9ee1d3c9747f949354b54a5b147b62f7c2df3f | 2026-12-03 | R-D Part 5 bar-2 count script; Part 5 merged |
| ai-untangle-u0 | 75d28ac82d0a697bf7594dff5720a9c820fe6297 | 2026-11-30 | Untangle U0 count scripts; untangle done (U-CP2) |
| ai-untangle-u2 | 61543407b671e7d48d29b906fc3b3db5df79a2eb | 2026-11-30 | Untangle U2 count scripts; untangle done |
| ai-untangle-u3b | 7b3530dcd2aff1d1784a116d23517957734941bf | 2026-12-01 | U3b intake count (U3b parked) |
| ai-untangle-u4-trace | b3fab7b4c9c34ff4718f65729459eddccd5a9771 | 2026-12-01 | U4 trace pins and logs; untangle done |
| ai-untangle-u4a-arm-c1 | c130af5df5d69c7d36949d2ec889a7c1544843b0 | 2026-12-02 | U4a measurement arm |
| ai-untangle-u4a-arm-c23 | a54547820ec92e1ec3564b32b956a4f03be05803 | 2026-12-02 | U4a measurement arm |
| ai-untangle-u5-v1-minus5 | 3eed19a5b832ab88b02a07e13ddf603529143a45 | 2026-12-01 | U5 measurement arm |
| ai-untangle-u7a | 775f9863449661e2162d184aa5e816afc55a0482 | 2026-12-01 | U7a hand-trace scripts (U7a/F155 parked) |
| ai-untangle-u7b | b43fc9cf78a6bae3a61e6f16569fdd63ca935adc | 2026-12-02 | U7b batch-log rows only |
| ai-untangle-u8-count | 4eaaafb86e0f3c680534dffd81b494463f3a6d7f | 2026-12-02 | U8 F170 count scripts; U8 entries on beta |
| ai-untangle-u9-arm-a | 8f7ea4de9f9e46eb8785d4370b73bce567de7143 | 2026-12-02 | U9 strength-probe arm |
| ai-untangle-u9-arm-b | 9fbd11479c5d6adf6c1ede500ebb5bc761278fad | 2026-12-02 | U9 step 0 arm |
| ai-untangle-u9-arm-c | a7e4c01a69a4b96fc7df171f63372d704f5fbbd4 | 2026-12-02 | U9 step 0 arm |
| ai-untangle-u9-count | a7101c4222a66a3dedc051e1171e78ff5f31d0b0 | 2026-12-02 | U9 count scripts and log |
| ai-untangle-u9-f139 | 77b68405ab87ddf2cc7780287436e194bed64c42 | 2026-12-02 | F139 pair logs (parked, below bar) |
| ai-untangle-umirror-arm2 | 4f08e0a0681969a9125c8e6ba1d76d9fce08887e | 2026-12-01 | U-M split measurement arm |
| ai-untangle-umirror-arm4 | 4dfe7fbd0909ef3d600beb2769b9f45123681366 | 2026-12-01 | U-M split measurement arm |
| ai-untangle-umirror-arm5 | 355e162bfc721f842137fde28f1e35fc96bcec14 | 2026-12-01 | U-M split measurement arm |
| ai-corp-f201-f202-base | c1be3568563e429a06013a9e11d50873af89c617 | 2026-12-04 | F201/F202 measurement base (beta + the corp-losses deck change only); the work merged to beta |

## Parked, not deleted (the first two archived 2026-12-15 in the fifth list; restore from tag `archive/<branch>`)

| Branch | Tip SHA | Parked | Why it stays |
|---|---|---|---|
| ai-corp-wide-root | c4d01b5feb83954662bfaed6565dbeb94e00aca7 | 2026-12-12 | Level-up 4a root widening (Corp K=8): no gain (-0.1 ± 1.2 at equal work, -0.8 ± 1.2 at +18%); per-side candidates structure and lockstep TIP_K kept for a re-test once the reply is cheaper. Results: netrunner-ai/levelup-step1/wide-root/results.md. Can go with the next one-time delete list (tag archive/ first). |
| ai-rd-runner-alloc | 040ef95d67b027eb5f4499e9c9aa7cec9845d851 | 2026-12-12 | Level-up 4b (the Runner's sampled Corp reply with 4a's top-k rule), paused by Jeff before any CI run: the tree search plan comes next. Commit 664ec9f (one reply sampler for both sides, play identical; HeuristicCorpAI ownView) is what the tree's Runner reply would reuse; 040ef95 adds leafTop behind a batch-only switch, tests pass, never measured. Notes: netrunner-ai/levelup-step1/runner-alloc/ (step0.md, ruling-step0.md, parked.md). |
| ai-corp-gameplan-plain-steps | 462b80b4872be5f98a2e6d653d8092559a598c26 | 2026-12-18 | Jeff's plain step-order arm (12-18 05:35Z: ice each central, one remote to 2 ice, then score there): lost v the lot (wins -0.094 ± 0.023, scored -0.53 ± 0.06; agendas behind unrezzed ice stolen). Kept for Jeff's call; results netrunner-ai/fixes/corp-gameplan-1217/overnight-1218-leads.md (lead 3). |
| ai-corp-stake-ice | 55b82756b762a05514c19044c657149c70eda62b | 2026-12-19 | Stake-ice arm (A v5): parked, re-test on top of a reply-side fix |
| ai-corp-stake-b | e7d74aa20c6387cd251d4614431f384bb1bf4aec | 2026-12-19 | One stake owner (B): failed the keep bar (wins -0.020, more HQ hoarding); reprices every ice |
| ai-corp-gate-owner-2 | 0b614c1c5b720e7050505630684470c7e513507f | 2026-12-19 | Step A (gate reads the Runner's own breach worth): more accurate guess but leans down on every line and flips Jeff's #107 install pin on reply noise; waits for a reply-side change (leave-one-out arm then) |
| ai-corp-ice-marginal | 868951792bbcf9d7c5435af3c88e7cdcadc9f279 | 2026-12-19 | Ice-marginal it1/it2 (stake x (1 - stealOdds)): lost (-0.053/-0.054 wins); re-test list |
| ai-corp-advance-paid | 53f8a3a0818ea924d8aff29deaa2bc2992c9a629 | 2026-12-19 | Lead 6 (agenda advances paid only while it stands): keep bar not met; re-test list |

## Pending for the next one-time delete list (Corp gameplan, 12-17 to 12-19)

Measurement arms and bases from the Corp gameplan work (merged to beta 9821b3df); never meant to merge. Results:
netrunner-ai/fixes/corp-gameplan-1217/ (overnight-1218-leads.md, lot-c1433a8b/). 12-19 overnight: measurement arms, counts and first cuts; the content-on-beta branches are listed in case the nightly cleanup keeps them. Results: netrunner-ai/fixes/corp-gameplan-1217/overnight-1219-leads.md.

| Branch | Tip SHA | Last commit | Why it could go |
|---|---|---|---|
| ai-corp-gameplan-base-cells | d4f522572c1441e769571d00cd7b3e6ba2c969b8 | 2026-12-17 | Corp gameplan measurement base (cells script on beta) |
| ai-corp-gameplan-base-beta | 3d31ebc88f25564a074a4ea96ea6173b810a74f1 | 2026-12-17 | Corp gameplan g3 base run (beta + why-hold scripts) |
| ai-corp-gameplan-no-d2 | 730f92fb6557f89a4b767c5262d869592266031f | 2026-12-17 | Leave-one-out arm (gameplan d part 2 off) |
| ai-corp-gameplan-steal-wip | 7086a1a6130a4493003ba21b957f81333dc9b840 | 2026-12-17 | Steal-odds work in progress, superseded by the merged commits |
| ai-corp-gameplan-nof191 | efc97b853d3980a2b8a4f1d09133e0c696832079 | 2026-12-18 | Leave-one-out arm (F191 off), within noise |
| ai-corp-gameplan-probe-l | 79141b8740feedefa717380120263d2cab238082 | 2026-12-17 | Probe arm |
| ai-corp-gameplan-probe-k | 6f9b2fdce3df86cf8f81ec14bb57e5dfaeb2ccb3 | 2026-12-17 | Probe arm |
| ai-corp-gameplan-nohqwait | f6243914fff4947f180663dfb1bf3bf8db43451c | 2026-12-18 | Arm without the HQ wait (lead 1 leave-one-out); the HQ wait was reverted |
| ai-corp-gameplan-rf-scoring | 5255c18bcd66d0694a65905c6d008aabafb282f0 | 2026-12-18 | Lead 2b arm (empty-remote rez waiver, scoring remote only): lost |
| ai-corp-gameplan-rf-scoring-nohq | f58140209bb5685ce6a71f7515f2b4b7ac7ba81b | 2026-12-18 | Lead 2b arm without the HQ wait: lost |
| ai-corp-tempo-count | 91db19e9798fb3e0ea52ff7afa68d596dedfa0a3 | 2026-12-18 | Read-only counts (Jeff's Corp tempo; goal-plan step 0): scripts only, results in fixes/corp-gameplan-1217/jeff-tempo/ |
| ai-corp-goal-base | 7cc1e5bdde212ae96f90040a58b0af2541682f67 | 2026-12-18 | Measurement base for the goal build pairs (beta + why-hold counts + g3b deals), never merges; results in fixes/corp-gameplan-1217/goal-pair/ |
| ai-rd-split-r390 | f700008dfb9b2e20c725136fb9c9725505bd7181 | 2026-12-19 | content on beta a069e0e1 (rebased) |
| ai-corp-goal-loo | dba6e9ab13394bcb6e5a7a528554d8ffd699abcf | 2026-12-18 | Goal build leave-one-out arm (measurement only) |
| ai-corp-goal-loo-gate | 57dcc2728b10cfb7ce1b2d94f679dad2902fb643 | 2026-12-18 | Goal build leave-one-out arm, gate off (measurement only) |
| ai-corp-goal-loo-exposure | 3923ea309253c4f0aa58be24b9405f3a66934dd9 | 2026-12-18 | Goal build leave-one-out arm, exposure off (measurement only) |
| ai-corp-goal-loo-all | 7781f93bed20b84b0d56ee8271e218e77d74cc5a | 2026-12-18 | Goal build leave-one-out arm, all off (measurement only) |
| ai-corp-goal-leak | cc48d8f14bd6fb97cd3e396711d66fdc68a85cc5 | 2026-12-18 | Goal build leak count (measurement only) |
| ai-corp-tempo-count2 | fb6f374047361bb7422ffd5db19d15821f100ce2 | 2026-12-18 | Corp tempo count v2 (scripts only) |
| ai-corp-stake-pair-base | bb5386435dc6625e337acc3112dccd576ecf2cdf | 2026-12-19 | Stake pair measurement base |
| ai-corp-stake-pair-a | 51fdf54a191a077e345a5c0f06ed335f4d7443d4 | 2026-12-19 | Stake pair arm A (measurement only) |
| ai-corp-stake-pair-ab | 0dd00234f3ee18ba9b321fb3daebc86b4535010f | 2026-12-19 | Stake pair arm A+B (measurement only) |
| ai-corp-stake-step0 | 3e4972441ccc14db71c567d01b87292c34dccfbb | 2026-12-18 | Stake step 0 count (scripts only) |
| ai-corp-stake-step0b | d8e3810df557f8c90be490dda120b76d4d5e087a | 2026-12-18 | Stake step 0b count (scripts only) |
| ai-corp-bank-rez-step0 | 0733e80b5277d96e356fb3a2717ece625a515447 | 2026-12-19 | Bank-rez step 0 count (scripts only) |
| ai-corp-pair-v2 | 43f1b438dd8da8bd2c0f577da5e74e9e07375434 | 2026-12-19 | Pair base 2 (beta f68557d9 + pair scripts + stolenAt), never merges |
| ai-corp-advance-paid-m | 582d2be9564cb2b0a973dc3759569018d79a1ef2 | 2026-12-19 | Lead 6 measurement arm |
| ai-corp-f296a-m | 6caafcc928655d681083741260d8d7fe71e8a76d | 2026-12-19 | F296a measurement arm (F296a on beta 90c14b40) |
| ai-corp-f296b-m | a88a2e718586d0b8686db81f6daa1da5c98f7045 | 2026-12-19 | F296b measurement arm |
| ai-corp-gate-owner | 02c3181f66138fc3abdf304e28c8ef5ca46a4b6b | 2026-12-19 | Step A first cut; superseded by ai-corp-gate-owner-2 (parked) |
| ai-corp-gate-owner-m | 7ef438ea9b1a73ebd5bd0705a28cca0b8cbc3ce1 | 2026-12-19 | Step A measurement arm |
| ai-corp-ice-marginal-it1f | a730b61254ee82287f5168e159c6d40bafa073cd | 2026-12-19 | Lead 4 arm (it1 on F299): lost |
| ai-corp-ice-marginal-m-f299 | 0a2b30c7b07d63b953fe79c9b6ad98a4dec014cd | 2026-12-19 | F299 measurement arm (F299 on beta) |
| ai-corp-ice-marginal-m-f299it2 | 9a9d4860ce39f05ed064d0aa441d041a4f65fcae | 2026-12-19 | Lead 3 measurement arm (it2): lost |
| ai-corp-ice-marginal-m-it1f | 5cd7104689cd032cf38db11398c402bbe598527d | 2026-12-19 | Lead 4 measurement arm: lost |
| ai-corp-ice-marginal-m1 | 8ff5dcffb25eda9c1dd05753d64f699d3e2a1cd6 | 2026-12-19 | Lead 1 measurement arm: lost |
| ai-corp-ice-marginal-m2 | c1d39780822b58047f9918e30b06d37b6889c8f3 | 2026-12-19 | Ice-marginal measurement arm |
| ai-corp-remote-ice-fit | 9a73ad2e8ea992eae5ba26ef232a5f6858b3faba | 2026-12-19 | Remote ice fit count (scripts only) |
| ai-corp-remote-ice-step0 | 629aae25dd76aee5011f796fef0f60f9d166767b | 2026-12-19 | Remote ice step 0 count (scripts only) |
| ai-corp-reply-noise | 7e1c64ae9236b032583d6dad3d3603dc7e1b6236 | 2026-12-19 | Leads 8 and 9-9f counts (reply sampling, imagined v real steal), never merges; results in overnight-1219-leads.md |
| ai-corp-split-rows-m | 0cc9d276c96196fc16efde25823c048bdf859cf7 | 2026-12-19 | F295+F296 measurement arm |
| ai-corp-stake-b-m | 9b4e823ef09e6d66e91762e3ad3beb614e55d6c2 | 2026-12-19 | Stake B measurement arm |
| ai-corp-stake-bnp | 4a05e720c52dbc528bca91b1274eb5179d3d055a | 2026-12-19 | Stake B without icePlanned: dropped (wins -0.032) |
| ai-corp-stake-bnp-m | 6e6e01e4093ff5a903fc82e79987d23f6cbabab3 | 2026-12-19 | Stake B-np measurement arm |
| ai-corp-stake-b0 | 61060e71f6b59eaa6488b2f8292ea723cd0ad70d | 2026-12-19 | B0 first cut; content on beta as ai-corp-b0-hqmix e6ee9d57 |
| ai-corp-steal-guess-count | ce4f4a05309c33808f1eefcc602992473f2c9733 | 2026-12-19 | S13 steal-guess count (scripts only) |
| ai-corp-steal-guess-count-a | a59bae19b075565fd1389d8220178f12d77ba355 | 2026-12-19 | S13 re-count on step A (scripts only) |
| ai-corp-f296 | dd12d16e88875296087e6a8124fd879cd6779f83 | 2026-12-19 | F296 before the split; content on beta as F296a + F296b |
| ai-corp-split-rows | 479f0b59e6242f57c8ce0ab1f8923481fc3feddd | 2026-12-19 | F295+F296 combined; content on beta (F295 f68557d9, F296a, F296b) |
| ai-corp-f299 | 00f5a6f5f3565515c0ed2a44ef619efdd5517235 | 2026-12-19 | Content on beta 00f5a6f5 |
| ai-corp-f295 | f68557d93029f237912d46c0ab04e4b34a09d82c | 2026-12-19 | Content on beta f68557d9 |
| ai-corp-f296a | 90c14b40dbdff4a26ee8c51e0900568e6c19c0db | 2026-12-19 | Content on beta 90c14b40 |
| ai-corp-b0-hqmix | e6ee9d57a7298bb5fadbb4dc6bcefb38c384b35a | 2026-12-19 | Content on beta e6ee9d57 |
| ai-rd-r399-split-play | ff9b730a15945773d156c925728769d6e81aa5a1 | 2026-12-20 | R-399 play/model split, play arm (count only; result r-d/r399/pressure-result.md) |
| ai-rd-r399-split-model | e204e8c5ffb65b515451d51fbaf9a157916d6845 | 2026-12-20 | R-399 play/model split, model arm (count only) |
| ai-rd-loop-cut-ls | 249f96d96aada48d62bb9af0f4a3a5f2b925bbeb | 2026-12-20 | Loop-cut lockstep with loops per deal (scripts only; r-d/r399/loopcut-lockstep.md) |
| ai-rd-r399-std | 392cd1681e11da147554033cd571aa12cdd4ef86 | 2026-12-20 | R-399 Standard-pool pair base (beta + scripts/r399/std-pair.ts, std-deals.json) |
| ai-rd-r399-std-arm | 83d2ce8595fe8f512c671afba650e7a06f7ca933 | 2026-12-20 | R-399 Standard-pool pair arm |
| ai-rd-r399-pc | 2b941da3b124305b5be25ac5de05ce5f3dbe3a52 | 2026-12-20 | R-399 pressure count base (scripts/r399/pressure.ts) |
| ai-rd-r399-pc-arm | eebb5f6c8e607a8ee0c0fee1fb0f8a4a84917f17 | 2026-12-20 | R-399 pressure count arm |
| ai-rd-r391-count | 1bf8c67614fb7123cf581e0365d5df9f8c658f22 | 2026-12-19 | R-391 count (leaf steal delta v walk steal price; count only, result in r-d/r391/) |
| ai-rd-r394-rate-base | 0f342e15a37642783c5950582e210a6874276bf5 | 2026-12-19 | R-394 run-rate count base (count only; R-394 on beta 9b663c13) |
| ai-rd-r394-rate-arm | 3c410616ffd9c943c459837e4001e1f781c13ef2 | 2026-12-19 | R-394 run-rate count arm |
| ai-rd-r401-count | ce59cbe91ff32c7cfb3868721aa19323711c182d | 2026-12-19 | R-401 owner probe (count only; R-401 on beta c32cb38a) |
| ai-rd-r401-std-base | 6ec794adcedc3cfe1603ef38383e9846f51957c6 | 2026-12-20 | R-401 Standard-pool pair base (beta 9b663c13 + std-pair script) |
| ai-rd-r401-std-arm | a53012d724e3be0ca3884d15b37e0e6fc27904f0 | 2026-12-20 | R-401 Standard-pool pair arm |
| ai-rd-r390-count | 0beccaedee1f0205d11fb78cc7a17b8af1f21089 | 2026-12-19 | R-390 count (trashed card proxy v rig owner; count only, S7(b) on beta a3669071) |
| ai-rd-r392-count | 0a78c7abe3ff8b5d534fcea39fc7e88ac9a4e0ba | 2026-12-18 | R-392 count (count only) |
| ai-rd-hq-pressure-a | 153b0d90baa76a8bf138e5a91fed7bdf28e305c5 | 2026-12-17 | R-376 candidate A, failed its bars (R-376 closed; r-d/hq-pressure/morning-1217.md) |
| ai-rd-hq-pressure-d | c581c5c9e5deded9b32a32d8d7e2002c7dd03a05 | 2026-12-17 | R-376 candidate D, failed its bars (R-376 closed) |
| ai-rd-hq-pressure-r0 | fd13905f3937261e2b1bb0a799a29f98e0799869 | 2026-12-17 | R-376 round-0 table arm (count only, failed bars 1+2) |
| ai-rd-r0-play | db0731a417d71f747dc32ba25b31a204580b2cb3 | 2026-12-17 | R0 split, play arm (count only; teacher-run/gate-bar3/report.md) |
| ai-rd-r0-model | 1bdb3c1a835b0f312863911a92572f6c5a5672f2 | 2026-12-17 | R0 split, model arm (count only) |

## 2026-12-15: fifth one-time delete list (Jeff asked)

Ran 2026-12-15 (run 49575915145, from main 4c0ed9e): all 15 archived and deleted; list removed afterwards.
Unmerged leftovers from 12-04 to 12-12: measurement arms, count scripts and parked
prototypes. Each tip is tagged `archive/<branch>` by the workflow before the delete.
The same day a manual merged-only run (49574721542) deleted 11 merged branches.
Kept on purpose: `main`, `beta`, `ai-batch-results`, the active Corp lanes and tree
branches, the Runner-freeze parks (`ai-rd-r337`, `ai-rd-r338`, `ai-rd-r341`) and the
count branches from the last two days.

| Branch | Tip SHA | Last commit | Why it could go |
|---|---|---|---|
| ai-corp-f201-f202-base | c1be3568563e429a06013a9e11d50873af89c617 | 2026-12-04 | F201/F202 measurement base; the work merged to beta |
| ai-corp-dividends-step2 | d2ed7c219677549288f9031a8e0a60cae0471357 | 2026-12-05 | Dividends step 2 hold count scripts (measurement only) |
| ai-corp-parhelion-gaps | 423bbaec5e3c445bda8d9ce3abb3c88e4727c411 | 2026-12-06 | Parhelion Corp gaps leftovers |
| ai-runner-r272 | e68abe0a08f88ebb0276b4d402e5ea5aeda31c3f | 2026-12-07 | R-272 leftovers |
| corp-loss-review | 93204306c247708325437b221605f9b539dae930 | 2026-12-07 | Corp loss review observer script |
| set-midnight-sun-blind-rules | 8b0ea73527e8a59d82c622f2d6a28da3abf63104 | 2026-12-07 | Blind rules test notes |
| ai-corp-f237-hq | 95524bf5f09036aa9de594601160e087323ad2a8 | 2026-12-09 | Same commit already on beta as ab26aed (merged 2d3db49) |
| ai-speed-strength | e63caaf3281cebfd13fab839268e702148740efd | 2026-12-11 | M1 strength reads, parked (~1% on Standard) |
| learn-harness | f4f7900f62a7aeb779b3d5c67f9caea01b7c31bc | 2026-12-11 | Learned-round harness leftovers |
| ai-corp-net-proto | 3277b2e76a73fe694bc69fda6d5aedaaf4f233e0 | 2026-12-11 | Summary Corp net prototype, parked |
| ai-measure-reply1 | 8d3128ef7a3b16e397893e6deaafb21a1792a8c1 | 2026-12-11 | Head-to-head measurement script |
| ai-corp-wide-root | c4d01b5feb83954662bfaed6565dbeb94e00aca7 | 2026-12-11 | 4a root widening arms, parked (no gain) |
| ai-value-net-feas | cb246292b6d62f35c0aa295602b49c7f1eea5b1d | 2026-12-12 | Value-net feasibility arm; step 2 closed |
| ai-rd-runner-alloc | 040ef95d67b027eb5f4499e9c9aa7cec9845d851 | 2026-12-12 | 4b Runner reply allocation, paused |
| measure-ceiling-1212 | bf5397f6d7fbb87bb0e437af626ec9de7318d63a | 2026-12-12 | Ceiling lockstep measurement |

## 2026-12-20: sixth one-time list (Jeff: "delete and automate")

Ran 2026-12-20 (run 50670122838, from main a8020574): all 105 archived as `archive/<branch>` and deleted;
the same run deleted 5 merged branches. List emptied afterwards. Finished measurement, count,
pair and probe branches from 12-13 to 12-19, plus branches fully inside another branch.
Kept: everything touched 12-20, the Path B branches (`ai-corp-simple*`), 12-19 builder
branches, and the parked work now on `KEEP_UNMERGED` (`ai-runner-cardpass`,
`ai-runner-cardpass-r348`, `ai-teacher-net-gate`, `ai-teacher-net-gate-r0`, `ai-dp16-behaviour`;
added the same day: `ai-corp-stake-b`, `ai-corp-gate-grade`, parked for Jeff per the Corp coordinator).

**From now on the nightly does this itself:** an unmerged branch whose last commit is 7+ days
old is tagged `archive/<branch>` (or `archive/<branch>-<sha8>` if that tag is taken) and
deleted, unless it is on `KEEP_UNMERGED` in `.github/workflows/cleanup-branches.yml`. Those
deletes are in the nightly run's log, not in this file. To keep a parked branch, add it there.

| Branch | Tip SHA | Last commit | Why it could go |
|---|---|---|---|
| ai-tree-stage0 | 3c5b89fc3794719ae40847915ca7966f498e2d3a | 2026-12-13 | fully inside ai-tree-teacher / ai-dp16-behaviour (L-53 stage 0 arms) |
| ai-odds-recount | e1ad18b507de69c0edd45af6f88a923d40d8e277 | 2026-12-13 | Odds re-count: shard summer |
| ai-rd-pf2b | b533c8d6af5882d7a865f13b3149921ab76c1c30 | 2026-12-14 | Merge remote-tracking branch 'origin/beta' into ai-rd-pf2b |
| ai-freeze-count | 52a2eded9e7a68edfe5189a80f7f5cb52a79570d | 2026-12-15 | Count ref: pressure count on the frozen Runner (beta dfb531a4 + count scripts; never merge |
| ai-rd-r337 | 586c76dd8fee127bbc740923ddb6654f34527ca6 | 2026-12-15 | R-337 closed on numbers 12-17, "parked, never merges" |
| ai-agenda-chance-count | e4f32359141352f0d6b529f471c3577803af3637 | 2026-12-15 | Count ref: R-333 arm (doc from base; never merges) |
| ai-r341-count | 4e142fa45c93aace350b0474b1814686618fd015 | 2026-12-15 | R-341 count AFTER v2 (never merges) |
| ai-r325a-count | f6a81b75a18197d43cbb3b18531202c12c58d7fc | 2026-12-15 | Merge remote-tracking branch 'origin/ai-rd-r325a' into ai-r325a-count |
| ai-corp-reply-dupes | f2ab9330836ddde40d891408e19c097a7bacba8b | 2026-12-15 | Merge remote-tracking branch 'origin/beta' into ai-corp-reply-dupes |
| ai-r337-count | 30cf17f6d19f3399f43d2a7f1de2cb6a55d69748 | 2026-12-15 | R-337 (2, WIP): the root belief reads the roots' share of this Corp's unplaced agendas |
| ai-r333-count | fa2dff471961fe064f01a3e828a1123a0dc7eac3 | 2026-12-15 | Merge commit 'eeb48cfeee5dcafb809042044454e673516904ce' into ai-r333-count |
| ai-pressure-count | 63f50dcb678733a43b6e8f3af5c30c35d3261306 | 2026-12-15 | Merge remote-tracking branch 'origin/beta' into ai-pressure-count |
| ai-rd-r338 | 32c58fd8f3cd9ad040b44fa72a15d8a9fed5812d | 2026-12-15 | fully inside ai-rd-r337 |
| ai-rd-r341 | edbd1ba0de619564c256452eb1df616087126afd | 2026-12-15 | fully inside ai-rd-r337 |
| ai-runner-cardpass-r2 | 255ef012dfeb6eadebbe5c00f1c4fa4443e294a1 | 2026-12-16 | fully inside ai-runner-cardpass-r348 |
| ai-runner-cardpass-r365 | dbd73b88ae571ac2aa4adafb2cf7db39796214e3 | 2026-12-16 | fully inside ai-runner-cardpass |
| ai-runner-cardpass-r361 | ef8d9022aab97a74751cd382c38a51ec7e5da685 | 2026-12-16 | fully inside ai-runner-cardpass |
| ai-corp-card-gaps-base | 66405dce3a592d781e2bb818a5edb61770dab9e5 | 2026-12-17 | Measurement base for ai-corp-card-gaps: beta f377b99 + points script (deleted after the ru |
| ai-rd-hq-pressure-a | 153b0d90baa76a8bf138e5a91fed7bdf28e305c5 | 2026-12-17 | R-376 A (R-373 shape): unknown ice prices the damage the Runner takes, not elective damage |
| ai-rd-r0-model | 1bdb3c1a835b0f312863911a92572f6c5a5672f2 | 2026-12-17 | R0 split, R0-model: the Runner plays shipped, the Corp model of the Runner is round-0 (cou |
| ai-rd-r0-play | db0731a417d71f747dc32ba25b31a204580b2cb3 | 2026-12-17 | R0 split, R0-play: the Runner plays round-0, the Corp model of the Runner stays shipped (c |
| ai-rd-r382-count | c8baecc82ddc5ae8d72a1c88ed0bbed31d8269d9 | 2026-12-17 | R-382 count branch (count-only, never merges): look-ahead lines hook + leaf split of early |
| ai-rd-tempo-a | 31c766250439a5cded48ed0ffc4a647babb78ed6 | 2026-12-17 | R-379 fix A (step 0 arm): the Runner prices its own grip card by card in every decision |
| ai-rd-r384-count | 6b848e40c467f6fbf944f1b16240e928780b535a | 2026-12-17 | R-384 count script: facedown Archives cards v the Runner's read (count branch, never merge |
| fix-multi-subtype-breakers | 0cfc7a4efe41282818a30b71498c9d78b64a6008 | 2026-12-17 | same patch already on beta (git cherry) |
| ai-corp-gameplan-base-cells | d4f522572c1441e769571d00cd7b3e6ba2c969b8 | 2026-12-17 | Measurement base: A0 (beta play) with the Corp gameplan fork/why-hold scripts and the big- |
| ai-corp-gameplan-probe-k | 6f9b2fdce3df86cf8f81ec14bb57e5dfaeb2ccb3 | 2026-12-17 | PROBE (not for merge): new-remote paidIce key as before the fix, fork measurement |
| ai-corp-gameplan-probe-l | 79141b8740feedefa717380120263d2cab238082 | 2026-12-17 | PROBE (not for merge): lethal central guard off, fork measurement |
| ai-corp-gameplan-no-d2 | 730f92fb6557f89a4b767c5262d869592266031f | 2026-12-17 | Revert "Corp gameplan (d) part 2: an iced asset root counts as the scoring remote in Corp  |
| ai-corp-gameplan-steal-wip | 7086a1a6130a4493003ba21b957f81333dc9b840 | 2026-12-17 | WIP measurement: Corp steal odds read the Runner's own way past (passOdds on runPrices; ca |
| ai-rd-hq-pressure-count-a | c934cfeecac912068d12d7a75c38f50a8579c4ba | 2026-12-17 | R-376 A (R-373 shape): unknown ice prices the damage the Runner takes, not elective damage |
| ai-rd-hq-pressure-r0 | fd13905f3937261e2b1bb0a799a29f98e0799869 | 2026-12-17 | R-376 R0 table arm: the Runner plays the round-0 table (count-only branch, never merges) |
| ai-rd-tempo-a-count | ddf1ace561be96f222cca7be3302d96bd43f5699 | 2026-12-17 | R-379 step 0 count branch (count-only, never merges): tempo/edge/count scripts on fix A |
| ai-tree-teacher | 1d9dfb0945f8fb1eef29cf5b9506f5091187905d | 2026-12-17 | fully inside ai-dp16-behaviour |
| ai-teacher-net | b8bd52b1972c931070dc279cce582b9d893a0e02 | 2026-12-17 | fully inside ai-teacher-net-gate |
| ai-rd-hq-pressure-d | c581c5c9e5deded9b32a32d8d7e2002c7dd03a05 | 2026-12-17 | R-376 D: a central is credited once whenever the rig breaks all its needs, an AI breaker i |
| ai-rd-r383-count | bf700b69453b62f45fc6ebba75c6038717d4746d | 2026-12-17 | R-383 count: clicks spent on each tracked card's abilities |
| ai-reactive-count | 678af7e1f78e937cade034b8be8e9c65176c26ba | 2026-12-17 | Reactive-Corp count (count-only, never merges): corp-losses m2 adds locked scoring windows |
| ai-corp-gameplan-base-beta | 3d31ebc88f25564a074a4ea96ea6173b810a74f1 | 2026-12-17 | Measurement base: cells.ts as on ai-corp-gameplan (never merges) |
| ai-runner-cardpass-r364 | c57bda90654d419234600897f04fe7a41157bd63 | 2026-12-17 | fully inside ai-runner-cardpass |
| ai-rd-hq-pressure-count-d | 0887063c2d805b75413fd1d6b90475f7be16fd2e | 2026-12-17 | R-376 D: a central is credited once whenever the rig breaks all its needs, an AI breaker i |
| ai-rd-hq-pressure-count | 6c4103ac04854d4d5b386cbe56f799cd86215d93 | 2026-12-17 | R-379 step 0: tempo count records the Runner's main-action mix and end-of-turn discards |
| ai-corp-card-gaps | 75c8a3f7e575bf7bb52de50c1fe64e8180af3ce7 | 2026-12-17 | Agency vs Prick Thyself test game: limit 900 s (C1 changes its course) |
| ai-corp-gameplan-nof191 | efc97b853d3980a2b8a4f1d09133e0c696832079 | 2026-12-18 | Measurement arm: the Corp gameplan lot without F191 (laterTurns on Corp-turn boards revert |
| ai-corp-gameplan-nohqwait | f6243914fff4947f180663dfb1bf3bf8db43451c | 2026-12-18 | Measurement arm: the remote-first fix without the HQ wait src (reverses 14c31ee5's src; ne |
| ai-corp-gameplan-rf-scoring | 5255c18bcd66d0694a65905c6d008aabafb282f0 | 2026-12-18 | Measurement arm: the empty-root rez waiver only for ice building the scoring remote (never |
| ai-corp-goal-loo | dba6e9ab13394bcb6e5a7a528554d8ffd699abcf | 2026-12-18 | why-hold: apply PLAN_OFF (leave-one-out arms on the goal tip; measurement only, never merg |
| ai-corp-gameplan-rf-scoring-nohq | f58140209bb5685ce6a71f7515f2b4b7ac7ba81b | 2026-12-18 | Measurement arm: narrow waiver without the HQ wait src (never merges) |
| ai-corp-gameplan-plain-steps | 462b80b4872be5f98a2e6d653d8092559a598c26 | 2026-12-18 | gate-calib script (copied from ai-corp-gameplan, measurement) |
| ai-rd-r392-count | 0a78c7abe3ff8b5d534fcea39fc7e88ac9a4e0ba | 2026-12-18 | R-392 count: the Runner's next turn is the next turn number |
| ai-corp-goal-loo-exposure | 3923ea309253c4f0aa58be24b9405f3a66934dd9 | 2026-12-18 | LOO arm (measurement only, never merges): F262 hqAgendasExposure leaf term off |
| ai-corp-goal-loo-gate | 57dcc2728b10cfb7ce1b2d94f679dad2902fb643 | 2026-12-18 | LOO arm (measurement only, never merges): old agenda gate's steal < hqRisk off; contest =  |
| ai-corp-goal-leak | cc48d8f14bd6fb97cd3e396711d66fdc68a85cc5 | 2026-12-18 | who-ices count (measurement only, never merges): who puts central ice down while an agenda |
| ai-corp-tempo-count2 | fb6f374047361bb7422ffd5db19d15821f100ce2 | 2026-12-18 | tempo count: Corp spend by what for, goal case, ice install order section (measurement onl |
| ai-corp-goal-loo-all | 7781f93bed20b84b0d56ee8271e218e77d74cc5a | 2026-12-18 | LOO arm (measurement only, never merges): F262 hqAgendasExposure leaf term off |
| ai-corp-stake-step0 | 3e4972441ccc14db71c567d01b87292c34dccfbb | 2026-12-18 | step 0 scratch: asset remote ice by trash affordability (Jeff 20:53Z) as a variant |
| ai-corp-tempo-count | 91db19e9798fb3e0ea52ff7afa68d596dedfa0a3 | 2026-12-18 | goal-step0: read-only step 0 of the goal-driven Corp gameplan (goal met / reachable / out  |
| ai-corp-stake-step0b | d8e3810df557f8c90be490dda120b76d4d5e087a | 2026-12-18 | step 0b v5 scratch (never merges): the remote's ice is worth carried x the share of its ho |
| ai-corp-bank-rez-step0 | 0733e80b5277d96e356fb3a2717ece625a515447 | 2026-12-19 | bank-rez step 0 (measurement only, never merges): bankShort + BANK switch in goalStep, cou |
| ai-corp-stake-b0 | 61060e71f6b59eaa6488b2f8292ea723cd0ad70d | 2026-12-19 | B0: one HQ access mix (hqMix) for the four HQ readers (play-identical) |
| ai-corp-stake-pair-base | bb5386435dc6625e337acc3112dccd576ecf2cdf | 2026-12-19 | stake pair measurement (base arm; never merges): scripts/gameplan/stake-pair.ts |
| ai-rd-r390-count | 0beccaedee1f0205d11fb78cc7a17b8af1f21089 | 2026-12-19 | R-390 count branch (count-only, never merges): trashed card proxy v rig owner, flat subrou |
| ai-corp-gate-owner | 02c3181f66138fc3abdf304e28c8ef5ca46a4b6b | 2026-12-19 | work merged as ai-corp-gate-owner-3 |
| ai-corp-ice-marginal-it1f | a730b61254ee82287f5168e159c6d40bafa073cd | 2026-12-19 | Ice priced by what the server's ice stops (Jeff 12-19 04:14Z idea, iteration 1) |
| ai-corp-ice-marginal-m-f299 | 0a2b30c7b07d63b953fe79c9b6ad98a4dec014cd | 2026-12-19 | Measurement (never merges): fit + pair scripts on f299 |
| ai-corp-steal-guess-count | ce4f4a05309c33808f1eefcc602992473f2c9733 | 2026-12-19 | S13 count (measurement only, never merges): Corp steal guess v the Runner's own run read v |
| ai-rd-split-r389 | f8e350a05f03adee6b54a536addff6018da8e45a | 2026-12-19 | R-389 approved 12-19; superseded by later split merges |
| ai-rd-split-r396 | 1bd0e5a58605b4cc0ecae066f7aeab14da9eada9 | 2026-12-19 | R-396 approved; same patch already on beta |
| ai-corp-steps-base | 485e8ad2efc8c2f7e2026b7930848e0e318dd8f0 | 2026-12-19 | Measurement base (never merges): beta 2a69ae89 + scripts/win1216 |
| ai-rd-r394-count | 92e6b2de939679c600b45efd9c0c4638ce3e4c07 | 2026-12-19 | R-394 count branch (count-only, never merges): facedown remote agenda chance, every Runner |
| ai-rd-r394-rate-base | 0f342e15a37642783c5950582e210a6874276bf5 | 2026-12-19 | R-394 run-rate count branch (base, count-only, never merges): Runner runs on unadvanced fa |
| ai-rd-r401-count | ce59cbe91ff32c7cfb3868721aa19323711c182d | 2026-12-19 | R-401 count only (never merges): probe the three cost-to-get-through owners and compare th |
| ai-corp-ice-marginal-m1 | 8ff5dcffb25eda9c1dd05753d64f699d3e2a1cd6 | 2026-12-19 | Measurement (never merges): remote-ice-fit + stake-pair scripts on ice-marginal iteration  |
| ai-corp-gate-owner-m | 7ef438ea9b1a73ebd5bd0705a28cca0b8cbc3ce1 | 2026-12-19 | measurement for gate-owner (merged as -3) |
| ai-corp-ice-marginal-m-f299it2 | 9a9d4860ce39f05ed064d0aa441d041a4f65fcae | 2026-12-19 | Measurement (never merges): fit + pair scripts on f299it2 |
| ai-corp-ice-marginal-m-it1f | 5cd7104689cd032cf38db11398c402bbe598527d | 2026-12-19 | Measurement (never merges): fit + pair scripts on it1 over F299 |
| ai-corp-pair-v2 | 43f1b438dd8da8bd2c0f577da5e74e9e07375434 | 2026-12-19 | stake-pair: stolen agendas by where the run was (measurement only, never merges) |
| ai-corp-split-rows-m | 0cc9d276c96196fc16efde25823c048bdf859cf7 | 2026-12-19 | Measurement (never merges): pair scripts on split rows (F295 + F296) |
| ai-rd-split-r388 | a4580abc219c779461f9d9cf6183ca5b3dc6b689 | 2026-12-19 | R-388 superseded by r388b (merged) |
| ai-corp-f296a-m | 6caafcc928655d681083741260d8d7fe71e8a76d | 2026-12-19 | stake-pair: stolen agendas by where the run was (measurement only, never merges) |
| ai-corp-agenda-floor-meas | 0f817e7525f639dbf31e06137752f0ae448a43ef | 2026-12-19 | Measurement (never merges): agendaWorth floor F (never below 0 to its owner) |
| ai-corp-icem-meas | f44fc3e4a09e3f18d500e14cb8436d3dbab241cb | 2026-12-19 | Ice marginal iteration 2: remote ice priced by what it stops, by money (Jeff 12-19 04:14Z  |
| ai-rd-r391-count | 1bf8c67614fb7123cf581e0365d5df9f8c658f22 | 2026-12-19 | R-391 count branch: leaf steal delta v walk steal price (beta, label, Jeff's games) |
| ai-corp-agenda-floor-x | ff8d407d9990cda0dc71571fcd656dd084b15aae | 2026-12-19 | agendaWorth floor + steal exposure (F2 arm): the floor, and a steal before the score charg |
| ai-rd-r399-count | 62c2737fe2439f67ead31a7e5b404f417fa4b77e | 2026-12-19 | R-399 step 0 (count-only): zone reads with the iced-remote factor off and on, v truth |
| ai-rd-split-r400 | b26e733eaae9fa980e0544069f1b53526ad5ba76 | 2026-12-19 | R-400 DONE, merged to beta |
| ai-corp-ice-marginal-m2 | c1d39780822b58047f9918e30b06d37b6889c8f3 | 2026-12-19 | Measurement (never merges): fit + pair scripts on ice-marginal iteration 2 |
| ai-corp-stake-b-m | 9b4e823ef09e6d66e91762e3ad3beb614e55d6c2 | 2026-12-19 | Measurement (never merges): fit + pair scripts on ai-corp-stake-b |
| ai-corp-advance-paid-m | 582d2be9564cb2b0a973dc3759569018d79a1ef2 | 2026-12-19 | Measurement (never merges): fit + pair scripts on lead 6 |
| ai-corp-steal-guess-count-a | a59bae19b075565fd1389d8220178f12d77ba355 | 2026-12-19 | S13 count (measurement only, never merges): Corp steal guess v the Runner's own run read v |
| ai-rd-split-r388-loo | 0f886b3fc475ab8442e4ee75d291aa9d4d093d56 | 2026-12-19 | R-388 leave-one-out arm (measurement only, never merges): part (a) alone, tagDamage 0 |
| ai-corp-f296b-m | a88a2e718586d0b8686db81f6daa1da5c98f7045 | 2026-12-19 | stake-pair: stolen agendas by where the run was (measurement only, never merges) |
| ai-corp-gate-owner-2 | 0b614c1c5b720e7050505630684470c7e513507f | 2026-12-19 | work merged as ai-corp-gate-owner-3 |
| ai-rd-r387-count | 73fbc39f15076304ba1ceb933f46c2e8d5694295 | 2026-12-19 | R-387 count: the unrezzed-ice pass split reads runs.ts corpRezzes (count branch, never mer |
| ai-corp-stake-bnp-m | 6e6e01e4093ff5a903fc82e79987d23f6cbabab3 | 2026-12-19 | Measurement (never merges): fit + pair scripts on ai-corp-stake-bnp |
| ai-rd-r397-count | 0b7042b0d54f7c85783527704ad6b54520f4073d | 2026-12-19 | R-397 step 0 count: the new read beside beta's (count-only switch; never merges) |
| ai-corp-squeeze-meas | ac2e7f20fb271ceea7c6f04023417ac3d00b523c | 2026-12-19 | Measurement (never merges): squeeze rez alone, no step filter in core.ts |
| ai-rd-r394-rate-arm | 3c410616ffd9c943c459837e4001e1f781c13ef2 | 2026-12-19 | R-394 run-rate count branch (arm, count-only, never merges): Runner runs on unadvanced fac |
| ai-rd-split-r390 | f700008dfb9b2e20c725136fb9c9725505bd7181 | 2026-12-19 | R-390 DONE, merged to beta |
| ai-corp-stake-pair-a | 51fdf54a191a077e345a5c0f06ed335f4d7443d4 | 2026-12-19 | stake pair measurement (a arm; never merges): scripts/gameplan/stake-pair.ts, goalStep cre |
| ai-corp-stake-pair-ab | 0dd00234f3ee18ba9b321fb3daebc86b4535010f | 2026-12-19 | stake pair measurement (ab arm; never merges): scripts/gameplan/stake-pair.ts |
| ai-corp-steps-f-meas | 21c66be99d4c3f2a6f2061625e01879bf96b1ad0 | 2026-12-19 | Measurement (never merges): agendaWorth floor F (never below 0 to its owner) |
| ai-corp-steps-fit-meas | 20bbb0ccbfec9410ce105fdbb3598bb94197213a | 2026-12-19 | Corp gameplan steps: remote ice that fits the rig (lessons S4; one owner iceFit.ts, shared |
| ai-corp-steps-meas | e7881d90c439fe79c91319f5afdf05a93e149f86 | 2026-12-19 | Corp gameplan steps: asset cover ahead of the scoring remote's ice while no agenda waits f |
| ai-corp-steps-walk-meas | 32f8e4c063b8d6fe72b4c2ce3abedddd9a3eae62 | 2026-12-19 | Corp gameplan steps: the lock and fit tests read the hold walk (iceFit.ts, the clean-sheet |
