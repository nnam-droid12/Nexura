# Nexura evaluation on real public Jira data

> Draft v0, 2 December 2026. Reproduce with `node eval/download.mjs …` then `node eval/run.mjs`.
> Engine: the **same `@nexura/core` the Forge app ships** (pre-filter → deterministic rules extractor → verifier → state machine). **No AI was used. Cost: $0.**

## Data
| Source | What it is | Issues | Comments | Comments by staff |
|---|---|---|---|---|
| **Atlassian's public Jira** (jira.atlassian.com: JRASERVER, JSWSERVER, JSDSERVER) | A real vendor answering real customers about bugs, with fix versions that really moved | 415 | 11,792 | 225 |
| **MongoDB's public Jira** (jira.mongodb.org: SERVER) | Engineers answering users about fixes and releases | 400 | 1,304 | 596 |
| **Total** | | **815** | **13,096** | **821** |

Issues were selected by JQL for forward-looking phrases ("will be fixed in", "planned for", "targeted for", "scheduled for", "will be available in", "will ship"), updated since 2018/2019. Staff are identified objectively by their `@atlassian.com` / `@mongodb.com` account emails; every other account is treated as a customer. Quoted text (`{quote}` blocks) is removed so a customer's words are never read as a promise.

(The original plan used Apache's Jira; issues.apache.org no longer accepts connections from this network, and Atlassian's own tracker is a closer match to Nexura's audience anyway.)

## Results
| Measure | Value |
|---|---|
| Comments screened out by the deterministic pre-filter (never need deeper processing, or AI) | **99.5%** (13,037 of 13,096) |
| Promises recorded | **35** |
| "Possible promise, confirm?" (hedged, vague, or a version Nexura cannot date) | **33** |
| Promises whose outcome is already decided in the issue history | **23** (10 broken, 13 kept) |
| Nexura's verdict vs. that history | **23 / 23 agree** |
| Broken Atlassian promises: median time until the customer heard anything (next comment or resolution) | **≈ 12 days** (n = 9) |
| Broken promises where the customer was never told | **1** |

**What the lead-time number means:** in each of those cases, Nexura would have raised an internal alert and drafted an honest update within seconds of the change. Without it, the customer waited about two weeks, or never heard.

### Real examples (Atlassian's public Jira)
- **JRASERVER-67079**: *"Jira 8.3.0 is planned to be released at the end of June"*. The fix landed on 22 July. Nexura: broken ("done on 2019-07-22, after the promised 2019-06-30"). The customer heard 12 days later.
- **JRASERVER-59074**: *"the fix will ship in JIRA Server 7.0.4 and is planned to go out on the Cloud update scheduled for the 11th of January 2016"*. Nexura: broken (the date passed with the issue not done).
- **Correctly refused as facts** (shown as "possible, confirm?"): *"will be released shortly"*, *"in the near future"*, *"we will not be ready for the deadline set for Certified Partners"*, *"This is fixed in 2.0"* (no release date known).

## Honest limitations and failure cases
1. **"Update" promises are judged as delivery promises.** *"Expect to receive an update on our progress within the next 6 weeks"* is a promise to **communicate**, but the state machine judges every dated promise by whether the work was done. Several of the 10 "broken" outcomes are of this kind. **Fix in progress:** a dedicated *update* promise kind, kept when the team posts on the ticket before the deadline.
2. **Third-party plans read as ours.** *"Gmail's end-of-support was planned to happen in two phases… June 2020"* describes Google's plan, not an Atlassian commitment. *"I will feed that back into the team tomorrow"* is an internal action, not a delivery.
3. **Small decided sample.** Only 23 promises have a decided outcome. Agreement is against a ground truth computed from the same issue history (fix-version removals, Won't Fix, release without the fix, resolution after the date). That validates the state machine, not the extractor.
4. **Precision and recall need human labels.** `eval/labels/to-label.csv` lists all 68 recorded and possible promises for labelling. Recall also needs a labelled sample of comments the pre-filter dropped. Both are the next step.
5. **The AI path was not evaluated.** The optional Forge LLM extractor is billed per call, and this evaluation deliberately ran at zero cost.

## Next
- Label the 68 candidates → extraction precision. Label a random 200 dropped staff comments → pre-filter recall.
- Add the *update* promise kind and re-run.
- Widen the window (more projects, more years) to grow the decided sample.
