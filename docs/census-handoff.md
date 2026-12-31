# Moving to real Census data

The demo makes no Census request and holds no Census figures. This guide lists what has to be decided and checked before it could.

## County totals: ACS five-year tables
- Table B02001 gives total population (`_001E`), Asian alone (`_005E`) and Native Hawaiian and Other Pacific Islander alone (`_006E`). Each has a margin of error in a matching `M` column.
- The two "alone" columns leave out multiracial people. Their sum is not a full AAPI count. Researchers must approve the group definition first.
- Don't add margins of error together. Keep suppressed and annotated values as unavailable, never zero.
- Keep county codes as text: state 36 and county 081 make 36081. Census tract codes have 11 characters.
- Compare only five-year periods that don't overlap, with matching definitions and boundaries of the right year.

## Custom questions: ACS microdata (PUMS)
- A cross-tab such as birthplace by age by earnings needs PUMS, with its person weights and replicate weights.
- Its smallest area is the PUMA, not the county or neighborhood. Show "Unavailable at this geography" where there is no supported link.
- Possible sources for the main fields: age `AGEP`, birthplace `POBP`, ancestry `ANC1P` and `ANC2P`, language at home `LANP`, education `SCHL`, employment `ESR`, annual earnings `PERNP`, personal income `PINCP`, household income `HINCP`, and owning or renting `TEN`. The data dictionary on the Methods page names the same codes.
- For the county, the nearest is `PUMA`, which gives areas, not counties. For the sample AAPI group, the nearest are the race recodes `RACASN`, `RACNH` and `RACPI`, which use a different definition.
- In the 2020–2024 file, birthplace code 217 is Korea. It can't support a claim about South Korea alone. Birthplace and ancestry are different questions.
- Check the codebook, who was asked, dollar adjustment and top-coding for the exact release.
- Set a reviewed rule for small groups. The demo hides sensitive groups under five profiles, but someone could still work some out by subtracting from a total.

## What would change in the software
Use a separate controlled data service with named accounts and roles, reviewed totals only, and an audit record. Remove the record inspector, which exists only because these people are invented.

## Sources
- [ACS five-year table list, 2024](https://api.census.gov/data/2024/acs/acs5/groups.html) and [table B02001](https://api.census.gov/data/2024/acs/acs5/groups/B02001.html)
- [Comparing ACS data](https://www.census.gov/programs-surveys/acs/guidance/comparing-acs-data.html)
- [ACS microdata](https://www.census.gov/programs-surveys/acs/microdata.html) and its [age](https://api.census.gov/data/2024/acs/acs5/pums/variables/AGEP.json), [earnings](https://api.census.gov/data/2024/acs/acs5/pums/variables/PERNP.json), [birthplace](https://api.census.gov/data/2024/acs/acs5/pums/variables/POBP.json) and [person weight](https://api.census.gov/data/2024/acs/acs5/pums/variables/PWGTP.json) variables
- [PUMA geography](https://www.census.gov/programs-surveys/geography/guidance/geo-areas/pumas.html) and [TIGER/Line boundaries](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html)
- [Commuting flows (LEHD)](https://lehd.ces.census.gov/data/)

These links come from the project brief and were not opened during this build.
