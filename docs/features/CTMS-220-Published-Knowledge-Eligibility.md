# CTMS-220 published knowledge eligibility

Final pre-merge verification on 1 December 2026 used the existing local PostgreSQL corpus and the configured Gemini service.

## Confirmed causes and recovery

The database had three current published PDFs and 212 chunks across three active READY sets. Their source versions, titles, input revisions, checksums, quality reports and 384-dimensional embedding profiles matched. All three had recorded Admin source confirmation. The configured host list was empty and neither configured checksum matched these PDFs, so an allowlist-only check excluded all three.

The old RAG repository admitted 212 chunks to the corpus scan, across three published sources with zero verified AI grants. It treated source verification for preparation as permission to answer questions. Publication and preparation already allowed unreviewed documents, and the database froze all published rights and licensing metadata. The existing Admin workflow therefore had no way to record permissions for a published version without replacing it. The branch's offline safety-source adapter supplied zero guidance units, and the selector also required a matching allowlist entry.

| Measurement | Existing environment before recovery | After recovery |
| --- | ---: | ---: |
| Current published documents | 3 | 3 |
| Active READY chunks | 212 | 212 |
| Documents with verified AI usage permission | 0 | 2 |
| Chunks authorized and retrievable by AI | 0 | 120 |
| Corpus chunks admitted to search before the question filters | 212 | 120 |
| Documents with a recorded offline text grant | 0 | 1 |
| Documents with a recorded whole-PDF offline grant | 0 | 0 |
| Offline guidance units supplied | 0 | 0 |

The Admin workflow recorded two text-only AI usage grants, a distinct HSE offline text grant and one unresolved rights decision. The NPS and VNRC offline text grants remain unset. A digest over the active pointers, chunk IDs, embedding IDs and vector values matched before and after the rights updates. The rights updates kept each PDF version and its publishing history intact.


### What prevented answers

The 212 count measures the corpus admitted before scoring for any particular question. Verified AI usage rights were zero at that point. For each request, SQL scores the admitted corpus and returns up to 128 rows above the lower similarity floor. The language and relevance filter selects from those rows, then the tokenizer, whole-item completeness check and source revalidation determine the final generation context. The generator and its grounding verifier run only after that context is accepted. The returned citations are a subset of that context.

The local database retains one successful pre-review answer. It stored five retrieved context chunks and cited all five. This disproves a blanket pre-fix outage from source rights. Failed requests do not create answer rows and the original failing request IDs and logs were unavailable, so a single cause cannot be assigned to every historical failure.

The earlier CTMS-068 reproduction identified one specific defect for natural Vietnamese hiking-preparation questions. The old bilingual rule required a recognized concept, so it discarded relevant English NPS passages even above the similarity floor. That earlier fix is already in the current branch baseline. In the final run a distinct Vietnamese HSE training question admitted the current 120-chunk corpus and ended with zero selected context because its first-aid training topic has no matching cross-language corroboration. The English HSE equivalent reached generation, then the API rejected its cited excerpt because it contained an embedded URL. Other live requests timed out after assembly or were refused upstream. Source rights were an authorization defect independent of these request-level failures.

A read-only replay loaded the pre-change RAG repository and source policy from Git, restored each source's historical rights from its first audit record in memory, and queried the same PostgreSQL chunks with the pinned multilingual encoder. The columns show corpus chunks admitted, SQL-ranked candidates returned, candidates selected by the relevance filter, and whole chunks accepted into final context.

| Question | Previous admitted / ranked / relevant / final | Current admitted / ranked / relevant / final |
| --- | --- | --- |
| tôi sắp đi trekking, tôi cần chuẩn bị cái gì | 212 / 128 / 5 / 0 | 120 / 120 / 5 / 5, 886 tokens |
| Trước khi đi bộ đường dài, tôi nên báo cho người thân những thông tin gì về chuyến đi? | 212 / 128 / 5 / 0 | 120 / 120 / 5 / 5, 781 tokens |
| Hướng dẫn sơ cứu nơi làm việc có thay thế việc đào tạo sơ cứu không? | 212 / 128 / 5 / 0 | 120 / 106 / 0 / 0 |
| What does basic first aid at work say about assessing the situation before helping? | 212 / 128 / 5 / 5, 993 tokens | 120 / 106 / 5 / 5, 993 tokens |

Each of the three Vietnamese requests reproduced against the pre-change code ended at `INCOMPLETE_EVIDENCE`. Its selection included VNRC excerpts but omitted two continuation chunks from the same source items. The whole-item check rejected the entire context before generation. With the VNRC source excluded on verified rights, the two NPS questions accepted a complete five-chunk context. The Vietnamese HSE training wording now stops earlier at `NO_MATCH`, because the English passage has no applicable bilingual corroboration rule for that question. The prior HSE draft and provider outcomes below are separate from these retrieval failures.
## Exact PDF rights decisions

