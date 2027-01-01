# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2027-01-01 · On the Face Swap home page the viewfinder's corners stay clear so no text sits over them. — owner's words: "Keep home viewfinder corners clear of the text" — examples, not rules: home viewfinder corners — why: The viewfinder is the site's signature element and text crowding its corners spoils it. (from owner)
- 2027-01-01 · File extensions in the guides keep a space before them. — owner's words: "retain spaces before file extensions in guides" — examples, not rules: spaces before file extensions — why: The operator wants the guide copy left spelled that way rather than corrected. (from owner)
- 2026-12-27 · Face Swap 保留本机（浏览器端）处理、免费匿名使用、原有定价权益和安全检查，不做云处理或加门禁。 — owner's words: "保留本机处理、免费匿名、原价权益及原安全检查。" — examples, not rules: 本机处理; 免费匿名; 原安全检查 — why: 操作者要求在修复功能缺陷时这些既有定位保持不变。 (from owner)

## Never do
_(none yet)_

## Product decisions
- 2026-12-21 · Maker chose build: The site compiles: `next build` passes with zero TypeScript errors and zero module-not-found errors, so the version can deploy. Specifically: (1) create compone — why: The build check failed with 10 pure compile-level faults (1 missing module, 4 prop-shape mismatches, 5 type/name errors in SiteChrome) — all in code, none in the plan or design. The engineer ran out of rounds before clearing them; a fresh e [seen 2×] (from run_b0df977b-df9)

## Open issues
- 2026-12-30 · QA keeps finding: build-gate:/:tool-sample-failing:photo-face-swap/jpeg-output: the built tool does not give what this acceptance sample expects ("[data-tool-output]" data-state="error") — the tool shows "clicked <button — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_a1fcd435-bee-infra-qa)
- 2026-12-30 · QA keeps finding: build-gate:/:tool-sample-failing:photo-face-swap/no-face-found: the built tool does not give what this acceptance sample expects ("[data-tool-status]" reads "The face models could not be loaded. Check y — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_a1fcd435-bee-infra-qa)
- 2026-12-29 · QA keeps finding: route-1:jtbd-e2e-failed:face-swap:photo-face-swap:sample:sample-pair:acceptance_failed:photo-face-swap:sample-pair: "[data-tool-output]" data-state=null — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_f81e6357-a48-infra-qa)
- 2026-12-29 · QA keeps finding: build-gate:/:tool-sample-floor:photo-face-swap/sample-pair: QA plays this sample of the main tool on the preview and holds the launch when it fails, and this build fails it ("[data-tool-output]" data-st — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_f81e6357-a48-infra-qa)

## Lessons
_(none yet)_
