# Requested services, screens and checks

The letters follow the scope list in RFQ QC 60102-220730910. The demo shows an approach. It doesn't replace the quote, résumé, references or proof of qualifications the RFQ asks for.

| Requested service | Where to see it | Checked by |
|---|---|---|
| Direct the statewide AAPI report | Statewide report; Staff, Milestones | `staff.spec.ts` |
| a. Identify and acquire datasets | Staff, Data review and Census mapping. Sources are simulated | `test_workflows.py` |
| b. Download, clean, transform, organize, analyze | Staff, Data review; Analyze | `test_workflows.py`, `test_query.py` |
| c. Maps, charts, visualizations | Explore; Analyze; Statewide report | `explore.spec.ts`, `builder.spec.ts` |
| d. Technical help for community organizations, including the Incubator Program | Staff, Research requests, with a printable response. The request is fictional | `staff.spec.ts` |
| e. Maintain the Localized History Project Archive website | Archive; Staff, Archive editor. This is a sample archive, not the college's site | `archive.spec.ts`, `staff.spec.ts` |
| f. Digital exhibits, interactive maps, public research content | Exhibits; Connections; Explore | `archive.spec.ts` |
| g. Dublin Core metadata | Each archive object, under Dublin Core metadata, with a JSON download | `test_data.py`, `test_workflows.py` |
| h. Usable on desktop, tablet and phone; searchable; accessible; deliverables | Every page; Search; CSV, image and print output | `pages.spec.ts` at 390, 768 and 1440 pixels |
