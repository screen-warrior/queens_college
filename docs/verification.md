# What was checked

December 29, 2026, on Windows 11 with an Intel Core Ultra 9 185H, 31.5 GB of memory, Python 3.12.4 and installed Chrome.

## Ran and passed
- **Service, data and calculations:** 231 tests, plus 14 of 14 original v3 figures.
- **Interface:** 9 unit tests, type check, style check and production build.
- **Browser:** 84 tests against the real service. They cover signing in and out, building the same question by dragging and by keyboard, undo, touch menus, map controls, search, connections, publishing, reset, and the script in `DEMO.md`. Each page test also fails on a console error or a request to another site.
- **Accessibility:** automatic axe checks on 20 addresses at 390, 768 and 1440 pixels, with no findings. This is not a certification.
- **By eye:** screenshots of the main screens at desktop size and a selection at 390 and 768, plus printed report, analysis and response pages.

## Timings on the full dataset
1,000,000 people in 353,107 households. Database size 265 MB.

| Measure | Result |
|---|---|
| Build the data | 20.5 to 24.6 s, 490 MB of memory at peak |
| Question by county | 141 ms typical, 152 ms slowest of 12 |
| Share of each county | 97 ms, 99 ms |
| Median earnings by county | 328 ms, 345 ms |
| County by single year of age | 380 ms, 408 ms |
| Households by county | 29 ms, 30 ms |
| Import, review and publish | 0.19 s |
| Reset | 0.14 s |
| Service memory at peak | 166 MB |
| Main pages in Chrome, until the network was quiet | 1.0 to 1.7 s |

Service timings leave out the network. Page times include a half-second wait for quiet.

## Simulated
All people, households, areas, organizations, routes, jobs, archive objects, research requests and milestones. Census mapping reads a made-up local file.

## Not checked
- Hosting: the container, Caddy setup, a real domain and use by many people at once.
- Safari, Firefox, real phones and tablets, and screen readers used by a person.
- Non-English exhibit titles have not been read by fluent speakers.
- Some archive texts are assembled from hand-written parts, so a careful reader may notice repeated phrasing.
- Sensitive groups under five profiles are hidden, but some could be worked out by subtraction. This matters only with real data.