### Hướng dẫn sơ cứu cơ bản · Health and Safety Executive

- Official PDF SHA-256 `cab692168f7f0b39b2a8fffe047dc05947e0301ebc77af355b423104465fca4d`. HSE identifies the leaflet as INDG347, revised 2017. The downloaded PDF carries print code `J003982415 01/23` and Crown copyright 2017 on page 4. [Official HSE PDF](https://www.hse.gov.uk/pubns/indg347.pdf) · [HSE publication listing](https://www.hse.gov.uk/firstaid/publications.htm)
- HSE applies the Open Government Licence to Crown material on its site. The licence permits copying and adapting that text, supporting extraction, chunking, embeddings, retrieval and grounded responses with attribution. The source citation includes HSE's prescribed attribution and links to the licence. These rights cover Crown text. HSE identifies its logo and potentially third-party visual material as excluded. The Admin record carries no offline grant for the whole PDF. [HSE copyright policy](https://www.hse.gov.uk/help/copyright.htm) · [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/?adhoc_referrer=4192100824862)

### Trip Planning Guide · National Park Service

- Official PDF SHA-256 `4f722870828c8b9b129c6b8d5447c4cda2a75aa4134a23e9ec0f9eafa4d0b271`. The December 2022 guide credits the National Park Service, U.S. Department of the Interior, and includes NPS Form 10-1700. The official PDF has no text copyright reservation. [Official NPS PDF](https://www.nps.gov/subjects/healthandsafety/upload/Trip-Planning-Guide-Package-508c.pdf) · [NPS publication page](https://www.nps.gov/subjects/healthandsafety/trip-planning-guide.htm)
- The NPS ownership policy treats agency-authored material as generally public domain under U.S. law, subject to applicable law. The recorded AI permission relies on that policy for the guide's agency-authored text and forms. Citations credit NPS and link to its policy. The Arrowhead emblem requires separate permission, and NPS excludes material protected by third-party rights. The PDF contains imagery, and image rights could not be established for the complete package. The Admin record carries no offline grant for the whole PDF. [NPS ownership and trademarks policy](https://www.nps.gov/aboutus/disclaimer.htm)

### Phòng ngừa thảm họa · Vietnam Red Cross

- Official DMC-hosted PDF SHA-256 `3bc2606c4584020aaf252aebc763832061aa392e8197dceff030a2b762c6fbbc`. The cover identifies the Hue, August 2012 edition as internal circulation. Page 2 credits the German Red Cross team in Hue and the Hue provincial Red Cross as co-authors, with input from the Vietnam Red Cross. The PDF also includes Red Cross marks, photos and material referencing other publications. No applicable reuse licence was found for this edition or its incorporated materials. The 92 READY chunks are excluded from AI and offline use pending rights evidence from the relevant holders. [DMC-hosted PDF](https://dmc.gov.vn/uploads/thu%20vien%20tai%20lieu/Ref16%20Disaster%20preparedness%20training%20for%20households%20%28VNRC%29%20VN.pdf) · [Red Cross regional copy](https://www.rcrc-resilience-southeastasia.org/wp-content/uploads/2016/03/Ref16-Disaster-preparedness-training-for-households-VNRC-VN.pdf)
- A replacement for household flood preparation is the New Zealand National Emergency Management Agency's *Floods* guidance. Its site applies CC BY 4.0 to agency-owned materials with stated exceptions. A Vietnamese version for CTMS should preserve attribution and adapt local alerting, contact and evacuation references. [Floods guidance](https://getready.govt.nz/emergency/floods) · [Reuse policy](https://er.getready.govt.nz/about-this-site)


### Redistribution by output

| Scope | HSE INDG347 | NPS December 2022 guide |
| --- | --- | --- |
| Whole original PDF | Separate grant absent. HSE expressly requires prior written permission for its logo and the PDF contains visuals whose ownership was not established. | Separate grant absent. The Arrowhead and unverified embedded visuals prevent clearing the complete PDF. |
| Publisher-authored text and extracted offline guidance | OGL v3 expressly permits copying, publishing, distributing and adapting Crown content in any medium. CTMS may redistribute standalone Crown text or faithful extracted guidance with the HSE attribution, OGL link and source cautions. The use must avoid misleading presentation and implied endorsement. | NPS-authored text and forms may be copied, distributed and adapted under U.S. public-domain rules. NPS qualifies reuse by applicable law. U.S. legislative history explicitly leaves protection abroad open. The sources establish no worldwide grant for CTMS distribution in Viet Nam, so that offline text scope remains pending. |
| Illustrations and photos | Exclude third-party and unverified visuals. The recoverable HSE chunk set references text items only. | Exclude third-party and unverified visuals. The NPS set references text and a table. |
| Logos and trademarks | Exclude the HSE logo and any separately protected marks. | Exclude the Arrowhead, secondary marks and other protected marks. |
| Translation and adaptation | OGL permits adaptation of covered Crown text, including translation with attribution. The recorded scope is for text excerpts. The existing translated-PDF workflow still requires its own applicable rights and provenance. | NPS-authored text is adaptable under the U.S. public-domain basis. Translation for offline distribution in Viet Nam has the same territorial clearance gap. |

Sources [HSE copyright policy](https://www.hse.gov.uk/help/copyright.htm) · [OGL v3 terms](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) · [National Archives guidance](https://cdn.nationalarchives.gov.uk/documents/information-management/ogl-user-guidance.pdf) · [NPS ownership and trademarks](https://www.nps.gov/aboutus/disclaimer.htm) · [U.S. Copyright Office §105](https://www.copyright.gov/title17/92chap1.html#105) · [House report on protection abroad](https://www.copyright.gov/history/law/clrev_94-1476.pdf#page=59)
## Live retrieval and answers

The live run used the pinned multilingual E5 small model and stored 384-dimensional embeddings, the existing 0.80 same-language and 0.74 cross-language score floors, and the existing 1,200-token context limit. The normal answer service assembled original passages, ran Gemini, validated citations and persisted successful answers after rechecking that their evidence was current.

| Live question | Result |
| --- | --- |
| Tôi nên chuẩn bị và mang theo những gì trước khi đi bộ đường dài? | Answered in Vietnamese using the NPS guide, pages 1, 3, 4 and 10. Five chunks, 870 context tokens, top cosine 0.819. |
| Trước khi đi bộ đường dài, tôi nên kiểm tra dự báo thời tiết như thế nào? | Answered in Vietnamese using the NPS guide, pages 2, 3 and 5. Five chunks, 738 context tokens, top cosine 0.835. |
| Trước khi đi bộ đường dài, tôi nên báo cho người thân những thông tin gì về chuyến đi? | Answered in Vietnamese using the NPS guide, pages 1, 4 and 10, on retry after a provider timeout. Five chunks, 781 context tokens, top cosine 0.822. |
| What should I share with my trusted contact before a hiking trip? | Answered in English using the NPS guide, pages 4, 6 and 8. Five chunks, 611 context tokens, top cosine 0.889. |
| What items should I pack from the ten essentials checklist for my hike? | Answered in English using the NPS guide, pages 4 and 12. Four chunks, 1,177 context tokens, top cosine 0.902. |
| What does basic first aid at work say about assessing the situation before helping? | Live Gemini returned a grounded English first-aid answer citing HSE page 2 alone. Five context chunks, 993 tokens, top cosine 0.849. The answer preserved the emergency notice and summarized checking personal and scene safety before helping. |
| Does the HSE leaflet on first aid at work replace effective training? | Four context chunks, 1,170 tokens. Gemini returned a verified draft citing the HSE excerpt, then the API rejected the citation because the excerpt contains an embedded URL. |
| What does the HSE first aid at work leaflet say about making the area safe before helping a casualty? | Four complete context chunks, 1,181 tokens. The generation service returned REFUSED. Its response does not identify whether draft filtering, draft refusal or semantic verification denied the answer. |
| Theo hướng dẫn, cần chuẩn bị gì trước khi sơ cứu tại nơi làm việc? | Five complete context chunks, 919 tokens, top cosine 0.884. Vietnamese retrieval found HSE pages 1–2. The generation service returned REFUSED. |
| Hướng dẫn sơ cứu nơi làm việc có thay thế việc đào tạo sơ cứu không? | Vietnamese query returned NO_MATCH with zero context and no provider request. |
| According to the HSE first aid at work leaflet, what is the first thing a first aider should do before approaching a casualty? | Retrieved HSE pages 1 and 4 among the live evidence. The answer was withheld by the answer safety checks. |
| Is the HSE leaflet Basic advice on first aid at work intended to replace effective first-aid training? | Four context chunks, 881 tokens. The generation service timed out on both attempts. Retrieval took about 0.2 seconds. The provider service returned HTTP 504 at its configured 6-second deadline, which covers token counting, drafting and verification. The affected stage was not logged. |
| Theo hướng dẫn cho hộ gia đình, cần làm gì trước khi sơ tán vì lũ? | Returned insufficient context without citations. The VNRC PDF was excluded from the 120-chunk authorized corpus. |

Three additional Vietnamese HSE scene-safety questions each accepted a complete five-chunk context, with HSE page 2 among the passages, top cosine 0.859–0.878 and 708–956 tokens. Generation returned one refusal, one timeout and one service-unavailable result. The verified HSE success in this run is the English answer above.

All HSE references in the active set point to text items. The NPS references point to text and one table. Source logos and image assets never enter these retrieval results.

The normal HTTP entry points were also exercised with the existing local accounts. Admin and Camper login both returned 200. The document diagnostic returned 200 to Admin and 403 to Camper. Camper's Vietnamese trusted-contact question returned HTTP 200 with NPS pages 4 and 10, and the separate citation lookup returned both citations. The local verification API ran with the knowledge worker disabled to keep background ingestion out of this check.

## Tests

| Check | Result |
| --- | --- |
| API unit tests | 401 passed across 23 suites |
| PostgreSQL integration tests | 96 passed across four suites. The additional offline suite passed 17 of 17 after bringing its isolated fixture columns and embedding schema up to date. |
| API HTTP end-to-end tests | 22 passed across 3 suites |
| Admin web tests | 53 passed across 5 suites |
| Flutter survival chat tests | 28 passed in the preceding verification, with no mobile changes during final review |
| API and web TypeScript, Biome and Git whitespace checks | Passed |

The PostgreSQL and HTTP cases cover rights recovery using the existing set, independent offline and AI grants, stale Admin writes, Admin-only diagnostics and permission changes, and continuity during version replacement.

## Implementation and integration

- The Admin document detail reports current publication, source verification, rights by use, active READY set integrity, source locale and embedding compatibility. Internally, an empty eligible corpus and insufficient relevance have distinct outcomes. Camper responses retain the existing localized fallback.
- An audited rights update uses the document's existing lock and version revisions. The database allows only licensing fields and rights metadata to change for the current publication. A replacement version must have a valid prepared set and retain each already available consumer permission before it can replace the current one. The Admin can also withdraw an existing permission explicitly.
- CTMS-221 uses the existing document decision through `publishedSourceIssue(version, currentVersionId, "OFFLINE_TEXT")` and checks current READY provenance at consumption. The legacy `OFFLINE` purpose still gates the original PDF. A text grant cannot return an original PDF. Source verification and scoped rights stay in Admin document management. Content suitability, hazard applicability, complete evidence and attribution remain consumer checks. The current adapter still supplies zero authoritative offline guidance units, and this branch adds no per-consumer or per-trip rights approval.

## Migration and deployment

Apply 1799200000000 first for auditable updates to the current publication, then 1799300000000 for independently scoped offline text rights. Deploy the updated API and Admin web together. Existing rights default to no text grant when the optional field is absent. No migration infers a text grant from AI use or whole-PDF rights. Review active grants before rollback, since older constraints cannot represent an offline-text-only publication. Existing document revisions, active-set pointers and vectors require no backfill.

## Modified files

| Area | Files |
| --- | --- |
| Database | `services/api/src/migrations/1799200000000-ReviewPublishedSourceRights.ts`, `services/api/src/migrations/1799300000000-AllowOfflineSourceTextRights.ts` |
| Document policy and workflow | `source-policy.ts`, `survival-source-reader.service.ts`, `survival-documents.{service,controller,repository,module}.ts`, `survival-documents.types.ts`, `dto/source.dto.ts` under `services/api/src/modules/survival-documents/` |
| Knowledge consumers | `rag.{repository,types}.ts` and `rag-retrieval.service.ts` under `services/api/src/modules/rag/`, `knowledge-chunks.repository.ts`, `offline-packages/package-policy.ts` and `ai-answers/ai-answers.types.ts` under `services/api/src/modules/` |
| Admin web | `SourceDetail.tsx`, `SourceRightsPanel.tsx`, `useSourceWorkspace.ts`, `types.ts` and `SurvivalDocumentsPage.test.tsx` under `apps/web/src/features/survival-documents/` |
| Camper mobile | `apps/mobile/lib/features/camper/data/survival_chat_api.dart`, `apps/mobile/lib/features/camper/presentation/camper_ai_assistant_screen.dart` |
| API unit tests | `document-publication.service.spec.ts`, `survival-source-reader.service.spec.ts`, `knowledge-draft-lifecycle.spec.ts`, `package-policy.spec.ts`, `rag-publication.policy.spec.ts` and `rag-retrieval.service.spec.ts` |
| API database and HTTP tests | `document-version-lifecycle.integration-spec.ts`, `knowledge-chunks.integration-spec.ts`, `survival-documents.integration-spec.ts` and `survival-documents.e2e-spec.ts`, `offline-packages.integration-spec.ts`, `support/offline-package-fixture.ts` under `services/api/test/` |
